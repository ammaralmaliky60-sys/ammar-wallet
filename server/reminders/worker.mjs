// Private single-device scheduler. Deploy separately from GitHub Pages.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY=86400000;
const texts={
  expense:'راجع مصروفات اليوم في دبّرها.',
  income:'راجع مواعيد الدخل في دبّرها.',
  test:'نجح تشغيل اختبار التذكير المجدول من الخادم.'
};
function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});}
async function equal(a,b){
  if(typeof a!=='string'||typeof b!=='string'||b.length<32||a.length>256)return false;
  const digest=async x=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x)));
  const [x,y]=await Promise.all([digest(a),digest(b)]);
  let diff=0;for(let i=0;i<x.length;i++)diff|=x[i]^y[i];return diff===0;
}
export function validateJobs(jobs,now){
  if(!Array.isArray(jobs)||jobs.length>14)throw Error('invalid schedule');
  const seen=new Set();
  return jobs.map(j=>{
    if(!j||!['expense','income'].includes(j.kind)||typeof j.key!=='string'||!new RegExp('^'+j.kind+':\\d{4}-\\d{2}-\\d{2}$').test(j.key)||!Number.isSafeInteger(j.at)||j.at<=now-15*60000||j.at>now+7*DAY+3600000||seen.has(j.key))throw Error('invalid job');
    seen.add(j.key);return {key:j.key,kind:j.kind,at:j.at};
  });
}
export default {
  async fetch(request,env){
    const origin=request.headers.get('Origin');
    if(origin!==env.APP_ORIGIN)return json({error:'origin'},403);
    const cors={'Access-Control-Allow-Origin':origin,'Vary':'Origin','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type'};
    const respond=r=>{const h=new Headers(r.headers);for(const [k,v] of Object.entries(cors))h.set(k,v);return new Response(r.body,{status:r.status,headers:h});};
    if(request.method==='OPTIONS')return respond(new Response(null,{status:204}));
    if(request.method!=='POST'||new URL(request.url).pathname!=='/v1')return respond(json({error:'route'},404));
    if(!UUID.test(env.SUBSCRIPTION_ID||'')||!UUID.test(env.ONESIGNAL_APP_ID||'')||!env.ONESIGNAL_REST_KEY)return respond(json({error:'not configured'},503));
    if(!await equal(request.headers.get('Authorization')?.replace(/^Bearer /,''),env.PAIRING_KEY))return respond(json({error:'authorization'},401));
    // Stream the request with a strict cap even without Content-Length.
    let raw='',size=0;
    try{
      const reader=request.body.getReader(), decoder=new TextDecoder();
      while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>8192){await reader.cancel();return respond(json({error:'size'},413));}raw+=decoder.decode(value,{stream:true});}
      raw+=decoder.decode();
      const data=JSON.parse(raw);
      if(data.subscription!==env.SUBSCRIPTION_ID)return respond(json({error:'subscription'},403));
      const stub=env.SCHEDULER.get(env.SCHEDULER.idFromName('private-device'));
      return respond(await stub.fetch('https://scheduler.internal/v1',{method:'POST',body:raw}));
    }catch{return respond(json({error:'request'},400));}
  }
};
export class ReminderScheduler{
  constructor(ctx,env){this.ctx=ctx;this.env=env;}
  async fetch(request){
    const data=await request.json();
    return this.ctx.blockConcurrencyWhile(async()=>{
      const now=Date.now(),s=await this.ctx.storage.get('state')||{jobs:[],sent:{},lastTest:0,revision:0};
      s.sent=Object.fromEntries(Object.entries(s.sent).filter(([,t])=>t>now-14*DAY));
      if(data.action==='sync'){
        let jobs;try{jobs=validateJobs(data.jobs,now);}catch{return json({error:'invalid schedule'},400);}
        if(!Number.isSafeInteger(data.revision)||data.revision<s.revision)return json({error:'stale sync'},409);
        s.revision=data.revision;
        const old=new Map(s.jobs.map(j=>[j.key,j]));
        s.jobs=s.jobs.filter(j=>j.kind==='test').concat(jobs.filter(j=>!s.sent[j.key]).map(j=>({...old.get(j.key),...j,id:old.get(j.key)?.id||crypto.randomUUID()})));
      }else if(data.action==='cancel'){
        s.jobs=[];s.revision=Math.max(s.revision,now);
      }else if(data.action==='test'){
        if(now-s.lastTest<120000)return json({error:'test cooldown'},429);
        s.lastTest=now;const id=crypto.randomUUID();
        s.jobs.push({key:'test:'+id,id,kind:'test',at:now+60000});
      }else if(data.action!=='status')return json({error:'action'},400);
      await this.save(s);
      return json({ok:true,pending:s.jobs.length,next:s.jobs.length?Math.min(...s.jobs.map(j=>j.at)):null,last:s.last||null});
    });
  }
  async save(s){
    await this.ctx.storage.put('state',s);
    if(s.jobs.length)await this.ctx.storage.setAlarm(Math.max(Date.now()+1000,Math.min(...s.jobs.map(j=>j.retryAt||j.at))));
    else await this.ctx.storage.deleteAlarm();
  }
  async alarm(){
    await this.ctx.blockConcurrencyWhile(async()=>{
      const s=await this.ctx.storage.get('state');if(!s)return;
      const now=Date.now();
      const job=s.jobs.filter(j=>(j.retryAt||j.at)<=now).sort((a,b)=>a.at-b.at)[0];
      if(!job){await this.save(s);return;}
      if(now-job.at>(job.kind==='test'?600000:15*60000)){
        s.jobs=s.jobs.filter(j=>j.id!==job.id);s.last={status:'expired',at:now};await this.save(s);return;
      }
      try{
        const response=await fetch('https://api.onesignal.com/notifications?c=push',{
          method:'POST',headers:{'Authorization':'Key '+this.env.ONESIGNAL_REST_KEY,'Content-Type':'application/json'},
          body:JSON.stringify({app_id:this.env.ONESIGNAL_APP_ID,target_channel:'push',include_subscription_ids:[this.env.SUBSCRIPTION_ID],
            headings:{en:'دبّرها'},contents:{en:texts[job.kind]},idempotency_key:job.id,ttl:3600}),
          signal:AbortSignal.timeout(8000)
        });
        const result=await response.json().catch(()=>null);
        if(!response.ok||!result?.id)throw Error('push rejected');
        s.sent[job.key]=now;s.jobs=s.jobs.filter(j=>j.id!==job.id);s.last={status:'accepted',at:now};
      }catch{
        job.attempts=(job.attempts||0)+1;
        if(job.attempts>=5){s.jobs=s.jobs.filter(j=>j.id!==job.id);s.last={status:'failed',at:now};}
        else{job.retryAt=now+120000;s.last={status:'retrying',at:now};}
      }
      await this.save(s);
    });
  }
}
