/* وين راحت؟ — ledger.js
 * The household ledger (data version 3): accounts, categories with monthly budgets,
 * income sources with an expected day, and three transaction types (expense, income, transfer).
 * Pure functions: every mutation validates and returns a new state; nothing touches storage.
 */
(function (root, factory) {
  'use strict';
  const F = typeof module === 'object' && module.exports ? require('./format.js') : root.WRFormat;
  const api = factory(F);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.WRLedger = api;
})(typeof window !== 'undefined' ? window : globalThis, function (F) {
  'use strict';

  const VERSION = 3;
  const TYPES = ['expense', 'income', 'transfer'];
  const COLORS = ['#0F5E56', '#E0674B', '#D9A441', '#3B7EA1', '#8E6BB8', '#4F9D69', '#C97B2A', '#B4547A', '#5C6B73', '#2E9C9A'];
  const DEFAULT_CATEGORIES = [
    ['groceries', 'بقالة وسوق', 'cart'], ['dining', 'مطاعم وقهوة', 'coffee'], ['transport', 'مواصلات ووقود', 'car'],
    ['utilities', 'فواتير وخدمات', 'bolt'], ['housing', 'سكن وإيجار', 'home'], ['kids', 'أطفال ومدرسة', 'kids'],
    ['health', 'صحة ودواء', 'health'], ['clothes', 'ملابس', 'shirt'], ['fun', 'ترفيه وطلعات', 'spark'],
    ['gifts', 'هدايا ومناسبات', 'gift'], ['other', 'أخرى', 'dots']
  ].map(([id, name, icon], i) => ({ id, name, icon, color: COLORS[i % COLORS.length], budget: 0, archived: false }));
  const DEFAULT_ACCOUNTS = [{ id: 'cash', name: 'النقد', opening: 0, archived: false }, { id: 'card', name: 'البطاقة', opening: 0, archived: false }];
  const ICONS = ['cart', 'coffee', 'car', 'bolt', 'home', 'kids', 'health', 'shirt', 'spark', 'gift', 'dots', 'receipt', 'user', 'shield', 'book', 'phone', 'wallet'];

  const clone = v => JSON.parse(JSON.stringify(v));
  const fail = message => { throw new Error(message); };
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  function uid() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
  const validId = v => typeof v === 'string' && ID.test(v) && !['constructor', 'prototype', '__proto__'].includes(v);
  const text = (v, max) => typeof v === 'string' && v.length <= max;
  const name = (v, max = 40) => text(v, max) && v.trim().length > 0;
  const money = (v, { zero = false, negative = false } = {}) => Number.isSafeInteger(v) && (negative || v >= (zero ? 0 : 1));
  const unifiedWallet = state => state.settings.accountMode !== 'split';

  function createState({ name: owner = '', currency = 'IQD', digits = 'en', monthStartDay = 1, accounts, categories, incomeSources } = {}) {
    return {
      version: VERSION,
      settings: { name: owner, currency, digits, monthStartDay: F.clampDay(monthStartDay) },
      accounts: clone(accounts || DEFAULT_ACCOUNTS),
      categories: clone(categories || DEFAULT_CATEGORIES),
      incomeSources: clone(incomeSources || []),
      transactions: [],
      meta: { createdAt: F.today() }
    };
  }

  // ---------------------------------------------------------------- validation
  function validate(state) {
    if (!record(state) || state.version !== VERSION) fail('ملف البيانات ليس من الإصدار الحالي.');
    const s = state.settings;
    if (!record(s) || !text(s.name, 40) || !F.CURRENCIES[s.currency] || !['en', 'ar'].includes(s.digits) ||
      !Number.isInteger(s.monthStartDay) || s.monthStartDay < 1 || s.monthStartDay > 28) fail('إعدادات غير صالحة.');
    if (s.accountMode !== undefined && !['unified', 'split'].includes(s.accountMode)) fail('طريقة عرض الرصيد غير صالحة.');
    for (const key of ['accounts', 'categories', 'incomeSources', 'transactions']) if (!Array.isArray(state[key])) fail('بنية البيانات غير مكتملة.');
    const unique = (list, label) => {
      const ids = new Set();
      for (const item of list) {
        if (!record(item) || !validId(item.id) || ids.has(item.id)) fail(`معرّف ${label} غير صالح أو مكرر.`);
        ids.add(item.id);
      }
      return ids;
    };
    const accounts = unique(state.accounts, 'الحساب'), categories = unique(state.categories, 'الفئة'), sources = unique(state.incomeSources, 'مصدر الدخل');
    const reserves = state.accounts.filter(a => a.reserveTarget !== undefined);
    if (!state.accounts.some(a => !a.archived && a.reserveTarget === undefined)) fail('يجب أن يبقى حساب عادي واحد على الأقل.');
    for (const a of state.accounts) {
      if (!name(a.name) || !money(a.opening, { negative: true }) || typeof a.archived !== 'boolean') fail('بيانات حساب غير صالحة.');
      if (a.reserveTarget !== undefined && !money(a.reserveTarget, { zero: true })) fail('الهدف الشهري غير صالح.');
    }
    const wallet = state.accounts.filter(a => a.pooled === true);
    if (wallet.length > 1 || wallet.some(a => a.archived || a.reserveTarget !== undefined)) fail('حساب فلوسي غير صالح.');
    for (const c of state.categories) {
      if (!name(c.name) || !ICONS.includes(c.icon) || !/^#[0-9A-Fa-f]{6}$/.test(c.color) || !money(c.budget, { zero: true }) || typeof c.archived !== 'boolean') fail(`بيانات الفئة «${c.name || c.id}» غير صالحة.`);
    }
    for (const src of state.incomeSources) {
      if (!name(src.name) || (src.day !== null && (!Number.isInteger(src.day) || src.day < 1 || src.day > 31)) || !money(src.amount, { zero: true }) ||
        !accounts.has(src.accountId) || typeof src.archived !== 'boolean') fail(`بيانات مصدر الدخل «${src.name || src.id}» غير صالحة.`);
    }
    const txIds = new Set();
    for (const t of state.transactions) {
      if (!record(t) || !validId(t.id) || txIds.has(t.id)) fail('معرّف حركة غير صالح أو مكرر.');
      txIds.add(t.id);
      if (!TYPES.includes(t.type) || !F.isDate(t.date) || !money(t.amount) || !accounts.has(t.accountId) || !text(t.note || '', 140)) fail('حركة غير صالحة.');
      if (t.type === 'expense' && !categories.has(t.categoryId)) fail('فئة المصروف غير موجودة.');
      if (t.type === 'income' && t.sourceId != null && !sources.has(t.sourceId)) fail('مصدر الدخل غير موجود.');
      if (t.inferIncomeSource !== undefined && typeof t.inferIncomeSource !== 'boolean') fail('خيار ربط مصدر الدخل غير صالح.');
      if (t.type === 'transfer' && (!accounts.has(t.toAccountId) || t.toAccountId === t.accountId)) fail('التحويل يحتاج حسابين مختلفين.');
    }
    if (reserves.length) {
      const held = balances(state).accounts;
      for (const reserve of reserves) {
        if (held[reserve.id] < 0) fail(`المبلغ أكبر من الرصيد المعزول في «${reserve.name}».`);
        if (reserve.archived && held[reserve.id]) fail(`رجّع أو سدّد الرصيد المعزول في «${reserve.name}» قبل الأرشفة.`);
      }
    }
    if (state.closings !== undefined) validateClosings(state.closings);
    // Optional modules (e.g. the debts module) validate their own data against the same state.
    for (const check of extensions) check(state);
    return true;
  }
  const extensions = [];
  /** Registers an extra validator that runs inside every validate() call (and so inside every mutation). */
  function registerValidator(check) {
    if (typeof check !== 'function') fail('Validator must be a function.');
    if (!extensions.includes(check)) extensions.push(check);
  }

  // ---------------------------------------------------------------- mutations
  function normaliseTx(tx) {
    const base = { id: tx.id || uid(), type: tx.type, date: tx.date, amount: tx.amount, accountId: tx.accountId, note: (tx.note || '').trim() };
    if (tx.type === 'expense') base.categoryId = tx.categoryId;
    if (tx.type === 'income') {
      base.sourceId = tx.sourceId || null;
      if (!base.sourceId && tx.inferIncomeSource === false) base.inferIncomeSource = false;
    }
    if (tx.type === 'transfer') base.toAccountId = tx.toAccountId;
    // Links written only by the debts module; kept so a repayment or a received loan stays traceable.
    if (tx.type !== 'transfer' && tx.debtId !== undefined) base.debtId = tx.debtId;
    if (tx.type === 'expense' && tx.debtPaymentId !== undefined) base.debtPaymentId = tx.debtPaymentId;
    return base;
  }
  function withChange(state, change) {
    const next = clone(state);
    change(next);
    validate(next);
    return next;
  }
  function validateClosings(book) {
    if (!record(book) || !F.isDate(book.start) || !Array.isArray(book.months)) fail('سجل إغلاق الأشهر غير صالح.');
    let priorEnd = '';
    for (const m of book.months) {
      if (!record(m) || !F.isDate(m.start) || !F.isDate(m.end) || m.start > m.end || m.start <= priorEnd ||
          m.end >= book.start || typeof m.open !== 'boolean' || !Array.isArray(m.categories) ||
          !Object.hasOwn(F.CURRENCIES, m.currency) || !money(m.income, {zero:true}) || !money(m.expense, {zero:true})) fail('خلاصة الشهر غير صالحة.');
      const ids = new Set();
      for (const c of m.categories) {
        if (!record(c) || !validId(c.id) || ids.has(c.id) || !name(c.name) || !money(c.budget,{zero:true}) || !money(c.spent,{zero:true})) fail('بيانات فئات الشهر غير صالحة.');
        ids.add(c.id);
      }
      if (m.categories.reduce((sum,c)=>sum+c.spent,0) !== m.expense) fail('مجموع مصاريف الشهر غير مطابق.');
      priorEnd = m.end;
    }
  }

  function closingSnapshot(state, start, end, previous) {
    const categories = new Map((previous?.categories || state.categories.filter(c => !c.archived)).map(c =>
      [c.id, {id:c.id, name:c.name, budget:c.budget, spent:0}]));
    let income = 0, expense = 0;
    for (const t of state.transactions) {
      if (t.date < start || t.date > end) continue;
      if (t.type === 'income') income += t.amount;
      if (t.type !== 'expense') continue;
      if (!categories.has(t.categoryId)) {
        const c = state.categories.find(c => c.id === t.categoryId);
        categories.set(c.id, {id:c.id, name:c.name, budget:previous ? 0 : c.budget, spent:0});
      }
      categories.get(t.categoryId).spent += t.amount;
      expense += t.amount;
    }
    return {start, end, open:false, currency:previous?.currency || state.settings.currency, income, expense, categories:[...categories.values()]};
  }

  function nextStart(state, start) {
    return F.periodByKey(F.shiftKey(start.slice(0,7),1),state.settings.monthStartDay).start;
  }
  // Initialise the archive only. Passing a financial month boundary never closes it.
  function rollMonths(state, today = F.today()) {
    if (state.closings) return state;
    const first = state.transactions.reduce((date, t) => t.date < date ? t.date : date, today);
    return withChange(state, s => {
      s.closings = {start:F.periodFor(first,s.settings.monthStartDay).start, months:[]};
    });
  }
  function pendingClosing(state, today = F.today()) {
    const start = state.closings?.start;
    if (!start) return null;
    const next = nextStart(state,start);
    return next <= today ? {start,end:F.addDays(next,-1),next} : null;
  }
  function closeMonth(state, start, today = F.today()) {
    const pending = pendingClosing(state,today);
    if (!pending || pending.start !== start) fail('أغلق الأشهر المنتهية بالترتيب، بعد انتهاء الفترة المالية.');
    return withChange(state,s => {
      s.closings.months.push(closingSnapshot(s,pending.start,pending.end));
      s.closings.start = pending.next;
    });
  }
  function setMonthOpen(state, start, open) {
    return withChange(state, s => {
      const months = s.closings.months, index = months.findIndex(m => m.start === start);
      if (index < 0) fail('الشهر غير موجود.');
      const m = months[index];
      if (m.open === open) return;
      if (open) m.open = true;
      else months[index] = closingSnapshot(s,m.start,m.end,m);
    });
  }
  function checkDate(state,date) {
    if (state.closings?.months.some(m => !m.open && date >= m.start && date <= m.end)) {
      fail('هذا الشهر مغلق. افتحه للتصحيح من التقارير.');
    }
  }
  function addTransaction(state, tx, { today = F.today() } = {}) {
    if (tx.date > today) fail('لا يمكن تسجيل حركة بتاريخ في المستقبل.');
    checkDate(state, tx.date);
    const entry = normaliseTx(tx);
    return { state: withChange(state, s => { s.transactions.push(entry); }), transaction: entry };
  }
  /** Checks a new transaction (no future date, no closed month) and returns its stored form. */
  function prepareTransaction(state, tx, { today = F.today() } = {}) {
    if (!F.isDate(tx.date)) fail('اختر تاريخاً صحيحاً.');
    if (tx.date > today) fail('لا يمكن تسجيل حركة بتاريخ في المستقبل.');
    checkDate(state, tx.date);
    return normaliseTx(tx);
  }
  /**
   * Several new transactions in one step: all of them are stored, or none (the error carries `index`, the wrong one).
   * keepBalance: the money held today already allows for them (old entries written down late), so the opening
   * balance of each account moves by the same amount and today's balances stay as they are.
   */
  function addTransactions(state, list, { today = F.today(), keepBalance = false } = {}) {
    if (!Array.isArray(list) || !list.length) fail('القائمة فارغة.');
    const entries = list.map((tx, index) => {
      try { return prepareTransaction(state, tx, { today }); }
      catch (error) { throw Object.assign(error, { index }); }
    });
    return { transactions: entries, state: withChange(state, s => {
      s.transactions.push(...entries);
      if (!keepBalance) return;
      const move = (id, amount) => { const account = s.accounts.find(a => a.id === id); if (account) account.opening += amount; };
      for (const t of entries) {
        move(t.accountId, t.type === 'income' ? -t.amount : t.amount);
        if (t.type === 'transfer') move(t.toAccountId, -t.amount);
      }
    }) };
  }
  function updateTransaction(state, id, changes, { today = F.today() } = {}) {
    const index = state.transactions.findIndex(t => t.id === id);
    if (index < 0) fail('الحركة غير موجودة.');
    if (state.transactions[index].debtId !== undefined) fail('هذه الحركة مرتبطة بدين. عدّلها أو احذفها من صفحة «ديوني».');
    const merged = normaliseTx({ ...state.transactions[index], ...changes, id });
    checkDate(state,state.transactions[index].date);
    checkDate(state,merged.date);
    if (merged.date > today) fail('لا يمكن تسجيل حركة بتاريخ في المستقبل.');
    return withChange(state, s => { s.transactions[index] = merged; });
  }
  function removeTransaction(state, id) {
    const original = state.transactions.find(t => t.id === id);
    if (!original) fail('الحركة غير موجودة.');
    checkDate(state, original.date);
    return withChange(state, s => { s.transactions = s.transactions.filter(t => t.id !== id); });
  }
  function upsert(listKey, label) {
    return (state, item) => withChange(state, s => {
      const list = s[listKey], index = list.findIndex(x => x.id === item.id);
      if (index >= 0) list[index] = { ...list[index], ...item };
      else list.push({ archived: false, ...item, id: item.id || uid() });
    });
  }
  const saveCategory = upsert('categories', 'الفئة');
  const saveAccount = upsert('accounts', 'الحساب');
  const saveIncomeSource = upsert('incomeSources', 'مصدر الدخل');
  function ensureWallet(state, opening = 0) {
    const account = state.accounts.find(a => a.pooled === true);
    if (account) return { state, accountId: account.id };
    const accountId = uid();
    return { state: saveAccount(state, { id: accountId, name: 'فلوسي', opening, pooled: true }), accountId };
  }
  function removeCategory(state, id) {
    // Used categories are archived so their history keeps its label; unused ones are deleted.
    if (state.transactions.some(t => t.categoryId === id)) return withChange(state, s => { s.categories.find(c => c.id === id).archived = true; });
    return withChange(state, s => { s.categories = s.categories.filter(c => c.id !== id); });
  }
  function removeIncomeSource(state, id) {
    if (state.transactions.some(t => t.sourceId === id)) return withChange(state, s => { s.incomeSources.find(x => x.id === id).archived = true; });
    return withChange(state, s => { s.incomeSources = s.incomeSources.filter(x => x.id !== id); });
  }
  function removeAccount(state, id) {
    const account = state.accounts.find(a => a.id === id);
    if (account?.pooled === true) fail('حساب فلوسي مطلوب للحركات بدون طريقة دفع.');
    if (account?.reserveTarget !== undefined && balances(state).accounts[id]) {
      fail(`رجّع أو سدّد الرصيد المعزول في «${account.name}» قبل الأرشفة.`);
    }
    const used = state.transactions.some(t => t.accountId === id || t.toAccountId === id) || state.incomeSources.some(x => x.accountId === id && !x.archived);
    if (used) return withChange(state, s => { s.accounts.find(a => a.id === id).archived = true; });
    return withChange(state, s => { s.accounts = s.accounts.filter(a => a.id !== id); });
  }
  const updateSettings = (state, settings) => withChange(state, s => {
    const previousDay = s.settings.monthStartDay;
    s.settings = { ...s.settings, ...settings, monthStartDay: F.clampDay(settings.monthStartDay ?? previousDay) };
    if (previousDay !== s.settings.monthStartDay && s.closings) {
      if (s.closings.months.length || pendingClosing(state)) fail('لا يمكن تغيير بداية الشهر مع وجود أشهر مؤرشفة أو بانتظار الإغلاق.');
      const today = F.today();
      const first = s.transactions.reduce((date,t) => t.date < date ? t.date : date,today);
      s.closings.start = F.periodFor(first,s.settings.monthStartDay).start;
    }
  });

  // ---------------------------------------------------------------- queries
  function balances(state, asOf) {
    const accounts = Object.fromEntries(state.accounts.map(a => [a.id, a.opening]));
    for (const t of state.transactions) {
      if (asOf && t.date > asOf) continue;
      if (t.type === 'income') accounts[t.accountId] += t.amount;
      else if (t.type === 'expense') accounts[t.accountId] -= t.amount;
      else { accounts[t.accountId] -= t.amount; accounts[t.toAccountId] += t.amount; }
    }
    return { accounts, total: Object.values(accounts).reduce((n, v) => n + v, 0) };
  }
  function walletTotals(state, totals = balances(state)) {
    const reserved = state.accounts.filter(a => a.reserveTarget !== undefined)
      .reduce((sum, a) => sum + totals.accounts[a.id], 0);
    return { total: totals.total, reserved, available: totals.total - reserved };
  }

  function moveReserve(state, id, mode, amount, { accountId, today = F.today() } = {}) {
    const reserve = state.accounts.find(a => a.id === id && !a.archived && a.reserveTarget !== undefined);
    if (!reserve) fail('هذا المبلغ المعزول غير متاح.');
    if (!money(amount)) fail('اكتب مبلغاً أكبر من صفر.');
    const totals = balances(state);
    if (mode === 'pay') {
      let category = state.categories.find(c => !c.archived && c.name === reserve.name);
      if (!category) {
        category = { id: uid(), name: reserve.name, budget: 0, icon: 'wallet', color: COLORS[state.categories.length % COLORS.length] };
        state = saveCategory(state, category);
      }
      return addTransaction(state, { type: 'expense', date: today, amount, accountId: id, categoryId: category.id }, { today }).state;
    }
    if (!['fund', 'withdraw'].includes(mode)) fail('عملية العزل غير صالحة.');
    const unified = unifiedWallet(state);
    if (unified) ({ state, accountId } = ensureWallet(state));
    else if (!state.accounts.some(a => a.id === accountId && !a.archived && a.reserveTarget === undefined)) fail('اختر الحساب.');
    const available = unified ? walletTotals(state, totals).available : totals.accounts[accountId];
    if (mode === 'fund' && amount > available) fail('المبلغ أكبر من المتاح للصرف.');
    const from = mode === 'fund' ? accountId : id;
    const to = mode === 'fund' ? id : accountId;
    return addTransaction(state, { type: 'transfer', date: today, amount, accountId: from, toAccountId: to }, { today }).state;
  }
  const startDay = state => state.settings.monthStartDay;
  const currentKey = (state, today = F.today()) => F.periodFor(today, startDay(state)).key;
  const inPeriod = (t, p) => t.date >= p.start && t.date <= p.end;
  /** Recorded order, newest first: by date, then by insertion. */
  function sortNewest(list) {
    return list.map((t, i) => [t, i]).sort((a, b) => b[0].date.localeCompare(a[0].date) || b[1] - a[1]).map(x => x[0]);
  }
  function transactionsIn(state, key) {
    const p = F.periodByKey(key, startDay(state));
    return state.transactions.filter(t => inPeriod(t, p));
  }
  /** Active categories, the ones used most in the last 90 expenses first. keep: a category that leads even if archived. */
  function categoriesByUse(state, keep = '') {
    const used = new Map();
    for (const t of sortNewest(state.transactions).filter(t => t.type === 'expense').slice(0, 90)) used.set(t.categoryId, (used.get(t.categoryId) || 0) + 1);
    return state.categories.filter(c => !c.archived || c.id === keep)
      .sort((a, b) => Number(b.id === keep) - Number(a.id === keep) || (used.get(b.id) || 0) - (used.get(a.id) || 0));
  }
  /**
   * How «المتاح للصرف» moved inside a financial month, so the wallet number can be traced:
   * start + income + loans − living − debt repayments − net isolation = end (available now when key is current).
   * Expenses paid from isolated money never touched the available money, so they are left out.
   */
  function walletFlow(state, key, totals = balances(state)) {
    const isReserve = new Set(state.accounts.filter(a => a.reserveTarget !== undefined).map(a => a.id));
    const p = F.periodByKey(key, startDay(state));
    const out = { income: 0, loans: 0, living: 0, debt: 0, isolated: 0 };
    let after = 0; // movement after the period, to rewind the current balance to the period end
    for (const t of state.transactions) {
      let delta = 0, bucket = null;
      if (t.type === 'income' && !isReserve.has(t.accountId)) { delta = t.amount; bucket = t.debtId !== undefined ? 'loans' : 'income'; }
      else if (t.type === 'expense' && !isReserve.has(t.accountId)) { delta = -t.amount; bucket = t.debtId !== undefined ? 'debt' : 'living'; }
      else if (t.type === 'transfer') {
        const from = isReserve.has(t.accountId), to = isReserve.has(t.toAccountId);
        if (!from && to) delta = -t.amount; else if (from && !to) delta = t.amount;
        if (delta) bucket = 'isolated';
      }
      if (!delta) continue;
      if (t.date > p.end) after += delta;
      else if (t.date >= p.start) out[bucket] += bucket === 'income' || bucket === 'loans' ? delta : -delta;
    }
    const end = walletTotals(state, totals).available - after;
    return { ...out, end, start: end - out.income - out.loans + out.living + out.debt + out.isolated };
  }
  function reserves(state, key) {
    // Money isolated for a debt is managed by the debts module only.
    const active = state.accounts.filter(a => !a.archived && a.reserveTarget !== undefined && a.debtId === undefined);
    if (!active.length) return [];
    const held = balances(state).accounts;
    const paid = new Map();
    for (const t of transactionsIn(state, key)) {
      if (t.type === 'expense') paid.set(t.accountId, (paid.get(t.accountId) || 0) + t.amount);
    }
    return active.map(account => {
      const balance = held[account.id], paidThisMonth = paid.get(account.id) || 0;
      return { account, balance, paidThisMonth, needed: Math.max(0, account.reserveTarget - paidThisMonth - balance) };
    });
  }
  // Monthly ceilings are recurring settings. Preserve archived snapshots and
  // never pretend that an unarchived historical period has a saved budget.
  function checkBudgetShortcutPeriod(state, key, today) {
    if (key !== currentKey(state, today)) fail('اختر الشهر المالي الحالي لتعديل السقوف.');
    if (pendingClosing(state, today)) fail('أغلق الشهر السابق أولاً حتى لا تتغير سقوفه قبل الأرشفة.');
  }
  function previousBudgetPlan(state, key) {
    const previousKey = F.shiftKey(key, -1);
    const month = state.closings?.months.find(m => m.start.slice(0,7) === previousKey && !m.open);
    if (!month) return null;
    const saved = new Map(month.categories.map(c => [c.id, c.budget]));
    return state.categories.filter(c => !c.archived && saved.has(c.id)).map(c => ({id:c.id, name:c.name, current:c.budget, budget:saved.get(c.id)}));
  }
  function applyBudgetPlan(state, key, items, {today=F.today()}={}) {
    checkBudgetShortcutPeriod(state, key, today);
    if (!Array.isArray(items) || !items.length) fail('لا توجد سقوف لتعديلها.');
    const ids = new Set();
    for (const item of items) {
      if (!item || ids.has(item.id) || !money(item.budget,{zero:true}) || !state.categories.some(c=>c.id===item.id&&!c.archived)) fail('إحدى الفئات أو السقوف غير صالحة.');
      ids.add(item.id);
    }
    const limits = new Map(items.map(item=>[item.id,item.budget]));
    return withChange(state,s=>{
      for (const c of s.categories) if (limits.has(c.id)) c.budget=limits.get(c.id);
    });
  }
  function exceededBudgetRows(state,key) {
    const saved=state.closings?.months.find(m=>m.start.slice(0,7)===key&&!m.open);
    if (saved) return {archived:true,rows:saved.categories.filter(c=>c.budget>0&&c.spent>c.budget).map(c=>({...c,over:c.spent-c.budget})).sort((a,b)=>b.over-a.over)};
    return {archived:false,rows:monthSummary(state,key).categories.filter(c=>c.budget>0&&c.spent>c.budget).map(c=>({...c,over:c.spent-c.budget})).sort((a,b)=>b.over-a.over)};
  }
  function budgetLevel(spent, budget) {
    if (!budget) return spent ? 'unplanned' : 'empty';
    if (spent > budget) return 'over';
    return spent / budget >= 0.8 ? 'warn' : 'ok';
  }
  /** Repayments (expenses linked to a debt) and received loans (income linked to a debt) in a list. */
  function debtFlows(list) {
    let debtPaid = 0, loans = 0;
    for (const t of list) {
      if (t.debtId === undefined) continue;
      if (t.type === 'expense') debtPaid += t.amount;
      else if (t.type === 'income') loans += t.amount;
    }
    return { debtPaid, loans };
  }
  function monthSummary(state, key, { today = F.today() } = {}) {
    const period = F.periodByKey(key, startDay(state)), list = transactionsIn(state, key);
    const sum = type => list.filter(t => t.type === type).reduce((n, t) => n + t.amount, 0);
    const income = sum('income'), expense = sum('expense');
    // Debt money is shown apart: a repayment is not living expense, a received loan is not earned income.
    // `income`, `expense` and `net` stay the real cash totals; balances are never affected.
    const { debtPaid, loans } = debtFlows(list);
    const living = expense - debtPaid, ownIncome = income - loans;
    const spentBy = new Map();
    for (const t of list) if (t.type === 'expense' && t.debtId === undefined) spentBy.set(t.categoryId, (spentBy.get(t.categoryId) || 0) + t.amount);
    const categories = state.categories
      .filter(c => !c.archived || spentBy.has(c.id))
      .map(c => {
        const spent = spentBy.get(c.id) || 0;
        return { id: c.id, name: c.name, icon: c.icon, color: c.color, archived: c.archived, budget: c.budget, spent,
          remaining: c.budget - spent, share: living ? spent / living : 0, level: budgetLevel(spent, c.budget) };
      });
    const budgetTotal = categories.reduce((n, c) => n + c.budget, 0);
    const budgetedSpent = categories.filter(c => c.budget).reduce((n, c) => n + c.spent, 0);
    // Pace: share of the month elapsed vs share of the total budget spent, and a daily allowance for the rest.
    const elapsedDays = today < period.start ? 0 : today > period.end ? period.days : F.daysBetween(period.start, today) + 1;
    const daysLeft = Math.max(1, period.days - elapsedDays + (today >= period.start && today <= period.end ? 1 : 0));
    const remainingBudget = Math.max(0, budgetTotal - budgetedSpent);
    return {
      period, income, expense, net: income - expense, count: list.length,
      living, ownIncome, debtPaid, loans, overBy: Math.max(0, living + debtPaid - ownIncome),
      overByDebt: living <= ownIncome && living + debtPaid > ownIncome,
      categories, ranked: categories.filter(c => c.spent).sort((a, b) => b.spent - a.spent),
      budgetTotal, budgetedSpent, remainingBudget,
      pace: { elapsed: Math.round(elapsedDays / period.days * 100), used: budgetTotal ? Math.round(budgetedSpent / budgetTotal * 100) : 0,
        daysLeft, daily: Math.floor(remainingBudget / daysLeft),
        status: !budgetTotal ? 'none' : budgetedSpent > budgetTotal ? 'over' : (budgetedSpent / budgetTotal * 100) > (elapsedDays / period.days * 100) + 10 ? 'fast' : 'ok' }
    };
  }
  const SPOUSE_INCOME_NAME = 'مساهمة';
  const OTHER_INCOME_NAME = 'دخل آخر';
  // Older "other income" entries stored only a description. Match whole source labels,
  // so an unrelated note mentioning a salary or spouse never changes the source.
  const incomeLabel = label => (label || '').normalize('NFKC').replace(/[\u0640\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').trim().replace(/\s+/g, ' ');
  const spouseLabel = /^(?:مساهمه|(?:(?:مساهمه|مساعده|دعم|دخل|مبلغ|فلوس) (?:من )?|من )?(?:زوجتي|الزوجه|مرتي))$/;
  const isSpouseIncomeName = name => spouseLabel.test(incomeLabel(name));
  function payrollKind(label, id) {
    if (id === 'salary' || id === 'incentives') return id;
    if (/^(?:الراتب|راتبي?)(?: الشهري| الدوام)?$/.test(label)) return 'salary';
    if (/^(?:ال)?(?:حافز|حوافز)ي?(?: (?:ال)?شهري(?:ه)?| الدوام)?$/.test(label)) return 'incentives';
    return '';
  }
  // Preset choices are available even when no income sources were configured.
  // Existing source IDs and their schedules are reused; a missing source is
  // created only when the user actually saves an income transaction.
  const INCOME_ENTRY_TYPES = [
    { kind: 'salary', label: 'الراتب', icon: 'income' },
    { kind: 'incentives', label: 'حوافز شهرية', icon: 'income' },
    { kind: 'spouse', label: SPOUSE_INCOME_NAME, icon: 'home' },
    { kind: 'reward', label: 'مكافآت', icon: 'income' },
    { kind: 'side-work', label: 'عمل إضافي', icon: 'income' }
  ];
  function incomeEntryKind(name, id) {
    const label = incomeLabel(name);
    return payrollKind(label, id) || (spouseLabel.test(label) ? 'spouse' :
      /^(?:ال)?مكافا(?:ت|ه)$/.test(label) ? 'reward' :
      /^(?:ال)?عمل اضافي$/.test(label) ? 'side-work' : '');
  }
  // Ready-to-configure recurring payroll sources. Missing rows are only
  // placeholders: no amount, transaction, or schedule is silently created.
  function monthlyIncomeSources(state) {
    const active = state.incomeSources.filter(s => !s.archived);
    return INCOME_ENTRY_TYPES.filter(p => p.kind === 'salary' || p.kind === 'incentives').map(p => {
      const matches = active.filter(s => incomeEntryKind(s.name, s.id) === p.kind);
      const source = matches.find(s => s.day !== null) || matches.find(s => s.name === p.label) || matches[0];
      return source || { id: '@' + p.kind, name: p.label, day: null, amount: 0, accountId: '', virtual: true };
    });
  }
  function incomeEntryChoices(state, entry) {
    const resolved = entry.type === 'income' ? resolveIncomeSource(state, entry) : null;
    const sources = state.incomeSources.filter(s => !s.archived || s.id === resolved?.sourceId);
    const options = [], used = new Set();
    for (const preset of INCOME_ENTRY_TYPES) {
      const matches = sources.filter(s => incomeEntryKind(s.name, s.id) === preset.kind);
      const source = matches.find(s => s.id === resolved?.sourceId) || matches.find(s => !s.archived && s.name === preset.label) || matches.find(s => !s.archived) || matches[0];
      if (source) used.add(source.id);
      // Keep distinct configured payroll and other sources accessible; old
      // contribution aliases share one choice, as in the previous UI.
      if (preset.kind === 'spouse') matches.forEach(s => used.add(s.id));
      options.push({ value: source?.id || '@' + preset.kind, label: preset.label, icon: preset.icon });
    }
    for (const source of sources) if (!used.has(source.id)) options.push({ value: source.id, label: source.name, icon: 'income' });
    let selected = resolved?.sourceId || '';
    if (!selected && resolved && resolved.name !== OTHER_INCOME_NAME) {
      const kind = incomeEntryKind(resolved.name);
      const preset = INCOME_ENTRY_TYPES.find(x => x.kind === kind);
      if (preset) selected = options.find(o => o.label === preset.label).value;
      else {
        selected = '@inferred';
        options.push({ value: selected, label: resolved.name, icon: 'income' });
      }
    }
    options.push({ value: '', label: OTHER_INCOME_NAME, icon: 'dots' });
    return { options, selected };
  }
  function ensureIncomeEntrySource(state, option, accountId) {
    const preset = INCOME_ENTRY_TYPES.find(x => '@' + x.kind === option);
    if (!preset) return { state, sourceId: option || null };
    const existing = state.incomeSources.find(s => !s.archived && incomeEntryKind(s.name, s.id) === preset.kind);
    if (existing) return { state, sourceId: existing.id };
    const sourceId = uid();
    return { state: saveIncomeSource(state, { id: sourceId, name: preset.label, day: null, amount: 0, accountId }), sourceId };
  }
  function resolveIncomeSource(state, tx) {
    const linked = tx.sourceId && state.incomeSources.find(s => s.id === tx.sourceId);
    if (linked) {
      const label = incomeLabel(linked.name), payroll = !!payrollKind(label, linked.id);
      const preset = INCOME_ENTRY_TYPES.find(x => x.kind === incomeEntryKind(linked.name));
      return { name: preset?.label || linked.name, sourceId: linked.id, payroll };
    }
    const label = incomeLabel(tx.note);
    if (tx.inferIncomeSource === false || !label || /^(?:اخر|اخري|اخرى|دخل(?: اخر| اضافي)?)$/.test(label)) {
      return { name: OTHER_INCOME_NAME, sourceId: null, payroll: false };
    }
    const spouse = spouseLabel.test(label), kind = payrollKind(label);
    let matches = state.incomeSources.filter(s => incomeLabel(s.name) === label);
    if (!matches.length && (spouse || kind)) {
      matches = state.incomeSources.filter(s => spouse
        ? isSpouseIncomeName(s.name) && !payrollKind(incomeLabel(s.name), s.id)
        : payrollKind(incomeLabel(s.name), s.id) === kind);
    }
    const active = matches.filter(s => !s.archived), candidates = active.length ? active : matches;
    const candidate = candidates[0];
    const payroll = candidate ? !!payrollKind(incomeLabel(candidate.name), candidate.id) : !!kind;
    const preset = INCOME_ENTRY_TYPES.find(x => x.kind === incomeEntryKind(candidate?.name || tx.note));
    const fallback = kind === 'salary' ? 'الراتب' : kind === 'incentives' ? 'حوافز شهرية' : OTHER_INCOME_NAME;
    return { name: spouse && !payroll ? SPOUSE_INCOME_NAME : preset?.label || candidate?.name || fallback,
      sourceId: candidates.length === 1 ? candidate.id : null, payroll };
  }
  const incomeSourceName = (state, tx) => resolveIncomeSource(state, tx).name;

  /** Expected income for the month: each active source on its day, and whether it has been recorded. */
  function incomeStatus(state, key, { today = F.today() } = {}) {
    const period = F.periodByKey(key, startDay(state)), list = transactionsIn(state, key);
    const receipts = new Map();
    for (const t of list) {
      if (t.type !== 'income') continue;
      const { sourceId } = resolveIncomeSource(state, t);
      if (!sourceId) continue;
      if (!receipts.has(sourceId)) receipts.set(sourceId, []);
      receipts.get(sourceId).push(t);
    }
    return state.incomeSources.filter(s => !s.archived && s.day !== null).map(source => {
      // The source's day inside this period (a day before the start day falls in the next calendar month).
      const [y, m] = period.start.split('-').map(Number), startD = Number(period.start.slice(8));
      let year = y, month = m;
      if (source.day < startD) { month += 1; if (month > 12) { month = 1; year += 1; } }
      const day = Math.min(source.day, F.monthLength(year, month));
      const expected = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const received = receipts.get(source.id) || [];
      const amount = received.reduce((n, t) => n + t.amount, 0);
      const status = received.length ? 'received' : today > expected ? 'late' : today === expected ? 'due' : 'upcoming';
      return { source, expected, received, amount, status };
    });
  }
  /** Live reminders, calculated without writing to the financial ledger. */
  function reminders(state, { today = F.today(), hour = new Date().getHours() } = {}) {
    const result = [];
    const key = currentKey(state, today);
    // Check the next period too: a reminder one day before the first day
    // of a new financial month must not be lost.
    const upcoming = [...incomeStatus(state, key, { today }), ...incomeStatus(state, F.shiftKey(key, 1), { today })];
    for (const item of upcoming) {
      if (item.status === 'received') continue;
      const days = F.daysBetween(today, item.expected);
      if (days > 1) continue;
      const source = item.source;
      const label = incomeSourceName(state, { sourceId: source.id });
      result.push({ id: 'income:' + source.id + ':' + item.expected + ':' + (days < 0 ? 'late:' + today : days), kind: 'income',
        title: days === 1 ? 'غداً موعد ' + label : days === 0 ? 'اليوم موعد ' + label : 'موعد ' + label + ' مضى',
        date: item.expected, sourceId: source.id, amount: source.amount, days });
    }
    if (hour >= 20 && !state.transactions.some(t => t.type === 'expense' && t.date === today)) {
      result.push({ id: 'expense:' + today, kind: 'expense', title: 'لا تنسى تسجيل مصروفات اليوم', date: today });
    }
    return result;
  }
  function groupIncome(state, list, additionalOnly) {
    const groups = new Map();
    for (const t of list) {
      if (t.type !== 'income') continue;
      const { name, payroll } = resolveIncomeSource(state, t);
      if (additionalOnly && payroll) continue;
      if (!groups.has(name)) groups.set(name, { name, amount: 0 });
      const group = groups.get(name);
      group.amount += t.amount;
      if (additionalOnly) (group.transactions ||= []).push(t);
    }
    return [...groups.values()].sort((a, b) => b.amount - a.amount);
  }
  const incomeTransactions = (state, key) => key == null ? state.transactions : transactionsIn(state, key);
  const incomeBySource = (state, key, list = incomeTransactions(state, key)) => groupIncome(state, list, false);
  function additionalIncome(state, key, list = incomeTransactions(state, key)) {
    const groups = groupIncome(state, list, true);
    for (const group of groups) group.transactions = sortNewest(group.transactions);
    return { total: groups.reduce((sum, group) => sum + group.amount, 0), groups };
  }
  function trend(state, key, months = 6) {
    const out = [];
    for (let i = months - 1; i >= 0; i--) {
      const k = F.shiftKey(key, -i), list = transactionsIn(state, k);
      const income = list.filter(t => t.type === 'income').reduce((n, t) => n + t.amount, 0);
      const expense = list.filter(t => t.type === 'expense').reduce((n, t) => n + t.amount, 0);
      const { debtPaid, loans } = debtFlows(list);
      out.push({ key: k, income, expense, living: expense - debtPaid, ownIncome: income - loans, debtPaid, loans });
    }
    return out;
  }
  function dailyExpense(state, key) {
    const p = F.periodByKey(key, startDay(state)), days = [];
    for (let i = 0; i < p.days; i++) days.push({ date: F.addDays(p.start, i), amount: 0 });
    for (const t of transactionsIn(state, key)) if (t.type === 'expense' && t.debtId === undefined) days[F.daysBetween(p.start, t.date)].amount += t.amount;
    return days;
  }
  /** Category changes against the previous month (only categories with spending in either month). */
  function compare(state, key) {
    const now = monthSummary(state, key), before = monthSummary(state, F.shiftKey(key, -1));
    const prev = new Map(before.categories.map(c => [c.id, c.spent]));
    return now.categories.map(c => ({ ...c, previous: prev.get(c.id) || 0, delta: c.spent - (prev.get(c.id) || 0) }))
      .filter(c => c.spent || c.previous).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  }

  return { VERSION, TYPES, COLORS, ICONS, DEFAULT_CATEGORIES, DEFAULT_ACCOUNTS, uid, clone, createState, validate, registerValidator, checkDate, prepareTransaction,
    addTransaction, addTransactions, updateTransaction, removeTransaction, saveCategory, saveAccount, saveIncomeSource,
    removeCategory, removeIncomeSource, removeAccount, updateSettings,
    unifiedWallet, ensureWallet, walletTotals, walletFlow, moveReserve, balances, currentKey, transactionsIn, reserves, sortNewest, categoriesByUse,
    debtFlows, rollMonths, pendingClosing, closeMonth, setMonthOpen, monthSummary, incomeStatus, incomeBySource, additionalIncome, resolveIncomeSource, incomeSourceName,
    SPOUSE_INCOME_NAME, isSpouseIncomeName, incomeEntryChoices, ensureIncomeEntrySource, monthlyIncomeSources, reminders, trend, dailyExpense, compare, budgetLevel, previousBudgetPlan, applyBudgetPlan, exceededBudgetRows };
});
