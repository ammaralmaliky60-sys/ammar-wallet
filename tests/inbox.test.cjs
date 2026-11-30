'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

function fakeIndexedDB() {
  const rows = new Map();
  const db = {
    createObjectStore() {}, close() {},
    transaction() {
      let pending = 0;
      const tx = { objectStore() { return store; } };
      const schedule = fn => {
        pending++;
        const request = {};
        queueMicrotask(() => {
          request.result = fn();
          request.onsuccess?.();
          if (!--pending) queueMicrotask(() => { if (!pending) tx.oncomplete?.(); });
        });
        return request;
      };
      const store = {
        get: id => schedule(() => rows.has(id) ? structuredClone(rows.get(id)) : undefined),
        getAll: () => schedule(() => [...rows.values()].map(x => structuredClone(x))),
        add: row => schedule(() => rows.set(row.id, structuredClone(row))),
        put: row => schedule(() => rows.set(row.id, structuredClone(row)))
      };
      return tx;
    }
  };
  return { open() { const request = { result: db }; queueMicrotask(() => request.onsuccess?.()); return request; } };
}
function loadInbox(indexedDB = fakeIndexedDB()) {
  const self = { indexedDB };
  vm.runInNewContext(source('src/app/inbox.js'), { self });
  return self.WR.inbox;
}
test('push payload is normalized without saving arbitrary metadata or endpoints', () => {
  const inbox = loadInbox();
  const item = inbox.parsePush({ title: 'Update', alert: 'Message', custom: { i: 'message-id', a: { extra: 'not stored' }, u: 'https://example.org' } });
  assert.equal(item.id, 'push:message-id');
  assert.equal(item.title, 'Update');
  assert.equal(item.body, 'Message');
  assert.equal(item.kind, 'push');
  assert.equal(item.read, false);
  assert.equal(item.extra, undefined);
  assert.equal(item.url, undefined);
  assert.equal(inbox.parsePush({ alert: 'invalid' }), null);
  assert.equal(inbox.parsePush({ alert: 'invalid', custom: '{' }), null);
  assert.equal(inbox.parsePush({ alert: 'valid', custom: '{"i":"another"}' }).id, 'push:another');
});
test('persist, reopen, sort and mark read; duplicate delivery does not reset read state', async () => {
  const db = fakeIndexedDB(), first = loadInbox(db);
  const message = { id: 'push:1', title: 'First', body: 'Hello', receivedAt: 1 };
  assert.equal(await first.record(message), true);
  assert.equal(await first.record({ id: 'test:1', title: 'Local test', kind: 'test', receivedAt: 2 }), true);
  const second = loadInbox(db);
  assert.equal((await second.list())[0].kind, 'test');
  await second.mark(['push:1']);
  assert.equal(await first.record(message), false);
  const rows = await second.list();
  assert.equal(rows.length, 2);
  assert.equal(rows[1].read, true);
});
test('worker records background push and informs app clients while leaving SDK responsible for display', async () => {
  const inbox = loadInbox(), handlers = {}, imports = [], messages = [];
  const self = { WR: { inbox }, registration: { scope: 'https://example.org/ammar-wallet/push/onesignal/' },
    addEventListener: (name, fn) => { handlers[name] = fn; },
    clients: { matchAll: async () => [
      { url: 'https://example.org/ammar-wallet/', postMessage: value => messages.push(value.type) },
      { url: 'https://example.org/other/', postMessage: () => assert.fail('unrelated client') }
    ] } };
  vm.runInNewContext(source('push/onesignal/OneSignalSDKWorker.js'), { self, URL, importScripts: url => imports.push(url) });
  assert.match(imports.at(-1), /OneSignalSDK.sw.js/);
  let pending;
  handlers.push({ data: { json: () => ({ title: 'Update', alert: 'Body', custom: { i: 'abc' } }) }, waitUntil: promise => { pending = promise; } });
  await pending;
  assert.equal((await inbox.list())[0].id, 'push:abc');
  assert.deepEqual(messages, ['dabburha-inbox-updated']);
});
