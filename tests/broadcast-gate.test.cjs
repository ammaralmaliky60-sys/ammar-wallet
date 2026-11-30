'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../src/app/broadcast.js'), 'utf8');

function element() {
  return { hidden: false, disabled: false, textContent: '', events: {},
    addEventListener(name, fn) { this.events[name] = fn; },
    click() { if (!this.disabled) this.events.click?.(); }, focus() {} };
}
async function launch(options = {}) {
  const nodes = Object.fromEntries(['gateStatus', 'gateEnable', 'gateException', 'gateRecords', 'gateData', 'gateDataText', 'gateExport', 'gateBack', 'gatePrompt', 'broadcastTest', 'broadcastDiagnostic'].map(id => [id, element()]));
  const gate = { ...element(), open: false, setAttribute() {}, querySelector(s) { return nodes[s.slice(1)]; }, showModal() { this.open = true; }, close() { this.open = false; } };
  let prompts = 0, init, download, loads = 0, localNotifications = 0, listeners = {}, networkListeners = {};
  const inboxRecords = [];
  const permission = { permission: options.permission || 'default' };
  const subscription = { optedIn: !!options.subscribed, id: options.subscribed ? 'subscription-id' : null,
    addEventListener(_, fn) { listeners.subscription = fn; },
    async optIn() { if (options.hang) return new Promise(() => {}); if (options.complete !== false) { this.optedIn = true; this.id = 'subscription-id'; listeners.subscription?.(); } },
    async optOut() { this.optedIn = false; this.id = null; listeners.subscription?.(); } };
  const service = { User: { PushSubscription: subscription },
    Notifications: { get permission() { return permission.permission === 'granted'; }, addEventListener(_, fn) { listeners.permission = fn; },
      async requestPermission() { prompts++; permission.permission = options.answer || 'granted'; listeners.permission?.(); } },
    async init(value) { if (options.initFails) throw Error('failed'); init = value; } };
  const base = 'https://ammaralmaliky60-sys.github.io/ammar-wallet/';
  const navigator = { userAgent: options.ios ? 'iPhone' : 'Android', platform: '', maxTouchPoints: 0, serviceWorker: { async getRegistration(url) { return url.endsWith('/push/onesignal/') ? { scope: url, active: { scriptURL: url + 'OneSignalSDKWorker.js' } } : { scope: base, active: {}, async showNotification() { localNotifications++; } }; } }, onLine: options.offline !== true };
  const window = { isSecureContext: true, Notification: permission, PushManager: function () {},
    addEventListener(name, fn) { networkListeners[name] = fn; },
    WR: { app: { state: { balance: 123 } }, store: { backupText: () => '{"balance":123}', legacyRaw: () => null }, toast() {}, download(name, text) { download = { name, text }; } } };
  if (options.inbox) window.WR.inbox = { async record(item) { inboxRecords.push(item); return true; } };
  if (options.unsupported) delete window.PushManager;
  const document = { addEventListener() {}, getElementById: id => nodes[id] || null, body: { appendChild() {} }, head: { appendChild(script) {
    loads++; if (options.scriptFails || (options.failOnce && loads === 1)) script.onerror(); else queueMicrotask(() => window.OneSignalDeferred.at(-1)(service));
  } }, createElement(tag) { return tag === 'dialog' ? gate : { remove() {} }; } };
  const context = { window, document, navigator, Notification: permission, matchMedia: () => ({ matches: !!options.installed }),
    localStorage: { getItem() { return null; }, setItem() {} }, location: { href: 'https://ammaralmaliky60-sys.github.io/ammar-wallet/#reports' }, URL, setTimeout: options.fastTimers ? (fn, ms) => setTimeout(fn, ms > 1000 ? 25 : ms) : setTimeout, clearTimeout, queueMicrotask };
  vm.runInNewContext(source, context);
  await new Promise(resolve => setTimeout(resolve, 10));
  window.WR.broadcast.bind({ querySelector(s) { return nodes[s.slice(1)] || null; } });
  return { nodes, gate, subscription, permission, listeners, navigator, networkListeners, inboxRecords, get init() { return init; }, get prompts() { return prompts; }, get download() { return download; }, get localNotifications() { return localNotifications; } };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 10));

test('diagnostic shows subscription and worker and distinguishes a local notification from push', async () => {
  const x = await launch({ subscribed: true, permission: 'granted' });
  x.nodes.broadcastTest.click(); await settle();
  assert.equal(x.localNotifications, 1);
  assert.match(x.nodes.broadcastDiagnostic.textContent, /subscription-id/);
  assert.match(x.nodes.broadcastDiagnostic.textContent, /مسجّل ونشط/);
  assert.match(x.nodes.broadcastDiagnostic.textContent, /محلي/);
});

test('diagnostic does not request permission or display a notification when denied', async () => {
  const x = await launch({ permission: 'denied' });
  x.nodes.broadcastTest.click(); await settle();
  assert.equal(x.prompts, 0); assert.equal(x.localNotifications, 0);
  assert.match(x.nodes.broadcastDiagnostic.textContent, /لم يُرسل إشعار محلي/);
});

test('unsubscribed users see the gate, and only a confirmed subscription closes it', async () => {
  const x = await launch({ complete: false });
  assert.equal(x.gate.open, true); assert.equal(x.nodes.gateException.hidden, true); assert.equal(x.prompts, 0);
  assert.equal(x.init.serviceWorkerPath, 'ammar-wallet/push/onesignal/OneSignalSDKWorker.js');
  assert.equal(x.init.serviceWorkerParam.scope, '/ammar-wallet/push/onesignal/'); assert.equal(x.init.autoResubscribe, false);
  x.nodes.gateEnable.click(); await settle(); assert.equal(x.prompts, 1); assert.equal(x.gate.open, true);
  x.subscription.optedIn = true; x.subscription.id = 'subscription-id'; x.listeners.subscription();
  assert.equal(x.gate.open, false);
});

test('an existing subscription is checked at startup and revocation reopens the gate', async () => {
  const x = await launch({ subscribed: true, permission: 'granted' });
  assert.equal(x.gate.open, false); assert.equal(x.prompts, 0);
  x.permission.permission = 'denied'; x.listeners.permission();
  assert.equal(x.gate.open, true); assert.equal(x.nodes.gateException.hidden, false); assert.match(x.nodes.gateStatus.textContent, /إعدادات/);
});

test('denied permission explains recovery and offers exceptional access', async () => {
  const x = await launch({ answer: 'denied' }); x.nodes.gateEnable.click(); await settle();
  assert.equal(x.gate.open, true); assert.match(x.nodes.gateStatus.textContent, /محظور/); assert.equal(x.nodes.gateException.hidden, false);
  x.nodes.gateException.click(); assert.equal(x.gate.open, false);
});

test('offline, unsupported, and failed SDK loading offer exceptional access', async () => {
  for (const options of [{ offline: true }, { unsupported: true }, { scriptFails: true }, { initFails: true }]) {
    const x = await launch(options); assert.equal(x.gate.open, true); assert.equal(x.nodes.gateException.hidden, false);
    x.nodes.gateException.click(); assert.equal(x.gate.open, false);
  }
});

test('iPhone outside the installed app shows home-screen instructions', async () => {
  const x = await launch({ ios: true }); assert.match(x.nodes.gateStatus.textContent, /الشاشة الرئيسية/);
  assert.equal(x.nodes.gateException.hidden, false); assert.equal(x.prompts, 0);
});

test('financial records can be viewed and exported while the normal gate is active', async () => {
  const x = await launch(); x.nodes.gateRecords.click();
  assert.equal(x.gate.open, true); assert.equal(x.nodes.gateData.hidden, false); assert.equal(x.nodes.gateDataText.textContent, '{"balance":123}');
  x.nodes.gateExport.click(); assert.equal(x.download.text, '{"balance":123}');
});


test('failed SDK load can be retried without prompting automatically', async () => {
  const x = await launch({ failOnce: true });
  assert.equal(x.nodes.gateException.hidden, false);
  x.nodes.gateEnable.click(); await settle();
  assert.equal(x.nodes.gateException.hidden, true); assert.equal(x.prompts, 0);
  x.nodes.gateEnable.click(); await settle(); assert.equal(x.gate.open, false);
});

test('a stalled subscription or missing subscription ID eventually offers exceptional access', async () => {
  for (const options of [{ hang: true, fastTimers: true }, { complete: false, fastTimers: true }]) {
    const x = await launch(options); x.nodes.gateEnable.click();
    await new Promise(resolve => setTimeout(resolve, 45));
    assert.equal(x.gate.open, true); assert.equal(x.nodes.gateException.hidden, false);
    x.nodes.gateException.click(); assert.equal(x.gate.open, false);
  }
});


test('successful local display request is recorded separately in the inbox', async () => {
  const x = await launch({ subscribed: true, permission: 'granted', inbox: true });
  x.nodes.broadcastTest.click(); await settle();
  assert.equal(x.localNotifications, 1);
  assert.equal(x.inboxRecords.length, 1);
  assert.equal(x.inboxRecords[0].kind, 'test');
  assert.match(x.nodes.broadcastDiagnostic.textContent, /حُفظ الاختبار المحلي/);
});
