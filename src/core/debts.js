/* دبّرها — debts.js
 * «ديوني»: debts owed by the user (people first, then installments and advances).
 *
 * Accounting rules (all amounts are integer minor units, like the ledger):
 *  - A debt is a record, not a transaction. Adding a historical debt never touches balances.
 *  - A newly received loan may be recorded once as an income transaction linked to the debt.
 *  - Money isolated for a debt lives in its own reserve account (a ledger transfer):
 *    available money falls, total money is unchanged, the debt is unchanged.
 *  - A repayment is one expense per money source (the debt's reserve and/or available money),
 *    in the «سداد ديون» category, linked to the payment. Nothing is counted twice.
 *  - Every operation mutates one copy of the state and validates it once, so a failure
 *    never leaves half an operation saved.
 * Pure functions: works in the browser (window.WRDebts) and in Node for tests.
 */
(function (root, factory) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const F = node ? require('./format.js') : root.WRFormat;
  const L = node ? require('./ledger.js') : root.WRLedger;
  const api = factory(F, L);
  if (node) module.exports = api;
  if (root) root.WRDebts = api;
})(typeof window !== 'undefined' ? window : globalThis, function (F, L) {
  'use strict';

  const KINDS = { personal: 'دين شخصي', installment: 'قسط أو سلفة' };
  const PRIORITIES = { urgent: 'عاجل جداً', high: 'مرتفع', medium: 'متوسط', flexible: 'مرن' };
  const PRIORITY_WEIGHT = { urgent: 4, high: 3, medium: 2, flexible: 1 };
  const FLEXIBILITY = { strict: 'التزام صارم', normal: 'مرونة عادية', flexible: 'مرن جداً' };
  const AGREEMENTS = {
    lump: 'سداد كامل دفعة واحدة', fixed: 'أقساط ثابتة', variable: 'دفعات غير ثابتة',
    'when-able': 'عند توفر المال', 'fixed-date': 'موعد سداد محدد', none: 'بدون موعد متفق عليه'
  };
  const ORIGINS = { historical: 'دين سابق (لا يغيّر رصيدي)', received: 'استلمت المبلغ الآن (يدخل لرصيدي)' };
  const STRATEGIES = {
    hybrid: 'الخطة الذكية الهجينة', humane: 'الوعود والأشخاص أولاً', snowball: 'الدين الأصغر أولاً',
    avalanche: 'الدين الأكبر أولاً', proportional: 'توزيع نسبي', custom: 'مبالغ أحددها بنفسي'
  };
  const CATEGORY = { id: 'debt-repay', name: 'سداد ديون', icon: 'receipt', color: '#4F9D69' };
  const DEFAULT_SETTINGS = { strategy: 'hybrid', goalMonths: null, monthlyBudget: null, income: null, essentials: null, fixed: 0, emergency: 0, payday: null, custom: {}, goals: {}, order: [], approved: null };

  const fail = message => { throw new Error(message); };
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
  const validId = v => typeof v === 'string' && ID.test(v) && !['constructor', 'prototype', '__proto__'].includes(v);
  const text = (v, max) => typeof v === 'string' && v.length <= max;
  const name = (v, max = 40) => text(v, max) && v.trim().length > 0;
  const money = (v, zero = false) => Number.isSafeInteger(v) && v >= (zero ? 0 : 1);
  const optionalDate = v => v === null || F.isDate(v);
  const sum = (list, pick = x => x) => list.reduce((n, x) => n + pick(x), 0);
  const clone = v => JSON.parse(JSON.stringify(v));

  const list = state => Array.isArray(state.debts) ? state.debts : [];
  const find = (state, id) => list(state).find(d => d.id === id);
  function settings(state) {
    const saved = record(state.debtSettings) ? state.debtSettings : {};
    return { ...DEFAULT_SETTINGS, ...clone(saved), custom: { ...(saved.custom || {}) }, goals: { ...(saved.goals || {}) }, order: [...(saved.order || [])] };
  }
  /** Rounding unit for suggested savings: the smallest Iraqi banknote (250), otherwise one minor unit. */
  const savingStep = state => state.settings.currency === 'IQD' && F.currency('IQD').dec === 0 ? 250 : 1;
  const roundUp = (value, step) => value <= 0 ? 0 : Math.ceil(value / step) * step;

  // ------------------------------------------------------------------ validation
  const LINKED = 'هذه الحركة مرتبطة بدين. احذفها أو عدّلها من صفحة «ديوني».';
  function validateState(state) {
    const debts = state.debts, prefs = state.debtSettings;
    const accounts = new Map(state.accounts.map(a => [a.id, a]));
    const linkedTx = state.transactions.filter(t => t.debtId !== undefined || t.debtPaymentId !== undefined);
    if (debts === undefined) {
      if (linkedTx.length || state.accounts.some(a => a.debtId !== undefined)) fail('بيانات الديون ناقصة: توجد حركات أو مبالغ معزولة مرتبطة بدين غير موجود.');
      if (prefs !== undefined) validateSettings(prefs, new Set());
      return true;
    }
    if (!Array.isArray(debts)) fail('سجل الديون غير صالح.');
    const ids = new Set(), txById = new Map(state.transactions.map(t => [t.id, t]));
    const usedTx = new Set(), reserveOwners = new Map();
    let held = null;
    for (const d of debts) {
      const label = `بيانات الدين «${record(d) && typeof d.person === 'string' ? d.person : ''}»`;
      if (!record(d) || !validId(d.id) || ids.has(d.id)) fail('معرّف دين غير صالح أو مكرر.');
      ids.add(d.id);
      if (!name(d.person) || !Object.hasOwn(KINDS, d.kind) || !money(d.principal) || !money(d.priorPaid, true) ||
        !F.isDate(d.borrowedOn) || !optionalDate(d.dueDate) || !money(d.minPayment, true) ||
        !Object.hasOwn(PRIORITIES, d.priority) || !Object.hasOwn(FLEXIBILITY, d.flexibility) ||
        !Object.hasOwn(AGREEMENTS, d.agreement) || !Object.hasOwn(ORIGINS, d.origin) ||
        !(d.payDay === null || (Number.isInteger(d.payDay) && d.payDay >= 1 && d.payDay <= 31)) ||
        !text(d.reason, 140) || !text(d.notes, 400) || !F.isDate(d.createdAt) || !optionalDate(d.paidOffAt) ||
        !Array.isArray(d.promises) || !Array.isArray(d.payments)) fail(label + ' غير صالحة.');
      if (d.origin === 'received' && d.priorPaid) fail(label + ': القرض المستلم الآن لا يكون له تسديد سابق.');
      // The money received for a new loan: exactly one linked income transaction, or none if it was unlinked.
      if (d.receiptTxId !== null) {
        const t = txById.get(d.receiptTxId);
        if (!t) fail(LINKED);
        if (d.origin !== 'received' || !t || t.type !== 'income' || t.debtId !== d.id || t.amount !== d.principal) fail(label + ': حركة استلام القرض غير مطابقة.');
        usedTx.add(t.id);
      }
      const promiseIds = new Set();
      for (const p of d.promises) {
        if (!record(p) || !validId(p.id) || promiseIds.has(p.id) || !money(p.amount) || !F.isDate(p.date) || !F.isDate(p.createdAt) || !text(p.note, 140)) fail(label + ': وعد سداد غير صالح.');
        promiseIds.add(p.id);
      }
      const paymentIds = new Set();
      for (const p of d.payments) {
        if (!record(p) || !validId(p.id) || paymentIds.has(p.id) || !money(p.amount) || !F.isDate(p.date) ||
          !money(p.fromReserve, true) || p.fromReserve > p.amount || !Array.isArray(p.txIds) || !p.txIds.length || !text(p.note, 140)) fail(label + ': دفعة غير صالحة.');
        paymentIds.add(p.id);
        let total = 0, reserveTotal = 0;
        for (const id of p.txIds) {
          const t = txById.get(id);
          if (!t) fail(LINKED);
          if (usedTx.has(id) || t.type !== 'expense' || t.debtId !== d.id || t.debtPaymentId !== p.id || t.date !== p.date) fail(label + ': حركات الدفعة غير مطابقة للسجل.');
          usedTx.add(id);
          total += t.amount;
          if (t.accountId === d.reserveId) reserveTotal += t.amount;
        }
        if (total !== p.amount || reserveTotal !== p.fromReserve) fail(label + ': مبلغ الدفعة لا يطابق الحركات المسجلة.');
      }
      const paid = d.priorPaid + sum(d.payments, p => p.amount);
      if (paid > d.principal) fail(label + ': المسدد أكبر من مبلغ الدين.');
      if ((paid === d.principal) !== (d.paidOffAt !== null)) fail(label + ': حالة اكتمال السداد غير مطابقة.');
      if (d.reserveId !== null) {
        const a = accounts.get(d.reserveId);
        if (!a || a.reserveTarget === undefined || a.debtId !== d.id || reserveOwners.has(a.id)) fail(label + ': المبلغ المعزول المرتبط غير صالح.');
        reserveOwners.set(a.id, d.id);
        held ||= L.balances(state).accounts;
        if (held[a.id] < 0) fail(`المبلغ أكبر من الرصيد المعزول لدين «${d.person}».`);
      }
    }
    for (const a of state.accounts) if (a.debtId !== undefined && reserveOwners.get(a.id) !== a.debtId) fail('يوجد مبلغ معزول مرتبط بدين غير موجود.');
    for (const t of linkedTx) if (!usedTx.has(t.id)) fail(LINKED);
    if (prefs !== undefined) validateSettings(prefs, ids);
    return true;
  }
  function validateSettings(s, ids) {
    const nullableMoney = v => v === null || money(v, true);
    if (!record(s) || !Object.hasOwn(STRATEGIES, s.strategy) || !nullableMoney(s.monthlyBudget) || !nullableMoney(s.income) ||
      !nullableMoney(s.essentials) || !money(s.fixed, true) || !money(s.emergency, true) ||
      !(s.payday === null || (Number.isInteger(s.payday) && s.payday >= 1 && s.payday <= 31)) || !record(s.custom) || !Array.isArray(s.order)) fail('إعدادات خطة السداد غير صالحة.');
    if (s.goalMonths !== undefined && s.goalMonths !== null && !(Number.isInteger(s.goalMonths) && s.goalMonths >= 1 && s.goalMonths <= 120)) fail('مدة هدف السداد غير صالحة.');
    for (const [id, v] of Object.entries(s.custom)) if (!ids.has(id) || !money(v, true)) fail('مبالغ الخطة المخصصة غير صالحة.');
    if (s.goals !== undefined && !record(s.goals)) fail('أهداف السداد غير صالحة.');
    for (const [id, v] of Object.entries(s.goals || {})) if (!ids.has(id) || typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) fail('هدف سداد دين غير صالح.');
    if (s.order.some(id => !ids.has(id)) || new Set(s.order).size !== s.order.length) fail('ترتيب أولويات الخطة غير صالح.');
    if (s.approved !== null && (!record(s.approved) || !F.isDate(s.approved.at) || !Object.hasOwn(STRATEGIES, s.approved.strategy) ||
      !money(s.approved.monthlyBudget, true) || !Array.isArray(s.approved.months))) fail('الخطة المعتمدة غير صالحة.');
  }
  L.registerValidator(validateState);

  // ------------------------------------------------------------------ derived figures
  const reserveBalance = (state, debt, balances) => debt.reserveId ? (balances || L.balances(state)).accounts[debt.reserveId] || 0 : 0;

  /** Payments counted toward each promise: payments made on or after the promise was given, oldest promise first. */
  function promiseProgress(debt) {
    const open = [...debt.promises].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt))
      .map(p => ({ ...p, paid: 0 }));
    const payments = [...debt.payments].sort((a, b) => a.date.localeCompare(b.date));
    for (const pay of payments) {
      let left = pay.amount;
      for (const p of open) {
        if (!left) break;
        if (pay.date < p.createdAt || p.paid >= p.amount) continue;
        const used = Math.min(left, p.amount - p.paid);
        p.paid += used; left -= used;
      }
    }
    return open;
  }

  /** The next occurrence (on or after `from`) of a day of the month, clamped to short months. */
  function nextDayOfMonth(from, day) {
    const [y, m] = from.split('-').map(Number);
    for (let i = 0; i < 3; i++) {
      const total = y * 12 + (m - 1) + i, yy = Math.floor(total / 12), mm = total % 12 + 1;
      const d = Math.min(day, F.monthLength(yy, mm));
      const date = `${yy}-${String(mm).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (date >= from) return date;
    }
    return from;
  }
  const previousDayOfMonth = (date, day) => {
    const [y, m] = date.split('-').map(Number), total = y * 12 + (m - 1) - 1;
    const yy = Math.floor(total / 12), mm = total % 12 + 1;
    return `${yy}-${String(mm).padStart(2, '0')}-${String(Math.min(day, F.monthLength(yy, mm))).padStart(2, '0')}`;
  };

  /**
   * Dated commitments still open, earliest first: promises, the agreed due date, and the next fixed installment.
   * A promise falling inside the same installment cycle IS that installment (never counted twice).
   * Money already isolated for the debt is applied to the earliest commitments first.
   */
  function commitments(debt, remaining, reserve, today) {
    if (remaining <= 0) return [];
    const out = [];
    for (const p of promiseProgress(debt)) {
      const unpaid = Math.min(p.amount - p.paid, remaining);
      if (unpaid > 0) out.push({ type: 'promise', id: p.id, date: p.date, amount: unpaid, total: p.amount, paid: p.paid, note: p.note });
    }
    if (debt.agreement === 'fixed' && debt.minPayment && debt.payDay) {
      const due = nextDayOfMonth(today, debt.payDay), cycleStart = F.addDays(previousDayOfMonth(due, debt.payDay), 1);
      const paidInCycle = sum(debt.payments.filter(p => p.date >= cycleStart && p.date <= due), p => p.amount);
      const covered = out.some(c => c.type === 'promise' && c.date >= cycleStart && c.date <= due);
      const amount = Math.min(remaining, Math.max(0, debt.minPayment - paidInCycle));
      if (!covered && amount > 0) out.push({ type: 'installment', id: 'installment', date: due, amount });
      else if (!covered && amount === 0) {
        const next = nextDayOfMonth(F.addDays(due, 1), debt.payDay);
        out.push({ type: 'installment', id: 'installment', date: next, amount: Math.min(remaining, debt.minPayment) });
      }
    }
    if (debt.dueDate) {
      // The full remaining balance is due on the agreed date; earlier dated items are part of it.
      const before = sum(out.filter(c => c.date <= debt.dueDate), c => c.amount);
      const amount = Math.max(0, remaining - before);
      if (amount > 0) out.push({ type: 'due', id: 'due', date: debt.dueDate, amount });
    }
    out.sort((a, b) => a.date.localeCompare(b.date) || (a.type === 'promise' ? -1 : 1));
    let left = reserve;
    for (const c of out) {
      c.isolated = Math.min(left, c.amount); left -= c.isolated;
      c.need = c.amount - c.isolated;
      c.days = F.daysBetween(today, c.date);
      c.overdue = c.days < 0;
    }
    return out;
  }

  /** Every figure shown for one debt. */
  function summary(state, debt, { today = F.today(), balances } = {}) {
    const recorded = sum(debt.payments, p => p.amount);
    const paid = debt.priorPaid + recorded, remaining = debt.principal - paid;
    const reserve = reserveBalance(state, debt, balances);
    const toSave = Math.max(0, remaining - reserve);
    const items = commitments(debt, remaining, reserve, today);
    const next = items[0] || null;
    const last = [...debt.payments].sort((a, b) => b.date.localeCompare(a.date))[0] || null;
    const overdue = items.some(c => c.overdue);
    const status = remaining <= 0 ? 'paid' : overdue ? 'overdue' : next && next.need === 0 ? 'ready' : next && next.days <= 7 ? 'soon' : 'active';
    return {
      debt, id: debt.id, person: debt.person, principal: debt.principal, priorPaid: debt.priorPaid, recorded, paid, remaining,
      reserve, toSave, surplus: Math.max(0, reserve - remaining), progress: debt.principal ? Math.floor(paid / debt.principal * 100) : 0,
      commitments: items, next, last, status, promises: promiseProgress(debt)
    };
  }
  const STATUS = { paid: 'تسدد بالكامل', overdue: 'متأخر', ready: 'المبلغ جاهز', soon: 'موعده قريب', active: 'قيد السداد' };

  function summaries(state, { today = F.today() } = {}) {
    const balances = L.balances(state);
    return list(state).map(d => summary(state, d, { today, balances }));
  }
  /** Totals for the dashboard. Isolated money is counted once: it is part of the reserve, never of «available». */
  function totals(state, { today = F.today() } = {}) {
    const all = summaries(state, { today }), open = all.filter(s => s.remaining > 0);
    const principal = sum(all, s => s.principal), paid = sum(all, s => s.paid), remaining = sum(all, s => s.remaining);
    return {
      all, open, closed: all.filter(s => s.remaining <= 0), principal, paid, remaining,
      isolated: sum(all, s => s.reserve), toSave: sum(open, s => s.toSave), surplus: sum(all, s => s.surplus),
      progress: principal ? Math.floor(paid / principal * 100) : 0,
      people: new Set(open.map(s => s.person.trim())).size, peoplePaid: peoplePaidCount(all)
    };
  }
  function peoplePaidCount(all) {
    const byPerson = new Map();
    for (const s of all.filter(x => x.debt.kind === 'personal')) {
      const key = s.person.trim();
      byPerson.set(key, (byPerson.get(key) ?? true) && s.remaining <= 0);
    }
    return [...byPerson.values()].filter(Boolean).length;
  }
  /** Debts grouped by person (personal) or by lender (installments). */
  function groups(state, { today = F.today(), kind } = {}) {
    const map = new Map();
    for (const s of summaries(state, { today })) {
      if (kind && s.debt.kind !== kind) continue;
      const key = s.person.trim();
      if (!map.has(key)) map.set(key, { person: key, items: [] });
      map.get(key).items.push(s);
    }
    return [...map.values()].map(g => {
      const items = g.items, open = items.filter(s => s.remaining > 0);
      const next = open.flatMap(s => s.commitments.map(c => ({ ...c, debtId: s.id }))).sort((a, b) => a.date.localeCompare(b.date))[0] || null;
      const last = items.map(s => s.last).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date))[0] || null;
      const principal = sum(items, s => s.principal), paid = sum(items, s => s.paid);
      const rank = { overdue: 0, soon: 1, ready: 2, active: 3, paid: 4 };
      const status = items.map(s => s.status).sort((a, b) => rank[a] - rank[b])[0];
      return { person: g.person, items, open, principal, paid, remaining: sum(items, s => s.remaining), reserve: sum(items, s => s.reserve),
        toSave: sum(open, s => s.toSave), progress: principal ? Math.floor(paid / principal * 100) : 0, next, last, status };
    });
  }

  /** The upcoming paydays (salary days) after `from` up to and including `to`. */
  function paydaysBetween(from, to, payday) {
    if (!payday) return [];
    const out = [];
    let d = nextDayOfMonth(F.addDays(from, 1), payday);
    while (d <= to && out.length < 240) { out.push(d); d = nextDayOfMonth(F.addDays(d, 1), payday); }
    return out;
  }
  /** The salary day: chosen in the plan, otherwise the scheduled salary source, otherwise none. */
  function payday(state) {
    const chosen = settings(state).payday;
    if (chosen) return chosen;
    const salary = L.monthlyIncomeSources(state).find(s => !s.virtual && s.day);
    return salary ? salary.day : null;
  }

  /** How to save for one commitment: per day, per week, per salary. No division by zero, no invented dates. */
  function savingPlan(state, commitment, { today = F.today() } = {}) {
    const step = savingStep(state);
    if (!commitment) return { kind: 'none' };
    const need = commitment.need, days = F.daysBetween(today, commitment.date);
    if (need <= 0) return { kind: 'ready', need: 0, days };
    if (days <= 0) return { kind: days < 0 ? 'overdue' : 'today', need, days };
    const weeks = Math.max(1, Math.ceil(days / 7));
    const pays = paydaysBetween(today, commitment.date, payday(state));
    return {
      kind: 'plan', need, days,
      daily: Math.min(need, roundUp(Math.ceil(need / days), step)),
      weekly: Math.min(need, roundUp(Math.ceil(need / weeks), step)), weeks,
      paydays: pays.length, perPayday: pays.length ? Math.min(need, roundUp(Math.ceil(need / pays.length), step)) : null
    };
  }

  // ------------------------------------------------------------------ mutations
  function change(state, fn) {
    const next = clone(state);
    if (!Array.isArray(next.debts)) next.debts = [];
    fn(next);
    L.validate(next);
    return next;
  }
  const mustFind = (state, id) => find(state, id) || fail('هذا الدين غير موجود.');
  const cleanText = (v, max) => (typeof v === 'string' ? v.trim() : '').slice(0, max);

  function normaliseDebt(input, base = {}) {
    const d = { ...base };
    const set = (key, value) => { if (value !== undefined) d[key] = value; };
    set('person', input.person === undefined ? undefined : cleanText(input.person, 40));
    set('kind', input.kind); set('principal', input.principal); set('priorPaid', input.priorPaid);
    set('borrowedOn', input.borrowedOn); set('dueDate', input.dueDate === '' ? null : input.dueDate);
    set('minPayment', input.minPayment); set('priority', input.priority); set('flexibility', input.flexibility);
    set('agreement', input.agreement); set('payDay', input.payDay === '' ? null : input.payDay);
    set('reason', input.reason === undefined ? undefined : cleanText(input.reason, 140));
    set('notes', input.notes === undefined ? undefined : cleanText(input.notes, 400));
    return d;
  }
  function checkDebtInput(d, today) {
    if (!d.person) fail('اكتب اسم الشخص أو الجهة.');
    if (!money(d.principal)) fail('اكتب مبلغ الدين.');
    if (!money(d.priorPaid, true)) fail('المبلغ المسدد سابقاً غير صالح.');
    if (d.priorPaid > d.principal) fail('المسدد سابقاً أكبر من مبلغ الدين.');
    if (!F.isDate(d.borrowedOn)) fail('اختر تاريخ الاستدانة.');
    if (d.borrowedOn > today) fail('تاريخ الاستدانة لا يكون في المستقبل.');
    if (d.dueDate !== null && !F.isDate(d.dueDate)) fail('تاريخ السداد غير صالح.');
    if (d.dueDate !== null && d.dueDate < d.borrowedOn) fail('تاريخ السداد قبل تاريخ الاستدانة.');
    if (d.agreement === 'fixed-date' && !d.dueDate) fail('حدد تاريخ السداد المتفق عليه.');
    if (d.agreement === 'fixed' && !d.minPayment) fail('اكتب مبلغ القسط الثابت.');
    if (d.minPayment > d.principal) fail('مبلغ الدفعة الشهرية أكبر من الدين.');
  }

  /**
   * Adds a debt. `origin: 'historical'` records nothing in the ledger.
   * `origin: 'received'` also records the received money once as income into `accountId`.
   * An optional `promise: {amount, date, note}` is saved with it.
   */
  function addDebt(state, input, { today = F.today(), id = L.uid() } = {}) {
    if (find(state, id)) fail('هذا الدين مسجّل مسبقاً.');
    const debt = normaliseDebt(input, {
      id, kind: 'personal', priorPaid: 0, borrowedOn: today, dueDate: null, minPayment: 0, priority: 'medium', flexibility: 'normal',
      agreement: 'none', payDay: null, reason: '', notes: '', origin: 'historical', receiptTxId: null, reserveId: null,
      promises: [], payments: [], createdAt: today, paidOffAt: null
    });
    debt.origin = Object.hasOwn(ORIGINS, input.origin) ? input.origin : 'historical';
    if (debt.origin === 'received') debt.priorPaid = 0;
    checkDebtInput(debt, today);
    debt.paidOffAt = debt.priorPaid === debt.principal ? today : null;
    let next = state;
    if (debt.origin === 'received') {
      let accountId = input.accountId;
      if (L.unifiedWallet(next) && !accountId) ({ state: next, accountId } = L.ensureWallet(next));
      if (!next.accounts.some(a => a.id === accountId && !a.archived && a.reserveTarget === undefined)) fail('اختر الحساب الذي استلمت فيه المبلغ.');
      const tx = L.prepareTransaction(next, { type: 'income', date: debt.borrowedOn, amount: debt.principal, accountId, sourceId: null,
        inferIncomeSource: false, note: cleanText('استلام دين من ' + debt.person, 140), debtId: id }, { today });
      debt.receiptTxId = tx.id;
      next = change(next, s => { s.transactions.push(tx); s.debts.push(debt); });
    } else next = change(next, s => { s.debts.push(debt); });
    if (input.promise && input.promise.amount) next = addPromise(next, id, input.promise, { today });
    return { state: next, debt: find(next, id) };
  }

  /** Edits the agreement. Financial history (payments, isolated money, the receipt) is kept as is. */
  function updateDebt(state, id, input, { today = F.today() } = {}) {
    const current = mustFind(state, id);
    const changes = normaliseDebt(input);
    if (current.receiptTxId && changes.principal !== undefined && changes.principal !== current.principal) fail('مبلغ هذا الدين مرتبط بحركة الاستلام. عدّل الحركة بحذف الدين وإعادة تسجيله.');
    if (current.receiptTxId && changes.borrowedOn !== undefined && changes.borrowedOn !== current.borrowedOn) fail('تاريخ هذا الدين مرتبط بحركة الاستلام.');
    if (current.origin === 'received' && changes.priorPaid) fail('القرض المستلم الآن لا يكون له تسديد سابق.');
    return change(state, s => {
      const d = s.debts.find(x => x.id === id);
      Object.assign(d, changes);
      checkDebtInput(d, today);
      const paid = d.priorPaid + sum(d.payments, p => p.amount);
      if (paid > d.principal) fail('مبلغ الدين أقل من المسدد منه.');
      d.paidOffAt = paid === d.principal ? (d.paidOffAt || today) : null;
      // A reserve archived at pay-off becomes usable again if the debt reopens.
      if (paid < d.principal && d.reserveId) { const a = s.accounts.find(x => x.id === d.reserveId); if (a) a.archived = false; }
    });
  }

  /** Removes a debt that has no recorded payments and no isolated money. A received loan keeps its income transaction (unlinked). */
  /**
   * Deletes a debt. With `withPayments`, its payments are deleted in the same step: their expense
   * transactions go and the money returns to where it was paid from, exactly like removing each payment.
   */
  function removeDebt(state, id, { withPayments = false } = {}) {
    const debt = mustFind(state, id);
    if (debt.payments.length && !withPayments) fail('لهذا الدين دفعات مسجلة. احذف الدفعات أولاً حتى لا يضيع السجل المالي.');
    if (debt.payments.some(p => p.fromReserve > 0)) fail('بعض دفعات هذا الدين من مبلغ معزول. احذف هذه الدفعات من التفاصيل ورجّع المعزول، ثم احذف الدين.');
    for (const p of debt.payments) for (const txId of p.txIds) L.checkDate(state, state.transactions.find(t => t.id === txId).date);
    if (reserveBalance(state, debt)) fail('رجّع المبلغ المعزول لهذا الدين أولاً.');
    const paymentTx = new Set(debt.payments.flatMap(p => p.txIds));
    return change(state, s => {
      if (paymentTx.size) s.transactions = s.transactions.filter(t => !paymentTx.has(t.id));
      if (debt.receiptTxId) { const t = s.transactions.find(x => x.id === debt.receiptTxId); delete t.debtId; }
      if (debt.reserveId) {
        const used = s.transactions.some(t => t.accountId === debt.reserveId || t.toAccountId === debt.reserveId);
        if (used) { const a = s.accounts.find(x => x.id === debt.reserveId); a.archived = true; delete a.debtId; }
        else s.accounts = s.accounts.filter(a => a.id !== debt.reserveId);
      }
      s.debts = s.debts.filter(d => d.id !== id);
      const prefs = s.debtSettings;
      if (prefs) { delete prefs.custom[id]; if (prefs.goals) delete prefs.goals[id]; prefs.order = prefs.order.filter(x => x !== id); }
    });
  }

  function addPromise(state, debtId, { amount, date, note = '' }, { today = F.today(), id = L.uid() } = {}) {
    const debt = mustFind(state, debtId), s = summary(state, debt, { today });
    if (!money(amount)) fail('اكتب مبلغ الوعد.');
    if (!F.isDate(date)) fail('اختر تاريخ الوعد.');
    if (date < today) fail('تاريخ الوعد لا يكون في الماضي.');
    if (s.remaining <= 0) fail('هذا الدين مسدد بالكامل.');
    const open = sum(s.promises.filter(p => p.paid < p.amount), p => p.amount - p.paid);
    if (open + amount > s.remaining) fail(`مجموع الوعود المفتوحة أكبر من المتبقي (${F.formatAmount(s.remaining, F.currency(state.settings.currency).dec, state.settings.digits)}).`);
    return change(state, st => { st.debts.find(d => d.id === debtId).promises.push({ id, amount, date, note: cleanText(note, 140), createdAt: today }); });
  }
  function removePromise(state, debtId, promiseId) {
    const debt = mustFind(state, debtId);
    if (!debt.promises.some(p => p.id === promiseId)) fail('الوعد غير موجود.');
    return change(state, s => { const d = s.debts.find(x => x.id === debtId); d.promises = d.promises.filter(p => p.id !== promiseId); });
  }

  /** Creates (or reopens) the reserve account that holds money isolated for a debt. */
  function ensureReserve(state, debtId) {
    const debt = mustFind(state, debtId);
    const existing = debt.reserveId && state.accounts.find(a => a.id === debt.reserveId);
    if (existing && !existing.archived) return { state, reserveId: existing.id };
    return { state: change(state, s => {
      const d = s.debts.find(x => x.id === debtId);
      if (existing) { s.accounts.find(a => a.id === existing.id).archived = false; return; }
      const taken = new Set(s.accounts.filter(a => !a.archived).map(a => a.name));
      const base = ('سداد ' + d.person).slice(0, 34);
      let label = base, n = 2;
      while (taken.has(label)) label = `${base} ${n++}`;
      const reserveId = L.uid();
      s.accounts.push({ id: reserveId, name: label, opening: 0, archived: false, reserveTarget: 0, debtId });
      d.reserveId = reserveId;
    }), reserveId: existing ? existing.id : null };
  }

  /** Moves available money into the debt's reserve. Never more than is available, never more than the debt still needs. */
  function isolate(state, debtId, amount, { accountId, today = F.today() } = {}) {
    const debt = mustFind(state, debtId), s = summary(state, debt, { today });
    if (!money(amount)) fail('اكتب مبلغاً أكبر من صفر.');
    if (s.remaining <= 0) fail('هذا الدين مسدد بالكامل.');
    if (amount > s.toSave) fail(s.toSave ? 'المبلغ أكبر من الباقي المطلوب توفيره لهذا الدين.' : 'المبلغ المعزول يغطي الدين بالكامل.');
    let next = ensureReserve(state, debtId).state;
    const reserveId = find(next, debtId).reserveId;
    next = L.moveReserve(next, reserveId, 'fund', amount, { accountId, today });
    return next;
  }
  /** Returns isolated money to available money. Never more than is isolated. */
  function release(state, debtId, amount, { accountId, today = F.today() } = {}) {
    const debt = mustFind(state, debtId), held = reserveBalance(state, debt);
    if (!money(amount)) fail('اكتب مبلغاً أكبر من صفر.');
    if (!debt.reserveId || !held) fail('لا يوجد مبلغ معزول لهذا الدين.');
    if (amount > held) fail('المبلغ أكبر من المبلغ المعزول لهذا الدين.');
    let next = state;
    const reserve = state.accounts.find(a => a.id === debt.reserveId);
    if (reserve.archived) next = change(next, st => { st.accounts.find(a => a.id === debt.reserveId).archived = false; });
    next = L.moveReserve(next, debt.reserveId, 'withdraw', amount, { accountId, today });
    if (summary(next, find(next, debtId), { today }).remaining <= 0 && !reserveBalance(next, find(next, debtId))) {
      next = change(next, st => { st.accounts.find(a => a.id === debt.reserveId).archived = true; });
    }
    return next;
  }

  /** The money that can pay a debt now, without counting isolated money twice. */
  function availableFor(state, accountId) {
    const b = L.balances(state);
    if (L.unifiedWallet(state)) return L.walletTotals(state, b).available;
    return b.accounts[accountId] ?? 0;
  }

  function ensureCategory(state) {
    const active = state.categories.find(c => !c.archived && (c.id === CATEGORY.id || c.name === CATEGORY.name));
    if (active) return { state, categoryId: active.id };
    const archived = state.categories.find(c => c.id === CATEGORY.id);
    if (archived) return { state: L.saveCategory(state, { id: CATEGORY.id, archived: false }), categoryId: CATEGORY.id };
    return { state: L.saveCategory(state, { ...CATEGORY, budget: 0, archived: false }), categoryId: CATEGORY.id };
  }

  /**
   * Records a real repayment. `fromReserve` comes from the debt's isolated money, the rest from available money
   * (`accountId` when balances are split by account). `id` is created when the payment form opens, so a double
   * tap or a resubmission can never record the same payment twice.
   */
  function pay(state, debtId, { id, amount, fromReserve = 0, date, accountId, note = '' }, { today = F.today() } = {}) {
    const debt = mustFind(state, debtId);
    if (!validId(id)) fail('معرّف الدفعة غير صالح.');
    if (list(state).some(d => d.payments.some(p => p.id === id))) fail('هذه الدفعة مسجلة مسبقاً.');
    const s = summary(state, debt, { today });
    if (!money(amount)) fail('اكتب مبلغ الدفعة.');
    if (!money(fromReserve, true) || fromReserve > amount) fail('المبلغ من المعزول غير صالح.');
    if (s.remaining <= 0) fail('هذا الدين مسدد بالكامل.');
    if (amount > s.remaining) fail('الدفعة أكبر من المتبقي من الدين.');
    if (fromReserve > s.reserve) fail('المبلغ أكبر من المعزول لهذا الدين.');
    date = date || today;
    if (date < debt.borrowedOn) fail('تاريخ الدفعة قبل تاريخ الاستدانة.');
    const fromAvailable = amount - fromReserve;
    let next = state;
    if (fromAvailable) {
      if (L.unifiedWallet(next)) { if (!accountId) ({ state: next, accountId } = L.ensureWallet(next)); }
      if (!next.accounts.some(a => a.id === accountId && !a.archived && a.reserveTarget === undefined)) fail('اختر الحساب الذي دفعت منه.');
      if (fromAvailable > availableFor(next, accountId)) fail('المبلغ أكبر من المتاح للصرف. اعزل أو استخدم المبلغ المعزول.');
    }
    let categoryId;
    ({ state: next, categoryId } = ensureCategory(next));
    if (fromReserve && next.accounts.find(a => a.id === debt.reserveId)?.archived) next = change(next, st => { st.accounts.find(a => a.id === debt.reserveId).archived = false; });
    const label = cleanText(`سداد ${debt.person}${note ? ' · ' + note : ''}`, 140);
    const txs = [];
    if (fromReserve) txs.push(L.prepareTransaction(next, { type: 'expense', date, amount: fromReserve, accountId: debt.reserveId, categoryId, note: label, debtId, debtPaymentId: id }, { today }));
    if (fromAvailable) txs.push(L.prepareTransaction(next, { type: 'expense', date, amount: fromAvailable, accountId, categoryId, note: label, debtId, debtPaymentId: id }, { today }));
    return change(next, st => {
      st.transactions.push(...txs);
      const d = st.debts.find(x => x.id === debtId);
      d.payments.push({ id, date, amount, fromReserve, txIds: txs.map(t => t.id), note: cleanText(note, 140) });
      const paid = d.priorPaid + sum(d.payments, p => p.amount);
      if (paid === d.principal) {
        d.paidOffAt = date > d.createdAt ? date : d.createdAt;
        // An emptied reserve of a finished debt is archived; leftover money stays visible until returned.
        const reserve = d.reserveId && st.accounts.find(a => a.id === d.reserveId);
        if (reserve && !L.balances(st).accounts[reserve.id]) reserve.archived = true;
      }
    });
  }

  /** Deletes a recorded payment and its ledger transactions together (a correction, with the user's confirmation). */
  function removePayment(state, debtId, paymentId) {
    const debt = mustFind(state, debtId), payment = debt.payments.find(p => p.id === paymentId);
    if (!payment) fail('الدفعة غير موجودة.');
    for (const id of payment.txIds) L.checkDate(state, state.transactions.find(t => t.id === id).date);
    return change(state, s => {
      const ids = new Set(payment.txIds);
      s.transactions = s.transactions.filter(t => !ids.has(t.id));
      const d = s.debts.find(x => x.id === debtId);
      d.payments = d.payments.filter(p => p.id !== paymentId);
      d.paidOffAt = null;
      if (d.reserveId) s.accounts.find(a => a.id === d.reserveId).archived = false;
    });
  }

  /** Saves plan preferences only. No money moves. */
  function saveSettings(state, changes) {
    return change(state, s => {
      const current = settings(s), next = { ...current, ...clone(changes) };
      for (const key of Object.keys(next)) if (!Object.hasOwn(DEFAULT_SETTINGS, key)) delete next[key];
      s.debtSettings = next;
    });
  }

  // ------------------------------------------------------------------ capacity, history, reminders
  /** Monthly figures from complete past financial months; debt receipts and repayments are left out. */
  function history(state, { today = F.today(), months = 3 } = {}) {
    const current = L.currentKey(state, today), rows = [];
    const first = state.transactions.reduce((d, t) => t.date < d ? t.date : d, today);
    for (let i = 1; i <= months; i++) {
      const key = F.shiftKey(current, -i), p = F.periodByKey(key, state.settings.monthStartDay);
      if (p.end < first) break;
      const txs = L.transactionsIn(state, key).filter(t => t.debtId === undefined);
      rows.push({ key, income: sum(txs.filter(t => t.type === 'income'), t => t.amount), expense: sum(txs.filter(t => t.type === 'expense'), t => t.amount) });
    }
    return rows;
  }
  /**
   * Estimated monthly capacity to repay = expected income − essential spending − other fixed commitments − emergency reserve.
   * Expected income is never treated as money available now. Before the first closed month there is no spending
   * history, so the monthly budgets stand for the living costs: a first month never looks like all income is free.
   */
  function capacity(state, { today = F.today() } = {}) {
    const prefs = settings(state), past = history(state, { today });
    const avg = key => past.length ? Math.round(sum(past, r => r[key]) / past.length) : null;
    const scheduled = sum(state.incomeSources.filter(s => !s.archived && s.day !== null), s => s.amount);
    const incomeEstimate = avg('income') || scheduled || 0;
    const income = prefs.income ?? incomeEstimate;
    const planned = sum(state.categories.filter(c => !c.archived && c.id !== CATEGORY.id), c => c.budget || 0);
    const essentials = prefs.essentials ?? (past.length ? avg('expense') : planned);
    const value = Math.max(0, income - essentials - prefs.fixed - prefs.emergency);
    const budget = prefs.monthlyBudget ?? value;
    const b = L.balances(state);
    const isolated = sum(list(state), d => reserveBalance(state, d, b));
    return {
      income, incomeSource: prefs.income !== null ? 'manual' : past.length && avg('income') ? 'history' : scheduled ? 'sources' : 'none',
      essentials, essentialsSource: prefs.essentials !== null ? 'manual' : past.length ? 'history' : planned ? 'budgets' : 'none', months: past.length,
      fixed: prefs.fixed, emergency: prefs.emergency, capacity: value, budget, budgetSource: prefs.monthlyBudget !== null ? 'manual' : 'capacity',
      overBy: Math.max(0, budget - value), availableNow: L.walletTotals(state, b).available, isolated
    };
  }

  /** Real payments per calendar month (for the journey chart), oldest first. */
  function paidByMonth(state, { today = F.today(), months = 6 } = {}) {
    const out = [];
    for (let i = months - 1; i >= 0; i--) {
      const key = F.shiftKey(today.slice(0, 7), -i);
      const amount = sum(list(state).flatMap(d => d.payments).filter(p => p.date.slice(0, 7) === key), p => p.amount);
      out.push({ key, amount });
    }
    return out;
  }
  /** Total remaining at the end of each past calendar month since the first debt was recorded. */
  function remainingHistory(state, { today = F.today(), months = 12 } = {}) {
    const debts = list(state);
    if (!debts.length) return [];
    const start = debts.reduce((d, x) => x.createdAt < d ? x.createdAt : d, today).slice(0, 7);
    const out = [];
    for (let key = start, n = 0; key <= today.slice(0, 7) && n < 240; key = F.shiftKey(key, 1), n++) {
      const end = key === today.slice(0, 7) ? today : F.addDays(F.shiftKey(key, 1) + '-01', -1);
      const remaining = sum(debts.filter(d => d.createdAt <= end), d => d.principal - d.priorPaid - sum(d.payments.filter(p => p.date <= end), p => p.amount));
      out.push({ key, remaining });
    }
    return out.slice(-months);
  }

  /** In-app reminders, at a few fixed thresholds only, so the same reminder never repeats every hour. */
  function reminders(state, { today = F.today() } = {}) {
    const out = [];
    for (const s of summaries(state, { today })) {
      const who = s.person;
      if (s.remaining <= 0) {
        if (s.debt.paidOffAt && F.daysBetween(s.debt.paidOffAt, today) <= 3) out.push({ id: `debt:done:${s.id}`, kind: 'debt', debtId: s.id, tone: 'ok', date: s.debt.paidOffAt, days: 0, title: `مبروك! تسدد دين ${who} بالكامل` + (s.surplus ? '، رجّع الباقي المعزول' : '') });
        continue;
      }
      for (const c of s.commitments) {
        const label = c.type === 'promise' ? 'وعد سداد' : c.type === 'installment' ? 'قسط' : 'موعد سداد';
        if (c.overdue) {
          const week = Math.floor(-c.days / 7);
          out.push({ id: `debt:late:${s.id}:${c.type}:${c.id}:${c.date}:${week}`, kind: 'debt', debtId: s.id, tone: 'over', date: c.date, days: c.days, amount: c.need, title: `فات ${label} ${who} من ${-c.days} يوم` });
          continue;
        }
        const bucket = c.days === 0 ? 'd0' : c.days === 1 ? 'd1' : c.days <= 3 ? 'd3' : c.days <= 7 ? 'd7' : null;
        if (!bucket) continue;
        if (c.need === 0) out.push({ id: `debt:ready:${s.id}:${c.type}:${c.id}:${c.date}`, kind: 'debt', debtId: s.id, tone: 'ok', date: c.date, days: c.days, amount: c.amount, title: `مبلغ ${label} ${who} جاهز ومعزول` });
        else out.push({ id: `debt:due:${s.id}:${c.type}:${c.id}:${c.date}:${bucket}`, kind: 'debt', debtId: s.id, tone: c.days <= 1 ? 'over' : 'warn', date: c.date, days: c.days, amount: c.need,
          title: c.days === 0 ? `اليوم ${label} ${who}` : c.days === 1 ? `باچر ${label} ${who}` : `باقي ${c.days} أيام على ${label} ${who}` });
        if (c.need > 0 && c.isolated > 0 && c.days <= 3) out.push({ id: `debt:short:${s.id}:${c.id}:${c.date}`, kind: 'debt', debtId: s.id, tone: 'warn', date: c.date, days: c.days, amount: c.need, title: `المعزول لـ ${who} ما يكفي، ناقص` });
      }
    }
    return out;
  }

  return { KINDS, PRIORITIES, PRIORITY_WEIGHT, FLEXIBILITY, AGREEMENTS, ORIGINS, STRATEGIES, STATUS, CATEGORY, DEFAULT_SETTINGS,
    list, find, settings, savingStep, roundUp, validateState, summary, summaries, totals, groups, commitments, promiseProgress,
    nextDayOfMonth, paydaysBetween, payday, savingPlan, reserveBalance, availableFor,
    addDebt, updateDebt, removeDebt, addPromise, removePromise, isolate, release, pay, removePayment, saveSettings,
    history, capacity, paidByMonth, remainingHistory, reminders };
});
