/* وين راحت؟ — reports.js: the month in numbers and charts, comparisons, and PDF export. */
(function (WR) {
  'use strict';
  const L = window.WRLedger, F = window.WRFormat;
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
    const last = f.to === basePeriod.end ? period.days - 1 : Math.min(period.days - 1, F.daysBetween(basePeriod.start, f.to));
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
    for (const t of list) if (t.type === 'expense') spentBy.set(t.categoryId, (spentBy.get(t.categoryId) || 0) + t.amount);
    const categories = state.categories.filter(c => (selected.size ? selected.has(c.id) : !c.archived || spentBy.has(c.id))).map(c => {
      const spent = spentBy.get(c.id) || 0;
      return { id: c.id, name: c.name, icon: c.icon, color: c.color, archived: c.archived, budget: c.budget, spent,
        remaining: c.budget - spent, share: expense ? spent / expense : 0, level: L.budgetLevel(spent, c.budget) };
    });
    return { period: range.period, from: range.from, to: range.to, list, income, expense, net: income - expense,
      categories, ranked: categories.filter(c => c.spent).sort((a, b) => b.spent - a.spent) };
  }

  function reportData(app) {
    const state = app.state, key = app.monthKey, f = filter(app);
    const basePeriod = F.periodByKey(key, state.settings.monthStartDay);
    const effective = app.reportView === 'extra' ? { ...f, categories: [] } : f;
    const m = summary(state, key, effective, basePeriod);
    const incomeSources = L.incomeBySource(state, key, m.list);
    const extraIncome = L.additionalIncome(state, key, m.list);
    const extraOnly = app.reportView === 'extra';
    const categoryOnly = !extraOnly && effective.categories.length > 0;
    const dateOnly = !categoryOnly && !extraOnly && (m.from !== basePeriod.start || m.to !== basePeriod.end);
    const scoped = extraOnly || categoryOnly || dateOnly;
    const list = extraOnly ? extraIncome.groups.flatMap(g=>g.transactions) : m.list;
    const scopeLabel = (extraOnly ? 'الدخل الإضافي' : categoryOnly ? 'الفئات المختارة: ' + m.categories.map(c=>c.name).join('، ') : 'جميع الحركات') + ' · ' + m.from + ' — ' + m.to;
    return { f, m, incomeSources, extraIncome, extraOnly, categoryOnly, dateOnly, scoped, list, scopeLabel };
  }

  function extraIncomeCard({ total, groups }) {
    return `<section class="card" aria-labelledby="report-extra-income-title">
      <header class="card-head"><h2 id="report-extra-income-title">الدخل الإضافي</h2></header>
      <div class="extra-total"><span>مجموع الدخل الإضافي للفترة</span><strong>${WR.money(total)}</strong></div>
      ${groups.length ? groups.map(({ name, amount, transactions }) => `<details class="extra-source">
        <summary><span>${WR.safe(name)}</span><b>${WR.money(amount)}</b>${WR.icon('next')}</summary>
        <div class="tx-list">${transactions.map(t => WR.txRow(t)).join('')}</div>
      </details>`).join('') : '<p class="muted">ما مسجّل دخل إضافي بهالفترة.</p>'}
    </section>`;
  }

  function closedMonthCard(app) {
    const months = app.state.closings?.months || [];
    const month = months.find(row => row.start.slice(0,7) === app.monthKey);
    const pending = L.pendingClosing(app.state,app.today());
    const day = app.state.settings.monthStartDay, digits = app.state.settings.digits;
    const pendingCard = pending ? `<section class="card"><header class="card-head"><h2>شهر بانتظار الإغلاق</h2></header>
      <p><b>${WR.safe(F.periodTitle(pending.start.slice(0,7),day,digits))}</b> · <bdi>${pending.start}</bdi> — <bdi>${pending.end}</bdi></p>
      <p class="muted">راجع الحركات أولاً. الشهر يبقى مفتوحاً إلى أن تغلقه بنفسك.</p>
      <div class="btn-row"><button type="button" class="btn ghost" data-action="archive-month" data-key="${pending.start.slice(0,7)}">عرض الشهر</button>
      <button type="button" class="btn primary" data-action="close-month" data-start="${pending.start}">إغلاق وأرشفة الشهر</button></div></section>` : '';
    const archive = `<section class="card"><header class="card-head"><h2>أرشيف الأشهر</h2></header>
      ${months.length ? '<div class="list">'+months.slice().reverse().map(m=>`<button type="button" class="list-row" data-action="archive-month" data-key="${m.start.slice(0,7)}"><span class="tx-text"><b>${WR.safe(F.periodTitle(m.start.slice(0,7),day,digits))}</b><small>${m.open ? 'مفتوح للتصحيح' : 'مغلق ومؤرشف'}</small></span>${WR.icon('next')}</button>`).join('')+'</div>' : '<p class="muted">ما عندك أشهر مؤرشفة بعد.</p>'}</section>`;
    const prefix = pendingCard + archive;
    if (!month) return prefix + (!pending ? '<section class="card"><p>الشهر الحالي يبقى مفتوحاً حتى تنتهي فترته، ثم يمكنك إغلاقه يدوياً.</p></section>' : '');
    const action = month.open ? 'إغلاق بعد التصحيح' : 'إعادة فتح الشهر';
    const header = `<header class="card-head"><h2>خلاصة الشهر المؤرشف</h2><button type="button" class="btn small ghost" data-action="toggle-closing" data-start="${month.start}">${action}</button></header>
      <p>من <bdi>${month.start}</bdi> إلى <bdi>${month.end}</bdi></p>`;
    if (month.open) return prefix + `<section class="card">${header}<p>الشهر مفتوح للتصحيح. بعد الإغلاق تتحدّث الخلاصة.</p></section>`;
    const currency = F.currency(month.currency);
    const money = n => F.formatAmount(n,currency.dec,app.state.settings.digits)+' '+currency.unit;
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
      if (c.budget || c.spent || before?.spent) rows.push(`<p><b>${label}</b> · صرفت ${money(c.spent)} · ${c.budget ? 'السقف '+money(c.budget)+' · ' : ''}${comparison}</p>`);
      if (diff <= 0 || !c.budget || history.length < 2) continue;
      if (past.filter(row => row.budget && row.spent > row.budget).length >= 2) {
        const average = Math.round(past.reduce((sum,row)=>sum+row.spent,0)/past.length);
        if (average > c.budget) advice.push({diff,text:`${label} تجاوزت سقفها أكثر من مرة. راجع سقف ${money(c.budget)} وفكّر برفعه إلى متوسط صرفك ${money(average)}.`});
      } else if (before && before.spent <= before.budget && before.budget) {
        advice.push({diff,text:`حتى ترجع لسقف ${label} البالغ ${money(c.budget)}، قلّل صرف الشهر القادم بمقدار ${money(diff)} عن هذا الشهر.`});
      }
    }
    const tips = advice.sort((a,b)=>b.diff-a.diff).slice(0,3);
    return prefix + `<section class="card">${header}<p>الدخل ${money(month.income)} · المصروف ${money(month.expense)} · الصافي ${money(month.income-month.expense)}</p>
      ${month.expense ? `<p>أعلى صرف كان على ${WR.safe(categories[0].name)} · ${money(categories[0].spent)}</p>` : '<p>ما مسجّل مصروف بهالشهر.</p>'}
      <details><summary>تفاصيل الفئات</summary>${rows.join('')}</details>
      ${tips.length ? '<h3>نصائح للشهر القادم</h3><ul>'+tips.map(t=>'<li>'+t.text+'</li>').join('')+'</ul>' : ''}</section>`;
  }

  function render(app) {
    const s = app.state, key = app.monthKey;
    const { f, m, extraIncome, list, scopeLabel } = reportData(app), selected = new Set(f.categories);
    const period = F.periodByKey(key, s.settings.monthStartDay);
    const usedCategories = new Set(L.transactionsIn(s, key).filter(t => t.type === 'expense').map(t => t.categoryId));
    const categories = s.categories.filter(c => usedCategories.has(c.id) || selected.has(c.id) || !c.archived);
    const filtered = (app.reportView !== 'extra' && selected.size) || f.from !== period.start || f.to !== period.end;
    const rate = m.income ? Math.round(m.net / m.income * 100) : null;
    const netText = selected.size ? `مصروف ${selected.size} ${selected.size === 1 ? 'فئة محددة' : 'فئات محددة'}` :
      !m.income ? 'بعدك ما سجّلت دخل' : m.net > 0 ? `باقيلك ${rate}% من دخلك` : m.net < 0 ? (key === app.currentKey() ? 'صرفك زايد هالشهر!' : 'صرفك زايد بهالشهر!') : 'صرفك كدّ دخلك';
    const view = app.reportView || 'categories';
    const tabs = `<nav class="report-tabs" aria-label="أنواع التقارير">
      <button type="button" class="${view === 'categories' ? 'active' : ''}" data-action="report-view" data-view="categories" aria-pressed="${view === 'categories'}">تقرير الفئات</button>
      <button type="button" class="${view === 'extra' ? 'active' : ''}" data-action="report-view" data-view="extra" aria-pressed="${view === 'extra'}">الدخل الإضافي</button>
      <button type="button" class="${view === 'closing' ? 'active' : ''}" data-action="report-view" data-view="closing" aria-pressed="${view === 'closing'}">إغلاق وأرشفة</button>
    </nav>`;
    const filterCard = `<section class="card report-filters" aria-label="تصفية التقرير">
        <header class="report-filter-head"><div><h2>تصفية التقرير</h2><p class="muted">${view === 'extra' ? 'اختر فترة الدخل الإضافي.' : 'اختر فترة وفئة أو أكثر. تُطبّق التصفية على العرض وملف PDF.'}</p></div>
          ${filtered ? `<button type="button" class="btn small ghost" data-action="report-reset">إلغاء التصفية</button>` : ''}</header>
        <div class="report-date-range">
          <label class="field"><span>من تاريخ</span><input type="date" data-report-date="from" value="${f.from}" min="${period.start}" max="${period.end}"></label>
          <label class="field"><span>إلى تاريخ</span><input type="date" data-report-date="to" value="${f.to}" min="${period.start}" max="${period.end}"></label>
        </div>
        ${view === 'extra' ? '' : `<div class="scroll-chips" role="group" aria-label="فئات المصروف">
          <button type="button" class="fchip" data-action="report-all-categories" aria-pressed="${!selected.size}">كل الفئات</button>
          ${categories.map(c => `<button type="button" class="fchip" data-action="report-category" data-id="${WR.safe(c.id)}" aria-pressed="${selected.has(c.id)}" style="--c:${c.color}">${WR.icon(c.icon)}${WR.safe(c.name)}</button>`).join('')}
        </div>`}
        <p class="muted" role="status">الفترة: <bdi>${f.from}</bdi> — <bdi>${f.to}</bdi>${' · عدد الحركات المطابقة: ' + list.length}</p>
      </section>`;
    const scopeSummary = view === 'closing' ? '' : '<section class="card report-scope-summary"><header class="card-head"><h2>نطاق التقرير المستخرج</h2></header><p class="muted">'+WR.safe(scopeLabel)+'</p><p>عدد الحركات المطابقة: <b>'+list.length+'</b> · '+(view==='extra'?'إجمالي الدخل الإضافي '+WR.money(extraIncome.total):'إجمالي المصروف '+WR.money(m.expense))+'</p></section>';
    const categoryReport = `<section class="card" id="report-spending-analysis"><header class="card-head"><h2>تقرير الفئات</h2><span class="muted">${WR.money(m.expense)}</span></header>
        <div class="kpis kpis-3"><div><span>الدخل</span><b class="pos">${selected.size ? '—' : WR.money(m.income)}</b></div>
          <div><span>المصروف</span><b class="neg">${WR.money(m.expense)}</b></div>
          <div><span>الصافي</span><b>${selected.size ? '—' : WR.money(m.net, { sign: m.net > 0 ? '+' : m.net < 0 ? '−' : '' })}</b></div></div>
        <p class="net-note"><span class="pill" data-tone="${selected.size || !m.income ? 'muted' : m.net >= 0 ? 'ok' : 'over'}">${WR.icon(selected.size || !m.income ? 'clock' : m.net >= 0 ? 'check' : 'alert')}${netText}</span></p>
        ${m.ranked.length ? WR.categoryBars(m.ranked, m.expense) + '<p class="hint">اضغط على أي فئة لعرض حركاتها.</p>' : WR.empty('pie', 'لا يوجد مصروف في هذا الشهر', 'عند تسجيل مصروف يظهر هنا توزيعه على الفئات.')}</section>`;
    const content = view === 'extra' ? filterCard + scopeSummary + extraIncomeCard(extraIncome) : view === 'closing' ? closedMonthCard(app) : filterCard + scopeSummary + categoryReport;
    return WR.pageHead('التقارير', 'اختر نوع التقرير الذي تريد عرضه.',
      view === 'closing' ? '' : '<button type="button" class="btn primary" data-action="export-pdf">' + WR.icon('download') + 'PDF</button>') +
      WR.monthBar() + WR.sectionShortcuts('اختصارات التقارير', [
        ['download','تصدير PDF','report-shortcut-pdf'],
        ['chart','مقارنة الأشهر','report-compare'],
        ['pie','تحليل الصرف','report-analysis'],
        ['book','إغلاق الشهر','report-closing']
      ]) + tabs + content;
  }

  const TYPE_LABEL = { expense: 'مصروف', income: 'دخل', transfer: 'تحويل' };
  const detail = t => t.type === 'expense' ? WR.category(t.categoryId).name : t.type === 'income' ? L.incomeSourceName(WR.app.state, t) : `${WR.account(t.accountId).name} ← ${WR.account(t.toAccountId).name}`;

  function exportPdf() {
    if (!window.ThukhrPDF?.download) throw new Error('مكوّن PDF غير متاح. أعد تحميل الصفحة.');
    const app = WR.app, s = app.state, key = app.monthKey;
    // Capture the visible date controls too, including an input whose change
    // event has not yet fired when a PDF shortcut is tapped on mobile.
    readVisibleDates(app);
    const { m, incomeSources, extraIncome, extraOnly, categoryOnly, dateOnly, scoped, list: scopedEntries, scopeLabel } = reportData(app);
    const list = scopedEntries.slice().sort((a,b)=>a.date.localeCompare(b.date));
    const income = extraOnly ? extraIncome.total : m.income;
    const expense = extraOnly ? 0 : m.expense;
    const data = {
      period: key, from: m.from, to: m.to, ownerName: s.settings.name || '',
      currency: WR.cur().unit, brand: 'دبّرها', scopeLabel, scoped, extraOnly, categoryOnly, dateOnly,
      stats: { incomeValue: income, expenseValue: expense, opening: scoped ? '—' : WR.fmt(L.balances(s, F.addDays(m.from, -1)).total), income: categoryOnly ? '—' : WR.fmt(income), expenses: extraOnly ? '—' : WR.fmt(expense),
        net: categoryOnly || extraOnly ? '—' : WR.fmt(m.net), total: extraOnly ? WR.fmt(income) : categoryOnly ? WR.fmt(expense) : dateOnly ? WR.fmt(m.net) : WR.fmt(L.balances(s, m.to).total), count: String(list.length) },
      incomeSources: (extraOnly ? extraIncome.groups : incomeSources).map(({ name, amount }) => ({ name, amount: WR.fmt(amount) })),
      extraIncomeTotal: WR.moneyText(extraIncome.total),
      extraIncomeEntries: extraIncome.groups.flatMap(({ name, transactions }) => transactions.map(t => ({
        date: t.date, type: TYPE_LABEL.income, source: name, note: t.note, amount: WR.fmt(t.amount)
      }))),
      wallets: (extraOnly ? [] : m.categories).filter(c => categoryOnly || c.spent || (!dateOnly && c.budget)).map(c => ({ name: c.name, budget: !dateOnly && c.budget ? WR.fmt(c.budget) : '—', spent: WR.fmt(c.spent), balance: !dateOnly && c.budget ? WR.fmt(c.remaining) : '—' })),
      entries: list.map(t => ({ id: t.id, date: t.date, type: TYPE_LABEL[t.type], category: detail(t), note: t.note, amount: WR.fmt(t.amount) }))
    };
    WR.toast('جارٍ إنشاء تقرير PDF…');
    Promise.resolve(window.ThukhrPDF.download(data)).then(info => WR.toast(`تم تنزيل التقرير، عدد الصفحات: ${info.pages}`))
      .catch(e => WR.toast('تعذر إنشاء PDF: ' + (e?.message || 'خطأ غير معروف'), { tone: 'error' }));
  }

  function compareMonths() {
    const app=WR.app,s=app.state,key=app.monthKey,today=app.today();
    readVisibleDates(app);
    const { f, extraOnly, categoryOnly, scopeLabel }=reportData(app);
    const basePeriod=F.periodByKey(key,s.settings.monthStartDay);
    const effective=extraOnly?{...f,categories:[]}:f;
    const months=[2,1,0].map(offset=>{const k=F.shiftKey(key,-offset),m=summary(s,k,effective,basePeriod);const extra=extraOnly?L.additionalIncome(s,k,m.list):null;return {key:k,from:m.from,to:m.to,income:extra?extra.total:m.income,expense:extra?0:m.expense,count:extra?extra.groups.reduce((n,g)=>n+g.transactions.length,0):m.list.length};});
    const last=months.at(-1),previous=months.at(-2),delta=last.expense-previous.expense;
    const body='<p class="muted">مقارنة ثلاثة أشهر مالية بنفس الفئات ونطاق الأيام النسبي. الشهر الجاري قد يكون غير مكتمل.</p><p class="muted">'+WR.safe(scopeLabel)+'</p><div class="shortcut-comparison">'+months.map(m=>{
      const title=F.periodTitle(m.key,s.settings.monthStartDay,s.settings.digits);
      const count=m.count;
      return '<div class="shortcut-data-row"><b>'+WR.safe(title)+(m.key===L.currentKey(s,today)?' · حتى اليوم':'')+'</b><small class="muted">'+WR.safe(m.from+' — '+m.to)+'</small>'+(categoryOnly?'': '<span>الدخل '+WR.money(m.income)+'</span>')+(extraOnly?'':'<span>المصروف '+WR.money(m.expense)+'</span>')+(!categoryOnly&&!extraOnly?'<strong>الصافي '+WR.money(m.income-m.expense)+'</strong>':'')+(!count?'<small class="muted">لا توجد حركات مسجلة</small>':'')+'</div>';
    }).join('')+'</div>'+(extraOnly?'':'<p class="muted">تغير الصرف عن الشهر السابق: '+(delta>0?'زيادة ':delta<0?'انخفاض ':'بدون تغير ')+WR.money(Math.abs(delta))+'</p>');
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

  function readVisibleDates(app) {
    const f=filter(app);
    const from=document.querySelector('[data-report-date="from"]')?.value;
    const to=document.querySelector('[data-report-date="to"]')?.value;
    if(F.isDate(from))f.from=from;
    if(F.isDate(to))f.to=to;
    filter(app);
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
    'report-view': data => { readVisibleDates(WR.app); WR.app.reportView = data.view; WR.render(); },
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
      readVisibleDates(WR.app);
      const f = filter(WR.app), selected = new Set(f.categories);
      if (selected.has(data.id)) selected.delete(data.id); else selected.add(data.id);
      f.categories = [...selected];
      WR.render();
    },
    'report-all-categories': () => { readVisibleDates(WR.app); filter(WR.app).categories = []; WR.render(); },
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
