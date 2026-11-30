'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const L=require('../src/core/ledger.js'), S=require('../src/core/schedule.js');
const local=(date,time)=>new Date(date+'T'+time+':00');
test('seven-day expense schedule skips recorded day, uses device-local time, and exports only generic jobs',()=>{
  const today='2026-11-30',now=local(today,'14:50');
  let s=L.createState();
  let jobs=S.plan(s,{now});
  assert.equal(jobs.filter(j=>j.kind==='expense').length,7);
  assert.equal(jobs.find(j=>j.key==='expense:'+today).at,local(today,'20:00').getTime());
  s=L.addTransaction(s,{type:'expense',date:today,accountId:'cash',categoryId:'groceries',amount:1000},{today}).state;
  jobs=S.plan(s,{now});
  assert.ok(!jobs.some(j=>j.key==='expense:'+today));
  assert.equal(jobs.filter(j=>j.kind==='expense').length,6);
  for(const j of jobs)assert.deepEqual(Object.keys(j).sort(),['at','key','kind']);
  assert.equal(S.plan(s,{now,expense:'19:30'}).find(j=>j.key==='expense:2026-12-01').at,local('2026-12-01','19:30').getTime());
  assert.throws(()=>S.plan(s,{now,expense:'25:00'}));
});
test('income job is generic, available one day before due and canceled after receipt',()=>{
  let s=L.createState({monthStartDay:23});
  s=L.saveIncomeSource(s,{id:'incentives',name:'حوافز خاصة',day:23,amount:150000,accountId:'cash'});
  const today='2026-11-22',now=local(today,'08:00');
  const jobs=S.plan(s,{now});
  assert.equal(jobs.find(j=>j.key==='income:'+today).at,local(today,'09:00').getTime());
  assert.ok(jobs.some(j=>j.key==='income:2026-11-23'));
  assert.ok(!JSON.stringify(jobs).includes('حوافز'));
  assert.ok(!JSON.stringify(jobs).includes('150000'));
  s=L.addTransaction(s,{type:'income',date:'2026-11-23',sourceId:'incentives',accountId:'cash',amount:150000},{today:'2026-11-23'}).state;
  const after=S.plan(s,{now:local('2026-11-23','08:00')});
  assert.ok(!after.some(j=>j.key==='income:2026-11-23'));
});
test('server validates bounded jobs and rejects duplicate, arbitrary kind or expired schedules',async()=>{
  const {validateJobs}=await import('../server/reminders/worker.mjs');
  const now=Date.now(),j={key:'expense:2026-11-30',kind:'expense',at:now+60000,amount:123};
  assert.deepEqual(validateJobs([j],now),[{key:j.key,kind:j.kind,at:j.at}]);
  assert.throws(()=>validateJobs([j,j],now));
  assert.throws(()=>validateJobs([{...j,kind:'other'}],now));
  assert.throws(()=>validateJobs([{...j,at:now-3600000}],now));
});
test('private scheduler replaces jobs, preserves idempotency, schedules test and cancels alarms',async()=>{
  const {ReminderScheduler}=await import('../server/reminders/worker.mjs');
  let state,alarm;
  const ctx={blockConcurrencyWhile:fn=>fn(),storage:{
    get:async()=>state?structuredClone(state):undefined,put:async(_,s)=>{state=structuredClone(s);},
    setAlarm:async t=>{alarm=t;},deleteAlarm:async()=>{alarm=null;}
  }};
  const worker=new ReminderScheduler(ctx,{});
  const call=async data=>{const r=await worker.fetch(new Request('https://scheduler.internal/v1',{method:'POST',body:JSON.stringify(data)}));return {status:r.status,data:await r.json()};};
  const now=Date.now(),j={key:'expense:2026-11-30',kind:'expense',at:now+60000};
  assert.equal((await call({action:'sync',revision:now,jobs:[j]})).data.pending,1);
  const id=state.jobs[0].id;
  assert.ok(alarm>=j.at);
  await call({action:'sync',revision:now+1,jobs:[j]});
  assert.equal(state.jobs[0].id,id);
  assert.equal((await call({action:'sync',revision:now-1,jobs:[]})).status,409);
  await call({action:'sync',revision:now+2,jobs:[]});
  assert.equal(state.jobs.length,0);assert.equal(alarm,null);
  assert.equal((await call({action:'test'})).data.pending,1);
  assert.equal(state.jobs[0].kind,'test');
  assert.equal((await call({action:'test'})).status,429);
  await call({action:'cancel'});assert.equal(state.jobs.length,0);assert.equal(alarm,null);
});
test('worker rejects unauthorized origins, invalid pairing key and other subscriptions',async()=>{
  const {default:worker}=await import('../server/reminders/worker.mjs');
  const id='11111111-1111-1111-1111-111111111111',key='a'.repeat(64),origin='https://example.org';
  const env={APP_ORIGIN:origin,SUBSCRIPTION_ID:id,ONESIGNAL_APP_ID:id,ONESIGNAL_REST_KEY:'server-only',PAIRING_KEY:key};
  function req(o,k,sub){return new Request('https://worker.workers.dev/v1',{method:'POST',headers:{Origin:o,Authorization:'Bearer '+k,'Content-Type':'application/json'},body:JSON.stringify({subscription:sub,action:'test'})});}
  assert.equal((await worker.fetch(req('https://bad.example',key,id),env)).status,403);
  assert.equal((await worker.fetch(req(origin,'wrong',id),env)).status,401);
  assert.equal((await worker.fetch(req(origin,key,'other'),env)).status,403);
});
