'use strict';
// The repayment planning engine: capacity, strategies, obligations, deficits, rounding and simulations.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/core/ledger.js');
const D = require('../src/core/debts.js');
const P = require('../src/core/debt-planner.js');

const today = '2026-11-10';
const opts = { today };
const sumAlloc = m => Object.values(m.allocations).reduce((n, a) => n + a.amount, 0);

function household() {
  let s = L.createState();
  s = L.saveIncomeSource(s, { id: 'salary', name: 'الراتب', day: 1, amount: 1500000, accountId: 'card' });
  s = L.addTransaction(s, { type: 'income', date: '2026-11-01', amount: 1500000, accountId: 'card', sourceId: 'salary' }, opts).state;
  for (const [key, income, expense] of [['2026-08', 1500000, 1000000], ['2026-09', 1500000, 1100000], ['2026-10', 1500000, 900000]]) {
    s = L.addTransaction(s, { type: 'income', date: key + '-01', amount: income, accountId: 'card', sourceId: 'salary' }, opts).state;
    s = L.addTransaction(s, { type: 'expense', date: key + '-05', amount: expense, accountId: 'card', categoryId: 'groceries' }, opts).state;
  }
  return s;
}
function withDebts(s = household()) {
  s = D.addDebt(s, { person: 'صغير', principal: 100000, priority: 'flexible' }, { ...opts, id: 'small' }).state;
  s = D.addDebt(s, { person: 'كبير', principal: 900000, priority: 'medium' }, { ...opts, id: 'large' }).state;
  s = D.addDebt(s, { person: 'وعد', principal: 300000, priority: 'urgent', promise: { amount: 150000, date: '2026-11-20' } }, { ...opts, id: 'promise' }).state;
  return s;
}

test('capacity = income − essentials − fixed − emergency, from history, and expected income is not «available»', () => {
  const s = household();
  const cap = D.capacity(s, opts);
  assert.equal(cap.income, 1500000);
  assert.equal(cap.incomeSource, 'history');
  assert.equal(cap.essentials, 1000000);
  assert.equal(cap.capacity, 500000);
  assert.equal(cap.budget, 500000);
  assert.equal(cap.availableNow, L.walletTotals(s).available, 'only money actually held');
  const tuned = D.saveSettings(s, { fixed: 100000, emergency: 50000, monthlyBudget: 400000 });
  const cap2 = D.capacity(tuned, opts);
  assert.equal(cap2.capacity, 350000);
  assert.equal(cap2.overBy, 50000);
});

test('12. a shortfall is reported, never hidden by an impossible plan', () => {
  let s = withDebts();
  s = D.addDebt(s, { person: 'مستعجل', principal: 400000, dueDate: '2026-11-25', agreement: 'fixed-date' }, { ...opts, id: 'due' }).state;
  const result = P.plan(s, { today, monthlyBudget: 300000 });
  const first = result.months[0];
  assert.equal(first.required, 550000);
  assert.equal(first.deficit, 250000);
  assert.ok(sumAlloc(first) <= first.cash, 'never allocates more than the month’s money');
  assert.ok(P.insights(s, { today, result }).some(i => i.code === 'deficit' && i.amount === 250000));
});

test('13. priority order: promises and dates first in the hybrid plan, with reasons', () => {
  const s = withDebts();
  const result = P.plan(s, { today, monthlyBudget: 500000, strategy: 'hybrid' });
  assert.equal(result.order[0].id, 'promise');
  assert.ok(result.order[0].reasons.some(r => r.code === 'promise'));
  assert.equal(result.months[0].allocations.promise.required, 150000);
  const humane = P.plan(s, { today, monthlyBudget: 500000, strategy: 'humane' });
  assert.equal(humane.order[0].id, 'promise');
});

test('15. strategies differ only in where the extra money goes, and each month adds up exactly', () => {
  const s = withDebts();
  const run = strategy => P.plan(s, { today, monthlyBudget: 400000, strategy });
  const snowball = run('snowball'), avalanche = run('avalanche'), proportional = run('proportional');
  assert.equal(snowball.months[0].allocations.small.amount, 100000, 'smallest first');
  assert.ok((avalanche.months[0].allocations.large?.amount || 0) >= 250000, 'largest first after the promise');
  for (const r of [snowball, avalanche, proportional, run('hybrid'), run('humane')]) {
    for (const m of r.months) assert.equal(sumAlloc(m) + m.unallocated, m.cash, r.strategy + ' ' + m.key);
    assert.equal(r.status, 'ok');
    assert.equal(r.monthsToFree, 4, '1,300,000 at 400,000 a month');
  }
});

test('17. proportional split: exact integers, largest remainder, caps respected', () => {
  const split = P.proportional(100001, [{ id: 'a', weight: 1, cap: 1e9 }, { id: 'b', weight: 1, cap: 1e9 }, { id: 'c', weight: 1, cap: 1e9 }]);
  assert.equal([...split.values()].reduce((a, b) => a + b, 0), 100001);
  assert.ok(Math.max(...split.values()) - Math.min(...split.values()) <= 1);
  const capped = P.proportional(1000, [{ id: 'a', weight: 9, cap: 100 }, { id: 'b', weight: 1, cap: 5000 }]);
  assert.equal(capped.get('a'), 100);
  assert.equal(capped.get('b'), 900);
  const huge = P.proportional(9e15, [{ id: 'a', weight: 9e15, cap: 9e15 }, { id: 'b', weight: 1, cap: 9e15 }]);
  assert.equal(huge.get('a') + huge.get('b'), 9e15, 'no floating point overflow');
});

test('custom plan: only the amounts the user sets, over-commitment flagged', () => {
  const s = withDebts();
  const r = P.plan(s, { today, monthlyBudget: 200000, strategy: 'custom', custom: { small: 50000, large: 200000 } });
  assert.equal(r.customOver, 50000);
  assert.ok(sumAlloc(r.months[0]) <= r.months[0].cash);
  assert.ok(r.months[0].deficit > 0, 'the promise is not covered by these amounts');
});

test('16. no income and no budget: no payoff date, no division by zero', () => {
  let s = L.createState();
  s = D.addDebt(s, { person: 'شخص', principal: 100000, minPayment: 10000 }, { ...opts, id: 'd' }).state;
  const cap = D.capacity(s, opts);
  assert.equal(cap.income, 0);
  assert.equal(cap.capacity, 0);
  const r = P.plan(s, opts);
  assert.equal(r.status, 'no-capacity');
  assert.equal(r.payoffKey, null);
  assert.equal(r.monthsToFree, null);
  assert.equal(r.months[0].deficit, 10000);
  assert.ok(P.insights(s, { today, result: r }).some(i => i.code === 'no-capacity'));
});

test('isolated money and payments already made this month count, without double counting', () => {
  let s = withDebts();
  const before = P.plan(s, { today, monthlyBudget: 400000 });
  s = D.isolate(s, 'promise', 150000, opts);
  const after = P.plan(s, { today, monthlyBudget: 400000 });
  assert.equal(after.usedThisMonth, 150000);
  assert.equal(after.months[0].cash, 250000);
  assert.equal(after.months[0].allocations.promise?.required || 0, 0, 'promise is already covered by the reserve');
  assert.equal(after.monthsToFree, before.monthsToFree, 'isolating moves money earlier, it does not create money');
});

test('15b. what-if: extra payments shorten the plan and nothing in the state changes', () => {
  const s = withDebts();
  const snapshot = JSON.stringify(s);
  const normal = P.plan(s, { today, monthlyBudget: 200000 });
  const boosted = P.plan(s, { today, monthlyBudget: 200000, extra: [{ key: '2026-12', amount: 600000 }] });
  assert.ok(boosted.monthsToFree < normal.monthsToFree);
  assert.equal(JSON.stringify(s), snapshot, 'simulation is read-only');
});

test('minimum payments and installments are required each month, overdue first', () => {
  let s = household();
  s = D.addDebt(s, { person: 'قسط', kind: 'installment', principal: 600000, agreement: 'fixed', minPayment: 100000, payDay: 25 }, { ...opts, id: 'inst' }).state;
  s = D.addDebt(s, { person: 'متأخر', principal: 50000, borrowedOn: '2026-01-01', dueDate: '2026-10-01', agreement: 'fixed-date' }, { ...opts, id: 'late' }).state;
  const r = P.plan(s, { today, monthlyBudget: 120000, strategy: 'snowball' });
  assert.equal(r.months[0].allocations.late.required, 50000, 'the overdue debt is served first');
  assert.equal(r.months[0].allocations.inst.amount, 70000);
  assert.equal(r.months[0].deficit, 30000);
  assert.equal(r.months[1].allocations.inst.required, 130000, 'the unpaid part of last month carries over');
});

test('approving a plan stores a snapshot; plan vs actual compares with real payments', () => {
  let s = withDebts();
  const r = P.plan(s, { today, monthlyBudget: 300000 });
  s = D.saveSettings(s, { strategy: r.strategy, monthlyBudget: 300000, approved: P.snapshot(r, today) });
  s = D.pay(s, 'small', { id: 'p', amount: 100000 }, opts);
  s = D.isolate(s, 'promise', 50000, opts);
  const cmp = P.compare(s, opts);
  assert.equal(cmp.rows[0].planned, 300000);
  assert.equal(cmp.rows[0].actual, 150000);
  assert.equal(cmp.rows[0].gap, -150000);
});

test('one debt-free date: the goals until a plan is approved, then the approved plan', () => {
  let s = withDebts();
  const goals = P.freeDate(s, opts), g = P.perDebt(s, opts);
  assert.equal(goals.source, 'goals');
  assert.equal(goals.key, '2027-10', 'undated debts: twelve months from November 2026');
  assert.equal(goals.months, 12);
  assert.equal(goals.monthly, g.total);
  assert.deepEqual(goals.rows.map(r => r.endKey), g.rows.map(r => r.endKey));
  const said = P.insights(s, opts).find(i => i.code === 'payoff');
  assert.deepEqual([said.key, said.months, said.monthly], [goals.key, goals.months, goals.monthly]);
  // A simulation is only a trial: it never moves the date the app shows.
  assert.equal(P.insights(s, { today, result: P.plan(s, { today, monthlyBudget: 500000 }) }).find(i => i.code === 'payoff').key, goals.key);
  const r = P.plan(s, { today, monthlyBudget: 500000 });
  s = D.saveSettings(s, { strategy: r.strategy, monthlyBudget: 500000, approved: P.snapshot(r, today) });
  const approved = P.freeDate(s, opts);
  assert.equal(approved.source, 'approved');
  assert.equal(approved.key, r.payoffKey);
  assert.equal(approved.months, r.monthsToFree);
  assert.equal(approved.monthly, 500000);
  assert.equal(P.freeDate(L.createState(), opts), null);
});

test('the saving is compared with what income leaves: said plainly when it does not fit', () => {
  let s = L.createState();
  s = L.saveIncomeSource(s, { id: 'salary', name: 'الراتب', day: 1, amount: 1000000, accountId: 'card' });
  s = L.saveCategory(s, { id: 'groceries', budget: 950000 });
  s = D.addDebt(s, { person: 'شخص', principal: 1200000 }, { ...opts, id: 'd' }).state;
  const note = P.insights(s, opts).find(i => i.code === 'no-fit');
  assert.equal(note.monthly, 100000);
  assert.equal(note.room, 50000);
  assert.equal(note.shortBy, 50000);
  assert.ok(!P.insights(s, opts).some(i => i.code === 'payoff'));
});

test('capacity in the first month: the budgets stand for living costs, income is never all «free»', () => {
  let s = L.createState();
  s = L.saveIncomeSource(s, { id: 'salary', name: 'الراتب', day: 1, amount: 1500000, accountId: 'card' });
  s = L.saveCategory(s, { id: 'groceries', budget: 1200000 });
  const cap = D.capacity(s, opts);
  assert.equal(cap.essentials, 1200000);
  assert.equal(cap.essentialsSource, 'budgets');
  assert.equal(cap.capacity, 300000);
  assert.equal(D.capacity(D.saveSettings(s, { essentials: 1000000 }), opts).capacity, 500000, 'the user’s own figure still wins');
});

test('requiredMonthly finds the smallest monthly amount that clears the debts on time', () => {
  const L2 = require('../src/core/ledger.js'), D2 = require('../src/core/debts.js'), P2 = require('../src/core/debt-planner.js');
  let s = L2.createState({ name: '', currency: 'IQD', monthStartDay: 10 });
  s = L2.ensureWallet(s, 20250).state;
  const today = '2026-12-02';
  s = D2.addDebt(s, { person: 'أ', principal: 400000 }, { today, id: 'a' }).state;
  s = D2.addDebt(s, { person: 'ب', principal: 750000 }, { today, id: 'b' }).state;
  s = D2.addDebt(s, { person: 'ج', principal: 400000 }, { today, id: 'c' }).state;
  for (const months of [3, 6, 12]) {
    const r = P2.requiredMonthly(s, { months, today });
    assert.equal(r.monthly % 5000, 0, 'rounded to 5,000 IQD');
    assert.ok(r.monthsToFree <= months);
    const less = P2.plan(s, { today, monthlyBudget: r.monthly - 5000 });
    assert.ok(less.monthsToFree === null || less.monthsToFree > months, 'one step less would miss the goal');
  }
  assert.equal(P2.requiredMonthly(s, { months: 6, today }).monthly, 260000);
  assert.equal(P2.thisMonth(s, { today }), null, 'no saved amount yet');
  s = D2.saveSettings(s, { monthlyBudget: 260000, goalMonths: 6 });
  const m = P2.thisMonth(s, { today });
  assert.equal(m.target, 260000); assert.equal(m.done, 0); assert.equal(m.left, 260000);
});

test('perDebt gives each debt its own monthly saving target and tracks this month', () => {
  const L2 = require('../src/core/ledger.js'), D2 = require('../src/core/debts.js'), P2 = require('../src/core/debt-planner.js');
  let s = L2.createState({ name: '', currency: 'IQD', monthStartDay: 10 });
  s = L2.ensureWallet(s, 500000).state;
  const today = '2026-12-02';
  s = D2.addDebt(s, { person: 'م', principal: 400000, dueDate: '2027-03-15' }, { today, id: 'a' }).state;
  s = D2.addDebt(s, { person: 'ه', principal: 750000 }, { today, id: 'b' }).state;
  s = D2.saveSettings(s, { goals: { b: '2027-05' } });
  let g = P2.perDebt(s, { today });
  const a = g.rows.find(r => r.id === 'a'), b = g.rows.find(r => r.id === 'b');
  assert.equal(a.source, 'due'); assert.equal(a.monthsLeft, 5); assert.equal(a.target, 80000);
  assert.equal(b.source, 'goal'); assert.equal(b.monthsLeft, 7); assert.equal(b.target, 110000);
  s = D2.pay(s, 'a', { id: 'p', amount: 50000, date: today }, { today });
  g = P2.perDebt(s, { today });
  const a2 = g.rows.find(r => r.id === 'a');
  assert.equal(a2.target, 80000, 'paying inside the month does not move the month target');
  assert.equal(a2.done, 50000); assert.equal(a2.left, 30000);
  assert.equal(g.total, 190000); assert.equal(g.left, 140000);
  assert.throws(() => D2.saveSettings(s, { goals: { b: '2027-13' } }), /هدف/);
  s = D2.removeDebt(s, 'b');
  assert.equal(D2.settings(s).goals.b, undefined, 'goal removed with its debt');
});

test('incomeFit compares this month debt saving with salary + incentive and splits it by payday', () => {
  const L2 = require('../src/core/ledger.js'), D2 = require('../src/core/debts.js'), P2 = require('../src/core/debt-planner.js');
  let s = L2.createState({ name: '', currency: 'IQD', monthStartDay: 10 });
  s = L2.ensureWallet(s, 500000).state;
  const today = '2026-12-02';
  s.incomeSources = [{ id: 'salary', name: 'الراتب', day: 25, amount: 850000, accountId: s.accounts[0].id, archived: false },
    { id: 'bonus', name: 'الحافز', day: 12, amount: 850000, accountId: s.accounts[0].id, archived: false }];
  s = D2.addDebt(s, { person: 'أ', principal: 400000 }, { today, id: 'a' }).state;
  s = D2.saveSettings(s, { goals: { a: '2027-02' } });
  // budgets below income: fits
  s.categories = s.categories.map((c, i) => ({ ...c, budget: i === 0 ? 1000000 : 0 }));
  let f = P2.incomeFit(s, { today });
  assert.equal(f.income, 1700000); assert.equal(f.spendingSource, 'budgets'); assert.equal(f.room, 700000);
  assert.equal(f.target, 100000); assert.ok(f.fits);
  assert.deepEqual(f.paydays.map(x => [x.name, x.isolate]), [['الحافز', 50000], ['الراتب', 50000]]);
  assert.equal(f.paydays.reduce((n, x) => n + x.isolate, 0), f.target, 'payday parts add up to the target');
  // budgets above income: does not fit, and says how much to cut
  s.categories = s.categories.map((c, i) => ({ ...c, budget: i === 0 ? 1800000 : 0 }));
  f = P2.incomeFit(s, { today });
  assert.equal(f.fits, false); assert.equal(f.room, -100000); assert.equal(f.cut, 200000); assert.equal(f.suggest, 0);
});
