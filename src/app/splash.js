/* Launch animation. Full credits on the first launch of the day, a short version afterwards.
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
  splash.addEventListener('click',leave);
  document.addEventListener('keydown',onKey);
  const font=document.fonts?Promise.all([document.fonts.load('800 72px "Noto Sans Arabic Splash"','دبّرها'),document.fonts.load('400 20px "Noto Sans Arabic Splash"','كل دينار إله حساب')]):Promise.resolve();
  Promise.race([font,new Promise(r=>setTimeout(r,120))]).catch(()=>{}).then(()=>{
    if(done)return;
    splash.classList.add('play');
    if(!quick)put(DAY_KEY,today);
    if(feedback&&!reduced)feedbackTimer=setTimeout(chime,1050);
    timer=setTimeout(leave,reduced?0:quick?2600:3900);
  });
})();
