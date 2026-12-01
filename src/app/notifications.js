/* Financial reminders and device-only received notification history. */
(function (WR) {
  'use strict';
  const L=window.WRLedger,F=window.WRFormat;
  const KEY='dabburha-notifications-read-v1';
  let memory={}, received=[], inboxError=false, generation=0;
  async function reload(){
    const current=++generation;
    try { const items=await WR.inbox.list(); if(current===generation){received=items;inboxError=false;} }
    catch { if(current===generation)inboxError=true; }
    refresh();
  }
  function markReceived(items){
    const ids=items.filter(item=>!item.read).map(item=>item.id);
    if(!ids.length)return;
    WR.inbox.mark(ids).then(reload).catch(()=>{inboxError=true;refresh();});
  }
  function read(){
    try { const parsed=JSON.parse(localStorage.getItem(KEY)||'{}'); return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:{}; }
    catch { return memory; }
  }
  function mark(items){
    const today=F.today(), seen=read();
    for(const item of items)seen[item.id]=today;
    for(const id of Object.keys(seen))if(typeof seen[id]!=='string'||!F.isDate(seen[id])||F.daysBetween(seen[id],today)>45)delete seen[id];
    memory=seen;
    try{localStorage.setItem(KEY,JSON.stringify(seen));}catch{/* session fallback */}
  }
  function active(){
    const app=WR.app;
    if(!app?.state)return [];
    const items=L.reminders(app.state,{today:app.today(),hour:new Date().getHours()});
    // Debt reminders are computed in the page (no background push is promised for them).
    try{if(window.WRDebts)items.push(...window.WRDebts.reminders(app.state,{today:app.today()}));}catch{/* never block the bell */}
    return items;
  }
  function refresh(){
    const bell=document.getElementById('notificationBell'), badge=document.getElementById('notificationCount'), banner=document.getElementById('notificationBanner');
    if(!bell||!badge||!banner)return;
    const enabled=!!WR.app?.state&&document.body.dataset.page!=='welcome';
    bell.hidden=!enabled;
    const seen=read(), items=enabled?active():[], unread=items.filter(x=>!seen[x.id]).concat(enabled?received.filter(x=>!x.read):[]);
    badge.hidden=unread.length===0;
    badge.textContent=unread.length>99?'99+':String(unread.length);
    bell.setAttribute('aria-label',unread.length?'الإشعارات، '+unread.length+' جديدة':'الإشعارات');
    // New reminders appear in the same floating card as every other notice, once per session; the bell keeps them.
    banner.hidden=true;
    const fresh=unread.filter(x=>!announced.has(x.id));
    if(fresh.length){fresh.forEach(x=>announced.add(x.id));pending.push(...fresh);clearTimeout(announceTimer);announceTimer=setTimeout(()=>announce(unread.length),700);}
  }
  const announced=new Set();
  let announceTimer=null, pending=[];
  function announce(total){
    clearTimeout(announceTimer);
    // Never cover a notice that is already showing (e.g. a new transaction with its undo button).
    if(WR.toastVisible?.()||document.getElementById('splash')){announceTimer=setTimeout(()=>announce(total),1200);return;}
    const first=pending[0];pending=[];
    if(!first)return;
    const others=total-1;
    WR.toast(first.title+(others>0?'. و'+others+(others===1?' تنبيه آخر':' تنبيهات أخرى')+' في الجرس':''),{tone:'info',action:{label:'عرض',run:open}});
  }
  async function open(){
    await reload();
    const items=active(), seen=read();
    const reminders=items.length?'<div class="notification-list">'+items.map(item=>{
      if(item.kind==='debt'){
        const when=item.days<0?'متأخر':item.days===0?'اليوم':F.dateLabel(item.date,{digits:WR.app.state.settings.digits,long:true});
        return '<article class="notification-item" data-unread="'+(!seen[item.id])+'" data-tone="'+WR.safe(item.tone||'')+'"><div class="notification-heading">'+WR.icon('debt')+'<b>'+WR.safe(item.title)+'</b></div><p>'+WR.safe(when+(item.amount?' · '+WR.moneyText(item.amount):''))+'</p><div class="notification-actions"><button type="button" class="btn primary" data-notification-action="debt" data-debt="'+WR.safe(item.debtId)+'">افتح الدين</button></div></article>';
      }
      const detail=item.kind==='expense'?'راجع مصاريفك وسجّل أي مبلغ نسيته اليوم.':F.dateLabel(item.date,{digits:WR.app.state.settings.digits,long:true})+(item.amount?' · '+WR.moneyText(item.amount):'')+(item.days>0?' · يمكنك تسجيله عند الاستلام الفعلي.':' · أكّد الاستلام عند وصول المبلغ.');
      const action=item.kind==='expense'?'<button type="button" class="btn primary" data-notification-action="expense">سجّل مصروف</button><button type="button" class="btn ghost" data-notification-action="dismiss">لا مصروف اليوم</button>':item.days<=0?'<button type="button" class="btn primary" data-notification-action="income" data-source="'+WR.safe(item.sourceId)+'">استلمت</button>':'<span class="muted">تذكير قبل الموعد بيوم</span>';
      return '<article class="notification-item" data-unread="'+(!seen[item.id])+'"><div class="notification-heading">'+WR.icon(item.kind==='expense'?'receipt':'calendar')+'<b>'+WR.safe(item.title)+'</b></div><p>'+WR.safe(detail)+'</p><div class="notification-actions">'+action+'</div></article>';
    }).join('')+'</div>':'';
    const history=received.length?'<div class="notification-list">'+received.map(item=>'<article class="notification-item" data-unread="'+(!item.read)+'"><div class="notification-heading">'+WR.icon('clock')+'<b>'+WR.safe(item.title)+'</b></div><p>'+WR.safe(item.body)+'</p><p class="muted">'+WR.safe((item.kind==='test'?'اختبار محلي':'إشعار وارد')+' · '+new Date(item.receivedAt).toLocaleString('ar-IQ'))+'</p></article>').join('')+'</div>':'';
    const body=(reminders?'<h3>التذكيرات المالية</h3>'+reminders:'')+(history?'<h3>الإشعارات الواردة</h3>'+history:'')+(inboxError?'<p role="status">تعذّر تحميل سجل الإشعارات الواردة. حاول فتحه مجدداً.</p>':'')+(!reminders&&!history&&!inboxError?WR.empty('check','لا توجد تنبيهات حالياً','تظهر هنا الإشعارات الجديدة وتذكيرات المصروفات والدخل ومواعيد الديون عند استحقاقها.'):'');
    mark(items);markReceived(received);refresh();
    WR.sheet({title:'الإشعارات',subtitle:'الإشعارات الواردة والتذكيرات المالية المحلية.',body,onOpen:(form,{close})=>{
      form.addEventListener('click',e=>{
        const btn=e.target.closest('[data-notification-action]');if(!btn)return;
        const action=btn.dataset.notificationAction;
        if(action==='expense'){close();WR.entry.open({type:'expense'});}
        else if(action==='income'){close();WR.actions.receive({id:btn.dataset.source});}
        else if(action==='dismiss'){close();}
        else if(action==='debt'){close();if(location.hash!=='#debts')WR.app.go('debts');WR.actions['debt-details']?.({id:btn.dataset.debt});}
      });
    }});
  }
  WR.notifications={refresh,reload};
  WR.actions=Object.assign(WR.actions||{},{notifications:open,'notifications-dismiss':()=>{mark(active());markReceived(received);refresh();}});
  window.addEventListener('storage',e=>{if(e.key===KEY)refresh();});
  window.addEventListener('focus',reload);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)reload();});
  navigator.serviceWorker?.addEventListener('message',event=>{if(event.data?.type==='dabburha-inbox-updated')reload();});
  reload();
})(window.WR=window.WR||{});
