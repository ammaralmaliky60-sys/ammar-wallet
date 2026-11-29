'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const L=require('../src/core/ledger.js'),F=require('../src/core/format.js');
const script=fs.readFileSync(path.join(__dirname,'../src/app/views/reports.js'),'utf8');
function fixture(){
 let s=L.createState();
 s=L.saveIncomeSource(s,{id:'salary',name:'الراتب',day:1,amount:0,accountId:'cash'});
 s=L.saveIncomeSource(s,{id:'contrib',name:'مساهمة',day:null,amount:0,accountId:'cash'});
 for(const t of [
  {id:'prior',type:'expense',categoryId:'groceries',date:'2026-10-10',amount:800},
  {id:'salary',type:'income',sourceId:'salary',date:'2026-11-01',amount:100000},
  {id:'g1',type:'expense',categoryId:'groceries',date:'2026-11-02',amount:1000},
  {id:'d1',type:'expense',categoryId:'dining',date:'2026-11-03',amount:2000},
  {id:'g2',type:'expense',categoryId:'groceries',date:'2026-11-20',amount:3000},
  {id:'ex',type:'income',sourceId:'contrib',date:'2026-11-03',amount:500},
  {id:'ex2',type:'income',sourceId:'contrib',date:'2026-11-24',amount:700}
 ])s=L.addTransaction(s,{accountId:'cash',...t},{today:'2026-11-30'}).state;
 const app={state:s,monthKey:'2026-11',reportView:'categories',today:()=> '2026-11-30',currentKey:()=> '2026-11',reportFilter:{key:'2026-11',categories:[],from:'2026-11-01',to:'2026-11-30'}};
 let exported,dialog,dates={};
 const WR={app,fmt:String,money:String,moneyText:String,cur:()=>({unit:'د.ع'}),category:id=>s.categories.find(c=>c.id===id),account:id=>s.accounts.find(a=>a.id===id),toast:()=>{},safe:String,sheet:x=>{dialog=x;},render:()=>{}};
 const window={WR,WRLedger:L,WRFormat:F,ThukhrPDF:{download:x=>{exported=x;return Promise.resolve({pages:1});}}};
 vm.runInNewContext(script,{window,document:{querySelector:selector=>selector.includes('"from"')?dates.from?{value:dates.from}:null:dates.to?{value:dates.to}:null}});
 return {app,WR,dates,export:()=>{WR.actions['export-pdf']();return JSON.parse(JSON.stringify(exported));},compare:()=>{WR.actions['report-compare']();return dialog.body;}};
}
test('filtered PDF excludes every out-of-scope entry and uses matching totals',()=>{
 const x=fixture();x.app.reportFilter.categories=['groceries'];x.dates.from='2026-11-01';x.dates.to='2026-11-05';
 const d=x.export();
 assert.deepEqual(d.entries.map(t=>t.id),['g1']);
 assert.equal(d.stats.expenseValue,1000);assert.equal(d.stats.total,'1000');assert.equal(d.stats.count,'1');
 assert.equal(d.categoryOnly,true);assert.equal(d.scoped,true);assert.equal(d.stats.opening,'—');
 assert.equal(d.wallets.length,1);assert.equal(d.incomeSources.length,0);assert.equal(d.extraIncomeEntries.length,0);
});
test('date-only PDF shows the selected period net instead of the whole account balance',()=>{
 const x=fixture();x.dates.from='2026-11-02';x.dates.to='2026-11-03';
 const d=x.export();
 assert.deepEqual(d.entries.map(t=>t.id),['g1','d1','ex']);
 assert.equal(d.dateOnly,true);assert.equal(d.scoped,true);
 assert.equal(d.stats.incomeValue,500);assert.equal(d.stats.expenseValue,3000);
 assert.equal(d.stats.total,'-2500');assert.equal(d.stats.net,'-2500');assert.equal(d.stats.count,'3');assert.equal(d.stats.opening,'—');
 assert.equal(d.wallets.length,2);
});
test('extra-income export obeys dates and excludes salary and expenses',()=>{
 const x=fixture();x.app.reportView='extra';x.dates.from='2026-11-01';x.dates.to='2026-11-05';
 const d=x.export();assert.deepEqual(d.entries.map(t=>t.id),['ex']);assert.equal(d.stats.total,'500');assert.equal(d.stats.count,'1');assert.equal(d.wallets.length,0);
});
test('full report and empty filtered report stay distinct; comparison respects selected category and dates',()=>{
 const x=fixture();const all=x.export();assert.equal(all.scoped,false);assert.equal(all.stats.count,'6');
 x.app.reportFilter.categories=['groceries'];x.dates.from='2026-11-02';x.dates.to='2026-11-02';
 const body=x.compare();assert.match(body,/1000/);assert.doesNotMatch(body,/800|3000|2000|100000/);
 x.dates.from='2026-11-15';x.dates.to='2026-11-16';
 const empty=x.export();assert.deepEqual(empty.entries,[]);assert.equal(empty.stats.total,'0');assert.equal(empty.stats.count,'0');
});
