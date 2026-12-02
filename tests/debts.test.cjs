'use strict';
// «ديوني»: the debt records, isolated money, repayments and their effect on the ledger.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/core/ledger.js');
const D = require('../src/core/debts.js');
const M = require('../src/core/migrate.js');
const fs = require('node:fs');
const path = require('node:path');

const today = '2026-11-10';
const opts = { today };

/** A household with 1,000,000 available in the unified wallet. */
function base({ split = false } = {}) {
  let s = L.createState({ name: 'تجربة' });
  if (split) s = L.updateSettings(s, { accountMode: 'split' });
  s = L.addTransaction(s, { type: 'income', date: '2026-11-01', amount: 1000000, accountId: 'card', note: 'راتب' }, opts).state;
  return s;
}
const totalMoney = s => L.balances(s).total;
const available = s => L.walletTotals(s).available;
const debtOf = (s, id) => D.summary(s, D.find(s, id), opts);
const debtTx = s => s.transactions.filter(t => t.debtId !== undefined);

test('1. adding a new debt stores it with safe defaults and no ledger movement', () => {
  const s0 = base();
  const { state, debt } = D.addDebt(s0, { person: 'أبو حسين', principal: 500000 }, opts);
  assert.equal(D.list(state).length, 1);
  assert.equal(debt.kind, 'personal');
  assert.equal(debt.priority, 'medium');
  assert.equal(debt.dueDate, null, 'no due date is invented');
  assert.equal(debt.origin, 'historical');
  assert.equal(state.transactions.length, s0.transactions.length);
  assert.equal(totalMoney(state), totalMoney(s0));
  assert.ok(L.validate(state));
});

test('2. several debts for one person are kept apart and summarised together', () => {
  let s = base();
  s = D.addDebt(s, { person: 'خالي', principal: 200000 }, opts).state;
  s = D.addDebt(s, { person: 'خالي ', principal: 300000, reason: 'تصليح السيارة' }, opts).state;
  s = D.addDebt(s, { person: 'صديقي', principal: 100000 }, opts).state;
  const groups = D.groups(s, { today, kind: 'personal' });
  const uncle = groups.find(g => g.person === 'خالي');
  assert.equal(uncle.items.length, 2);
  assert.equal(uncle.principal, 500000);
  assert.equal(uncle.remaining, 500000);
  assert.equal(D.totals(s, opts).people, 2);
});

test('3. a historical debt with earlier repayments changes no balance and is not deducted again', () => {
  const s0 = base();
  const { state, debt } = D.addDebt(s0, { person: 'جاري', principal: 400000, priorPaid: 150000, borrowedOn: '2025-05-01' }, opts);
  assert.equal(totalMoney(state), totalMoney(s0));
  assert.equal(available(state), available(s0));
  const sum = debtOf(state, debt.id);
  assert.equal(sum.paid, 150000);
  assert.equal(sum.remaining, 250000);
  assert.equal(debtTx(state).length, 0, 'no income and no expense recorded');
});

test('3b. a newly received loan is recorded once as income linked to the debt', () => {
  const s0 = base();
  const { state, debt } = D.addDebt(s0, { person: 'أخي', principal: 300000, origin: 'received', borrowedOn: today }, opts);
  assert.equal(totalMoney(state), totalMoney(s0) + 300000);
  const receipt = state.transactions.find(t => t.id === debt.receiptTxId);
  assert.equal(receipt.type, 'income');
  assert.equal(receipt.debtId, debt.id);
  assert.equal(D.addDebt(s0, { person: 'أخي', principal: 300000, origin: 'received', priorPaid: 1000 }, opts).debt.priorPaid, 0, 'a loan received now has no earlier repayment');
  assert.throws(() => L.removeTransaction(state, receipt.id), /ديوني/, 'the receipt cannot be deleted behind the debt’s back');
  assert.throws(() => L.updateTransaction(state, receipt.id, { amount: 1 }, opts), /ديوني/);
  // Removing the debt keeps the money record: the income stays, only the link goes.
  const removed = D.removeDebt(state, debt.id);
  assert.equal(totalMoney(removed), totalMoney(state));
  assert.equal(removed.transactions.find(t => t.id === receipt.id).debtId, undefined);
});

test('4–5. partial then full payment from available money', () => {
  let s = base();
  const id = D.addDebt(s, { person: 'أبو علي', principal: 300000 }, opts).debt.id;
  s = D.addDebt(s, { person: 'أبو علي', principal: 300000 }, { ...opts, id: 'debt1' }).state;
  assert.ok(id);
  const before = totalMoney(s);
  s = D.pay(s, 'debt1', { id: 'pay1', amount: 100000 }, opts);
  let sum = debtOf(s, 'debt1');
  assert.equal(sum.remaining, 200000);
  assert.equal(sum.paid, 100000);
  assert.equal(totalMoney(s), before - 100000);
  const tx = debtTx(s);
  assert.equal(tx.length, 1);
  assert.equal(tx[0].type, 'expense');
  assert.equal(tx[0].categoryId, D.CATEGORY.id);
  assert.equal(tx[0].debtPaymentId, 'pay1');
  s = D.pay(s, 'debt1', { id: 'pay2', amount: 200000 }, opts);
  sum = debtOf(s, 'debt1');
  assert.equal(sum.remaining, 0);
  assert.equal(sum.status, 'paid');
  assert.equal(D.find(s, 'debt1').paidOffAt, today);
  assert.equal(D.totals(s, opts).closed.length, 1);
  assert.equal(totalMoney(s), before - 300000);
});

test('6. isolating money lowers available money only; the debt and total money stay the same', () => {
  let s = base();
  s = D.addDebt(s, { person: 'عمي', principal: 400000 }, { ...opts, id: 'd' }).state;
  const total = totalMoney(s), avail = available(s);
  s = D.isolate(s, 'd', 150000, opts);
  const sum = debtOf(s, 'd');
  assert.equal(sum.reserve, 150000);
  assert.equal(sum.remaining, 400000, 'isolating is not paying');
  assert.equal(sum.toSave, 250000);
  assert.equal(totalMoney(s), total);
  assert.equal(available(s), avail - 150000);
  assert.equal(s.transactions.filter(t => t.type === 'expense').length, 0, 'not an expense');
  assert.equal(L.reserves(s, '2026-11').length, 0, 'debt reserves stay out of the budget page list');
});

test('7. isolated money can be returned, never more than what is isolated', () => {
  let s = base();
  s = D.addDebt(s, { person: 'عمي', principal: 400000 }, { ...opts, id: 'd' }).state;
  s = D.isolate(s, 'd', 100000, opts);
  assert.throws(() => D.release(s, 'd', 100001, opts), /أكبر من المبلغ المعزول/);
  const avail = available(s);
  s = D.release(s, 'd', 60000, opts);
  assert.equal(debtOf(s, 'd').reserve, 40000);
  assert.equal(available(s), avail + 60000);
});

test('8. paying from isolated money spends the reserve, not available money', () => {
  let s = base();
  s = D.addDebt(s, { person: 'صديقي', principal: 200000 }, { ...opts, id: 'd' }).state;
  s = D.isolate(s, 'd', 120000, opts);
  const avail = available(s), total = totalMoney(s);
  s = D.pay(s, 'd', { id: 'p', amount: 120000, fromReserve: 120000 }, opts);
  const sum = debtOf(s, 'd');
  assert.equal(sum.reserve, 0);
  assert.equal(sum.remaining, 80000);
  assert.equal(available(s), avail, 'available money untouched');
  assert.equal(totalMoney(s), total - 120000);
  assert.equal(debtTx(s).length, 1);
});

test('8b. a mixed payment uses the reserve and available money once each', () => {
  let s = base();
  s = D.addDebt(s, { person: 'صديقي', principal: 200000 }, { ...opts, id: 'd' }).state;
  s = D.isolate(s, 'd', 50000, opts);
  const avail = available(s), total = totalMoney(s);
  s = D.pay(s, 'd', { id: 'p', amount: 130000, fromReserve: 50000 }, opts);
  assert.equal(available(s), avail - 80000);
  assert.equal(totalMoney(s), total - 130000);
  const txs = debtTx(s);
  assert.deepEqual(txs.map(t => t.amount).sort((a, b) => a - b), [50000, 80000]);
  assert.equal(D.find(s, 'd').payments[0].fromReserve, 50000);
});

test('9. paying from available money in split-account mode uses the chosen account', () => {
  let s = base({ split: true });
  s = D.addDebt(s, { person: 'جاري', principal: 100000 }, { ...opts, id: 'd' }).state;
  assert.throws(() => D.pay(s, 'd', { id: 'p', amount: 50000, accountId: 'cash' }, opts), /المتاح/, 'cash has no money');
  s = D.pay(s, 'd', { id: 'p', amount: 50000, accountId: 'card' }, opts);
  assert.equal(L.balances(s).accounts.card, 950000);
});

test('10. overpayment, over-isolation and isolating unavailable money are refused', () => {
  let s = base();
  s = D.addDebt(s, { person: 'جاري', principal: 100000 }, { ...opts, id: 'd' }).state;
  assert.throws(() => D.pay(s, 'd', { id: 'p', amount: 100001 }, opts), /أكبر من المتبقي/);
  assert.throws(() => D.isolate(s, 'd', 100001, opts), /أكبر من الباقي/);
  s = D.addDebt(s, { person: 'كبير', principal: 5000000 }, { ...opts, id: 'big' }).state;
  assert.throws(() => D.isolate(s, 'big', 1000001, opts), /المتاح للصرف/);
  assert.throws(() => D.pay(s, 'big', { id: 'p2', amount: 1000001 }, opts), /المتاح/);
  assert.throws(() => D.pay(s, 'd', { id: 'p3', amount: 1000, fromReserve: 1000 }, opts), /المعزول/);
  assert.throws(() => D.pay(s, 'd', { id: 'p4', amount: -5 }, opts), /اكتب مبلغ/);
  assert.throws(() => D.addDebt(s, { person: 'خطأ', principal: 1000, priorPaid: 2000 }, opts), /أكبر من مبلغ الدين/);
  assert.throws(() => D.addDebt(s, { person: '', principal: 1000 }, opts), /اسم/);
  assert.throws(() => D.addDebt(s, { person: 'مستقبل', principal: 1000, borrowedOn: '2027-01-01' }, opts), /المستقبل/);
});

test('11. the same payment cannot be recorded twice (double tap)', () => {
  let s = base();
  s = D.addDebt(s, { person: 'جاري', principal: 100000 }, { ...opts, id: 'd' }).state;
  s = D.pay(s, 'd', { id: 'same', amount: 10000 }, opts);
  assert.throws(() => D.pay(s, 'd', { id: 'same', amount: 10000 }, opts), /مسجلة مسبقاً/);
  assert.equal(debtTx(s).length, 1);
  assert.throws(() => D.addDebt(s, { person: 'جاري', principal: 100000 }, { ...opts, id: 'd' }), /مسجّل مسبقاً/);
});

test('linked transactions cannot be edited or deleted outside the debts module; removing a payment reverses it atomically', () => {
  let s = base();
  s = D.addDebt(s, { person: 'جاري', principal: 100000 }, { ...opts, id: 'd' }).state;
  s = D.isolate(s, 'd', 30000, opts);
  s = D.pay(s, 'd', { id: 'p', amount: 50000, fromReserve: 30000 }, opts);
  const tx = debtTx(s)[0];
  assert.throws(() => L.removeTransaction(s, tx.id), /ديوني/);
  assert.throws(() => L.updateTransaction(s, tx.id, { amount: 1 }, opts), /ديوني/);
  assert.throws(() => D.removeDebt(s, 'd'), /دفعات/);
  const before = { total: totalMoney(s) };
  const undone = D.removePayment(s, 'd', 'p');
  assert.equal(totalMoney(undone), before.total + 50000);
  assert.equal(debtOf(undone, 'd').reserve, 30000, 'the reserve gets its money back');
  assert.equal(debtTx(undone).length, 0);
});

test('a debt with isolated money cannot be deleted until the money is returned', () => {
  let s = base();
  s = D.addDebt(s, { person: 'جاري', principal: 100000 }, { ...opts, id: 'd' }).state;
  s = D.isolate(s, 'd', 30000, opts);
  assert.throws(() => D.removeDebt(s, 'd'), /رجّع/);
  s = D.release(s, 'd', 30000, opts);
  const total = totalMoney(s);
  s = D.removeDebt(s, 'd');
  assert.equal(D.list(s).length, 0);
  assert.equal(totalMoney(s), total);
  assert.ok(L.validate(s));
});

test('14. promises: paid part, isolated part, need to save, days left and daily saving', () => {
  let s = base();
  s = D.addDebt(s, { person: 'أبو محمد', principal: 500000, promise: { amount: 150000, date: '2026-11-20' } }, { ...opts, id: 'd' }).state;
  s = D.isolate(s, 'd', 30000, opts);
  s = D.pay(s, 'd', { id: 'p', amount: 20000 }, opts);
  const sum = debtOf(s, 'd');
  const promise = sum.commitments.find(c => c.type === 'promise');
  assert.equal(promise.paid, 20000);
  assert.equal(promise.amount, 130000, 'unpaid part');
  assert.equal(promise.isolated, 30000);
  assert.equal(promise.need, 100000);
  assert.equal(promise.days, 10);
  const plan = D.savingPlan(s, promise, opts);
  assert.equal(plan.daily, 10000);
  assert.equal(plan.weekly, 50000, '10 days = 2 weeks');
  assert.throws(() => D.addPromise(s, 'd', { amount: 400000, date: '2026-12-01' }, opts), /أكبر من المتبقي/);
  assert.throws(() => D.addPromise(s, 'd', { amount: 1000, date: '2026-11-01' }, opts), /الماضي/);
});

test('14b. a promise inside an installment cycle is the installment, not an extra obligation', () => {
  let s = base();
  s = D.addDebt(s, { person: 'المعرض', kind: 'installment', principal: 1200000, agreement: 'fixed', minPayment: 100000, payDay: 25,
    promise: { amount: 100000, date: '2026-11-24' } }, { ...opts, id: 'd' }).state;
  const items = debtOf(s, 'd').commitments;
  assert.equal(items.filter(c => c.date <= '2026-11-25').length, 1);
  assert.equal(items[0].type, 'promise');
});

test('14c. due dates and overdue status; no date means no invented commitment', () => {
  let s = base();
  s = D.addDebt(s, { person: 'متأخر', principal: 100000, borrowedOn: '2026-01-01', dueDate: '2026-11-01', agreement: 'fixed-date' }, { ...opts, id: 'late' }).state;
  s = D.addDebt(s, { person: 'بلا موعد', principal: 100000 }, { ...opts, id: 'free' }).state;
  assert.equal(debtOf(s, 'late').status, 'overdue');
  assert.equal(debtOf(s, 'free').next, null);
  assert.deepEqual(D.savingPlan(s, null, opts), { kind: 'none' });
  const overdue = D.savingPlan(s, debtOf(s, 'late').next, opts);
  assert.equal(overdue.kind, 'overdue');
  assert.equal(overdue.need, 100000);
});

test('17. savings rounding: never below the need, rounded up to the smallest IQD note, capped at the need', () => {
  let s = base();
  s = D.addDebt(s, { person: 'تقريب', principal: 100000, promise: { amount: 100000, date: '2026-11-13' } }, { ...opts, id: 'd' }).state;
  const plan = D.savingPlan(s, debtOf(s, 'd').next, opts);
  assert.equal(plan.days, 3);
  assert.equal(plan.daily, 33500, 'ceil(100000/3)=33334 → 33500');
  assert.ok(plan.daily * 3 >= 100000);
  assert.equal(plan.weekly, 100000);
});

test('salary-based saving counts the paydays before the commitment', () => {
  let s = base();
  s = L.saveIncomeSource(s, { id: 'salary', name: 'الراتب', day: 1, amount: 1000000, accountId: 'card' });
  s = D.addDebt(s, { person: 'وعد بعيد', principal: 300000, promise: { amount: 300000, date: '2027-01-15' } }, { ...opts, id: 'd' }).state;
  const plan = D.savingPlan(s, debtOf(s, 'd').next, opts);
  assert.equal(plan.paydays, 2, 'Dec 1 and Jan 1');
  assert.equal(plan.perPayday, 150000);
});

test('18. editing an agreement changes no balance and keeps the payment history', () => {
  let s = base();
  s = D.addDebt(s, { person: 'عمي', principal: 400000 }, { ...opts, id: 'd' }).state;
  s = D.isolate(s, 'd', 50000, opts);
  s = D.pay(s, 'd', { id: 'p', amount: 100000 }, opts);
  const balances = L.balances(s);
  const next = D.updateDebt(s, 'd', { priority: 'urgent', agreement: 'fixed-date', dueDate: '2027-02-01', notes: 'اتفقنا' }, opts);
  assert.deepEqual(L.balances(next), balances);
  assert.equal(D.find(next, 'd').payments.length, 1);
  assert.throws(() => D.updateDebt(s, 'd', { principal: 50000 }, opts), /أقل من المسدد/);
  const settings = D.saveSettings(next, { strategy: 'snowball', monthlyBudget: 200000 });
  assert.deepEqual(L.balances(settings), balances, 'plan settings move no money');
});

test('19. backup and restore keep the debts, and corrupted debt data is rejected', () => {
  let s = base();
  s = D.addDebt(s, { person: 'نسخة', principal: 400000, promise: { amount: 100000, date: '2026-11-30' } }, { ...opts, id: 'd' }).state;
  s = D.isolate(s, 'd', 50000, opts);
  s = D.pay(s, 'd', { id: 'p', amount: 50000, fromReserve: 50000 }, opts);
  const restored = JSON.parse(JSON.stringify({ app: 'weenrahat', format: 3, data: s })).data;
  assert.ok(L.validate(restored));
  assert.deepEqual(D.totals(restored, opts).remaining, 350000);
  const broken = JSON.parse(JSON.stringify(s));
  broken.debts[0].payments[0].amount = 60000;
  assert.throws(() => L.validate(broken), /لا يطابق/);
  const orphan = JSON.parse(JSON.stringify(s));
  orphan.debts = [];
  assert.throws(() => L.validate(orphan));
  const overpaid = JSON.parse(JSON.stringify(s));
  overpaid.debts[0].priorPaid = 400000;
  assert.throws(() => L.validate(overpaid), /المسدد أكبر/);
});

test('20. older data (no debts field) and version-2 files load unchanged and can start using debts', () => {
  const old = L.createState();
  assert.equal(old.debts, undefined);
  assert.ok(L.validate(old));
  assert.equal(D.totals(old, opts).remaining, 0);
  const v2 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/v2-household.json'), 'utf8'));
  const { state } = M.fromV2(v2, { today: '2026-11-01' });
  const before = L.balances(state);
  const next = D.addDebt(state, { person: 'بعد الترحيل', principal: 1000 }, { today: '2026-11-01' }).state;
  assert.deepEqual(L.balances(next), before);
});

test('21. existing ledger behaviour is unchanged for ordinary transactions and reserves', () => {
  let s = base();
  s = L.saveAccount(s, { id: 'advance', name: 'سلفة الدوام', opening: 0, reserveTarget: 500000 });
  s = L.moveReserve(s, 'advance', 'fund', 100000, opts);
  assert.equal(L.reserves(s, '2026-11').length, 1);
  const r = L.addTransaction(s, { type: 'expense', date: today, amount: 5000, accountId: 'cash', categoryId: 'dining', note: 'غداء' }, opts);
  assert.equal(r.transaction.debtId, undefined);
  assert.ok(L.updateTransaction(r.state, r.transaction.id, { amount: 6000 }, opts));
});

test('reminders: thresholds only, ready money and completion', () => {
  let s = base();
  s = D.addDebt(s, { person: 'قريب', principal: 100000, promise: { amount: 50000, date: '2026-11-11' } }, { ...opts, id: 'a' }).state;
  s = D.addDebt(s, { person: 'بعيد', principal: 100000, promise: { amount: 50000, date: '2026-12-20' } }, { ...opts, id: 'b' }).state;
  let items = D.reminders(s, opts);
  assert.equal(items.length, 1);
  assert.match(items[0].title, /باچر/);
  s = D.isolate(s, 'a', 50000, opts);
  items = D.reminders(s, opts);
  assert.match(items[0].title, /جاهز/);
  s = D.pay(s, 'a', { id: 'p', amount: 100000, fromReserve: 50000 }, opts);
  items = D.reminders(s, opts);
  assert.ok(items.some(i => /مبروك/.test(i.title)));
  // Same day, same threshold → same id: the bell shows it once.
  assert.deepEqual(D.reminders(s, opts).map(i => i.id), items.map(i => i.id));
});

test('monthly summary keeps debt money apart from living expense and earned income, without changing any total', () => {
  let s = base();
  s = L.addTransaction(s, { type: 'expense', date: today, amount: 300000, accountId: 'card', categoryId: 'groceries' }, opts).state;
  s = D.addDebt(s, { person: 'سيف', principal: 600000 }, { ...opts, id: 'old' }).state;
  s = D.addDebt(s, { person: 'أخي', principal: 200000, origin: 'received', borrowedOn: today }, { ...opts, id: 'loan' }).state;
  s = D.pay(s, 'old', { id: 'p', amount: 500000 }, opts);
  const balances = L.balances(s);
  const m = L.monthSummary(s, '2026-11', opts);
  assert.equal(m.income, 1200000, 'raw cash totals are unchanged');
  assert.equal(m.expense, 800000);
  assert.equal(m.net, 400000);
  assert.equal(m.ownIncome, 1000000, 'a received loan is not earned income');
  assert.equal(m.loans, 200000);
  assert.equal(m.living, 300000, 'a repayment is not living expense');
  assert.equal(m.debtPaid, 500000);
  assert.equal(m.living + m.debtPaid, m.expense, 'nothing disappears from the month');
  assert.equal(m.overBy, 0);
  assert.ok(!m.ranked.some(c => c.id === D.CATEGORY.id), 'repayments are not mixed with spending categories');
  assert.equal(m.ranked[0].share, 1);
  assert.deepEqual(L.balances(s), balances);
  const t = L.trend(s, '2026-11', 1)[0];
  assert.deepEqual([t.living, t.debtPaid, t.ownIncome, t.loans], [300000, 500000, 1000000, 200000]);
});

test('overspending caused only by repaying debts is reported as such', () => {
  let s = base();
  s = L.addTransaction(s, { type: 'expense', date: today, amount: 700000, accountId: 'card', categoryId: 'groceries' }, opts).state;
  s = L.addTransaction(s, { type: 'income', date: '2026-10-20', amount: 500000, accountId: 'cash', note: 'من الشهر السابق' }, opts).state;
  s = D.addDebt(s, { person: 'سيف', principal: 800000 }, { ...opts, id: 'old' }).state;
  s = D.pay(s, 'old', { id: 'p', amount: 800000 }, opts);
  const m = L.monthSummary(s, '2026-11', opts);
  assert.equal(m.ownIncome, 1000000);
  assert.equal(m.overBy, 500000);
  assert.equal(m.overByDebt, true, 'living spending alone stayed within income');
});

test('a debt can be deleted together with its payments in one step; money returns and nothing linked is left', () => {
  let s = base();
  s = D.addDebt(s, { person: 'سيف', principal: 150000 }, { ...opts, id: 'd' }).state;
  s = D.pay(s, 'd', { id: 'p', amount: 150000 }, opts);
  const total = totalMoney(s);
  assert.throws(() => D.removeDebt(s, 'd'), /دفعات/);
  const removed = D.removeDebt(s, 'd', { withPayments: true });
  assert.equal(D.list(removed).length, 0);
  assert.equal(debtTx(removed).length, 0);
  assert.equal(totalMoney(removed), total + 150000);
  assert.ok(L.validate(removed));
});

test('deleting with payments refuses payments made from isolated money', () => {
  let s = base();
  s = D.addDebt(s, { person: 'جاري', principal: 100000 }, { ...opts, id: 'd' }).state;
  s = D.isolate(s, 'd', 30000, opts);
  s = D.pay(s, 'd', { id: 'p', amount: 30000, fromReserve: 30000 }, opts);
  assert.throws(() => D.removeDebt(s, 'd', { withPayments: true }), /معزول/);
});
