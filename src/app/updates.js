/* دبّرها — updates.js: finds a newer published version without a browser refresh button
 * (an iPhone home-screen app resumes the old page instead of reloading). Asks the network for
 * version.js, and offers «حدّث الآن», which reloads the page from the network. */
(function (WR) {
  'use strict';
  const URL_ = './src/app/version.js';
  let last = 0, offered = null;
  async function latest() {
    const res = await fetch(URL_ + '?check=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('تعذر الوصول للموقع.');
    const m = (await res.text()).match(/version\s*=\s*'(v\d+\.\d+\.\d+)'/);
    if (!m) throw new Error('تعذر قراءة رقم الإصدار.');
    return m[1];
  }
  async function apply() {
    WR.toast('جارٍ التحديث…', { tone: 'info' });
    try { const reg = await navigator.serviceWorker?.getRegistration(); await reg?.update(); } catch { /* reload anyway */ }
    location.reload();
  }
  /** manual: shows a result even when nothing is new or the check failed. */
  async function check({ manual = false } = {}) {
    if (!manual && (Date.now() - last < 60000 || !navigator.onLine)) return;
    last = Date.now();
    try {
      const version = await latest();
      if (version !== WR.version) {
        if (!manual && offered === version && WR.toastVisible?.()) return;
        offered = version;
        WR.toast(`يتوفر إصدار جديد. ${version} بدل ${WR.version}`, { tone: 'info', action: { label: 'حدّث الآن', run: apply } });
      } else if (manual) WR.toast(`عندك آخر إصدار. ${WR.version}`);
    } catch (e) {
      if (manual) WR.toast(navigator.onLine ? e.message : 'ما في اتصال بالإنترنت. جرّب بعدين.', { tone: 'warn' });
    }
  }
  WR.updates = { check, apply };
  if (location.protocol !== 'file:') {
    addEventListener('load', () => setTimeout(() => check(), 6000));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(() => check(), 800); });
    addEventListener('pageshow', e => { if (e.persisted) check(); });
    setInterval(() => { if (document.visibilityState === 'visible') check(); }, 30 * 60000);
  }
})(window.WR = window.WR || {});
