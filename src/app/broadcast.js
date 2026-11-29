/* Optional broadcast notifications. Only public App ID; never ledger data or REST keys. */
(function (WR) {
  'use strict';
  const APP_ID = 'eaa9b926-623c-4664-b65d-29e501005cf7'; // Public OneSignal App ID.
  const PREF = 'dabburha-push-consent-v1';
  const configured = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(APP_ID);
  let sdk = null, loading = null, busy = false;
  const consent = () => { try { return localStorage.getItem(PREF) === 'yes'; } catch { return false; } };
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
    if (sdk?.User.PushSubscription.optedIn && sdk.User.PushSubscription.id) return 'مشترك في إشعارات دبّرها.';
    return 'غير مشترك. يمكنك تفعيل إشعارات التحديثات والإعلانات العامة.';
  }
  function paint() {
    const label = document.getElementById('broadcastStatus');
    if (label) label.textContent = status();
    const enable = document.getElementById('broadcastEnable');
    if (enable) enable.disabled = busy || !configured || !supported() || (appleMobile && !installed()) || (supported() && Notification.permission === 'denied') || !!(sdk?.User.PushSubscription.optedIn && sdk.User.PushSubscription.id);
    const disable = document.getElementById('broadcastDisable');
    if (disable) disable.disabled = busy || !configured || (!sdk?.User.PushSubscription.optedIn && !consent());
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
  async function toggle(enable) {
    if (busy || !configured || !supported()) return;
    busy = true; paint();
    try {
      const service = await load();
      if (enable) {
        remember(true);
        if (service.Notifications.permission) await service.User.PushSubscription.optIn();
        else await service.Slidedown.promptPush({ force: true });
      } else {
        await service.User.PushSubscription.optOut();
        remember(false);
        WR.toast('تم إيقاف الإشعارات العامة.');
      }
    } catch (error) { WR.toast(error.message, { tone: 'error' }); }
    finally { busy = false; paint(); }
  }
  function bind(root) {
    root.querySelector('#broadcastEnable')?.addEventListener('click', () => toggle(true));
    root.querySelector('#broadcastDisable')?.addEventListener('click', () => toggle(false));
    paint();
  }
  WR.broadcast = { bind };
  if (configured && consent() && supported() && (!appleMobile || installed())) load().then(paint).catch(paint);
})(window.WR = window.WR || {});
