'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
function load(){
 const ui=read('src/app/ui.js');
 const code=ui.slice(ui.indexOf('  // ---- toast'),ui.indexOf('  // ---- sheet:'));
 const el={dataset:{},style:{setProperty(){}},classList:{add(){},remove(){},contains(){return true;}},querySelector(){return {};},innerHTML:''};
 const WR={safe:String};
 vm.runInNewContext(code,{WR,$:()=>el,setTimeout:()=>1,clearTimeout(){}});
 return {WR,el};
}
test('every notice uses the floating card at the top centre, like a new transaction',()=>{
 const {WR,el}=load();
 for(const [msg,opts] of [['تم تسجيل مصروف 5,000 د.ع في «بقالة»',{}],['تم حفظ الإعدادات',{}],['تعذر حفظ التفضيل',{tone:'warn'}],['صباح الخير',{tone:'info'}],['تم تسجيل دخل 1',{position:'bottom'}]]){
  WR.toast(msg,opts);
  assert.equal(el.dataset.position,'top-center',msg);
  assert.equal(el.dataset.layout,'transaction',msg);
  assert.match(el.innerHTML,/transaction-toast-icon[\s\S]*transaction-toast-progress/,msg);
 }
});
test('notice text splits into a heading and a detail line',()=>{
 const {WR,el}=load();
 WR.toast('تم تسجيل مصروف 5,000 د.ع في «بقالة»');
 assert.match(el.innerHTML,/<strong>تم تسجيل المصروف<\/strong>/);
 assert.match(el.innerHTML,/<bdi>بقالة<\/bdi>/);
 WR.toast('تم تنزيل النسخة الاحتياطية. احفظها في مكان آمن');
 assert.match(el.innerHTML,/<strong>تم تنزيل النسخة الاحتياطية<\/strong><span class="transaction-toast-detail"><bdi>احفظها في مكان آمن<\/bdi>/);
 WR.toast('تم حفظ الإعدادات');
 assert.doesNotMatch(el.innerHTML,/transaction-toast-detail/);
});
test('no caller keeps a separate bottom position and reminders no longer use the header banner',()=>{
 for(const f of ['src/app/main.js','src/app/views/entry.js'])assert.doesNotMatch(read(f),/toastPosition|position: *'bottom'/);
 const n=read('src/app/notifications.js');
 assert.match(n,/banner\.hidden=true/);
 assert.match(n,/WR\.toast\(/);
 assert.match(read('dabburha-theme.css'),/#toast\[data-position="top-center"\][\s\S]*?bottom: auto/);
});
