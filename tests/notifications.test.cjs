'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const L=require('../src/core/ledger.js');
test('expense reminder starts at 20:00 and disappears after a recorded expense',()=>{
 let s=L.createState();const before=JSON.stringify(s),today='2026-11-29';
 assert.equal(L.reminders(s,{today,hour:19}).length,0);
 assert.deepEqual(L.reminders(s,{today,hour:20}).map(x=>x.kind),['expense']);
 assert.equal(JSON.stringify(s),before);
 s=L.addTransaction(s,{type:'expense',date:today,accountId:'cash',categoryId:'groceries',amount:1000},{today}).state;
 assert.equal(L.reminders(s,{today,hour:21}).length,0);
});
test('incentive reminders work before, on and after the due date, but not after receipt',()=>{
 let s=L.createState({monthStartDay:23});
 s=L.saveIncomeSource(s,{id:'incentives',name:'حوافز شهرية',day:23,amount:150000,accountId:'cash'});
 s=L.addTransaction(s,{type:'income',date:'2026-10-23',sourceId:'incentives',accountId:'cash',amount:150000},{today:'2026-10-23'}).state;
 const before=L.balances(s);
 const at=date=>L.reminders(s,{today:date,hour:9});
 assert.equal(at('2026-11-21').length,0);
 assert.equal(at('2026-11-22').find(x=>x.date==='2026-11-23').days,1);
 assert.equal(at('2026-11-23')[0].days,0);
 assert.equal(at('2026-11-24')[0].days,-1);
 assert.deepEqual(L.balances(s),before);
 s=L.addTransaction(s,{type:'income',date:'2026-11-24',sourceId:'incentives',accountId:'cash',amount:140000},{today:'2026-11-24'}).state;
 assert.equal(at('2026-11-24').length,0);
 assert.equal(L.balances(s).total,before.total+140000);
});
