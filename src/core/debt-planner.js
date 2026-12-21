/* دبّرها — debt-planner.js
 * Debt repayment planning engine (local, rule based, no network).
 *
 * The plan is a month-by-month simulation over financial months:
 *  1. Each month gets cash = the monthly amount set for debts (+ any extra payment that month).
 *     The current month gets only what is left after what was already paid or isolated in it.
 *  2. Money already isolated for a debt counts as already set aside for it.
 *  3. Required amounts come first: overdue items, promises, agreed dates and monthly minimums.
 *     A promise and an installment in the same month are one obligation (the larger), never the sum.
 *     If cash is short, the deficit is reported; the plan never spends money it does not have.
 *  4. Remaining cash is distributed by the chosen strategy.
 * Nothing here records a transaction or changes a balance.
 */
(function (root, factory) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const F = node ? require('./format.js') : root.WRFormat;
  const L = node ? require('./ledger.js') : root.WRLedger;
  const D = node ? require('./debts.js') : root.WRDebts;
  const api = factory(F, L, D);
  if (node) module.exports = api;
  if (root) root.WRDebtPlanner = api;
})(typeof window !== 'undefined' ? window : globalThis, function (F, L, D) {
  'use strict';

  const HORIZON = 120;
  const FLEX_WEIGHT = { strict: 2, normal: 1, flexible: 0 };
  const sum = (list, pick = x => x) => list.reduce((n, x) => n + pick(x), 0);
  const money = v => Number.isSafeInteger(v) && v >= 0;

  /** Money put toward debts inside a financial month: payments from available money plus net isolation. */
  function committedIn(state, key) {
    const p = F.periodByKey(key, state.settings.monthStartDay);
    const reserves = new Set(D.list(state).map(d => d.reserveId).filter(Boolean));
    let total = 0;
    for (const d of D.list(state)) for (const pay of d.payments) if (pay.date >= p.start && pay.date <= p.end) total += pay.amount - pay.fromReserve;
    for (const t of state.transactions) {
      if (t.type !== 'transfer' || t.date < p.start || t.date > p.end) continue;
      if (reserves.has(t.toAccountId) && !reserves.has(t.accountId)) total += t.amount;
      if (reserves.has(t.accountId) && !reserves.has(t.toAccountId)) total -= t.amount;
    }
    return total;
  }

  /** Largest-remainder split of `amount` by `weights`, never above each cap; the parts always add up exactly. */
  function proportional(amount, items) {
    const out = new Map(items.map(i => [i.id, 0]));
    let left = amount, active = items.filter(i => i.cap > 0 && i.weight > 0);
    // Each round either hands out everything or fills at least one cap, so the loop always ends.
    while (left > 0 && active.length) {
      const total = active.reduce((n, i) => n + BigInt(i.weight), 0n);
      const shares = active.map(i => {
        const exact = BigInt(left) * BigInt(i.weight);
        return { i, whole: Number(exact / total), rest: exact % total };
      });
      let given = 0;
      for (const s of shares) { const v = Math.min(s.whole, s.i.cap - out.get(s.i.id)); out.set(s.i.id, out.get(s.i.id) + v); given += v; }
      let rest = left - given;
      // What rounding left goes one minor unit at a time to the largest remainders.
      shares.sort((a, b) => (b.rest > a.rest ? 1 : b.rest < a.rest ? -1 : a.i.id < b.i.id ? -1 : 1));
      for (const s of shares) {
        if (!rest) break;
        if (out.get(s.i.id) < s.i.cap) { out.set(s.i.id, out.get(s.i.id) + 1); rest--; }
      }
      left = rest;
      active = active.filter(i => out.get(i.id) < i.cap);
    }
    return out;
  }

  /** Inputs for one debt, from the stored debt and its live summary. */
  function debtInputs(state, today) {
    const key = L.currentKey(state, today), p = F.periodByKey(key, state.settings.monthStartDay);
    return D.summaries(state, { today }).filter(s => s.remaining > 0).map((s, index) => {
      const d = s.debt;
      const paidThisMonth = sum(d.payments.filter(x => x.date >= p.start && x.date <= p.end), x => x.amount);
      return {
        id: s.id, person: s.person, kind: d.kind, index, remaining: s.remaining, held: Math.min(s.reserve, s.remaining),
        priority: d.priority, flexibility: d.flexibility, agreement: d.agreement, minPayment: d.minPayment,
        dueDate: d.dueDate, paidThisMonth, promises: s.commitments.filter(c => c.type === 'promise').map(c => ({ date: c.date, amount: c.amount })),
        next: s.commitments[0] || null
      };
    });
  }

  /** Cumulative amount that must be paid by the end of month `m` (0 = current month). */
  function obligation(debt, m, end) {
    const promised = sum(debt.promises.filter(p => p.date <= end), p => p.amount);
    const minimum = debt.minPayment ? Math.max(0, debt.minPayment * (m + 1) - Math.min(debt.minPayment, debt.paidThisMonth)) : 0;
    const due = debt.dueDate && debt.dueDate <= end ? debt.remaining : 0;
    return Math.min(debt.remaining, Math.max(promised, minimum, due));
  }

  /** Why a debt sits where it does. Codes are rendered as text by the interface. */
  function reasons(debt, strategy, today) {
    const out = [];
    const n = debt.next;
    if (n && n.days < 0) out.push({ code: 'overdue', date: n.date, days: -n.days });
    else if (n && n.type === 'promise') out.push({ code: 'promise', date: n.date, amount: n.amount, days: n.days });
    else if (n && n.type === 'due') out.push({ code: 'due', date: n.date, days: n.days });
    else if (n && n.type === 'installment') out.push({ code: 'installment', date: n.date, amount: n.amount });
    if (debt.minPayment && !(n && n.type === 'installment')) out.push({ code: 'minimum', amount: debt.minPayment });
    if (['hybrid', 'humane'].includes(strategy) && debt.priority !== 'medium') out.push({ code: 'priority', priority: debt.priority });
    if (strategy === 'hybrid' && debt.flexibility === 'strict') out.push({ code: 'strict' });
    if (strategy === 'hybrid' && debt.flexibility === 'flexible') out.push({ code: 'flexible' });
    if (strategy === 'snowball') out.push({ code: 'smallest', amount: debt.remaining });
    if (strategy === 'avalanche') out.push({ code: 'largest', amount: debt.remaining });
    if (!out.length) out.push({ code: 'no-date' });
    return out;
  }

  function nextDate(debt) { return debt.next ? debt.next.date : '9999-12-31'; }
  /** Hybrid score: commitments and their nearness first, then priority, then how strict the creditor is. */
  function hybridScore(debt, today) {
    const n = debt.next;
    const urgency = n ? (n.days < 0 ? 400 : Math.max(0, 180 - n.days) * 2) : 0;
    return urgency + D.PRIORITY_WEIGHT[debt.priority] * 60 + FLEX_WEIGHT[debt.flexibility] * 25 + (debt.minPayment ? 10 : 0);
  }
  function rank(debts, strategy, order, today) {
    const list = [...debts];
    const byPriority = (a, b) => D.PRIORITY_WEIGHT[b.priority] - D.PRIORITY_WEIGHT[a.priority];
    if (order && order.length && ['hybrid', 'humane', 'custom'].includes(strategy)) {
      const pos = id => { const i = order.indexOf(id); return i < 0 ? Infinity : i; };
      return list.sort((a, b) => pos(a.id) - pos(b.id) || a.index - b.index);
    }
    if (strategy === 'humane') return list.sort((a, b) => (a.next ? 0 : 1) - (b.next ? 0 : 1) || nextDate(a).localeCompare(nextDate(b)) || byPriority(a, b) || a.index - b.index);
    if (strategy === 'snowball') return list.sort((a, b) => a.remaining - b.remaining || a.index - b.index);
    if (strategy === 'avalanche') return list.sort((a, b) => b.remaining - a.remaining || a.index - b.index);
    if (strategy === 'hybrid') return list.sort((a, b) => hybridScore(b, today) - hybridScore(a, today) || a.remaining - b.remaining || a.index - b.index);
    return list.sort((a, b) => a.index - b.index);
  }

  /**
   * Builds a plan. Options (all optional): strategy, monthlyBudget, extra [{key, amount}], custom {debtId: amount},
   * order [debtIds], today. Defaults come from the saved plan settings and the capacity estimate.
   */
  function plan(state, options = {}) {
    const today = options.today || F.today();
    const prefs = D.settings(state);
    const strategy = Object.hasOwn(D.STRATEGIES, options.strategy) ? options.strategy : prefs.strategy;
    const cap = D.capacity(state, { today });
    const budget = money(options.monthlyBudget) ? options.monthlyBudget : cap.budget;
    const custom = options.custom || prefs.custom, order = options.order || prefs.order;
    const extras = (options.extra || []).filter(x => money(x.amount) && x.amount > 0);
    const debts = debtInputs(state, today);
    const startKey = L.currentKey(state, today);
    const usedThisMonth = Math.max(0, committedIn(state, startKey));
    const ranked = rank(debts, strategy, order, today);
    const result = {
      strategy, budget, capacity: cap, months: [], timeline: [], payoffKey: null, monthsToFree: null, status: 'ok',
      firstMonthCash: 0, totalDeficit: 0, customOver: 0, usedThisMonth,
      order: ranked.map((d, i) => ({ id: d.id, person: d.person, position: i + 1, remaining: d.remaining, held: d.held, reasons: reasons(d, strategy, today) })),
      debts: new Map(debts.map(d => [d.id, { id: d.id, person: d.person, remaining: d.remaining, held: d.held, payoffKey: d.held >= d.remaining ? startKey : null, first: 0, firstRequired: 0 }]))
    };
    if (!debts.length) { result.status = 'done'; return finish(result); }
    const given = new Map(debts.map(d => [d.id, d.held]));
    const owed = d => d.remaining - given.get(d.id);
    if (strategy === 'custom') result.customOver = Math.max(0, sum(debts, d => Math.min(custom[d.id] || 0, d.remaining)) - budget);

    for (let m = 0; m < HORIZON; m++) {
      if (debts.every(d => owed(d) <= 0)) break;
      const key = F.shiftKey(startKey, m), p = F.periodByKey(key, state.settings.monthStartDay);
      const extra = sum(extras.filter(x => (x.key || startKey) === key), x => x.amount);
      let cash = (m === 0 ? Math.max(0, budget - usedThisMonth) : budget) + extra;
      const futureCash = budget > 0 || extras.some(x => (x.key || startKey) > key);
      const month = { key, start: m === 0 ? today : p.start, end: p.end, cash, required: 0, deficit: 0, unallocated: 0, allocations: {} };
      const give = (d, amount, required = 0) => {
        if (!amount && !required) return;
        const a = month.allocations[d.id] ||= { amount: 0, required: 0 };
        a.amount += amount; a.required += required;
        given.set(d.id, given.get(d.id) + amount);
        cash -= amount;
      };
      // 1. Required amounts, earliest date first, then priority.
      const needs = debts.map(d => ({ d, need: Math.min(owed(d), Math.max(0, obligation(d, m, p.end) - given.get(d.id))) })).filter(x => x.need > 0)
        .sort((a, b) => nextDate(a.d).localeCompare(nextDate(b.d)) || D.PRIORITY_WEIGHT[b.d.priority] - D.PRIORITY_WEIGHT[a.d.priority] || FLEX_WEIGHT[b.d.flexibility] - FLEX_WEIGHT[a.d.flexibility]);
      month.required = sum(needs, x => x.need);
      if (strategy === 'custom') {
        for (const d of ranked) {
          const want = Math.min(custom[d.id] || 0, owed(d), cash);
          const req = needs.find(x => x.d === d)?.need || 0;
          give(d, want, req);
        }
        month.deficit = sum(needs, x => Math.max(0, x.need - (month.allocations[x.d.id]?.amount || 0)));
      } else {
        for (const x of needs) give(x.d, Math.min(x.need, cash), x.need);
        month.deficit = Math.max(0, month.required - sum(Object.values(month.allocations), a => a.amount));
        // 2. Extra money by strategy.
        if (cash > 0) {
          if (strategy === 'proportional') {
            const split = proportional(cash, debts.map(d => ({ id: d.id, weight: Math.max(0, owed(d)), cap: Math.max(0, owed(d)) })));
            for (const d of debts) give(d, split.get(d.id) || 0);
          } else {
            const order2 = strategy === 'snowball' ? [...debts].sort((a, b) => owed(a) - owed(b) || a.index - b.index)
              : strategy === 'avalanche' ? [...debts].sort((a, b) => owed(b) - owed(a) || a.index - b.index) : ranked;
            for (const d of order2) { if (!cash) break; give(d, Math.min(owed(d), cash)); }
          }
        }
      }
      month.unallocated = cash;
      result.totalDeficit += month.deficit;
      if (m === 0) result.firstMonthCash = month.cash;
      for (const d of debts) {
        const info = result.debts.get(d.id);
        if (m === 0) { info.first = month.allocations[d.id]?.amount || 0; info.firstRequired = month.allocations[d.id]?.required || 0; }
        if (!info.payoffKey && owed(d) <= 0) info.payoffKey = key;
      }
      result.months.push(month);
      result.timeline.push({ key, remaining: sum(debts, d => Math.max(0, owed(d))) });
      // Without money in later months the debts would never be finished: stop instead of inventing a date.
      if (!futureCash) break;
    }
    if (debts.every(d => owed(d) <= 0)) {
      result.payoffKey = [...result.debts.values()].reduce((k, d) => d.payoffKey > k ? d.payoffKey : k, startKey);
      result.monthsToFree = monthsBetween(startKey, result.payoffKey) + 1;
    } else result.status = result.months.length >= HORIZON ? 'too-long' : 'no-capacity';
    return finish(result);
  }
  function finish(result) {
    result.debts = [...result.debts.values()];
    result.firstDeficit = result.months[0]?.deficit || 0;
    return result;
  }
  const monthsBetween = (a, b) => { const [ya, ma] = a.split('-').map(Number), [yb, mb] = b.split('-').map(Number); return (yb - ya) * 12 + (mb - ma); };

  /** A snapshot of the plan the user approves: its monthly totals, for comparing plan and execution later. */
  function snapshot(result, today) {
    return { at: today, strategy: result.strategy, monthlyBudget: result.budget,
      months: result.months.slice(0, 12).map(m => ({ key: m.key, amount: sum(Object.values(m.allocations), a => a.amount) })) };
  }
  /** Approved plan vs what was actually paid or isolated, for months up to the current one. */
  function compare(state, { today = F.today() } = {}) {
    const approved = D.settings(state).approved;
    if (!approved) return null;
    const current = L.currentKey(state, today);
    const rows = approved.months.filter(m => m.key <= current).map(m => {
      const actual = committedIn(state, m.key);
      return { key: m.key, planned: m.amount, actual, gap: actual - m.amount };
    });
    return { approved, rows };
  }

  /**
   * Plain rule-based guidance computed from the real figures above. Each message carries the numbers it is
   * built from; nothing here is an external AI.
   */
  function insights(state, { today = F.today(), result = plan(state, { today }) } = {}) {
    const out = [];
    const all = D.summaries(state, { today }).filter(s => s.remaining > 0);
    for (const s of all) {
      for (const c of s.commitments) {
        if (c.overdue) out.push({ code: 'overdue', tone: 'over', weight: 100 + Math.min(60, -c.days), debtId: s.id, person: s.person, type: c.type, days: -c.days, amount: c.need, date: c.date });
        else if (c.need === 0) out.push({ code: 'ready', tone: 'ok', weight: 70 - Math.min(40, c.days), debtId: s.id, person: s.person, type: c.type, amount: c.amount, date: c.date, days: c.days });
        else if (c.days <= 30) {
          const save = D.savingPlan(state, c, { today });
          out.push({ code: 'save', tone: c.days <= 7 ? 'warn' : 'info', weight: 90 - c.days, debtId: s.id, person: s.person, type: c.type, days: c.days, amount: c.need, daily: save.daily, date: c.date });
        }
      }
      if (s.surplus) out.push({ code: 'surplus', tone: 'info', weight: 40, debtId: s.id, person: s.person, amount: s.surplus });
    }
    const cap = result.capacity;
    if (cap.overBy > 0 && cap.incomeSource !== 'none') out.push({ code: 'over-capacity', tone: 'warn', weight: 85, amount: cap.overBy });
    if (result.firstDeficit > 0) out.push({ code: 'deficit', tone: 'over', weight: 95, amount: result.firstDeficit });
    if (result.customOver > 0) out.push({ code: 'custom-over', tone: 'warn', weight: 80, amount: result.customOver });
    // The debt-free date is one answer for the whole app (freeDate); here it is said with what it costs a month.
    const free = freeDate(state, { today });
    if (free) {
      const fit = incomeFit(state, { today }), room = fit.income ? Math.max(0, fit.room) : cap.capacity;
      const when = { key: free.key, months: free.months, monthly: free.monthly, source: free.source };
      if (!fit.income && cap.incomeSource === 'none') out.push({ code: 'no-capacity', tone: 'warn', weight: 75, ...when });
      else if (free.monthly > room) out.push({ code: 'no-fit', tone: 'warn', weight: 75, ...when, room, shortBy: free.monthly - room });
      else out.push({ code: 'payoff', tone: 'ok', weight: 30, ...when });
    }
    return out.sort((a, b) => b.weight - a.weight);
  }

  /**
   * «متى أخلص ديوني؟» — one answer, shown the same way on the debts page, in a debt's details and by «محاسبك».
   * With an approved plan it is that plan's date and monthly amount. Otherwise it follows the saving goals:
   * each debt's own end month, and this month's saving for all of them together.
   */
  function freeDate(state, { today = F.today() } = {}) {
    const g = perDebt(state, { today });
    if (!g.rows.length) return null;
    const answer = (source, monthly, rows) => {
      const key = rows.reduce((k, r) => r.endKey > k ? r.endKey : k, g.key);
      return { source, key, months: monthsBetween(g.key, key) + 1, monthly, rows };
    };
    const approved = D.settings(state).approved;
    if (approved) {
      const r = plan(state, { today, strategy: approved.strategy, monthlyBudget: approved.monthlyBudget });
      if (r.payoffKey) return answer('approved', approved.monthlyBudget, r.debts.map(d => ({ id: d.id, person: d.person, remaining: d.remaining, endKey: d.payoffKey, monthly: d.first })));
    }
    return answer('goals', g.total, g.rows.map(r => ({ id: r.id, person: r.person, remaining: r.remaining, endKey: r.endKey, monthly: r.target })));
  }

  /**
   * The smallest monthly amount that clears every open debt within `months` (null: only on time for every
   * due date, promise and installment, as long as it finishes within the horizon). Found by searching the
   * same monthly simulation, so the answer and the plan always agree. Rounded up to a practical step.
   */
  function requiredMonthly(state, { months = null, today = F.today(), strategy, order, custom } = {}) {
    const open = D.totals(state, { today }).open;
    if (!open.length) return null;
    const IQD = state.settings.currency === 'IQD' && F.currency('IQD').dec === 0;
    const step = IQD ? 5000 : 10 ** F.currency(state.settings.currency).dec;
    const total = sum(open, o => o.remaining);
    const run = budget => plan(state, { today, strategy, order, custom, monthlyBudget: budget });
    const ok = r => r.totalDeficit === 0 && r.monthsToFree !== null && (months === null || r.monthsToFree <= months);
    // Paying everything at once always works unless this month is already over-committed; then there is no answer.
    let hi = Math.ceil((total + committedIn(state, L.currentKey(state, today))) / step) * step;
    if (!ok(run(hi))) return { monthly: null, total, months, step, result: run(hi) };
    let lo = 0;
    while (hi - lo > step) {
      const mid = Math.floor((lo + hi) / 2 / step) * step || step;
      if (mid >= hi) break;
      if (ok(run(mid))) hi = mid; else lo = mid;
    }
    const result = run(hi);
    return { monthly: hi, total, months, step, result, monthsToFree: result.monthsToFree, payoffKey: result.payoffKey };
  }

  /** This month against the saved monthly amount: what is due, what is done, and who still needs what. */
  function thisMonth(state, { today = F.today() } = {}) {
    const prefs = D.settings(state);
    if (prefs.monthlyBudget === null || !D.totals(state, { today }).open.length) return null;
    const r = plan(state, { today, monthlyBudget: prefs.monthlyBudget });
    const first = r.months[0];
    const left = first ? sum(Object.values(first.allocations), a => a.amount) : 0;
    const done = Math.max(0, r.usedThisMonth);
    const people = first ? Object.entries(first.allocations).filter(([, a]) => a.amount > 0)
      .map(([id, a]) => ({ id, person: r.debts.find(d => d.id === id)?.person || '', amount: a.amount, required: a.required })) : [];
    return { budget: prefs.monthlyBudget, target: done + left, done, left, people, key: first?.key || L.currentKey(state, today), result: r };
  }

  /** Money put toward one debt inside a financial month: payments from available money plus net isolation into its reserve. */
  function committedFor(state, debt, key) {
    const p = F.periodByKey(key, state.settings.monthStartDay);
    let total = 0;
    for (const pay of debt.payments) if (pay.date >= p.start && pay.date <= p.end) total += pay.amount - pay.fromReserve;
    if (debt.reserveId) for (const t of state.transactions) {
      if (t.type !== 'transfer' || t.date < p.start || t.date > p.end) continue;
      if (t.toAccountId === debt.reserveId) total += t.amount;
      if (t.accountId === debt.reserveId) total -= t.amount;
    }
    return Math.max(0, total);
  }

  /**
   * A separate monthly saving target for each open debt. Each debt has an end month: its agreed due date,
   * else the month the user chose, else twelve months. This month's target spreads what is still needed
   * (counting what was already put toward it this month) evenly over the months left, rounded up to a
   * practical step, never below the agreed monthly installment and never above what is owed.
   */
  function perDebt(state, { today = F.today() } = {}) {
    const goals = D.settings(state).goals || {}, current = L.currentKey(state, today);
    const IQD = state.settings.currency === 'IQD' && F.currency('IQD').dec === 0;
    const step = IQD ? 5000 : 10 ** F.currency(state.settings.currency).dec;
    const rows = D.summaries(state, { today }).filter(s => s.remaining > 0).map(s => {
      const d = s.debt, done = committedFor(state, d, current);
      const dueKey = d.dueDate ? F.periodFor(d.dueDate, state.settings.monthStartDay).key : null;
      // Without a date, twelve months from when the debt was recorded (a fixed month, so it never slides forward).
      let endKey = dueKey || goals[d.id] || F.shiftKey(F.periodFor(d.createdAt, state.settings.monthStartDay).key, 11), source = dueKey ? 'due' : goals[d.id] ? 'goal' : 'default';
      if (endKey < current) endKey = current;
      const monthsLeft = monthsBetween(current, endKey) + 1;
      const owed = Math.max(0, s.remaining - Math.min(s.reserve, s.remaining)); // isolated money is already set aside
      const base = owed + done; // what had to be found from the start of this month
      let target = Math.ceil(base / monthsLeft / step) * step;
      if (d.minPayment) target = Math.max(target, d.minPayment);
      target = Math.min(target, base);
      const left = Math.max(0, target - done);
      const monthly = monthsLeft > 1 ? Math.min(owed - left, Math.ceil(Math.max(0, owed - left) / (monthsLeft - 1) / step) * step) : 0;
      return { id: d.id, person: s.person, remaining: s.remaining, held: Math.min(s.reserve, s.remaining), owed, endKey, dueKey, source, monthsLeft, target, done, left, next: Math.max(0, monthly) };
    });
    return { rows, total: sum(rows, r => r.target), done: sum(rows, r => Math.min(r.done, r.target)), left: sum(rows, r => r.left), key: current };
  }

  /**
   * Does this month's debt saving fit the regular income (salary + incentive + other scheduled sources)?
   * income: the scheduled monthly amounts of active sources that have an amount (what arrives each month).
   * spending: what living costs a month: the user's own figure when set, else the monthly budgets (the plan), else
   * the average of complete past months, else what was spent so far this month (labelled as such, never invented).
   * room = income − spending − fixed − emergency: what a normal month leaves for debts.
   * suggest = what to isolate this month: this month's remaining debt target, limited by the room and by the
   * money available now. Per payday, the target is split in proportion to each source's amount.
   */
  function incomeFit(state, { today = F.today() } = {}) {
    const key = L.currentKey(state, today), prefs = D.settings(state);
    const sources = state.incomeSources.filter(x => !x.archived && x.amount > 0)
      .map(x => ({ id: x.id, name: x.name, day: x.day, amount: x.amount }))
      .sort((a, b) => (a.day || 99) - (b.day || 99));
    const income = sum(sources, x => x.amount);
    const past = D.history(state, { today });
    const m = L.monthSummary(state, key, { today });
    const budgets = sum(state.categories.filter(c => !c.archived && c.id !== D.CATEGORY.id), c => c.budget || 0);
    let spending, spendingSource;
    if (prefs.essentials !== null) { spending = prefs.essentials; spendingSource = 'manual'; }
    else if (budgets > 0) { spending = budgets; spendingSource = 'budgets'; }
    else if (past.length) { spending = Math.round(sum(past, r => r.expense) / past.length); spendingSource = 'history'; }
    else { spending = m.living; spendingSource = 'this-month'; }
    const room = income - spending - prefs.fixed - prefs.emergency;
    const g = perDebt(state, { today });
    const IQD = state.settings.currency === 'IQD' && F.currency('IQD').dec === 0;
    const step = IQD ? 5000 : 10 ** F.currency(state.settings.currency).dec;
    const available = L.walletTotals(state).available;
    const target = g.total, left = g.left;
    const fits = room >= target;
    const suggest = Math.max(0, Math.min(left, Math.max(0, room - g.done), Math.max(0, available)));
    const affordable = Math.max(0, Math.floor(Math.max(0, room) / step) * step);
    // What to isolate on each payday so this month's debt target is met, in proportion to each source's amount.
    // Rounded to the step; the last payday takes the remainder so the parts add up exactly to the target.
    const paydays = income ? sources.map(x => ({ ...x, isolate: Math.round(target * x.amount / income / step) * step })) : [];
    if (paydays.length) { const diff = target - sum(paydays, x => x.isolate); paydays[paydays.length - 1].isolate = Math.max(0, paydays[paydays.length - 1].isolate + diff); }
    const cut = Math.max(0, target - room); // how much the monthly plan must shrink for the debt target to fit
    // Split the suggestion across debts in the order of their own monthly need.
    let rest = suggest;
    const perPerson = g.rows.filter(r => r.left > 0).map(r => { const v = Math.min(r.left, rest); rest -= v; return { id: r.id, person: r.person, amount: v }; }).filter(x => x.amount > 0);
    return { key, sources, income, spending, spendingSource, fixed: prefs.fixed, emergency: prefs.emergency, room, target, done: g.done, left, fits,
      shortBy: Math.max(0, target - Math.max(0, room)), cut, affordable, available, suggest, perPerson, paydays };
  }

  return { plan, snapshot, compare, insights, freeDate, committedIn, committedFor, perDebt, incomeFit, proportional, obligation, requiredMonthly, thisMonth, HORIZON };
});
