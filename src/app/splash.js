/* Adopted launch animation: compressed choreography, with final credit held briefly. Tap or Escape skips. */
(function(){
  'use strict';
  const splash=document.getElementById('splash');
  if(!splash)return;
  const version=splash.querySelector('.fc-version');
  if(version && self.WR && self.WR.version)version.textContent=self.WR.version;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  let done=false,timer;
  const leave=()=>{if(done)return;done=true;clearTimeout(timer);document.removeEventListener('keydown',onKey);if(reduced){splash.remove();return;}splash.classList.add('is-leaving');setTimeout(()=>splash.remove(),250)};
  function onKey(e){if(e.key==='Escape'||e.key==='Tab'){leave();}}
  splash.addEventListener('click',leave);
  document.addEventListener('keydown',onKey);
  const font=document.fonts?Promise.all([document.fonts.load('800 72px "Noto Sans Arabic Splash"','دبّرها'),document.fonts.load('400 20px "Noto Sans Arabic Splash"','كل دينار إله حساب')]):Promise.resolve();
  Promise.race([font,new Promise(r=>setTimeout(r,200))]).catch(()=>{}).then(()=>{if(done)return;splash.classList.add('play');timer=setTimeout(leave,reduced?0:3500)});
})();
