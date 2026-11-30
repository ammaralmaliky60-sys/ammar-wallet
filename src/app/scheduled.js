/* Opt-in private scheduled push; device ledger never leaves the browser. */
(function(WR){
  'use strict';
  const KEY='dabburha-scheduled-push-v1', core=window.WRSchedule;
  let lastSignature='', lastSuccess=0, statusText='', queue=Promise.resolve(), pending=false, dirty=false;
  function prefs(){try{return JSON.parse(localStorage.getItem(KEY)||'null');}catch{return null;}}
  function store(p){if(p)localStorage.setItem(KEY,JSON.stringify(p));else localStorage.removeItem(KEY);}
  function endpoint(value){
    const u=new URL(value);
    if(u.protocol!=='https:'||!u.hostname.endsWith('.workers.dev')||u.username||u.password||u.port||u.search||u.hash||!['/','/v1'].includes(u.pathname))throw Error('أدخل رابط Worker الخاص بك على workers.dev فقط.');
    return u.origin+'/v1';
  }
  function paint(message){
    if(message!==undefined)statusText=message;
    const el=document.getElementById('scheduleStatus');
    if(el)el.textContent=statusText||(prefs()?'بانتظار المزامنة.':'غير مفعّل؛ يحتاج خادم الجدولة الخاص بك.');
  }
  async function request(p,action,extra={}){
    const sub=WR.broadcast?.subscriptionId?.();
    if(action!=='cancel'&&(!sub||sub!==p.subscription))throw Error('اشتراك OneSignal غير مطابق. أعد التحقق من إعدادات الاشتراك.');
    const response=await fetch(endpoint(p.url),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+p.key},
      body:JSON.stringify({action,subscription:p.subscription,...extra}),signal:AbortSignal.timeout(12000),credentials:'omit',cache:'no-store',redirect:'error'});
    const result=await response.json().catch(()=>null);
    if(!response.ok||!result?.ok)throw Error(response.status===429?'انتظر دقيقتين بين الاختبارات.':response.status===401||response.status===403?'بيانات الربط أو الاشتراك غير صحيحة.':'تعذّر تأكيد الجدولة من الخادم.');
    return result;
  }
  function run(fn){
    const task=queue.then(fn);
    queue=task.catch(()=>{});
    return task;
  }
  function description(result){
    const next=result.next?' · أقرب موعد: '+new Date(result.next).toLocaleString('ar-IQ'):'';
    const statuses={accepted:'قُبل آخر طلب إرسال من OneSignal (لا يثبت وصوله)',failed:'فشل آخر إرسال',retrying:'إعادة محاولة الإرسال',expired:'انتهت صلاحية آخر تذكير'};
    return 'مزامنة مؤكدة: '+result.pending+' تذكير'+next+(result.last?' · '+(statuses[result.last.status]||''):'');
  }
  function sync(force=false){
    if(!prefs()||!WR.app?.state)return;
    if(pending){dirty=true;return;}
    pending=true;
    run(async()=>{
      const p=prefs();if(!p||!WR.app?.state)return;
      if(navigator.onLine===false){paint('لا يوجد اتصال؛ قد تبقى مواعيد الخادم السابقة حتى المزامنة التالية.');return;}
      if(!WR.broadcast?.subscriptionId?.()){paint('بانتظار تأكيد اشتراك OneSignal.');return;}
      const jobs=core.plan(WR.app.state,{expense:p.expense,income:p.income});
      const sig=JSON.stringify(jobs);
      if(!force&&sig===lastSignature&&Date.now()-lastSuccess<300000)return;
      paint('جارٍ مزامنة المواعيد…');
      const result=await request(p,'sync',{jobs,revision:Date.now()});
      lastSignature=sig;lastSuccess=Date.now();paint(description(result));
    }).catch(()=>{lastSignature='';paint('تعذّرت المزامنة؛ قد تبقى المواعيد السابقة. أعد المحاولة مع اتصال بالإنترنت.');}).finally(()=>{pending=false;if(dirty){dirty=false;sync();}});
  }
  async function disable(){
    return run(async()=>{
      const p=prefs();if(!p)return;
      await request(p,'cancel');
      store(null);lastSignature='';lastSuccess=0;paint('أُلغي الجدول على الخادم.');
    });
  }
  function bind(root){
    const get=id=>root.querySelector('#'+id), p=prefs();
    const url=get('scheduleUrl'),key=get('scheduleKey'),expense=get('scheduleExpense'),income=get('scheduleIncome'),consent=get('scheduleConsent');
    if(!url)return;
    url.value=p?.url||'';expense.value=p?.expense||'20:00';income.value=p?.income||'09:00';consent.checked=!!p;
    url.disabled=!!p;key.disabled=!!p;get('scheduleCancel').disabled=!p;get('scheduleTest').disabled=!p;
    paint();
    get('scheduleSave').addEventListener('click',async()=>{
      const save=get('scheduleSave');save.disabled=true;
      try{
        const current=prefs(),sub=WR.broadcast?.subscriptionId?.();
        if(!sub||!consent.checked||!core.validTime(expense.value)||!core.validTime(income.value))throw Error('فعّل اشتراك OneSignal ووافق على المزامنة وحدد توقيتاً صحيحاً.');
        const next={url:current?.url||endpoint(url.value),key:current?.key||key.value.trim(),subscription:sub,expense:expense.value,income:income.value};
        if(next.key.length<32||next.key.length>256)throw Error('رمز الربط الخاص غير صالح.');
        await run(async()=>{
          const jobs=core.plan(WR.app.state,{expense:next.expense,income:next.income});
          const result=await request(next,'sync',{jobs,revision:Date.now()});
          try{store(next);}catch{await request(next,'cancel');throw Error('تعذّر حفظ إعدادات الربط على الجهاز؛ أُلغي الجدول.');}lastSignature=JSON.stringify(jobs);lastSuccess=Date.now();paint(description(result));
        });
        key.value='';url.disabled=true;key.disabled=true;get('scheduleCancel').disabled=false;get('scheduleTest').disabled=false;
      }catch(error){paint(error.message);}finally{save.disabled=false;}
    });
    get('scheduleCancel').addEventListener('click',async()=>{
      try{await disable();url.disabled=false;key.disabled=false;consent.checked=false;get('scheduleCancel').disabled=true;get('scheduleTest').disabled=true;}
      catch{paint('لم يتأكد إلغاء المواعيد من الخادم؛ أعد المحاولة.');}
    });
    get('scheduleTest').addEventListener('click',async()=>{
      try{const current=prefs();if(!current)return;await run(()=>request(current,'test'));paint('سُجّل اختبار حقيقي بعد دقيقة تقريباً؛ أغلق التطبيق وتحقق من وصوله.');}
      catch(error){paint(error.message);}
    });
  }
  WR.scheduled={bind,sync,disable};
  window.addEventListener('online',()=>sync(true));
  window.addEventListener('focus',()=>sync(true));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync(true);});
  setInterval(()=>{if(!document.hidden)sync();},60000);
})(window.WR=window.WR||{});
