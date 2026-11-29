'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
test('toast positioning resets to bottom for subsequent ordinary notifications',()=>{
 const ui=read('src/app/ui.js');
 const code=ui.slice(ui.indexOf('  let toastTimer;'),ui.indexOf('  // ---- sheet:'));
 const el={dataset:{},classList:{add(){},remove(){}},querySelector(){return {}}};
 const WR={safe:String};
 vm.runInNewContext(code,{WR,$:()=>el,setTimeout:()=>1,clearTimeout(){}});
 WR.toast('تم تسجيل دخل',{position:'top-center'});
 assert.equal(el.dataset.position,'top-center');
 WR.toast('تم حفظ الإعدادات');
 assert.equal(el.dataset.position,'bottom');
});
test('new entries opt in to top-center without changing edit notifications',()=>{
 assert.match(read('src/app/views/entry.js'),/toastPosition: tx \? 'bottom' : 'top-center'/);
 assert.match(read('src/app/main.js'),/position: toastPosition/);
 assert.match(read('dabburha-theme.css'),/#toast\[data-position="top-center"\][\s\S]*?bottom: auto/);
});
