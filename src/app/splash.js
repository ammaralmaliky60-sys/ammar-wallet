/* Cinematic launch. Full credits on the first launch of the day, a faster brand-only version afterwards.
   Optional sound + haptic when the gold dot lands. Tap or Escape skips. */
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
  const feedback=get(FEEDBACK_KEY)==='1';
  let done=false,timer,feedbackTimer;
  const leave=()=>{
    if(done)return;done=true;clearTimeout(timer);clearTimeout(feedbackTimer);
    document.removeEventListener('keydown',onKey);
    if(reduced){splash.remove();return;}
    splash.classList.add('is-leaving');setTimeout(()=>splash.remove(),520);
  };
  function onKey(e){if(e.key==='Escape'||e.key==='Tab'){leave();}}
  // A short two-note chime and a light tap. Browsers may block sound or vibration before any user interaction; then it stays silent.
  function chime(){
    try{navigator.vibrate&&navigator.vibrate(18);}catch{/* unsupported */}
    const AC=self.AudioContext||self.webkitAudioContext;if(!AC)return;
    let ctx;try{ctx=new AC();}catch{return;}
    const play=()=>{
      if(ctx.state!=='running'){ctx.close().catch(()=>{});return;}
      // Soft marimba-like chime: two warm notes a fifth apart, each a sine with a quick mallet overtone, gently filtered.
      const t=ctx.currentTime,out=ctx.createGain(),soft=ctx.createBiquadFilter();
      soft.type='lowpass';soft.frequency.value=2600;out.gain.value=.09;
      soft.connect(out);out.connect(ctx.destination);
      [[659.25,0],[987.77,.13]].forEach(([f,at])=>{
        [[f,1,.9],[f*4,.18,.12]].forEach(([freq,level,decay])=>{
          const o=ctx.createOscillator(),g=ctx.createGain();o.type='sine';o.frequency.value=freq;
          g.gain.setValueAtTime(0,t+at);g.gain.linearRampToValueAtTime(level,t+at+.008);g.gain.exponentialRampToValueAtTime(.0005,t+at+decay);
          o.connect(g);g.connect(soft);o.start(t+at);o.stop(t+at+decay+.05);
        });
      });
      setTimeout(()=>ctx.close().catch(()=>{}),1400);
    };
    ctx.state==='running'?play():ctx.resume().then(play,()=>ctx.close().catch(()=>{}));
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
  splash.addEventListener('click',leave);
  document.addEventListener('keydown',onKey);
  const font=document.fonts?Promise.all([document.fonts.load('800 72px "Noto Sans Arabic Splash"','دبّرها'),document.fonts.load('400 20px "Noto Sans Arabic Splash"','كل دينار إله حساب')]):Promise.resolve();
  Promise.race([font,new Promise(r=>setTimeout(r,120))]).catch(()=>{}).then(()=>{
    if(done)return;
    splash.classList.add('play');
    if(!quick)put(DAY_KEY,today);
    const k=quick?.6:1;
    // The light sweep across the logo (SVG gradient), started in step with the CSS timeline.
    if(!reduced)setTimeout(()=>{try{document.getElementById('fcShineX1')?.beginElement();}catch{/* no SMIL: the beam still runs */}},1650*k);
    if(feedback&&!reduced)feedbackTimer=setTimeout(chime,1550*k);
    timer=setTimeout(leave,reduced?0:quick?2300:4600);
  });
})();
