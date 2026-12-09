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

  /**
   * Spending pace: at today's daily rate, will the month end over the budget, and on which day?
   * `cut` is how much less per day keeps the rest of the month inside the budget.
   */
  function forecast(state, { today = F.today() } = {}) {
    const m = month(state, today), s = L.monthSummary(state, m.key, { today });
    const spent = s.budgetedSpent, budget = s.budgetTotal;
    const rate = Math.round(spent / m.elapsed);
    const projected = spent + rate * m.daysLeft;
    const out = { key: m.key, spent, budget, rate, projected, elapsed: m.elapsed, days: m.period.days, daysLeft: m.daysLeft };
    if (!budget) return { ...out, status: 'no-budget' };
    if (spent > budget) return { ...out, status: 'over', overBy: spent - budget };
    // Too early in the month to judge a pace (one big shopping trip on day one is normal).
    if (m.elapsed < 5) return { ...out, status: 'early' };
    if (projected <= budget) return { ...out, status: 'ok', spare: budget - projected };
    const crossIn = rate ? Math.floor((budget - spent) / rate) : m.daysLeft;
    const crossDate = F.addDays(today, Math.max(1, crossIn + 1));
    const allowed = m.daysLeft ? Math.floor((budget - spent) / m.daysLeft) : 0;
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
   * Where money leaks: categories heading above their usual month (average of the last three
   * closed months) or above their budget, projected to the end of this month at today's pace.
   */
  function leaks(state, { today = F.today() } = {}) {
    const m = month(state, today), s = L.monthSummary(state, m.key, { today });
    const history = [1, 2, 3].map(i => L.monthSummary(state, F.shiftKey(m.key, -i), { today }));
    const months = history.filter(h => h.living > 0).length;
    return s.categories.filter(c => c.spent > 0).map(c => {
      const usual = months ? Math.round(sum(history, h => h.categories.find(x => x.id === c.id)?.spent || 0) / months) : 0;
      const projected = m.elapsed >= 5 ? Math.round(c.spent / m.elapsed * m.period.days) : c.spent;
      const ref = c.budget && usual ? Math.min(c.budget, usual) : c.budget || usual;
      return { id: c.id, name: c.name, icon: c.icon, spent: c.spent, budget: c.budget, usual, projected, extra: ref ? projected - ref : 0,
        reason: c.budget && projected > c.budget ? 'budget' : 'usual' };
    }).filter(x => x.extra >= 5000 && (x.usual || x.budget)).sort((a, b) => b.extra - a.extra).slice(0, 3);
  }

  /**
   * What this month still has to pay from the available money: the debt saving left, and the
   * spending still expected — the open budgets, but never more than the usual daily spending for
   * the days left (on the last day of the month an unspent budget is not a need).
   */
  function commitments(state, today) {
    const m = month(state, today), s = L.monthSummary(state, m.key, { today });
    const open = sum(s.categories, c => Math.max(0, c.budget - c.spent));
    const daily = Math.round(s.living / m.elapsed);
    const budgets = Math.min(open, daily * m.daysLeft);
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

  /**
   * «متى أخلص ديوني؟» — from the per-debt saving plan the debts page uses: each debt's end month
   * (its due date, the user's goal, or twelve months from when it was recorded) and its monthly amount.
   */
  function debtFree(state, { today = F.today() } = {}) {
    if (!D.list(state).length) return { status: 'none', remaining: 0, count: 0, rows: [] };
    const g = P.perDebt(state, { today });
    if (!g.rows.length) return { status: 'none', remaining: 0, count: 0, rows: [] };
    const rows = g.rows.map(r => ({ id: r.id, person: r.person, remaining: r.remaining, endKey: r.endKey, months: r.monthsLeft, monthly: r.target, source: r.source }))
      .sort((a, b) => a.endKey.localeCompare(b.endKey) || b.remaining - a.remaining);
    const last = rows[rows.length - 1];
    const fit = P.incomeFit(state, { today });
    return { status: 'date', payoffKey: last.endKey, months: last.months, remaining: sum(rows, r => r.remaining), count: rows.length,
      monthly: g.total, fits: fit.income ? fit.fits : null, rows };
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
