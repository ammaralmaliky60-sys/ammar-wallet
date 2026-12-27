'use strict';
// «عدة حركات»: several entries saved together, for one day or more.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const F = require('../src/core/format.js'), L = require('../src/core/ledger.js'), M = require('../src/core/migrate.js');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const today = '2026-11-20';
const opts = { today };

function book() {
  let s = L.createState({ monthStartDay: 1 });
  s = L.saveAccount(s, { id: 'cash', opening: 50000 });
  return L.addTransaction(s, { type: 'income', date: '2026-11-01', amount: 100000, accountId: 'card' }, opts).state;
}
const spent = (date, amount, note = '') => ({ type: 'expense', date, amount, accountId: 'cash', categoryId: 'groceries', note });

test('several entries are stored together, in the order they were typed', () => {
  const s = book(), before = JSON.stringify(s);
  const { state, transactions } = L.addTransactions(s, [spent('2026-11-05', 3000, ' خبز '), spent('2026-11-05', 7000),
    { type: 'income', date: '2026-11-06', amount: 20000, accountId: 'cash' }], opts);
  assert.equal(state.transactions.length, s.transactions.length + 3);
  assert.deepEqual(transactions.map(t => [t.date, t.amount, t.note]), [['2026-11-05', 3000, 'خبز'], ['2026-11-05', 7000, ''], ['2026-11-06', 20000, '']]);
  assert.equal(new Set(state.transactions.map(t => t.id)).size, state.transactions.length);
  assert.equal(L.balances(state).accounts.cash, 50000 - 10000 + 20000);
  assert.equal(JSON.stringify(s), before, 'the state passed in is untouched, so one undo brings it back');
});

test('one wrong entry stores none, and says which one it is', () => {
  const s = book(), before = JSON.stringify(s);
  const at = index => error => error.index === index;
  assert.throws(() => L.addTransactions(s, [spent('2026-11-05', 3000), spent('2026-11-21', 100)], opts), at(1));
  assert.throws(() => L.addTransactions(s, [spent('2026-11-05', 3000), spent('2026-02-30', 100)], opts), at(1));
  assert.throws(() => L.addTransactions(s, [spent('2026-11-05', 0)], opts), /حركة غير صالحة/);
  assert.throws(() => L.addTransactions(s, [], opts), /القائمة فارغة/);
  assert.equal(JSON.stringify(s), before);
});

test('a closed month refuses old entries, the same as a single entry', () => {
  let s = L.addTransaction(book(), spent('2026-10-10', 1000), opts).state;
  s = L.closeMonth(L.rollMonths(s, today), '2026-10-01', today);
  assert.throws(() => L.addTransactions(s, [spent('2026-11-02', 500), spent('2026-10-15', 500)], opts),
    error => /هذا الشهر مغلق/.test(error.message) && error.index === 1);
});

test('keepBalance: old entries appear in their month and the money held today stays as it is', () => {
  const s = book(), now = L.balances(s), list = [spent('2026-10-12', 30000), spent('2026-11-02', 5000),
    { type: 'income', date: '2026-10-01', amount: 12000, accountId: 'cash' },
    { type: 'transfer', date: '2026-10-02', amount: 4000, accountId: 'card', toAccountId: 'cash' }];
  const { state } = L.addTransactions(s, list, { today, keepBalance: true });
  assert.deepEqual(L.balances(state), now, 'every account still holds the same');
  assert.equal(L.monthSummary(state, '2026-10', opts).expense, 30000);
  assert.equal(L.monthSummary(state, '2026-10', opts).income, 12000);
  assert.equal(state.accounts.find(a => a.id === 'cash').opening, 50000 + 30000 + 5000 - 12000 - 4000, 'the opening balance carries the difference');
  assert.equal(state.accounts.find(a => a.id === 'card').opening, 4000);
  // Later months start with what they started with before.
  assert.equal(L.walletFlow(state, '2026-11').end, L.walletFlow(s, '2026-11').end);
  assert.ok(L.validate(state));
});

test('without keepBalance old entries change the money held today', () => {
  const s = book(), { state } = L.addTransactions(s, [spent('2026-10-12', 30000)], opts);
  assert.equal(L.balances(state).accounts.cash, 20000);
  assert.equal(state.accounts.find(a => a.id === 'cash').opening, 50000);
});

test('the categories used most come first, and archived ones stay out', () => {
  let s = book();
  const add = (categoryId, n) => { for (let i = 0; i < n; i++) s = L.addTransaction(s, { ...spent('2026-11-05', 1000), categoryId }, opts).state; };
  add('health', 3); add('dining', 2); add('groceries', 1);
  assert.deepEqual(L.categoriesByUse(s).slice(0, 3).map(c => c.id), ['health', 'dining', 'groceries']);
  assert.equal(L.categoriesByUse(s).length, s.categories.length, 'the rest follow in their own order');
  assert.equal(L.categoriesByUse(s, 'groceries')[0].id, 'groceries', 'the category being edited leads');
  s = L.removeCategory(s, 'health'); // used, so it is archived
  assert.ok(!L.categoriesByUse(s).some(c => c.id === 'health'));
  assert.equal(L.categoriesByUse(s, 'health')[0].id, 'health');
});

test('the number pad: zeros, fractions, the last digit, and a number too big to keep', () => {
  const ui = read('src/app/ui.js');
  const pad = (dec, value, ...keys) => {
    const WR = { cur: () => ({ dec }) };
    vm.runInNewContext(ui.slice(ui.indexOf("  /** The app's own number pad"), ui.indexOf('  WR.download')), { WR, F });
    return keys.reduce((v, key) => WR.keypadPress(v, key), value);
  };
  assert.equal(pad(0, '', '7', '000'), '7000');
  assert.equal(pad(0, '٧,٠٠٠', '5'), '70005', 'grouped and Arabic digits are read');
  assert.equal(pad(0, '', '000', '5'), '5');
  assert.equal(pad(0, '5', 'back', 'back'), '');
  assert.equal(pad(2, '', '.', '5', '0', '9'), '0.50');
  assert.equal(pad(2, '12', '.', '.', '5'), '12.5');
  assert.throws(() => pad(0, '9007199254740991', '0'), /أكبر من المسموح/);
});

test('the unsaved list stays on the device until it is saved, and goes with the rest when data is wiped', () => {
  const kept = new Map();
  const localStorage = { getItem: k => kept.has(k) ? kept.get(k) : null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); } };
  const window = { WRLedger: L, WRMigrate: M, WRFormat: F, WR: {} };
  vm.runInNewContext(read('src/app/store.js'), { window, localStorage });
  const { store } = window.WR, list = { currency: 'IQD', day: '2026-11-05', rows: [{ id: 'a', amount: 3000 }] }, plain = value => JSON.parse(JSON.stringify(value));
  assert.equal(store.draft(), null);
  store.setDraft(list);
  assert.deepEqual(plain(store.draft()), list);
  assert.ok(!store.backupText(book()).includes('2026-11-05'), 'a backup holds saved entries only');
  store.setDraft(null);
  assert.equal(store.draft(), null);
  store.save(book()); store.setDraft(list); store.clear();
  assert.equal(kept.size, 0);
  localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.doesNotThrow(() => store.setDraft(list), 'a full device does not stop the window');
});
