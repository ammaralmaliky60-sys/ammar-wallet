/* DABBIRHA — Motion Identity Beta 1.0. Presentation only. */
(function (WR) {
  'use strict';
  const KEY = 'dabbirha-motion-beta-v1';
  const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const runs = new Map();
  const LIMIT = 32;
  const CARD = '.card';
  const ROW = '.tx[data-id],.budget-row[data-id],.bar-row[data-id],.list-row[data-id]';
  const NUM = '.hero-amount .num,.balance .num,.kpis .num,.stat-strip .num,.extra-total .num,.budget-summary .num';
  const CONTROL = '.btn,.icon-btn,.nav-item,.tab-add,.fchip,.tx,.list-row,.budget-row,.bar-row,.quick-amounts button,.seg>button,.toast-action';
  let preference = false;
  try { preference = localStorage.getItem(KEY) === '1'; } catch { /* private storage unavailable */ }

  const active = () => preference && !reduced.matches && !document.hidden;
  function stop(el) { runs.get(el)?.(); }
  function cancelAll(root) {
    for (const [el, cancel] of runs) if (!root || root.contains(el) || !el.isConnected) cancel();
  }
  function apply() {
    document.body.toggleAttribute('data-motion-beta', active());
    if (!active()) cancelAll();
    const toggle = document.querySelector('#motionBetaToggle');
    if (toggle) toggle.checked = preference;
    document.dispatchEvent(new CustomEvent('dabbirha-motion-beta-change', { detail: active() }));
  }
  function setEnabled(value) {
    preference = Boolean(value);
    let persisted = true;
    try { localStorage.setItem(KEY, preference ? '1' : '0'); } catch { persisted = false; }
    apply();
    return persisted;
  }
  function safely(fn, fallback) {
    try { return fn(); } catch { cancelAll(); return fallback; }
  }

  // Animate only the visual layer. No promises are awaited, and no business action is intercepted.
  function play(el, from, duration = 250, delay = 0) {
    if (!active() || !el?.isConnected) return false;
    stop(el);
    if (runs.size >= LIMIT) runs.values().next().value();
    let animation, timer, done = false, cssFallback = false;
    const clean = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      runs.delete(el);
      if (animation) { animation.onfinish = null; animation.oncancel = null; animation.cancel(); }
      if (cssFallback) {
        el.classList.remove('beta-play');
        for (const key of ['--beta-transform','--beta-opacity','--beta-duration','--beta-delay']) el.style.removeProperty(key);
      }
    };
    runs.set(el, clean);
    const end = { transform: 'none', opacity: 1 };
    try {
      if (typeof el.animate === 'function') {
        animation = el.animate([from, end], { duration, delay, easing: EASE, fill: 'backwards' });
        animation.onfinish = clean;
        animation.oncancel = clean;
      }
    } catch { animation = undefined; }
    if (!animation) {
      cssFallback = true;
      el.style.setProperty('--beta-transform', from.transform || 'none');
      el.style.setProperty('--beta-opacity', String(from.opacity ?? 1));
      el.style.setProperty('--beta-duration', duration + 'ms');
      el.style.setProperty('--beta-delay', delay + 'ms');
      el.classList.add('beta-play');
    }
    timer = setTimeout(clean, duration + delay + 120);
    return true;
  }
  function rect(el) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom < -48 || r.top > innerHeight + 48 || r.right < 0 || r.left > innerWidth) return null;
    return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
  }
  function cardKey(el) {
    const h = el.querySelector('h2,h3');
    return el.id || el.getAttribute('aria-labelledby') || h?.textContent.trim() ||
      Array.from(el.classList).filter(c => c !== 'card' && c !== 'beta-play').join('.') || 'card';
  }
  function indexed(elements, keyFn) {
    const count = new Map();
    return elements.map(el => {
      const base = keyFn(el), n = count.get(base) || 0;
      count.set(base,n+1);
      return [base + ':' + n,el];
    });
  }
  function groups(root) {
    return {
      cards: indexed(Array.from(root.querySelectorAll(CARD)), cardKey),
      rows: indexed(Array.from(root.querySelectorAll(ROW)), el => el.dataset.action + ':' + el.dataset.id),
      nums: indexed(Array.from(root.querySelectorAll(NUM)), el => {
        const block = el.closest('.balance,.hero-split>span,.kpis>div,.stat-strip>div,.extra-total,.hero-amount');
        const label = block?.querySelector('.balance-label,small:not(.money small),span:not(.money):not(.num):not(.sign)')?.textContent.trim() || '';
        return (el.closest(CARD) ? cardKey(el.closest(CARD)) : 'summary') + ':' + label;
      }),
      shared: indexed(Array.from(root.querySelectorAll('.monthbar')), () => 'monthbar')
    };
  }
  function snapshot(entries, values = false) {
    const out = new Map();
    for (const [key,el] of entries) {
      if (out.size >= 24) break;
      const box = rect(el);
      if (box) out.set(key, values ? el.textContent : box);
    }
    return out;
  }
  function beforeRender(root, previous, next) {
    if (!root || !active()) return null;
    return safely(() => {
      const g = groups(root);
      const frame = { navigation: previous !== next, empty: !root.childElementCount,
        cards: snapshot(g.cards), rows: snapshot(g.rows), nums: snapshot(g.nums,true), shared: snapshot(g.shared) };
      cancelAll(root);
      return frame;
    }, null);
  }
  function flip(el, old, resize = false) {
    const now = rect(el);
    if (!old || !now) return false;
    const dx = old.x-now.x, dy = old.y-now.y;
    const sx = resize ? Math.min(1.45,Math.max(.7,old.w/now.w)) : 1;
    const sy = resize ? Math.min(1.25,Math.max(.8,old.h/now.h)) : 1;
    if (Math.abs(dx) + Math.abs(dy) < 2 && Math.abs(sx-1) + Math.abs(sy-1) < .02) return false;
    if (Math.abs(dx) > innerWidth || Math.abs(dy) > innerHeight) return play(el,{transform:'translateY(8px)',opacity:.8},220);
    return play(el,{transform:'translate(' + dx + 'px,' + dy + 'px) scale(' + sx + ',' + sy + ')',opacity:1},300);
  }
  function afterRender(root, frame) {
    if (!frame || !active()) return;
    safely(() => {
      const g = groups(root), nav = frame.navigation || frame.empty;
      const moving = new Set();
      let order = 0;
      const enter = (el, y = 10) => play(el,{transform:'translateY(' + y + 'px)',opacity:.72},270,Math.min(order++ * 28,84));
      if (nav) {
        const title = root.querySelector('.page-head>div:first-child');
        if (title && rect(title)) enter(title,6);
      }
      // One persistent visual identity across different DOM instances of the month selector.
      for (const [key,el] of g.shared) if (rect(el)) {
        const old = frame.shared.get(key);
        if (old) flip(el,old,true); else if (nav) enter(el,6);
      }
      // FLIP preserves spatial continuity when cards or rows move after a re-render.
      for (const [key,el] of g.cards) {
        if (order >= 12 || !rect(el)) continue;
        const old = frame.cards.get(key);
        if (nav || !old) { if (enter(el)) moving.add(el); }
        else if (flip(el,old,true)) moving.add(el);
      }
      if (!nav) {
        let rows = 0;
        for (const [key,el] of g.rows) {
          if (rows >= 12 || !rect(el) || moving.has(el.closest(CARD))) continue;
          const old = frame.rows.get(key);
          if (old ? flip(el,old) : enter(el,6)) rows++;
        }
        // The real formatted number is already in the DOM; animate its reveal, never fake an intermediate balance.
        let values = 0;
        for (const [key,el] of g.nums) {
          if (values >= 8 || !rect(el) || !frame.nums.has(key) || frame.nums.get(key) === el.textContent) continue;
          if (play(el,{transform:'translateY(5px)',opacity:.55},240)) values++;
        }
      }
    });
  }
  function sheetContent(form, wasOpen) {
    if (wasOpen) safely(() => play(form,{transform:'translateY(8px)',opacity:.75},230));
  }
  function feedback(message, opts = {}) {
    if (!active()) return;
    safely(() => {
      const toast = document.querySelector('#toast');
      if (!toast) return;
      toast.classList.remove('motion-alert');
      if (opts.tone === 'warn' || opts.tone === 'error') {
        play(toast.querySelector('span'),{transform:'translateY(3px)',opacity:.7},200);
        return;
      }
      if (!/^(تم |أُضيف|أُزيل)/.test(message)) return;
      const mark = document.createElement('span');
      mark.className = 'beta-success-mark';
      mark.setAttribute('aria-hidden','true');
      mark.innerHTML = WR.icon('check');
      toast.prepend(mark);
      play(mark,{transform:'scale(.68)',opacity:.35},280);
    });
  }
  document.addEventListener('click', event => {
    if (!active()) return;
    const control = event.target.closest?.(CONTROL);
    if (!control || control.matches(':disabled,[aria-disabled="true"]') || control.closest('[inert]')) return;
    safely(() => {
      const icon = control.querySelector('.ic');
      if (icon) play(icon,{transform:'scale(.84)',opacity:.8},190);
    });
  },{capture:true,passive:true});
  const visibility = () => apply();
  document.addEventListener('visibilitychange', visibility);
  if (reduced.addEventListener) reduced.addEventListener('change',apply);
  else reduced.addListener?.(apply);
  window.addEventListener('storage',event => {
    if (event.key !== KEY && event.key !== null) return;
    if (event.key === KEY) preference = event.newValue === '1';
    else { try { preference = localStorage.getItem(KEY) === '1'; } catch { preference = false; } }
    apply();
  });
  WR.motionBeta = { active, enabled: () => preference, setEnabled, beforeRender, afterRender, sheetContent, feedback };
  apply();
})(window.WR = window.WR || {});
