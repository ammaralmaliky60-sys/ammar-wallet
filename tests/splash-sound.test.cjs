'use strict';
// An iPhone lets a page start sound only from inside a touch. The opening used to treat every touch as «skip», so with the
// sound switched on nobody could ever hear it there. Its first touch now unlocks the sound and the opening goes on.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const code=fs.readFileSync(path.join(__dirname,'../src/app/splash.js'),'utf8');
const settle=()=>new Promise(r=>setImmediate(r));

async function launch({locked=true,on=true}={}){
 const log={sounds:0,opened:0,closed:0,leaving:false},timers=new Map(),on_={};let now=0,id=0,touching=false;
 const param=()=>({value:0,setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}});
 const node=()=>({connect(){},start(){},stop(){},gain:param(),frequency:param(),Q:param()});
 class AudioContext{
  constructor(){log.opened++;this.state=locked?'suspended':'running';this.waiting=[];this.sampleRate=100;this.currentTime=0;}
  resume(){return new Promise(r=>{this.waiting.push(r);if(!locked||touching){this.state='running';this.waiting.splice(0).forEach(f=>f());}});}
  close(){log.closed++;return Promise.resolve();}
  createGain(){return node();}createBiquadFilter(){return node();}createOscillator(){return node();}
  createBuffer(_,length){return {getChannelData:()=>new Float32Array(length)};}
  createBufferSource(){return {...node(),start(){log.sounds++;}};}
 }
 const splash={classList:{add(c){if(c==='is-leaving')log.leaving=true;}},querySelector:()=>null,addEventListener(type,fn){on_[type]=fn;},remove(){}};
 vm.runInNewContext(code,{self:{AudioContext},navigator:{},matchMedia:()=>({matches:false}),Math,Date,Promise,Float32Array,
  localStorage:{getItem:k=>k==='dabburha-splash-feedback-v1'&&on?'1':null,setItem(){}},
  document:{getElementById:x=>x==='splash'?splash:null,addEventListener(){},removeEventListener(){}},
  setTimeout(fn,ms){timers.set(++id,{at:now+ms,fn});return id;},clearTimeout(x){timers.delete(x);}});
 await settle();
 return {log,
  async wait(ms){
   const end=now+ms;
   for(;;){const next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;timers.delete(next[0]);now=next[1].at;next[1].fn();await settle();}
   now=end;
  },
  async touch(){touching=true;on_.click();touching=false;await settle();}};
}

test('sound locked until a touch: the first one turns it on in time with the gold dot, the second skips',async()=>{
 const s=await launch();
 await s.wait(400);await s.touch();
 assert.equal(s.log.leaving,false,'the first touch does not skip');assert.equal(s.log.sounds,0,'and the sound waits for the dot');
 await s.wait(700);assert.equal(s.log.sounds,1);
 await s.touch();assert.equal(s.log.leaving,true);
 await s.wait(6000);assert.equal(s.log.sounds,1,'it plays once');assert.equal(s.log.closed,1);
});

test('a touch after the dot landed plays the sound at once, and no touch at all stays silent',async()=>{
 const late=await launch();
 await late.wait(2000);assert.equal(late.log.sounds,0);
 await late.touch();assert.equal(late.log.sounds,1);assert.equal(late.log.leaving,false);
 const none=await launch();
 await none.wait(6000);assert.deepEqual(none.log,{sounds:0,opened:1,closed:1,leaving:true});
});

test('where sound is allowed, or switched off, one touch skips as before',async()=>{
 const allowed=await launch({locked:false});
 await allowed.wait(400);await allowed.touch();await allowed.wait(6000);
 assert.deepEqual(allowed.log,{sounds:0,opened:1,closed:1,leaving:true});
 const heard=await launch({locked:false});
 await heard.wait(1100);assert.equal(heard.log.sounds,1,'no touch needed');
 const off=await launch({on:false});
 await off.wait(400);await off.touch();
 assert.deepEqual(off.log,{sounds:0,opened:0,closed:0,leaving:true});
});
