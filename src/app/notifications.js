/* Private, local in-app reminders. No push service, no financial data sent. */
(function (WR) {
  'use strict';
  const L=window.WRLedger,F=window.WRFormat;
  const KEY='dabburha-notifications-read-v1';
  let memory={};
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
    return app?.state?L.reminders(app.state,{today:app.today(),hour:new Date().getHours()}):[];
  }
  function refresh(){
    const bell=document.getElementById('notificationBell'), badge=document.getElementById('notificationCount'), banner=document.getElementById('notificationBanner');
    if(!bell||!badge||!banner)return;
    const enabled=!!WR.app?.state&&document.body.dataset.page!=='welcome';
    bell.hidden=!enabled;
    const seen=read(), items=enabled?active():[], unread=items.filter(x=>!seen[x.id]);
    badge.hidden=unread.length===0;
    badge.textContent=unread.length>99?'99+':String(unread.length);
    bell.setAttribute('aria-label',unread.length?'الإشعارات، '+unread.length+' جديدة':'الإشعارات');
    banner.hidden=unread.length===0;
    const content=unread.length?'<button type="button" class="notification-message" data-action="notifications">'+WR.icon('clock')+' '+WR.safe(unread[0].title)+(unread.length>1?' · '+(unread.length-1)+' أخرى':'')+'</button><button type="button" class="icon-btn" data-action="notifications-dismiss" aria-label="إخفاء التنبيهات الجديدة">'+WR.icon('close')+'</button>':'';
    if(banner.innerHTML!==content)banner.innerHTML=content;
  }
  function open(){
    const items=active(), seen=read();
    const body=items.length?'<div class="notification-list">'+items.map(item=>{
      const detail=item.kind==='expense'?'راجع مصاريفك وسجّل أي مبلغ نسيته اليوم.':F.dateLabel(item.date,{digits:WR.app.state.settings.digits,long:true})+(item.amount?' · '+WR.moneyText(item.amount):'')+(item.days>0?' · يمكنك تسجيله عند الاستلام الفعلي.':' · أكّد الاستلام عند وصول المبلغ.');
      const action=item.kind==='expense'?'<button type="button" class="btn primary" data-notification-action="expense">سجّل مصروف</button><button type="button" class="btn ghost" data-notification-action="dismiss">لا مصروف اليوم</button>':item.days<=0?'<button type="button" class="btn primary" data-notification-action="income" data-source="'+WR.safe(item.sourceId)+'">استلمت</button>':'<span class="muted">تذكير قبل الموعد بيوم</span>';
      return '<article class="notification-item" data-unread="'+(!seen[item.id])+'"><div class="notification-heading">'+WR.icon(item.kind==='expense'?'receipt':'calendar')+'<b>'+WR.safe(item.title)+'</b></div><p>'+WR.safe(detail)+'</p><div class="notification-actions">'+action+'</div></article>';
    }).join('')+'</div>':WR.empty('check','لا توجد تنبيهات حالياً','تذكير المصروفات بعد الساعة 8 مساءً إذا لم تسجل مصروفاً، وتذكير الدخل قبل موعده بيوم وفي يومه.');
    mark(items);refresh();
    WR.sheet({title:'الإشعارات',subtitle:'تنبيهات محلية عند فتح التطبيق أو استخدامه.',body,onOpen:(form,{close})=>{
      form.addEventListener('click',e=>{
        const btn=e.target.closest('[data-notification-action]');if(!btn)return;
        const action=btn.dataset.notificationAction;
        if(action==='expense'){close();WR.entry.open({type:'expense'});}
        else if(action==='income'){close();WR.actions.receive({id:btn.dataset.source});}
        else if(action==='dismiss'){close();}
      });
    }});
  }
  WR.notifications={refresh};
  WR.actions=Object.assign(WR.actions||{},{notifications:open,'notifications-dismiss':()=>{mark(active());refresh();}});
  window.addEventListener('storage',e=>{if(e.key===KEY)refresh();});
})(window.WR=window.WR||{});
