/* Derive only generic notification times; never export ledger entries or amounts. */
(function(root,factory){
  'use strict';
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./ledger.js'),require('./format.js'));
  else root.WRSchedule=factory(root.WRLedger,root.WRFormat);
})(typeof self!=='undefined'?self:globalThis,function(L,F){
  'use strict';
  const validTime=t=>typeof t==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t);
  function plan(state,{now=new Date(),expense='20:00',income='09:00'}={}){
    if(!validTime(expense)||!validTime(income))throw new Error('Invalid reminder time');
    const today=F.today===undefined?'':localDate(now), jobs=[];
    for(let i=0;i<7;i++){
      const day=F.addDays(today,i);
      const reminders=L.reminders(state,{today:day,hour:20});
      for(const [kind,time] of [['expense',expense],['income',income]]){
        if(!reminders.some(item=>item.kind===kind))continue;
        const at=new Date(day+'T'+time+':00').getTime();
        if(at>now.getTime())jobs.push({key:kind+':'+day,kind,at});
      }
    }
    return jobs;
  }
  function localDate(d){return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}
  return {plan,validTime};
});
