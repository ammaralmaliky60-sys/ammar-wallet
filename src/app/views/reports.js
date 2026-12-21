/* وين راحت؟ — reports.js: the month in numbers and charts, comparisons, and PDF export. */
(function (WR) {
  'use strict';
  const L = window.WRLedger, F = window.WRFormat;
  /** «10 تشرين الثاني – 9 كانون الأول 2026»: the year is written once when both ends share it. */
  const rangeText = (from, to, digits) => `<bdi>${WR.safe(F.dateLabel(from, { digits, long: from.slice(0, 4) !== to.slice(0, 4) }))}</bdi> – <bdi>${WR.safe(F.dateLabel(to, { digits, long: true }))}</bdi>`;
  function filter(app) {
    const period = F.periodByKey(app.monthKey, app.state.settings.monthStartDay), previous = app.reportFilter;
    if (!previous || previous.key !== app.monthKey) {
      app.reportFilter = { key: app.monthKey, categories: [], from: period.start, to: period.end };
    }
    const f = app.reportFilter, valid = new Set(app.state.categories.map(c => c.id));
    f.categories = f.categories.filter(id => valid.has(id));
    f.from = !F.isDate(f.from) || f.from < period.start || f.from > period.end ? period.start : f.from;
    f.to = !F.isDate(f.to) || f.to < period.start || f.to > period.end ? period.end : f.to;
    if (f.from > f.to) f.to = f.from;
    return f;
  }

  function rangeFor(state, key, f, basePeriod) {
    const period = F.periodByKey(key, state.settings.monthStartDay);
    const first = Math.min(period.days - 1, F.daysBetween(basePeriod.start, f.from));
    const last = Math.min(period.days - 1, F.daysBetween(basePeriod.start, f.to));
    return { period, from: F.addDays(period.start, first), to: F.addDays(period.start, Math.max(first, last)) };
  }

  function scopedList(state, key, f, basePeriod) {
    const { from, to } = rangeFor(state, key, f, basePeriod), categories = new Set(f.categories);
    return L.transactionsIn(state, key).filter(t => t.date >= from && t.date <= to &&
      (!categories.size || t.type === 'expense' && categories.has(t.categoryId)));
  }

  function summary(state, key, f, basePeriod) {
    const range = rangeFor(state, key, f, basePeriod), list = scopedList(state, key, f, basePeriod);
    const sum = type => list.filter(t => t.type === type).reduce((total, t) => total + t.amount, 0);
    const income = sum('income'), expense = sum('expense'), spentBy = new Map(), selected = new Set(f.categories);
    // Debt repayments stay out of living expense unless their category is picked explicitly.
    const apart = t => t.debtId !== undefined && !selected.has(t.categoryId);
    const { debtPaid: allDebtPaid, loans } = L.debtFlows(list);
    const debtPaid = list.filter(t => t.type === 'expense' && apart(t)).reduce((n, t) => n + t.amount, 0);
    const living = expense - debtPaid, ownIncome = income - loans;
    for (const t of list) if (t.type === 'expense' && !apart(t)) spentBy.set(t.categoryId, (spentBy.get(t.categoryId) || 0) + t.amount);
    const categories = state.categories.filter(c => (selected.size ? selected.has(c.id) : !c.archived || spentBy.has(c.id))).map(c => {
      const spent = spentBy.get(c.id) || 0;
      return { id: c.id, name: c.name, icon: c.icon, color: c.color, archived: c.archived, budget: c.budget, spent,
        remaining: c.budget - spent, share: living ? spent / living : 0, level: L.budgetLevel(spent, c.budget) };
    });
    const outflow = living + debtPaid;
    return { period: range.period, from: range.from, to: range.to, list, income, expense, net: income - expense,
      living, ownIncome, debtPaid, loans, allDebtPaid, overBy: Math.max(0, outflow - ownIncome), overByDebt: living <= ownIncome && outflow > ownIncome,
      categories, ranked: categories.filter(c => c.spent).sort((a, b) => b.spent - a.spent) };
  }

  function reportData(app) {
    const state = app.state, key = app.monthKey, f = filter(app);
    const basePeriod = F.periodByKey(key, state.settings.monthStartDay);
    const effective = app.reportView === 'extra' ? { ...f, categories: [] } : f;
    const m = summary(state, key, effective, basePeriod);
    const incomeSources = L.incomeBySource(state, key, m.list);
    const extraIncome = L.additionalIncome(state, key, m.list);
    return { f, m, incomeSources, extraIncome };
  }

  function extraIncomeCard({ total, groups }) {
    return `<section class="card rp-card" aria-labelledby="report-extra-income-title">
      <header class="rp-card-head"><div><h2 id="report-extra-income-title">الدخل الإضافي</h2><p>أي دخل خارج الراتب والمصادر الشهرية.</p></div></header>
      <div class="rp-highlight"><span>${WR.icon('income')}مجموع الدخل الإضافي للفترة</span><strong>${WR.money(total)}</strong></div>
      ${groups.length ? '<div class="rp-sources">' + groups.map(({ name, amount, transactions }) => `<details class="extra-source rp-source">
        <summary><span>${WR.safe(name)}<small>${WR.count(transactions.length, WR.NOUN.tx)}</small></span><b>${WR.money(amount)}</b>${WR.icon('next')}</summary>
        <div class="tx-list">${transactions.map(t => WR.txRow(t)).join('')}</div>
      </details>`).join('') + '</div>' : WR.empty('income', 'ما مسجّل دخل إضافي بهالفترة', 'أي دخل إضافي تسجله يظهر هنا حسب مصدره.')}
    </section>`;
  }

  function closedMonthCard(app) {
    const months = app.state.closings?.months || [];
    const month = months.find(row => row.start.slice(0,7) === app.monthKey);
    const pending = L.pendingClosing(app.state,app.today());
    const day = app.state.settings.monthStartDay, digits = app.state.settings.digits;
    const range = (from, to) => `<span class="rp-range">${WR.icon('calendar')}<span>${rangeText(from, to, digits)}</span></span>`;
    const pendingCard = pending ? `<section class="card rp-card rp-pending"><header class="rp-card-head"><div><span class="rp-badge" data-tone="warn">${WR.icon('clock')}بانتظار الإغلاق</span>
      <h2>${WR.safe(F.periodTitle(pending.start.slice(0,7),day,digits))}</h2></div></header>
      ${range(pending.start, pending.end)}
      <p class="rp-note">راجع الحركات أولاً. الشهر يبقى مفتوحاً إلى أن تغلقه بنفسك.</p>
      <div class="rp-actions"><button type="button" class="btn ghost" data-action="archive-month" data-key="${pending.start.slice(0,7)}">عرض الشهر</button>
      <button type="button" class="btn primary" data-action="close-month" data-start="${pending.start}">${WR.icon('book')}إغلاق وأرشفة الشهر</button></div></section>` : '';
    const archive = `<section class="card rp-card"><header class="rp-card-head"><div><h2>أرشيف الأشهر</h2><p>${months.length ? 'محفوظ عندك ' + WR.count(months.length, WR.NOUN.month) + '.' : 'الأشهر التي تغلقها تُحفظ هنا.'}</p></div></header>
      ${months.length ? '<div class="rp-archive">'+months.slice().reverse().map(m=>`<button type="button" class="rp-archive-row${m.start.slice(0,7) === app.monthKey ? ' current' : ''}" data-action="archive-month" data-key="${m.start.slice(0,7)}"><span class="rp-archive-ic">${WR.icon(m.open ? 'edit' : 'book')}</span><span class="rp-archive-text"><b>${WR.safe(F.periodTitle(m.start.slice(0,7),day,digits))}</b><small>${m.open ? 'مفتوح للتصحيح' : 'مغلق ومؤرشف'}</small></span>${WR.icon('next')}</button>`).join('')+'</div>' : WR.empty('book', 'ما عندك أشهر مؤرشفة بعد', 'بعد ما تنتهي فترة الشهر، أغلقه حتى تنحفظ خلاصته هنا.')}</section>`;
    const prefix = pendingCard + archive;
    if (!month) return (!pending ? `<section class="card rp-card rp-info"><span class="rp-info-ic">${WR.icon('clock')}</span><p>الشهر الحالي يبقى مفتوحاً حتى تنتهي فترته، ثم يمكنك إغلاقه يدوياً.</p></section>` : '') + prefix;
    const action = month.open ? 'إغلاق بعد التصحيح' : 'إعادة فتح الشهر';
    const header = `<header class="rp-card-head"><div><span class="rp-badge" data-tone="${month.open ? 'warn' : 'ok'}">${WR.icon(month.open ? 'edit' : 'check')}${month.open ? 'مفتوح للتصحيح' : 'مغلق ومؤرشف'}</span><h2>خلاصة الشهر المؤرشف</h2></div>
      <button type="button" class="btn small ghost" data-action="toggle-closing" data-start="${month.start}">${action}</button></header>
      ${range(month.start, month.end)}`;
    if (month.open) return `<section class="card rp-card">${header}<p class="rp-note">الشهر مفتوح للتصحيح. بعد الإغلاق تتحدّث الخلاصة.</p></section>` + prefix;
    const currency = F.currency(month.currency);
    const money = n => F.formatAmount(n,currency.dec,app.state.settings.digits)+' '+currency.unit;
    const amount = (n, sign = '') => `<span class="money"><span class="num">${F.formatAmount(Math.abs(n),currency.dec,app.state.settings.digits)}</span>${sign || (n < 0 ? '<span class="sign">−</span>' : '')}&nbsp;<small>${WR.safe(currency.unit)}</small></span>`;
    const history = months.filter(m => !m.open && m.start <= month.start && m.currency === month.currency).slice(-3);
    const previous = history.at(-2);
    const categories = month.categories.slice().sort((a,b)=>b.spent-a.spent);
    const advice = [], rows = [];
    for (const c of categories) {
      const label = WR.safe(c.name), diff = c.spent-c.budget;
      const past = history.map(m => m.categories.find(row => row.id === c.id)).filter(Boolean);
      const before = previous?.categories.find(row => row.id === c.id);
      let comparison = diff > 0 ? 'فوق السقف بـ '+money(diff) : 'باقي '+money(-diff);
      if (!c.budget) comparison = 'ميزانية مفتوحة'+(before ? ' · التغيّر عن آخر شهر مغلق '+money(c.spent-before.spent) : '');
      if (c.budget || c.spent || before?.spent) rows.push(`<div class="rp-crow" data-tone="${c.budget && diff > 0 ? 'over' : 'ok'}"><div><b>${label}</b><small>${c.budget ? 'السقف '+money(c.budget)+' · ' : ''}${comparison}</small></div>${amount(c.spent)}</div>`);
      if (diff <= 0 || !c.budget || history.length < 2) continue;
      if (past.filter(row => row.budget && row.spent > row.budget).length >= 2) {
        const average = Math.round(past.reduce((sum,row)=>sum+row.spent,0)/past.length);
        if (average > c.budget) advice.push({diff,text:`${label} تجاوزت سقفها أكثر من مرة. راجع سقف ${money(c.budget)} وفكّر برفعه إلى متوسط صرفك ${money(average)}.`});
      } else if (before && before.spent <= before.budget && before.budget) {
        advice.push({diff,text:`حتى ترجع لسقف ${label} البالغ ${money(c.budget)}، قلّل صرف الشهر القادم بمقدار ${money(diff)} عن هذا الشهر.`});
      }
    }
    const tips = advice.sort((a,b)=>b.diff-a.diff).slice(0,3);
    return `<section class="card rp-card">${header}
      <div class="rp-stats rp-stats-plain">
        <div class="rp-stat" data-kind="income"><span>الدخل</span><b>${amount(month.income)}</b></div>
        <div class="rp-stat" data-kind="expense"><span>المصروف</span><b>${amount(month.expense)}</b></div>
      </div>
      ${month.expense ? `<p class="rp-top">${WR.icon('trend')}<span>أعلى صرف كان على <b>${WR.safe(categories[0].name)}</b> · ${money(categories[0].spent)}</span></p>` : '<p class="rp-note">ما مسجّل مصروف بهالشهر.</p>'}
      ${rows.length ? `<details class="rp-details"><summary>تفاصيل الفئات <small>${rows.length}</small>${WR.icon('next')}</summary><div class="rp-crows">${rows.join('')}</div></details>` : ''}
      ${tips.length ? '<div class="rp-tips"><h3>'+WR.icon('spark')+'نصائح للشهر القادم</h3><ul>'+tips.map(t=>'<li>'+t.text+'</li>').join('')+'</ul></div>' : ''}</section>` + prefix;
  }

  function render(app) {
    const s = app.state, key = app.monthKey;
    const { f, m, extraIncome } = reportData(app), selected = new Set(f.categories);
    const period = F.periodByKey(key, s.settings.monthStartDay);
    const usedCategories = new Set(L.transactionsIn(s, key).filter(t => t.type === 'expense').map(t => t.categoryId));
    const categories = s.categories.filter(c => usedCategories.has(c.id) || selected.has(c.id) || !c.archived);
    const filtered = selected.size || f.from !== period.start || f.to !== period.end;
    const spendingNotice = selected.size ? '' : !m.income ? 'بعدك ما سجّلت دخل' : m.overBy ? (m.overByDebt ? 'تجاوزت دخلك بسبب سداد الديون' : key === app.currentKey() ? 'صرفك زايد هالشهر!' : 'صرفك زايد بهالشهر!') : '';
    const spendingTone = !m.income ? 'muted' : 'over';
    const view = app.reportView || 'categories';
    const tabs = `<nav class="report-tabs rp-tabs" aria-label="أنواع التقارير">
      <button type="button" class="${view === 'categories' ? 'active' : ''}" data-action="report-view" data-view="categories" aria-pressed="${view === 'categories'}">${WR.icon('pie')}الفئات</button>
      <button type="button" class="${view === 'extra' ? 'active' : ''}" data-action="report-view" data-view="extra" aria-pressed="${view === 'extra'}">${WR.icon('income')}الدخل الإضافي</button>
      <button type="button" class="${view === 'closing' ? 'active' : ''}" data-action="report-view" data-view="closing" aria-pressed="${view === 'closing'}">${WR.icon('book')}الإغلاق</button>
    </nav>`;
    const filterCard = `<section class="card rp-card report-filters rp-filters" aria-label="تصفية التقرير">
        <header class="rp-card-head"><div><h2>تصفية التقرير</h2><p>${view === 'extra' ? 'اختر فترة الدخل الإضافي.' : 'تُطبّق التصفية على العرض وملف PDF.'}</p></div>
          ${filtered ? `<button type="button" class="btn small ghost" data-action="report-reset">${WR.icon('close')}إلغاء التصفية</button>` : ''}</header>
        <div class="report-date-range rp-dates">
          <label class="field"><span>من</span><input type="date" data-report-date="from" value="${f.from}" min="${period.start}" max="${period.end}"></label>
          <label class="field"><span>إلى</span><input type="date" data-report-date="to" value="${f.to}" min="${period.start}" max="${period.end}"></label>
        </div>
        ${view === 'extra' ? '' : `<div class="scroll-chips rp-chips" role="group" aria-label="فئات المصروف">
          <button type="button" class="fchip" data-action="report-all-categories" aria-pressed="${!selected.size}">كل الفئات</button>
          ${categories.map(c => `<button type="button" class="fchip" data-action="report-category" data-id="${WR.safe(c.id)}" aria-pressed="${selected.has(c.id)}" style="--c:${c.color}">${WR.icon(c.icon)}${WR.safe(c.name)}</button>`).join('')}
        </div>`}
        <p class="rp-status" role="status">${WR.icon('calendar')}<span>${rangeText(f.from, f.to, s.settings.digits)}</span>${view === 'extra' ? '' : '<span class="rp-dot"></span><span>' + WR.count(m.list.length, WR.NOUN.tx) + '</span>'}</p>
      </section>`;
    const spentShare = m.ownIncome ? Math.round(m.living / m.ownIncome * 100) : 0;
    // Match the live home wallet exactly, including exclusion of reserved money in unified mode.
    const balances = L.balances(s), unified = L.unifiedWallet(s);
    const { available } = L.walletTotals(s, balances);
    const walletNow = unified ? available : balances.total;
    const walletLabel = unified ? 'فلوسي الآن' : 'أرصدتك الآن';
    const selectionLabel = m.categories.map(c => WR.safe(c.name)).join('، ');
    const summaryCard = `<section class="card rp-summary" aria-labelledby="rp-summary-title">
        <header class="rp-summary-head"><div><span class="rp-eyebrow">ملخص الفترة</span><h2 id="rp-summary-title">${selected.size ? 'مصروف الفئات المحددة' : walletLabel}</h2></div>
          <button type="button" class="rp-compare" data-action="report-compare">${WR.icon('chart')}مقارنة الأشهر</button></header>
        <p class="rp-big">${selected.size ? WR.money(m.expense) : WR.money(walletNow)}</p>
        <p class="rp-meter-label"><span>${selected.size ? selectionLabel : 'الرصيد الحالي حسب سجلاتك — لا يتغير بتصفية الفترة'}</span></p>
        ${spendingNotice ? `<p class="net-note"><span class="pill" data-tone="${spendingTone}">${WR.icon(!m.income ? 'clock' : 'alert')}${spendingNotice}</span></p>` : ''}
        ${!selected.size && m.ownIncome ? `<div class="rp-meter" role="img" aria-label="صرفت ${spentShare}% من الدخل"><i style="width:${Math.min(100, spentShare)}%"${spentShare > 100 ? ' data-over' : ''}></i></div>
        <p class="rp-meter-label"><span>صرفت <b>${WR.pct(spentShare)}</b> من الدخل على المعيشة</span></p>` : ''}
        <div class="rp-stats">
          ${selected.size ? `<div class="rp-stat" data-kind="net"><span>${WR.icon('wallet')}${walletLabel} · الرصيد الحالي</span><b>${WR.money(walletNow)}</b></div>` : `<div class="rp-stat" data-kind="income"><span>${WR.icon('income')}دخل الفترة</span><b>${WR.money(m.ownIncome)}</b></div>
          <div class="rp-stat" data-kind="expense"><span>${WR.icon('expense')}مصروف المعيشة</span><b>${WR.money(m.living)}</b></div>`}
        </div>
        ${selected.size ? '' : WR.debtFlowLine(m)}
      </section>`;
    const strip = m.ranked.length ? `<div class="rp-strip" aria-hidden="true">${m.ranked.map(c => `<i style="--c:${c.color};flex-grow:${Math.max(1, Math.round(c.share * 1000))}"></i>`).join('')}</div>` : '';
    const categoryReport = `<section class="card rp-card rp-breakdown" id="report-spending-analysis"><header class="rp-card-head"><div><h2>توزيع المصروف</h2><p>${m.ranked.length ? WR.count(m.ranked.length, WR.NOUN.category) + ' · اضغط على أي فئة لعرض حركاتها.' : 'حسب الفئة'}</p></div><span class="rp-total">${WR.money(m.living)}</span></header>
        ${m.ranked.length || m.debtPaid ? strip + '<div class="rp-bars">' + WR.categoryBars(m.ranked, m.living) + WR.debtBar(m.debtPaid) + '</div>' : WR.empty('pie', 'لا يوجد مصروف في هذا الشهر', 'عند تسجيل مصروف يظهر هنا توزيعه على الفئات.')}</section>`;
    const content = view === 'extra' ? filterCard + extraIncomeCard(extraIncome) : view === 'closing' ? closedMonthCard(app) : summaryCard + filterCard + categoryReport;
    return WR.pageHead('التقارير', 'خلاصة شهرك بالأرقام: الدخل، المصروف، والفئات.',
      view === 'closing' ? '' : '<button type="button" class="btn primary" data-action="export-pdf">' + WR.icon('download') + 'تصدير PDF</button>') +
      WR.monthBar() + `<div class="rp" data-view="${view}">` + tabs + `<div class="rp-body">` + content + '</div></div>';
  }

  const TYPE_LABEL = { expense: 'مصروف', income: 'دخل', transfer: 'تحويل' };
  const detail = t => t.type === 'expense' ? WR.category(t.categoryId).name : t.type === 'income' ? L.incomeSourceName(WR.app.state, t) : `${WR.account(t.accountId).name} ← ${WR.account(t.toAccountId).name}`;

  function exportPdf() {
    if (!window.ThukhrPDF?.download) throw new Error('مكوّن PDF غير متاح. أعد تحميل الصفحة.');
    const app = WR.app, s = app.state, key = app.monthKey;
    const { f, m, incomeSources, extraIncome } = reportData(app);
    const extraOnly = app.reportView === 'extra';
    const categoryOnly = !extraOnly && f.categories.length > 0;
    const scoped = categoryOnly || extraOnly;
    const list = (extraOnly ? extraIncome.groups.flatMap(g => g.transactions) : m.list).slice().sort((a, b) => a.date.localeCompare(b.date));
    const income = extraOnly ? extraIncome.total : m.ownIncome;
    const expense = extraOnly ? 0 : m.living;
    const scopeLabel = extraOnly ? 'الدخل الإضافي' : categoryOnly ? 'الفئات المختارة: ' + m.categories.map(c => c.name).join('، ') : 'جميع الحركات';
    const data = {
      period: key, from: m.from, to: m.to, ownerName: s.settings.name || '',
      currency: WR.cur().unit, brand: 'دبّرها', scopeLabel, scoped, extraOnly, categoryOnly,
      stats: { incomeValue: income, expenseValue: expense, opening: scoped ? '—' : WR.fmt(L.balances(s, F.addDays(m.from, -1)).total), income: categoryOnly ? '—' : WR.fmt(income), expenses: extraOnly ? '—' : WR.fmt(expense),
        incomeNote: !scoped && m.loans ? '+ قروض ' + WR.fmt(m.loans) : '', expensesNote: !extraOnly && m.debtPaid ? '+ سداد ديون ' + WR.fmt(m.debtPaid) : '',
        net: scoped ? '—' : WR.fmt(m.net), total: scoped ? WR.fmt(extraOnly ? income : expense) : WR.fmt(L.balances(s, m.to).total), count: String(list.length) },
      incomeSources: (extraOnly ? extraIncome.groups : incomeSources).map(({ name, amount }) => ({ name, amount: WR.fmt(amount) })),
      extraIncomeTotal: WR.moneyText(extraIncome.total),
      extraIncomeEntries: extraIncome.groups.flatMap(({ name, transactions }) => transactions.map(t => ({
        date: t.date, type: TYPE_LABEL.income, source: name, note: t.note, amount: WR.fmt(t.amount)
      }))),
      wallets: (extraOnly ? [] : m.categories).filter(c => c.spent || c.budget).map(c => ({ name: c.name, budget: c.budget ? WR.fmt(c.budget) : '—', spent: WR.fmt(c.spent), balance: c.budget ? WR.fmt(c.remaining) : '—' })),
      entries: list.map(t => ({ id: t.id, date: t.date, type: TYPE_LABEL[t.type], category: detail(t), note: t.note, amount: WR.fmt(t.amount) }))
    };
    WR.toast('جارٍ إنشاء تقرير PDF…', { tone: 'info' });
    Promise.resolve(window.ThukhrPDF.download(data)).then(info => WR.toast(`تم تنزيل التقرير. عدد الصفحات: ${info.pages}`))
      .catch(e => WR.toast('تعذر إنشاء PDF: ' + (e?.message || 'خطأ غير معروف'), { tone: 'error' }));
  }

  function compareMonths() {
    const app=WR.app,s=app.state,key=app.monthKey,today=app.today();
    const months=L.trend(s,key,3);
    const last=months.at(-1),previous=months.at(-2),delta=last.living-previous.living;
    const body='<p class="muted">مقارنة إجمالي الحركات في ثلاثة أشهر مالية تنتهي بالشهر المحدد، دون تصفية الفئات أو الأيام. الشهر الجاري قد يكون غير مكتمل.</p><div class="shortcut-comparison">'+months.map(m=>{
      const title=F.periodTitle(m.key,s.settings.monthStartDay,s.settings.digits);
      const count=L.transactionsIn(s,m.key).length;
      return '<div class="shortcut-data-row"><b>'+WR.safe(title)+(m.key===L.currentKey(s,today)?' · حتى اليوم':'')+'</b><span>الدخل '+WR.money(m.ownIncome)+'</span><span>المعيشة '+WR.money(m.living)+'</span>'+(m.debtPaid?'<span>سداد ديون '+WR.money(m.debtPaid)+'</span>':'')+(!count?'<small class="muted">لا توجد حركات مسجلة</small>':'')+'</div>';
    }).join('')+'</div><p class="muted">تغير الصرف عن الشهر السابق: '+(delta>0?'زيادة ':delta<0?'انخفاض ':'بدون تغير ')+WR.money(Math.abs(delta))+'</p>';
    WR.sheet({title:'مقارنة الأشهر',body,wide:true});
  }
  function spendingAnalysis() {
    const app=WR.app;app.reportView='categories';WR.render();
    document.getElementById('report-spending-analysis')?.scrollIntoView({block:'start',behavior:'auto'});
  }
  function shortcutPdf() {
    const app=WR.app;
    if(app.reportView==='closing'){app.reportView='categories';WR.render();}
    exportPdf();
  }
  function shortcutClosing() {
    const app=WR.app,pending=L.pendingClosing(app.state,app.today());
    app.go('reports',{monthKey:pending?pending.start.slice(0,7):app.monthKey,reportView:'closing'});
  }

  function bind(root, app) {
    root.querySelectorAll('[data-report-date]').forEach(input => input.addEventListener('change', () => {
      const f = filter(app), field = input.dataset.reportDate;
      if (!F.isDate(input.value)) { input.value = f[field]; return; }
      f[field] = input.value;
      if (f.from > f.to) f[field === 'from' ? 'to' : 'from'] = input.value;
      WR.render();
    }));
  }

  WR.views = WR.views || {};
  WR.views.reports = { render, bind };
  WR.actions = Object.assign(WR.actions || {}, {
    'report-view': data => { WR.app.reportView = data.view; WR.render(); },
    'archive-month': ({key}) => WR.app.go('reports',{monthKey:key,reportView:'closing'}),
    'close-month': async ({start}) => {
      const app = WR.app;
      if (!await WR.confirm({title:'إغلاق وأرشفة الشهر',text:'سيتم تثبيت خلاصة الدخل والمصروف ومنع تعديل حركات هذا الشهر حتى تعيد فتحه للتصحيح. لن تُحذف أي حركة أو رصيد.'})) return;
      try {
        app.commit(L.closeMonth(app.state,start,app.today()),'تم إغلاق الشهر وأرشفته',{undo:false,closingChange:true});
        app.go('reports',{monthKey:start.slice(0,7),reportView:'closing'});
      } catch (error) { WR.toast(error.message,{tone:'error'}); }
    },
    'toggle-closing': async ({start}) => {
      const month = WR.app.state.closings.months.find(m=>m.start===start);
      const open = !month.open, title = open ? 'إعادة فتح الشهر' : 'إغلاق بعد التصحيح';
      if (!await WR.confirm({title,text:open ? 'تريد تفتح الشهر حتى تصحّح حركاته؟' : 'تريد تثبّت الحركات وتحسب الخلاصة من جديد؟'})) return;
      try { WR.app.commit(L.setMonthOpen(WR.app.state,start,open),title,{undo:false,closingChange:true}); }
      catch (error) { WR.toast(error.message,{tone:'error'}); }
    },
    'report-category': data => {
      const f = filter(WR.app), selected = new Set(f.categories);
      if (selected.has(data.id)) selected.delete(data.id); else selected.add(data.id);
      f.categories = [...selected];
      WR.render();
    },
    'report-all-categories': () => { filter(WR.app).categories = []; WR.render(); },
    'report-reset': () => {
      const app = WR.app, period = F.periodByKey(app.monthKey, app.state.settings.monthStartDay);
      app.reportFilter = { key: app.monthKey, categories: [], from: period.start, to: period.end };
      WR.render();
    },
    'report-shortcut-pdf': shortcutPdf, 'report-compare': compareMonths,
    'report-analysis': spendingAnalysis, 'report-closing': shortcutClosing,
    'export-pdf': exportPdf
  });
})(window.WR = window.WR || {});
