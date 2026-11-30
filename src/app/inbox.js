/* Device-only inbox shared by the page and the dedicated push worker. */
(function (root) {
  'use strict';
  const WR = root.WR = root.WR || {};
  const DB = 'dabburha-notification-inbox-v1', STORE = 'messages';
  function open() {
    return new Promise((resolve, reject) => {
      if (!root.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
      const request = root.indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function transaction(mode, operation) {
    const db = await open();
    return new Promise((resolve, reject) => {
      let value, tx;
      try {
        tx = db.transaction(STORE, mode);
        tx.oncomplete = () => { db.close(); resolve(value); };
        tx.onabort = () => { db.close(); reject(tx.error || new Error('Inbox transaction aborted')); };
        operation(tx.objectStore(STORE), next => { value = next; });
      } catch (error) { if (tx) tx.abort(); db.close(); reject(error); }
    });
  }
  function normalize(item) {
    if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 200) return null;
    const title = typeof item.title === 'string' ? item.title.slice(0, 200) : '';
    const body = typeof item.body === 'string' ? item.body.slice(0, 4000) : '';
    if (!title && !body) return null;
    return { id: item.id, title: title || 'دبّرها', body, kind: item.kind === 'test' ? 'test' : 'push',
      receivedAt: Number.isFinite(item.receivedAt) ? item.receivedAt : Date.now(), read: false };
  }
  function parsePush(payload) {
    if (!payload || typeof payload.alert !== 'string') return null;
    let custom = payload.custom;
    if (typeof custom === 'string') { try { custom = JSON.parse(custom); } catch { return null; } }
    if (typeof custom?.i !== 'string' || !custom.i) return null;
    return normalize({ id: 'push:' + custom.i, title: payload.title, body: payload.alert, kind: 'push' });
  }
  async function record(item) {
    const message = normalize(item);
    if (!message) return false;
    return transaction('readwrite', (store, done) => {
      const request = store.get(message.id);
      request.onsuccess = () => {
        if (request.result) { done(false); return; }
        store.add(message); done(true);
      };
    });
  }
  async function list() {
    const messages = await transaction('readonly', (store, done) => {
      const request = store.getAll();
      request.onsuccess = () => done(request.result);
    });
    return messages.sort((a, b) => b.receivedAt - a.receivedAt);
  }
  function mark(ids) {
    if (!ids.length) return Promise.resolve();
    return transaction('readwrite', store => {
      for (const id of ids) {
        const request = store.get(id);
        request.onsuccess = () => { if (request.result && !request.result.read) store.put({ ...request.result, read: true }); };
      }
    });
  }
  WR.inbox = { parsePush, record, list, mark };
})(self);
