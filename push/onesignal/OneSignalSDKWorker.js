/* Dedicated scope: do not replace the offline PWA worker. */
// Observe incoming messages without intercepting or replacing OneSignal's delivery.
try {
  importScripts('../../src/app/inbox.js?v=1.9.10');
  self.addEventListener('push', event => {
    let item;
    try { item = self.WR.inbox.parsePush(event.data?.json()); } catch { return; }
    if (!item) return;
    event.waitUntil(self.WR.inbox.record(item).then(async added => {
      if (!added) return;
      const appRoot = new URL('../../', self.registration.scope);
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        const url = new URL(client.url);
        if (url.origin === appRoot.origin && url.pathname.startsWith(appRoot.pathname)) {
          client.postMessage({ type: 'dabburha-inbox-updated' });
        }
      }
    }).catch(() => { /* Storage failure must not interrupt SDK delivery. */ }));
  });
} catch { /* Always load OneSignal, even if the optional inbox cannot load. */ }
importScripts('https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js');
