'use strict';
// «محاسبك»: the built-in accountant's findings are pure, deterministic and on-device.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/core/ledger.js');
const D = require('../src/core/debts.js');
const A = require('../src/core/advisor.js');

const today = '2026-11-15';
const opts = { today };
const add = (s, tx) => L.addTransaction(s, { accountId: 'card', ...tx }, opts).state;
const exp = (s, date, amount, categoryId = 'groceries') => add(s, { type: 'expense', date, amount, categoryId });

function base() {
  let s = L.createState();
  s = L.saveIncomeSource(s, { id: 'salary', name: 'الراتب', day: 1, amount: 1500000, accountId: 'card' });
  s = L.saveCategory(s, { id: 'groceries', budget: 300000 });
  s = L.saveCategory(s, { id: 'dining', budget: 100000 });
  s = add(s, { type: 'income', date: '2026-11-01', amount: 1500000, sourceId: 'salary' });
  return s;
}

test('forecast: a fast pace names the day the budget runs out and the daily cut', () => {
  let s = base();
  for (let d = 1; d <= 15; d++) s = exp(s, `2026-11-${String(d).padStart(2, '0')}`, 20000); // 300k in 15 days of a 400k budget
  const f = A.forecast(s, opts);
  assert.equal(f.status, 'fast');
  assert.equal(f.spent, 300000);
  assert.equal(f.rate, 20000);
  assert.equal(f.pending, 50000); // the untouched dining budget: half the month is left, so half of it is expected
  assert.equal(f.projected, 300000 + 20000 * 15 + 50000);
  assert.equal(f.crossDate, '2026-11-18'); // 50k left for daily spending at 20k a day → the third day
  assert.equal(f.allowed, Math.floor(50000 / 15));
  assert.equal(f.cut, 20000 - Math.floor(50000 / 15));
});

/** A month with bills paid once (rent 320k, internet 35k) next to daily groceries. */
function withBills() {
  let s = base();
  s = L.saveCategory(s, { id: 'housing', budget: 320000 });
  s = L.saveCategory(s, { id: 'utilities', budget: 35000 });
  s = exp(s, '2026-11-02', 320000, 'housing');
  s = exp(s, '2026-11-03', 35000, 'utilities');
  for (const d of ['01', '03', '05', '07', '09']) s = exp(s, `2026-11-${d}`, 10000);
  return s;
}

test('a bill paid once is counted once: never multiplied by the days of the month', () => {
  const s = withBills(), today10 = { today: '2026-11-10' };
  const f = A.forecast(s, today10);
  assert.equal(f.rate, 5000, 'only the groceries have a daily rate: 50k in ten days');
  assert.equal(f.projected, 405000 + 5000 * 20 + f.pending);
  assert.equal(f.status, 'ok');
  assert.deepEqual(A.leaks(s, today10), [], 'rent and internet inside their budgets are not leaks');
  assert.ok(!A.insights(s, today10).some(x => ['fast', 'leak'].includes(x.code)));
  // The rest of the month needs the groceries' pace and part of the untouched budgets, not another rent.
  assert.equal(A.canAfford(s, 1000, today10).budgets, 5000 * 20 + Math.round(100000 * 20 / 30));
});

test('one monthly shop bigger than the rest of its category stays out of the daily rate', () => {
  let s = L.saveCategory(base(), { id: 'groceries', budget: 400000 });
  s = exp(s, '2026-11-02', 200000);
  for (const d of ['04', '06', '08', '10']) s = exp(s, `2026-11-${d}`, 10000);
  assert.equal(A.forecast(s, { today: '2026-11-10' }).rate, 4000); // 40k of small shopping over ten days
});

test('a bill known from earlier months is expected in full until it is paid', () => {
  let s = L.saveCategory(base(), { id: 'housing', budget: 320000 });
  for (const k of ['2026-09', '2026-10']) s = exp(s, k + '-25', 320000, 'housing');
  for (let d = 1; d <= 15; d++) s = exp(s, `2026-11-${String(d).padStart(2, '0')}`, 10000);
  const before = A.forecast(s, opts);
  assert.equal(before.pending, 320000 + 50000, 'the whole rent, and half of the untouched dining budget');
  s = exp(s, '2026-11-15', 300000, 'housing'); // a little cheaper this month: paid is paid
  const after = A.forecast(s, opts);
  assert.equal(after.pending, 50000);
  // In the last week an unpaid bill fades out, and on the last day nothing more is expected.
  assert.equal(A.forecast(L.removeTransaction(s, s.transactions.find(t => t.categoryId === 'housing' && t.date === '2026-11-15').id), { today: '2026-11-30' }).pending, 0);
});

test('forecast: on track, over, no budget and too early', () => {
  let s = base();
  s = exp(s, '2026-11-03', 50000);
  assert.equal(A.forecast(s, opts).status, 'ok');
  assert.equal(A.forecast(s, { today: '2026-11-03' }).status, 'early');
  s = exp(s, '2026-11-10', 400000);
  const over = A.forecast(s, opts);
  assert.equal(over.status, 'over');
  assert.equal(over.overBy, 50000);
  const none = L.saveCategory(L.saveCategory(base(), { id: 'groceries', budget: 0 }), { id: 'dining', budget: 0 });
  assert.equal(A.forecast(none, opts).status, 'no-budget');
});

test('changes compare the same number of days of last month and measure the weekend share', () => {
  let s = base();
  s = exp(s, '2026-10-02', 50000, 'dining');
  s = exp(s, '2026-10-25', 500000, 'dining'); // after day 15 of October: not part of the comparison
  s = exp(s, '2026-11-06', 40000, 'dining'); // Friday
  s = exp(s, '2026-11-07', 30000, 'dining'); // Saturday
  s = exp(s, '2026-11-09', 10000, 'dining'); // Monday
  const dining = A.changes(s, opts).find(c => c.id === 'dining');
  assert.equal(dining.before, 50000);
  assert.equal(dining.now, 80000);
  assert.equal(dining.pct, 60);
  assert.equal(dining.weekendShare, 88);
  const rise = A.insights(s, opts).find(x => x.code === 'rise');
  assert.equal(rise.id, 'dining');
  assert.equal(rise.weekendHeavy, true);
});

test('unusual: a double entry and an amount far above the usual', () => {
  let s = base();
  for (const d of ['2026-08-10', '2026-09-10', '2026-10-01', '2026-10-10']) s = exp(s, d, 20000, 'dining');
  s = exp(s, '2026-11-05', 15000);
  s = exp(s, '2026-11-05', 15000);
  s = exp(s, '2026-11-08', 90000, 'dining');
  const u = A.unusual(s, opts);
  assert.deepEqual(u.map(x => x.code), ['duplicate', 'large']);
  assert.equal(u[1].usual, 20000);
  assert.equal(u[1].times, 4.5);
  // Debt repayments are never «spending»: they are not flagged.
  assert.ok(!u.some(x => x.categoryId === D.CATEGORY.id));
});

test('leaks: categories heading above their usual month or budget', () => {
  let s = base();
  for (const k of ['2026-08', '2026-09', '2026-10']) s = exp(s, k + '-05', 60000, 'dining');
  // Paid once: compared as it is, 20k over the usual month.
  const once = A.leaks(exp(s, '2026-11-05', 80000, 'dining'), opts)[0];
  assert.equal(once.usual, 60000);
  assert.equal(once.projected, 80000);
  assert.equal(once.extra, 20000);
  assert.equal(once.reason, 'usual');
  assert.equal(once.growing, false);
  // Spent little by little on four days: 80k in 15 of 30 days → 160k projected.
  for (const d of ['02', '05', '09', '13']) s = exp(s, `2026-11-${d}`, 20000, 'dining');
  const [leak] = A.leaks(s, opts);
  assert.equal(leak.id, 'dining');
  assert.equal(leak.projected, 160000);
  assert.equal(leak.extra, 100000);
  assert.equal(leak.reason, 'budget');
  assert.equal(leak.growing, true);
});

test('canAfford: yes, after the next income, no, and not enough cash', () => {
  let s = base(); // 1.5M in, 10k a day spent for 15 days → 1.35M available
  for (let d = 1; d <= 15; d++) s = exp(s, `2026-11-${String(d).padStart(2, '0')}`, 10000);
  const yes = A.canAfford(s, 300000, opts);
  assert.equal(yes.verdict, 'yes');
  // Still needed this month: 10k a day of groceries for the 15 days left, and half of the untouched dining budget.
  assert.equal(yes.budgets, 150000 + 50000);
  assert.equal(yes.left, 1350000 - 300000 - 200000);
  assert.equal(A.canAfford(s, 1400000, opts).verdict, 'no-cash');
  const later = L.saveIncomeSource(s, { id: 'bonus', name: 'الحافز', day: 25, amount: 500000, accountId: 'card' });
  assert.equal(A.canAfford(later, 1300000, opts).verdict, 'after-income');
  assert.equal(A.canAfford(s, 1300000, opts).verdict, 'no');
  // On the last day of the month an unspent budget is no longer a need.
  assert.equal(A.canAfford(s, 1000, { today: '2026-11-30' }).budgets, 0);
});

test('debtFree: none without debts; with debts, the end month of each and the saving this month', () => {
  let s = base();
  assert.equal(A.debtFree(s, opts).status, 'none');
  s = D.addDebt(s, { person: 'أبو علي', principal: 600000, priority: 'medium', dueDate: '2027-04-20' }, { ...opts, id: 'ali' }).state;
  s = D.addDebt(s, { person: 'سامر', principal: 120000, priority: 'flexible' }, { ...opts, id: 'samer' }).state;
  const r = A.debtFree(s, opts);
  assert.equal(r.status, 'date');
  assert.equal(r.count, 2);
  assert.equal(r.remaining, 720000);
  assert.equal(r.payoffKey, '2027-10'); // the undated debt: twelve months from November 2026
  assert.deepEqual(r.rows.map(x => x.id), ['ali', 'samer']);
  assert.equal(r.rows[0].endKey, '2027-04');
  assert.equal(r.monthly, r.rows[0].monthly + r.rows[1].monthly);
});

test('week: the last seven days against the seven before', () => {
  let s = base();
  s = exp(s, '2026-11-03', 30000);
  s = exp(s, '2026-11-10', 50000, 'dining');
  s = exp(s, '2026-11-14', 10000);
  const w = A.week(s, opts);
  assert.equal(w.total, 60000);
  assert.equal(w.previous, 30000);
  assert.equal(w.pct, 100);
  assert.equal(w.top.id, 'dining');
});

test('insights are ordered by importance and the module never touches the state', () => {
  let s = base();
  for (let d = 1; d <= 15; d++) s = exp(s, `2026-11-${String(d).padStart(2, '0')}`, 30000);
  s = exp(s, '2026-11-12', 30000);
  const before = JSON.stringify(s);
  const list = A.insights(s, opts);
  assert.equal(JSON.stringify(s), before);
  assert.equal(list[0].code, 'over');
  assert.ok(list.some(x => x.code === 'duplicate'));
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].weight >= list[i].weight);
});

test('a new month shows the balance carried from the previous one', () => {
  const fs = require('node:fs'), path = require('node:path');
  const home = fs.readFileSync(path.join(__dirname, '../src/app/views/home.js'), 'utf8');
  assert.match(home, /function carryLine/);
  assert.match(home, /عجز مرحّل/);
  assert.match(home, /'رصيد البداية'/);
  // The carried amount is walletFlow's start: the available money at the end of last month.
  let s = base();
  s = exp(s, '2026-11-10', 1400000);
  const f = L.walletFlow(s, '2026-12');
  assert.equal(f.start, 100000);
  assert.equal(f.end, 100000);
});
