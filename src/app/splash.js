/* Cinematic launch. Full credits on the first launch of the day, a faster brand-only version afterwards.
   Optional sound + haptic when the gold dot lands. Tap or Escape skips; where sound stays locked until a touch
   (iPhone), the first tap turns it on and the next one skips. */
(function(){
  'use strict';
  const splash=document.getElementById('splash');
  if(!splash)return;
  const DAY_KEY='dabburha-splash-day-v1', FEEDBACK_KEY='dabburha-splash-feedback-v1';
  const get=k=>{try{return localStorage.getItem(k);}catch{return null;}};
  const put=(k,v)=>{try{localStorage.setItem(k,v);}catch{/* session only */}};
  const version=splash.querySelector('.fc-version');
  if(version && self.WR && self.WR.version)version.textContent=self.WR.version;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const d=new Date(), today=d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate();
  const quick=get(DAY_KEY)===today;
  if(quick)splash.classList.add('quick');
  const feedback=get(FEEDBACK_KEY)==='1'&&!reduced;
  let done=false,timer,feedbackTimer;
  // The sound is opened early: an iPhone lets a page start one only from inside a touch, and that touch can come before the dot lands.
  const AC=self.AudioContext||self.webkitAudioContext;
  let audio=null,cued=false,tapped=false;
  if(feedback&&AC){try{audio=new AC();}catch{/* no sound on this device */}}
  const silence=()=>{if(audio){audio.close().catch(()=>{});audio=null;}};
  const leave=()=>{
    if(done)return;done=true;clearTimeout(timer);clearTimeout(feedbackTimer);
    document.removeEventListener('keydown',onKey);
    if(reduced){splash.remove();return;}
    splash.classList.add('is-leaving');setTimeout(()=>splash.remove(),520);
  };
  const skip=()=>{silence();leave();};
  function onKey(e){if(e.key==='Escape'||e.key==='Tab'){skip();}}
  // «Whoosh + pop»: filtered air rising for half a second, then a soft round pop as the gold dot lands. Plays once.
  function chime(){
    const ctx=audio;if(!ctx||ctx.state!=='running')return;
    audio=null;
    const t=ctx.currentTime,out=ctx.createGain(),soft=ctx.createBiquadFilter();
    soft.type='lowpass';soft.frequency.value=7000;out.gain.value=.16;soft.connect(out);out.connect(ctx.destination);
    const len=Math.floor(ctx.sampleRate*.75),buf=ctx.createBuffer(1,len,ctx.sampleRate),data=buf.getChannelData(0);
    for(let i=0;i<len;i++)data[i]=Math.random()*2-1;
    const air=ctx.createBufferSource(),sweep=ctx.createBiquadFilter(),ag=ctx.createGain();
    air.buffer=buf;sweep.type='lowpass';sweep.Q.value=1.2;
    sweep.frequency.setValueAtTime(600,t);sweep.frequency.exponentialRampToValueAtTime(5000,t+.7);
    ag.gain.setValueAtTime(0,t);ag.gain.linearRampToValueAtTime(.55,t+.45);ag.gain.exponentialRampToValueAtTime(.0004,t+.7);
    air.connect(sweep);sweep.connect(ag);ag.connect(soft);air.start(t);air.stop(t+.75);
    [[1,.8],[2,.2]].forEach(([m,level])=>{
      const o=ctx.createOscillator(),g=ctx.createGain(),at=t+.55;o.type='sine';
      o.frequency.setValueAtTime(660*m,at);o.frequency.exponentialRampToValueAtTime(462*m,at+.45);
      g.gain.setValueAtTime(0,at);g.gain.linearRampToValueAtTime(level,at+.004);g.gain.exponentialRampToValueAtTime(.0004,at+.45);
      o.connect(g);g.connect(soft);o.start(at);o.stop(at+.5);
    });
    setTimeout(()=>ctx.close().catch(()=>{}),1600);
  }
  // The dot is about to land: sound and a light tap. While the browser keeps the sound locked, resume() just waits for onTap.
  function cue(){
    cued=true;
    try{navigator.vibrate&&navigator.vibrate(18);}catch{/* unsupported */}
    if(audio&&audio.state!=='running')audio.resume().then(chime,()=>{});else chime();
  }
  // Sound still locked: this touch unlocks it and the launch goes on — in time with the dot, or at once if it already landed.
  function onTap(){
    if(!audio||tapped||audio.state==='running'){skip();return;}
    tapped=true;
    audio.resume().then(()=>{if(cued)chime();},()=>{});
  }
  // Gold particles that gather into the logo, then a few that drift softly around it.
  function particles(){
    const box=splash.querySelector('.fc-particles');if(!box||reduced)return;
    const k=quick?.6:1;let html='';
    for(let i=0;i<26;i++){
      const a=Math.random()*Math.PI*2,r=110+Math.random()*170,s=2+Math.random()*3.5;
      html+=`<i style="--x:${(Math.cos(a)*r).toFixed(1)}px;--y:${(Math.sin(a)*r).toFixed(1)}px;--s:${s.toFixed(1)}px;--d:${(Math.random()*.35*k).toFixed(2)}s"></i>`;
    }
    for(let i=0;i<10;i++){
      const a=Math.random()*Math.PI*2,r=70+Math.random()*120;
      html+=`<i class="ambient" style="--x:${(Math.cos(a)*r).toFixed(1)}px;--y:${(Math.sin(a)*r).toFixed(1)}px;--s:${(1.5+Math.random()*2).toFixed(1)}px;--d:${(1.4*k+Math.random()*2).toFixed(2)}s;--t:${(4+Math.random()*3).toFixed(1)}s"></i>`;
    }
    box.innerHTML=html;
  }
  particles();
  splash.addEventListener('click',onTap);
  document.addEventListener('keydown',onKey);
  const font=document.fonts?Promise.all([document.fonts.load('800 72px "Noto Sans Arabic Splash"','دبّرها'),document.fonts.load('400 20px "Noto Sans Arabic Splash"','كل دينار إله حساب')]):Promise.resolve();
  Promise.race([font,new Promise(r=>setTimeout(r,120))]).catch(()=>{}).then(()=>{
    if(done)return;
    splash.classList.add('play');
    if(!quick)put(DAY_KEY,today);
    const k=quick?.6:1;
    // The light sweep across the logo (SVG gradient), started in step with the CSS timeline.
    if(!reduced)setTimeout(()=>{try{document.getElementById('fcShineX1')?.beginElement();}catch{/* no SMIL: the beam still runs */}},1650*k);
    // The whoosh starts early so its pop lands with the gold dot.
    if(feedback)feedbackTimer=setTimeout(cue,Math.max(0,1550*k-550));
    timer=setTimeout(()=>{if(!tapped)silence();leave();},reduced?0:quick?2300:4600);
  });
})();
