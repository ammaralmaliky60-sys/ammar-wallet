'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const source=read('src/app/motion-beta.js');
function harness(initial, reducedInitially=false) {
  const attrs=new Set(), saved=new Map(), callbacks={}, media={matches:reducedInitially,addEventListener(_,fn){this.change=fn;}};
  if(initial!==undefined)saved.set('dabbirha-motion-beta-v1',initial);
  const document={hidden:false,body:{toggleAttribute(key,on){if(on)attrs.add(key);else attrs.delete(key);}},querySelector(){return null;},addEventListener(name,fn){callbacks[name]=fn;},dispatchEvent(){}};
  const window={WR:{},addEventListener(name,fn){callbacks[name]=fn;}};
  const localStorage={getItem:k=>saved.get(k)||null,setItem:(k,v)=>saved.set(k,v)};
  vm.runInNewContext(source,{document,window,localStorage,matchMedia:()=>media,CustomEvent:class{},setTimeout,clearTimeout});
  return {api:window.WR.motionBeta,attrs,saved,media,document,callbacks};
}
test('Beta is opt-in and only writes its independent preference',()=>{
  const h=harness();
  assert.equal(h.api.enabled(),false);assert.equal(h.api.active(),false);
  assert.equal(h.api.beforeRender({},'home','reports'),null);
  h.api.setEnabled(true);assert.equal(h.api.active(),true);assert.ok(h.attrs.has('data-motion-beta'));
  assert.deepEqual([...h.saved],[['dabbirha-motion-beta-v1','1']]);
  h.api.setEnabled(false);assert.equal(h.api.active(),false);assert.ok(!h.attrs.has('data-motion-beta'));
  assert.equal(harness('1').api.active(),true);
});
test('reduced motion, visibility, and storage changes stop motion without changing preference',()=>{
  const h=harness('1',true);assert.equal(h.api.enabled(),true);assert.equal(h.api.active(),false);
  h.media.matches=false;h.media.change();assert.equal(h.api.active(),true);
  h.document.hidden=true;h.callbacks.visibilitychange();assert.equal(h.api.active(),false);
  h.document.hidden=false;h.callbacks.visibilitychange();assert.equal(h.api.active(),true);
  h.callbacks.storage({key:'dabbirha-motion-beta-v1',newValue:'0'});assert.equal(h.api.enabled(),false);
});
test('motion module is presentation-only and has bounded effects',()=>{
  assert.doesNotMatch(source,/WR\.store|WR\.app\.state|WRLedger|\.commit\(/);
  assert.match(source,/const LIMIT = 32/);assert.match(source,/cubic-bezier\(0.22, 1, 0.36, 1\)/);
  assert.match(source,/el\.animate/);assert.match(source,/beta-play/);
  assert.match(read('motion-beta.css'),/prefers-reduced-motion:reduce/);
  assert.match(read('motion-beta.css'),/transition-behavior: allow-discrete/);
});
test('assets match offline cache, hooks surround synchronous render and feedback follows existing toast',()=>{
  const html=read('index.html'),sw=read('sw.js'),main=read('src/app/main.js'),motion=read('src/app/motion.js');
  for(const url of ['./motion-beta.css?v=1.0.0','./src/app/motion-beta.js?v=1.0.0']){assert.ok(html.includes(url));assert.ok(sw.includes("'"+url+"'"));}
  assert.ok(main.indexOf('beforeRender')<main.indexOf('main.innerHTML = view.render'));
  assert.ok(main.indexOf('afterRender')>main.indexOf('view.bind?.(main, app)'));
  assert.ok(motion.indexOf('baseToast(message, opts)')<motion.indexOf('WR.motionBeta.feedback(message, opts)'));
  assert.match(read('src/app/views/settings.js'),/id="motionBetaToggle"/);
});
