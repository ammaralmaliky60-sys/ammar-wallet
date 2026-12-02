/* وين راحت؟ — home.js: this month at a glance. */
(function (WR) {
  'use strict';
  const L = window.WRLedger, F = window.WRFormat;
  const PACE = { ok: ['check', 'صرفك مضبوط'], fast: ['clock', 'صرفك سريع!'], over: ['alert', 'تعدّيت الميزانية!'] };
  const INCOME = { received: ['check', 'تم الاستلام'], due: ['clock', 'موعده اليوم'], late: ['alert', 'تأخر'], upcoming: ['calendar', 'متوقع'] };

  function greeting(name) {
    const hour = new Date().getHours();
    const isMorning = hour < 12;
    return `<span class="home-greeting">${WR.icon(isMorning ? 'sun' : 'moon')}<span class="home-greeting-copy"><span>${isMorning ? 'صباح الخير' : 'مساء الخير'}</span>${name ? `<strong>${WR.safe(name)}</strong>` : ''}</span></span>`;
  }

  /** A transaction row, reused by the transactions page. */
  WR.txRow = (t, { showDate = true } = {}) => {
    const s = WR.app.state, digits = s.settings.digits, today = WR.app.today();
    const account = WR.account(t.accountId);
    const method = L.unifiedWallet(s) && account.pooled ? '' : account.name;
    let icon, color, title, sub, sign;
    if (t.type === 'expense') {
      const c = WR.category(t.categoryId);
      icon = c.icon; color = c.color; title = t.note || c.name; sign = '−';
      sub = [t.note ? c.name : '', method === c.name ? '' : method].filter(Boolean).join(' · ');
    } else if (t.type === 'income') {
      const source = L.incomeSourceName(s, t);
      icon = 'income'; color = 'var(--brand-gold)'; title = t.note || source; sign = '+';
      sub = [source !== title ? source : '', method].filter(Boolean).join(' · ');
    } else {
      icon = 'transfer'; color = 'var(--text-muted)'; title = t.note || 'تحويل'; sign = '';
      sub = `${account.name} ← ${WR.account(t.toAccountId).name}`;
    }
    const when = showDate ? F.dateLabel(t.date, { digits, relativeTo: today }) : '';
    const description = [sub, when].filter(Boolean).join(' · ');
    return `<button type="button" class="tx" data-action="edit-tx" data-id="${WR.safe(t.id)}" data-type="${t.type}">
      <span class="tx-ic" style="--c:${color}">${WR.icon(icon)}</span>
      <span class="tx-text"><b>${WR.safe(title)}</b>${description ? `<small>${WR.safe(description)}</small>` : ''}</span>
      <span class="tx-amount">${WR.money(t.amount, { sign })}</span></button>`;
  };

  /** Ranked category bars ("where did it go?"), reused by the reports page. */
  WR.categoryBars = (ranked, total, { limit = Infinity } = {}) => {
    const max = Math.max(1, ...ranked.map(c => c.spent));
    return ranked.slice(0, limit).map(c => `<button type="button" class="bar-row" data-action="show-category" data-id="${WR.safe(c.id)}"
      aria-label="${WR.safe(c.name)}: ${WR.safe(WR.moneyText(c.spent))}، ${Math.round(c.share * 100)}%">
      <span class="bar-head"><span class="bar-name"><i style="--c:${c.color}">${WR.icon(c.icon)}</i>${WR.safe(c.name)}</span>
      <span class="bar-value">${WR.money(c.spent)}<small dir="ltr">${Math.round(c.share * 100)}%</small></span></span>
      <span class="bar-track"><span class="bar-fill" style="width:${Math.max(2, Math.round(c.spent / max * 100))}%"></span></span></button>`).join('');
  };

  /** Debt money kept apart from living expense and earned income, but always visible. */
  WR.debtFlowLine = m => m.debtPaid || m.loans ? `<p class="debt-flow-line">${m.debtPaid ? `<a href="#debts"><span>${WR.icon('check')}سددت ديون</span><b>${WR.money(m.debtPaid)}</b></a>` : ''}${m.loans ? `<a href="#debts"><span>${WR.icon('income')}استلمت قروض</span><b>${WR.money(m.loans)}</b></a>` : ''}</p>` : '';
  WR.debtBar = amount => amount ? `<a href="#debts" class="bar-row debt-bar" aria-label="${WR.safe('سداد ديون: ' + WR.moneyText(amount) + '، خارج مصروف المعيشة')}">
      <span class="bar-head"><span class="bar-name"><i>${WR.icon('check')}</i>سداد ديون <small>خارج مصروف المعيشة</small></span><span class="bar-value">${WR.money(amount)}</span></span></a>` : '';

  function additionalIncomeRows(state, key) {
    const { total, groups } = L.additionalIncome(state, key);
    const rows = groups.map(({ name, amount, transactions }) => `<details class="extra-source"${key && name === 'دخل آخر' ? ' open' : ''}>
      <summary><span>${WR.safe(name)}</span><b>${WR.money(amount)}</b>${WR.icon('next')}</summary>
      <div class="tx-list">${transactions.map(t => `<button type="button" class="tx" data-type="income" data-action="edit-tx" data-id="${WR.safe(t.id)}">
        <span class="tx-text"><span class="sr-only">تعديل الحركة</span><time datetime="${WR.safe(t.date)}">${WR.safe(F.dateLabel(t.date, { digits: state.settings.digits, long: true }))}</time>
          ${t.note && t.note !== name ? `<small>${WR.safe(t.note)}</small>` : ''}</span>
        <span class="tx-amount">${WR.money(t.amount)}</span>${WR.icon('edit')}</button>`).join('')}</div>
    </details>`).join('');
    return `<div class="extra-total"><span>${key ? 'مجموع الشهر' : 'مجموع كل الأشهر'}</span><strong>${WR.money(total)}</strong></div>
      ${rows || `<p class="muted">${key ? 'ما عندك دخل إضافي مسجّل بهالشهر.' : 'ما عندك دخل إضافي مسجّل لحد الآن.'}</p>`}`;
  }

  function monthCountdown(app) {
    const s = app.state, period = F.periodByKey(app.currentKey(), s.settings.monthStartDay), days = F.daysBetween(app.today(), period.end);
    if (days < 0) return '';
    const count = F.formatAmount(days, 0, s.settings.digits);
    const message = days === 0 ? 'آخر يوم' :
      days === 1 ? 'باقيلك يوم واحد' :
        days === 2 ? 'باقيلك يومين' :
          `باقيلك ${count} ${days <= 10 ? 'أيام' : 'يوم'}`;
    return `<span class="month-countdown" role="status"><span class="month-countdown-icon" aria-hidden="true">${WR.icon('calendar')}</span><span class="month-countdown-copy"><strong>${message}</strong><small>لنهاية الشهر المالي</small></span></span>`;
  }

  /** Where «المتاح للصرف» came from this financial month, line by line, so the number never looks unexplained. */
  function walletFlowLines(s, key, b) {
    const f = L.walletFlow(s, key, b);
    const rows = [
      ['بداية الشهر', f.start, ''],
      f.income ? ['الدخل', f.income, '+'] : null,
      f.loans ? ['قروض استلمتها', f.loans, '+'] : null,
      f.living ? ['المصروف', f.living, '−'] : null,
      f.debt ? ['سداد ديون', f.debt, '−'] : null,
      f.isolated > 0 ? ['عزلته جانباً', f.isolated, '−'] : f.isolated < 0 ? ['رجّعته من المعزول', -f.isolated, '+'] : null
    ].filter(Boolean);
    if (rows.length < 2) return '';
    return `<details class="wallet-flow"><summary><span class="wallet-flow-q"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z M21 21l-5.2-5.2 M7.5 13.5v-2 M10.5 13.5v-5 M13.5 13.5v-3.5"/></svg></span>شلون صارت هيج؟</summary><dl>
      ${rows.map(([label, v, sign]) => `<div data-sign="${sign || '='}"><dt>${label}</dt><dd>${sign ? `<span aria-hidden="true">${sign}</span>` : ''}${WR.money(v)}</dd></div>`).join('')}
      <div class="total"><dt>المتاح الآن</dt><dd>${WR.money(f.end)}</dd></div></dl></details>`;
  }

  function render(app) {
    const s = app.state, today = app.today(), key = app.monthKey, isCurrent = key === app.currentKey();
    const m = L.monthSummary(s, key, { today }), b = L.balances(s);
    const unified = L.unifiedWallet(s), { available, reserved } = L.walletTotals(s, b);
    const recent = L.sortNewest(L.transactionsIn(s, key)).slice(0, 5);
    const income = isCurrent ? L.incomeStatus(s, key, { today }) : [];
    const missingSchedules = isCurrent ? L.monthlyIncomeSources(s).filter(x => x.day === null) : [];
    const usedPct = m.budgetTotal ? Math.min(100, Math.round(m.budgetedSpent / m.budgetTotal * 100)) : 0;

    const hero = `<section class="card hero">
      <header class="hero-heading">
        <h2>صرفت ${isCurrent ? 'هذا الشهر' : 'في هذا الشهر'}</h2>
        <span class="hero-icon" aria-hidden="true">${WR.icon('wallet')}</span>
      </header>
      <strong class="hero-amount">${WR.money(m.living)}</strong>
      <div class="hero-split">
        <span><small>الدخل</small><b>${WR.money(m.ownIncome)}</b></span>
        ${m.income ? `<span><small>${!m.overBy ? 'المتاح بعد المصروف' : m.overByDebt ? 'تجاوزت دخلك بسبب سداد الديون' : (isCurrent ? 'صرفك زايد هالشهر!' : 'صرفك زايد بهالشهر!')}</small><b class="${m.overBy ? 'neg' : ''}">${WR.money(!m.overBy ? (unified ? available : m.net) : m.overBy)}</b></span>`
          : `<span><small>رصيدك الكلي الآن</small><b>${WR.money(b.total)}</b></span>`}
      </div>
      ${WR.debtFlowLine(m)}
      ${m.budgetTotal ? `<div class="hero-budget">
        ${WR.progressRing(usedPct)}\n        <div class="meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${usedPct}" aria-label="نسبة المصروف من الميزانية"><i style="width:${usedPct}%" data-level="${m.pace.status}"></i></div>
        <p>استخدمت <b>${m.pace.used}%</b> من ميزانية ${WR.money(m.budgetTotal)}${isCurrent && m.pace.status !== 'over' ? ` · تقدر تصرف <b>${WR.money(m.pace.daily)}</b> يومياً` : ''}</p>
        ${isCurrent ? `<span class="pill" data-tone="${m.pace.status}">${WR.icon(PACE[m.pace.status][0])}${PACE[m.pace.status][1]}</span>` : ''}
      </div>` : `<p class="hero-hint">ما حددت ميزانية بعد. <a href="#budget">حدد سقفاً لكل فئة</a> حتى تعرف وين وصلت.</p>`}
    </section>`;

    const incomeCard = income.length || missingSchedules.length ? `<section class="card">
      <header class="card-head"><h2>دخلك المتوقع</h2></header>
      ${income.map(x => `<div class="income-row" data-status="${x.status}">
        <span class="tx-ic" style="--c:var(--brand-gold)">${WR.icon('income')}</span>
        <span class="tx-text"><b>${WR.safe(L.incomeSourceName(s, { sourceId: x.source.id }))}</b><small><span class="status-text" data-tone="${x.status}">${INCOME[x.status][1]}</span> · ${WR.safe(F.dateLabel(x.expected, { digits: s.settings.digits, relativeTo: today }))}${x.status === 'received' ? ' · ' + WR.safe(WR.moneyText(x.amount)) : x.source.amount ? ' · ' + WR.safe(WR.moneyText(x.source.amount)) : ''}</small></span>
        ${x.status === 'received' ? `<span class="pill" data-tone="ok">${WR.icon('check')}تم الاستلام</span>` : `<button type="button" class="btn small ghost" data-action="receive" data-id="${WR.safe(x.source.id)}">${WR.icon('check')}استلمت</button>`}</div>`).join('')}
      ${missingSchedules.map(x => `<div class="income-row"><span class="tx-ic">${WR.icon('calendar')}</span><span class="tx-text"><b>${WR.safe(x.virtual ? x.name : L.incomeSourceName(s, { sourceId: x.id }))}</b><small>لم تحدد موعد الاستلام الشهري</small></span><button type="button" class="btn small ghost" data-action="edit-source" data-id="${WR.safe(x.id)}">تحديد الموعد</button></div>`).join('')}
    </section>` : '';

    const additionalIncome = `<section class="card" aria-labelledby="extra-income-title">
      <header class="card-head"><h2 id="extra-income-title">الدخل الإضافي</h2>
        <button type="button" class="btn small ghost" data-action="income-history" aria-haspopup="dialog">كل الأشهر</button></header>
      ${additionalIncomeRows(s, key)}
    </section>`;
    const pendingClose = L.pendingClosing(s,today);
    const closingNotice = pendingClose ? `<section class="card"><header class="card-head"><h2>شهر بانتظار الإغلاق</h2></header><p class="muted">راجع حركاتك ثم أغلق الشهر يدوياً.</p><button type="button" class="btn ghost" data-action="open-closing">إغلاق وأرشفة</button></section>` : '';
    const hasReserve = s.accounts.some(a => !a.archived && a.reserveTarget !== undefined && a.debtId === undefined);
    const shown = unified ? available : b.total;
    const accounts = `<section class="card ${unified ? 'home-wallet' : ''}">
      <header class="card-head"><div class="wallet-heading"><h2>${unified ? 'فلوسي' : 'أرصدتك الآن'}</h2></div>
        ${!unified ? `<a href="#settings" class="link">الحسابات${WR.icon('next')}</a>` : (hasReserve ? WR.reserveButton() : '')}</header>
      <div class="balances">
        <div class="balance total ${(unified ? available : b.total) < 0 ? 'neg' : ''}">
          <span class="balance-label">${WR.icon(shown < 0 ? 'alert' : 'wallet')}${shown < 0 ? 'رصيدك بالسالب' : unified ? 'المتاح للصرف' : 'المجموع'}</span>
          <b>${WR.money(shown)}</b>
          ${reserved ? `<small class="balance-after-reserve">${unified ? 'المجموع ' + WR.money(b.total) : 'المتاح للصرف ' + WR.money(available)}</small>` : ''}
          ${shown < 0 ? `<p class="balance-negative-note">صرفت أكثر من فلوسك المسجلة بـ ${WR.safe(WR.moneyText(-shown))}. سجّل دخلاً ما سجلته بعد، أو صحّح حركة غلط.</p>` : ''}
          ${unified ? walletFlowLines(s, app.currentKey(), b) : ''}
        </div>
        ${unified ? '' : s.accounts.filter(a => !a.archived).map(a => `<div class="balance ${b.accounts[a.id] < 0 ? 'neg' : ''}">
            <span class="balance-label">${WR.icon(a.id === 'card' ? 'card' : a.id === 'cash' ? 'cash' : 'wallet')}${WR.safe(a.name)}</span><b>${WR.money(b.accounts[a.id])}</b></div>`).join('')}
      </div>
    </section>`;

    const where = `<section class="card">
      <header class="card-head"><h2>وين راحت فلوسك؟</h2>${m.ranked.length > 5 ? '<a href="#reports" class="link">التقرير الكامل</a>' : ''}</header>
      ${m.ranked.length ? WR.categoryBars(m.ranked, m.living, { limit: 5 }) : m.debtPaid ? '' : WR.empty('pie', 'ما في مصروف بعد', 'كل مصروف تسجله يظهر هنا حسب فئته.')}
      ${WR.debtBar(m.debtPaid)}
    </section>`;

    const latest = `<section class="card">
      <header class="card-head"><h2>آخر الحركات</h2>${recent.length ? `<a href="#transactions" class="link">كل الحركات${WR.icon('next')}</a>` : ''}</header>
      ${recent.length ? `<div class="tx-list">${recent.map(t => WR.txRow(t)).join('')}</div>` :
        WR.empty('list', 'ما سجلت شي هذا الشهر', 'ابدأ بأول مصروف، يكفي المبلغ والفئة.', '<button type="button" class="btn primary" data-action="add">' + WR.icon('plus') + 'سجّل مصروف</button>')}
    </section>`;

    return WR.pageHead(greeting(s.settings.name), WR.safe(F.dateLabel(today, { long: true, digits: s.settings.digits })),
      WR.monthBar() + (unified ? monthCountdown(app) : '')) + `<div class="home-grid">
        <div class="col">${hero}${incomeCard}${additionalIncome}${latest}</div>
        <div class="col">${accounts}${WR.debtsHomeCard ? WR.debtsHomeCard(app) : ''}${closingNotice}${where}</div>
      </div>`;
  }

  WR.views = WR.views || {};
  WR.views.home = { render };
  WR.actions = Object.assign(WR.actions || {}, {
    'open-closing': () => { const app = WR.app; app.go('reports',{monthKey:L.pendingClosing(app.state,app.today())?.start.slice(0,7) || app.currentKey(),reportView:'closing'}); },
    'income-history': () => WR.sheet({ title: 'الدخل الإضافي لكل الأشهر', body: additionalIncomeRows(WR.app.state, null) }),
    receive: d => {
      const app = WR.app, src = WR.source(d.id);
      if (!src || src.archived || !L.incomeStatus(app.state, app.currentKey(), { today: app.today() }).some(x => x.source.id === src.id && x.status !== 'received')) return;
      WR.entry.open({ type: 'income', preset: { sourceId: src.id, accountId: src.accountId, amount: src.amount || undefined } });
    },
    'show-category': d => { WR.app.go('transactions', { filter: { type: 'expense', categoryId: d.id, q: '' } }); }
  });
})(window.WR = window.WR || {});
