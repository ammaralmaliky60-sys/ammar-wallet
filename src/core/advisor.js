/* دبّرها — advisor.js: «محاسبك», the built-in accountant.
 * Reads the book on the device and returns plain findings (numbers and codes, no wording):
 * spending pace forecast, category changes against the same days of last month, weekend share,
 * unusual or duplicated expenses, where money leaks, «أكدر أشتري؟» and the debt-free month.
 * Pure functions over the state; nothing is stored and nothing leaves the device.
 */
(function (root, factory) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const F = node ? require('./format.js') : root.WRFormat;
  const L = node ? require('./ledger.js') : root.WRLedger;
  const D = node ? require('./debts.js') : root.WRDebts;
  const P = node ? require('./debt-planner.js') : root.WRDebtPlanner;
  const api = factory(F, L, D, P);
  if (node) module.exports = api;
  if (root) root.WRAdvisor = api;
})(typeof window !== 'undefined' ? window : globalThis, function (F, L, D, P) {
  'use strict';
  const sum = (list, fn) => list.reduce((n, x) => n + fn(x), 0);
  const startDay = state => state.settings.monthStartDay;
  // Living expenses only: debt repayments are planned separately and transfers are not spending.
  const living = t => t.type === 'expense' && t.debtId === undefined;
  const between = (t, a, b) => t.date >= a && t.date <= b;
  const weekday = date => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d, 12).getDay(); };
  const isWeekend = date => { const w = weekday(date); return w === 5 || w === 6; }; // Friday and Saturday
  const median = values => { const v = [...values].sort((a, b) => a - b), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
  const catName = (state, id) => state.categories.find(c => c.id === id)?.name || 'أخرى';

  /** The current month so far: elapsed days, days in the month and today's place in it. */
  function month(state, today) {
    const key = L.currentKey(state, today), period = F.periodByKey(key, startDay(state));
    const elapsed = Math.min(period.days, F.daysBetween(period.start, today) + 1);
    return { key, period, elapsed, daysLeft: period.days - elapsed };
  }

  /** Spent, biggest payment and number of payment days per category between two dates (living expenses only). */
  function tally(state, from, to) {
    const by = new Map();
    for (const t of state.transactions) {
      if (!living(t) || !between(t, from, to)) continue;
      const x = by.get(t.categoryId) || { spent: 0, big: 0, dates: new Set() };
      x.spent += t.amount; x.big = Math.max(x.big, t.amount); x.dates.add(t.date);
      by.set(t.categoryId, x);
    }
    return by;
  }
  const BILL_DAYS = 3; // paid on fewer days than this in a month: a bill, not a daily habit

  /**
   * How each category is being spent this month.
   * `rate` — a daily rate, only for money spent on several days. A bill paid once or twice (rent, the generator,
   * an instalment) counts as it is, and one payment bigger than the rest of its category together (the monthly
   * shop) stays out of the rate, so neither is ever multiplied by the days left.
   * `pending` — what a bill-like category with room in its budget may still cost: the usual bill when earlier
   * months show one (fading out in the last week), otherwise the unused budget in proportion to the days left.
   */
  function pace(state, m, today) {
    const now = tally(state, m.period.start, today);
    const past = [1, 2, 3].map(i => F.periodByKey(F.shiftKey(m.key, -i), startDay(state))).map(p => tally(state, p.start, p.end));
    return new Map(state.categories.map(c => {
      const x = now.get(c.id) || { spent: 0, big: 0, dates: new Set() };
      if (x.dates.size >= BILL_DAYS) return [c.id, { rate: (x.spent - (x.big > x.spent / 2 ? x.big : 0)) / m.elapsed, pending: 0 }];
      const open = Math.max(0, c.budget - x.spent);
      const before = past.map(p => p.get(c.id)).filter(Boolean);
      const bill = before.length && before.every(p => p.dates.size < BILL_DAYS) ? sum(before, p => p.spent) / before.length : 0;
      const pending = !bill ? open * m.daysLeft / m.period.days
        : x.spent >= bill / 2 ? 0 : Math.min(open, bill - x.spent) * Math.min(1, m.daysLeft / 7);
      return [c.id, { rate: 0, pending: Math.round(pending) }];
    }));
  }

  /**
   * Spending pace: at today's daily rate, plus the bills still to come, will the month end over the budget,
   * and on which day? `cut` is how much less per day keeps the rest of the month inside the budget.
   */
  function forecast(state, { today = F.today() } = {}) {
    const m = month(state, today), s = L.monthSummary(state, m.key, { today });
    const spent = s.budgetedSpent, budget = s.budgetTotal;
    const each = pace(state, m, today), mine = s.categories.filter(c => c.budget).map(c => each.get(c.id));
    const rate = Math.round(sum(mine, x => x.rate)), pending = sum(mine, x => x.pending);
    const projected = spent + rate * m.daysLeft + pending;
    const out = { key: m.key, spent, budget, rate, pending, projected, elapsed: m.elapsed, days: m.period.days, daysLeft: m.daysLeft };
    if (!budget) return { ...out, status: 'no-budget' };
    if (spent > budget) return { ...out, status: 'over', overBy: spent - budget };
    // Too early in the month to judge a pace (one big shopping trip on day one is normal).
    if (m.elapsed < 5) return { ...out, status: 'early' };
    if (projected <= budget) return { ...out, status: 'ok', spare: budget - projected };
    const free = Math.max(0, budget - spent - pending); // what daily spending can still use
    const crossDate = F.addDays(today, rate ? Math.min(m.daysLeft, Math.floor(free / rate) + 1) : m.daysLeft);
    const allowed = m.daysLeft ? Math.floor(free / m.daysLeft) : 0;
    return { ...out, status: 'fast', overBy: projected - budget, crossDate, allowed, cut: Math.max(0, rate - allowed) };
  }

  /**
   * Each category this month against the SAME number of days of last month (a fair comparison
   * mid-month), plus the share of it spent on the weekend.
   */
  function changes(state, { today = F.today() } = {}) {
    const m = month(state, today);
    const prev = F.periodByKey(F.shiftKey(m.key, -1), startDay(state));
    const prevEnd = F.addDays(prev.start, Math.min(prev.days, m.elapsed) - 1);
    const now = new Map(), before = new Map(), weekend = new Map(), count = new Map();
    for (const t of state.transactions) {
      if (!living(t)) continue;
      if (between(t, m.period.start, today)) {
        now.set(t.categoryId, (now.get(t.categoryId) || 0) + t.amount);
        count.set(t.categoryId, (count.get(t.categoryId) || 0) + 1);
        if (isWeekend(t.date)) weekend.set(t.categoryId, (weekend.get(t.categoryId) || 0) + t.amount);
      } else if (between(t, prev.start, prevEnd)) before.set(t.categoryId, (before.get(t.categoryId) || 0) + t.amount);
    }
    const ids = new Set([...now.keys(), ...before.keys()]);
    return [...ids].map(id => {
      const a = now.get(id) || 0, b = before.get(id) || 0;
      return { id, name: catName(state, id), now: a, before: b, delta: a - b, pct: b ? Math.round((a - b) / b * 100) : null,
        count: count.get(id) || 0, weekend: weekend.get(id) || 0, weekendShare: a ? Math.round((weekend.get(id) || 0) / a * 100) : 0 };
    }).sort((x, y) => y.delta - x.delta);
  }

  /**
   * Expenses this month that look wrong: the same amount in the same category on the same day
   * (a likely double entry), or one far above what that category usually costs.
   */
  function unusual(state, { today = F.today() } = {}) {
    const m = month(state, today), from = F.addDays(m.period.start, -120);
    const mine = state.transactions.filter(t => living(t) && between(t, m.period.start, today));
    const seen = new Map(), duplicates = [];
    for (const t of mine) {
      const k = `${t.date}|${t.categoryId}|${t.amount}|${t.accountId}`;
      if (seen.has(k)) duplicates.push({ code: 'duplicate', id: t.id, firstId: seen.get(k), date: t.date, amount: t.amount, categoryId: t.categoryId, name: catName(state, t.categoryId) });
      else seen.set(k, t.id);
    }
    const large = [];
    for (const t of mine) {
      const past = state.transactions.filter(x => living(x) && x.id !== t.id && x.categoryId === t.categoryId && between(x, from, today)).map(x => x.amount);
      if (past.length < 4) continue; // not enough history to call anything unusual
      const usual = median(past);
      if (t.amount >= usual * 3 && t.amount - usual >= 10000) large.push({ code: 'large', id: t.id, date: t.date, amount: t.amount, usual: Math.round(usual), times: Math.round(t.amount / usual * 10) / 10, categoryId: t.categoryId, name: catName(state, t.categoryId) });
    }
    return [...duplicates, ...large.sort((a, b) => b.amount - a.amount)];
  }

  /**
   * Where money leaks: categories above, or heading above, their usual month (average of the last three
   * closed months) or their budget. Only daily spending is projected to the end of the month (`growing`);
   * a bill is compared as it was paid.
   */
  function leaks(state, { today = F.today() } = {}) {
    const m = month(state, today), s = L.monthSummary(state, m.key, { today });
    const history = [1, 2, 3].map(i => L.monthSummary(state, F.shiftKey(m.key, -i), { today }));
    const months = history.filter(h => h.living > 0).length, each = pace(state, m, today);
    return s.categories.filter(c => c.spent > 0).map(c => {
      const usual = months ? Math.round(sum(history, h => h.categories.find(x => x.id === c.id)?.spent || 0) / months) : 0;
      const projected = c.spent + (m.elapsed >= 5 ? Math.round(each.get(c.id).rate * m.daysLeft) : 0);
      const ref = c.budget && usual ? Math.min(c.budget, usual) : c.budget || usual;
      return { id: c.id, name: c.name, icon: c.icon, spent: c.spent, budget: c.budget, usual, projected, extra: ref ? projected - ref : 0, growing: projected > c.spent,
        reason: c.budget && projected > c.budget ? 'budget' : 'usual' };
    }).filter(x => x.extra >= 5000 && (x.usual || x.budget)).sort((a, b) => b.extra - a.extra).slice(0, 3);
  }

  /**
   * What this month still has to pay from the available money: the debt saving left, and the spending still
   * expected in each budget — its daily rate for the days left or its bill to come, never more than what is
   * left of that budget (on the last day of the month an unspent budget is not a need).
   */
  function commitments(state, today) {
    const m = month(state, today), s = L.monthSummary(state, m.key, { today });
    const each = pace(state, m, today);
    const budgets = sum(s.categories, c => Math.min(Math.max(0, c.budget - c.spent), Math.round(each.get(c.id).rate * m.daysLeft) + each.get(c.id).pending));
    const debts = D.list(state).length ? P.perDebt(state, { today }).left || 0 : 0;
    const expected = sum(L.incomeStatus(state, m.key, { today }).filter(x => x.status !== 'received'), x => x.source.amount || 0);
    return { budgets, debts, expected };
  }

  /**
   * «أكدر أشتري؟» — yes when the available money covers the purchase AND what this month still
   * needs; «after-income» when it only fits counting income not received yet; otherwise no.
   */
  function canAfford(state, amount, { today = F.today() } = {}) {
    const { available } = L.walletTotals(state);
    const c = commitments(state, today), needs = c.budgets + c.debts;
    const after = available - amount - needs;
    const base = { amount, available, needs, budgets: c.budgets, debts: c.debts, expected: c.expected, after };
    if (amount > available) return { ...base, verdict: 'no-cash', short: amount - available };
    if (after >= 0) return { ...base, verdict: 'yes', left: after };
    if (after + c.expected >= 0) return { ...base, verdict: 'after-income', short: -after };
    return { ...base, verdict: 'no', short: -(after + c.expected) };
  }

  /** «متى أخلص ديوني؟» — the same date and monthly amount the debts page shows (WRDebtPlanner.freeDate). */
  function debtFree(state, { today = F.today() } = {}) {
    const free = P.freeDate(state, { today });
    if (!free) return { status: 'none', remaining: 0, count: 0, rows: [] };
    const rows = [...free.rows].sort((a, b) => a.endKey.localeCompare(b.endKey) || b.remaining - a.remaining);
    const fit = P.incomeFit(state, { today });
    return { status: 'date', source: free.source, payoffKey: free.key, months: free.months, remaining: sum(rows, r => r.remaining), count: rows.length,
      monthly: free.monthly, fits: fit.income ? free.monthly <= Math.max(0, fit.room) : null, rows };
  }

  /** The last seven days against the seven before, and where most of it went. */
  function week(state, { today = F.today() } = {}) {
    const a = F.addDays(today, -6), b = F.addDays(today, -13), c = F.addDays(today, -7);
    const now = state.transactions.filter(t => living(t) && between(t, a, today));
    const before = state.transactions.filter(t => living(t) && between(t, b, c));
    const by = new Map();
    for (const t of now) by.set(t.categoryId, (by.get(t.categoryId) || 0) + t.amount);
    const top = [...by].sort((x, y) => y[1] - x[1])[0];
    const total = sum(now, t => t.amount), prev = sum(before, t => t.amount);
    return { from: a, to: today, total, previous: prev, delta: total - prev, pct: prev ? Math.round((total - prev) / prev * 100) : null,
      count: now.length, top: top ? { id: top[0], name: catName(state, top[0]), amount: top[1] } : null };
  }

  /**
   * The findings worth saying now, most important first. Each has a code, a tone
   * (over · warn · ok · info) and the numbers the wording needs.
   */
  function insights(state, { today = F.today() } = {}) {
    const out = [];
    const f = forecast(state, { today });
    if (f.status === 'over') out.push({ code: 'over', tone: 'over', weight: 100, ...f });
    else if (f.status === 'fast') out.push({ code: 'fast', tone: 'warn', weight: 90, ...f });
    else if (f.status === 'ok') out.push({ code: 'on-track', tone: 'ok', weight: 20, ...f });
    for (const u of unusual(state, { today }).slice(0, 3)) out.push({ ...u, tone: u.code === 'duplicate' ? 'warn' : 'info', weight: u.code === 'duplicate' ? 80 : 60 });
    const m = month(state, today);
    if (m.elapsed >= 5) {
      const up = changes(state, { today }).find(c => c.before > 0 && c.pct >= 25 && c.delta >= 10000);
      if (up) out.push({ code: 'rise', tone: 'warn', weight: 70, ...up, weekendHeavy: up.weekendShare >= 50 });
    }
    const leak = leaks(state, { today })[0];
    if (leak && !out.some(x => x.code === 'rise' && x.id === leak.id)) out.push({ code: 'leak', tone: 'info', weight: 50, ...leak });
    return out.sort((a, b) => b.weight - a.weight);
  }

  return { forecast, changes, unusual, leaks, canAfford, debtFree, week, insights, isWeekend };
});
