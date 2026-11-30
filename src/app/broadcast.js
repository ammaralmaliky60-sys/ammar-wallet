/* Broadcast notifications. Only public App ID; never ledger data or REST keys. */
(function (WR) {
  'use strict';
  const APP_ID = 'eaa9b926-623c-4664-b65d-29e501005cf7'; // Public OneSignal App ID.
  const PREF = 'dabburha-push-consent-v1';
  const configured = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(APP_ID);
  let sdk = null, loading = null, busy = false, failure = false, subscriptionTimer = null;
  const subscribed = () => Notification.permission === 'granted' && !!(sdk?.User.PushSubscription.optedIn && sdk.User.PushSubscription.id);
  const preference = () => { try { return localStorage.getItem(PREF); } catch { return null; } };
  const consent = () => preference() === 'yes';
  const remember = value => { try { localStorage.setItem(PREF, value ? 'yes' : 'no'); } catch { /* session only */ } };
  const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const supported = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  function status() {
    if (!configured) return 'بانتظار تفعيل خدمة الإشعارات من إدارة التطبيق.';
    if (appleMobile && !installed()) return 'على آيفون وآيباد: أضف دبّرها إلى الشاشة الرئيسية ثم افتحه من الأيقونة.';
    if (!supported()) return 'هذا المتصفح لا يدعم إشعارات الهاتف.';
    if (Notification.permission === 'denied') return 'الإذن محظور. فعّله من إعدادات المتصفح أو الجهاز.';
    if (busy) return 'جارٍ الاتصال بخدمة الإشعارات…';
    if (subscribed()) return 'مشترك في إشعارات دبّرها.';
    if (failure) return 'تعذر تأكيد الاشتراك. يمكنك المحاولة مجدداً؛ استخدام التطبيق غير مشروط بالإشعارات.';
    return 'غير مشترك. يمكنك تفعيل إشعارات التحديثات والإعلانات العامة.';
  }
  function paint() {
    const label = document.getElementById('broadcastStatus');
    if (label) label.textContent = status();
    const enable = document.getElementById('broadcastEnable');
    if (enable) enable.disabled = busy || !configured || !supported() || (appleMobile && !installed()) || (supported() && Notification.permission === 'denied') || !!(sdk?.User.PushSubscription.optedIn && sdk.User.PushSubscription.id);
    const disable = document.getElementById('broadcastDisable');
    if (disable) disable.disabled = busy || !configured || (!sdk?.User.PushSubscription.optedIn && !consent());
    if (supported() && subscribed()) { clearTimeout(subscriptionTimer); failure = false; }
    WR.scheduled?.sync();
  }
  function load() {
    if (sdk) return Promise.resolve(sdk);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      const base = new URL('./', location.href);
      let finished = false;
      const script = document.createElement('script');
      const fail = () => {
        if (finished) return;
        finished = true; clearTimeout(timeout); script.remove();
        reject(new Error('تعذر الاتصال بخدمة الإشعارات. حاول لاحقاً.'));
      };
      const timeout = setTimeout(fail, 15000);
      window.OneSignalDeferred.push(async OneSignal => {
        if (finished) return;
        try {
          await OneSignal.init({
            appId: APP_ID,
            serviceWorkerPath: base.pathname.slice(1) + 'push/onesignal/OneSignalSDKWorker.js',
            serviceWorkerParam: { scope: base.pathname + 'push/onesignal/' },
            notifyButton: { enable: false },
            welcomeNotification: { disable: true },
            autoResubscribe: false,
            promptOptions: { slidedown: { prompts: [{ type: 'push', autoPrompt: false, text: {
              actionMessage: 'استقبل تحديثات دبّرها وإعلاناته العامة على هاتفك.',
              acceptButton: 'تفعيل', cancelButton: 'لاحقاً'
            } }] } }
          });
          if (finished) return;
          sdk = OneSignal;
          sdk.User.PushSubscription.addEventListener('change', paint);
          sdk.Notifications.addEventListener('permissionChange', paint);
          finished = true; clearTimeout(timeout); resolve(sdk);
        } catch { fail(); }
      });
      script.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
      script.async = true; script.onerror = fail; document.head.appendChild(script);
    }).catch(error => { loading = null; throw error; });
    return loading;
  }
  function withTimeout(promise) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('تعذر الاتصال بخدمة الإشعارات. حاول لاحقاً.')), 30000); })]).finally(() => clearTimeout(timer));
  }
  async function toggle(enable) {
    if (busy || !configured || !supported() || (appleMobile && !installed())) return;
    busy = true; failure = false; paint();
    try {
      const service = await load();
      if (enable) {
        failure = false;
        if (!service.Notifications.permission) await withTimeout(service.Notifications.requestPermission());
        if (Notification.permission === 'granted') {
          await withTimeout(service.User.PushSubscription.optIn());
          remember(true);
          clearTimeout(subscriptionTimer);
          if (!subscribed()) subscriptionTimer = setTimeout(() => { if (!subscribed()) { failure = true; paint(); } }, 15000);
        } else { remember(false); }
      } else {
        clearTimeout(subscriptionTimer);
        // Cancel the server schedule if possible, but never block revoking push permission.
        try { await WR.scheduled?.disable(); } catch { WR.toast('لم يتأكد إلغاء جدول الخادم؛ راجع إعدادات الجدولة.', { tone: 'error' }); }
        await withTimeout(service.User.PushSubscription.optOut());
        remember(false);
        WR.toast('تم إيقاف الإشعارات العامة.');
      }
    } catch (error) { failure = true; WR.toast(error.message, { tone: 'error' }); }
    finally { busy = false; paint(); }
  }
  function bind(root) {
    root.querySelector('#broadcastEnable')?.addEventListener('click', () => toggle(true));
    root.querySelector('#broadcastDisable')?.addEventListener('click', () => toggle(false));
    root.querySelector('#broadcastTest')?.addEventListener('click', testNotification);
    paint();
    restoreSubscription();
  }
  async function testNotification() {
    const result = document.getElementById('broadcastDiagnostic');
    if (!result) return;
    if (!supported()) { result.textContent = 'هذا المتصفح لا يدعم إشعارات الويب.'; return; }
    const lines = ['إذن الإشعارات: ' + Notification.permission];
    try {
      if (!sdk && navigator.onLine !== false && (!appleMobile || installed())) {
        try { await load(); } catch { lines.push('تعذر الاتصال بـ OneSignal؛ قد يظل الاختبار المحلي متاحًا.'); }
      }
      const sub = sdk?.User.PushSubscription;
      lines.push('اشتراك OneSignal: ' + (sub?.optedIn && sub.id ? 'مفعّل' : 'غير مؤكد'));
      if (sub?.id) lines.push('معرّف الاشتراك (للبحث عنه في لوحة OneSignal): ' + sub.id);
      const base = new URL('./', location.href);
      const pushUrl = new URL('push/onesignal/', base);
      const registrations = navigator.serviceWorker.getRegistrations ? await navigator.serviceWorker.getRegistrations() : null;
      const registration = registrations ? registrations.find(worker => worker.scope === pushUrl.href) : await navigator.serviceWorker.getRegistration(pushUrl.href);
      const expectedScope = pushUrl.href;
      const expectedScript = new URL('push/onesignal/OneSignalSDKWorker.js', base).href;
      const workerOK = registration?.scope === expectedScope && !!registration.active?.scriptURL && new URL(registration.active.scriptURL).pathname === new URL(expectedScript).pathname;
      lines.push('عامل OneSignal: ' + (workerOK ? 'مسجّل ونشط' : registration?.scope === expectedScope ? 'موجود لكن العامل النشط غير مطابق أو لم ينشط' : 'لم يُعثر على تسجيل مطابق للنطاق المتوقع'));
      if (Notification.permission === 'granted') {
        const appWorker = await navigator.serviceWorker.getRegistration(base.href);
        if (!appWorker?.active) throw new Error('عامل التطبيق غير نشط؛ أعد فتح التطبيق ثم حاول مجددًا.');
        const title = 'اختبار إشعارات دبّرها', body = 'هذا إشعار محلي، ولا يؤكد وصول Web Push.';
        const id = 'test:' + Date.now() + ':' + Math.random().toString(36).slice(2);
        await appWorker.showNotification(title, { body, tag: id, silent: false, icon: new URL('icon-192.png', base).href });
        lines.push('قُبل طلب عرض الإشعار المحلي من النظام؛ تحقق من ظهوره على الهاتف. اختبر Web Push من لوحة OneSignal.');
        if (WR.inbox) {
          try { await WR.inbox.record({ id, title, body, kind: 'test' }); WR.notifications?.reload(); lines.push('حُفظ الاختبار المحلي في سجل الجرس.'); }
          catch { lines.push('تعذر حفظ الاختبار المحلي في سجل الجرس.'); }
        }
      } else lines.push('لم يُرسل إشعار محلي لأن الإذن غير ممنوح.');
    } catch (error) { lines.push('تعذر إكمال الفحص: ' + error.message); }
    result.textContent = lines.join('\n');
  }
  // Only restore an existing permission silently; never ask for permission
  // or require a subscription to enter the app.
  function restoreSubscription() {
    if (sdk || loading || busy || !configured || !supported() ||
        (appleMobile && !installed()) || navigator.onLine === false ||
        Notification.permission !== 'granted' || preference() === 'no') return;
    busy = true; failure = false; paint();
    load().catch(() => { failure = true; }).finally(() => { busy = false; paint(); });
  }
  WR.broadcast = { bind, subscriptionId: () => supported() && subscribed() ? sdk.User.PushSubscription.id : null };
  window.addEventListener('online', () => { failure = false; restoreSubscription(); paint(); });
  window.addEventListener('offline', paint);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { restoreSubscription(); paint(); } });
  setTimeout(restoreSubscription, 0);
})(window.WR = window.WR || {});
