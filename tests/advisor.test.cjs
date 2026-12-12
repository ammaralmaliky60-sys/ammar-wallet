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
  assert.equal(f.crossDate, '2026-11-21'); // 100k left at 20k a day → five more days
  assert.equal(f.allowed, Math.floor(100000 / 15));
  assert.equal(f.cut, 20000 - Math.floor(100000 / 15));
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
  s = exp(s, '2026-11-05', 80000, 'dining'); // 80k in 15 of 30 days → 160k projected
  const [leak] = A.leaks(s, opts);
  assert.equal(leak.id, 'dining');
  assert.equal(leak.usual, 60000);
  assert.equal(leak.projected, 160000);
  assert.equal(leak.extra, 100000);
  assert.equal(leak.reason, 'budget');
});

test('canAfford: yes, after the next income, no, and not enough cash', () => {
  let s = base(); // 1.5M in, 10k a day spent for 15 days → 1.35M available
  for (let d = 1; d <= 15; d++) s = exp(s, `2026-11-${String(d).padStart(2, '0')}`, 10000);
  const yes = A.canAfford(s, 300000, opts);
  assert.equal(yes.verdict, 'yes');
  // Still needed this month: the usual 10k a day for the 15 days left (less than the 250k of open budgets).
  assert.equal(yes.budgets, 150000);
  assert.equal(yes.left, 1350000 - 300000 - 150000);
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
  s = D.addDebt(s, { person: 'مروان', principal: 120000, priority: 'flexible' }, { ...opts, id: 'marwan' }).state;
  const r = A.debtFree(s, opts);
  assert.equal(r.status, 'date');
  assert.equal(r.count, 2);
  assert.equal(r.remaining, 720000);
  assert.equal(r.payoffKey, '2027-10'); // the undated debt: twelve months from November 2026
  assert.deepEqual(r.rows.map(x => x.id), ['ali', 'marwan']);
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
