/* وين راحت؟ — home.js: this month at a glance. */
(function (WR) {
  'use strict';
  const L = window.WRLedger, F = window.WRFormat;
  const PACE = { ok: ['check', 'صرفك مضبوط'], fast: ['clock', 'صرفك سريع!'], over: ['alert', 'تعدّيت الميزانية!'] };
  const INCOME = { received: ['check', 'تم الاستلام'], due: ['clock', 'موعده اليوم'], late: ['alert', 'تأخر'], upcoming: ['calendar', 'متوقع'] };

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
      <span class="bar-head"><span class="bar-name"><i style="--c:${c.color}">${WR.icon(c.icon)}</i><span>${WR.safe(c.name)}</span></span>
      <span class="bar-value">${WR.money(c.spent)}<small>${WR.pct(c.share * 100)}</small></span></span>
      <span class="bar-track"><span class="bar-fill" style="width:${Math.max(2, Math.round(c.spent / max * 100))}%"></span></span></button>`).join('');
  };

  /** Debt money kept apart from living expense and earned income, but always visible. */
  WR.debtFlowLine = m => m.debtPaid || m.loans ? `<p class="debt-flow-line">${m.debtPaid ? `<a href="#debts"><span>${WR.icon('check')}سددت ديون</span><b>${WR.money(m.debtPaid)}</b></a>` : ''}${m.loans ? `<a href="#debts"><span>${WR.icon('income')}استلمت قروض</span><b>${WR.money(m.loans)}</b></a>` : ''}</p>` : '';
  WR.debtBar = amount => amount ? `<a href="#debts" class="bar-row debt-bar" aria-label="${WR.safe('سداد ديون: ' + WR.moneyText(amount) + '، خارج مصروف المعيشة')}">
      <span class="bar-head"><span class="bar-name"><i>${WR.icon('check')}</i><span>سداد ديون <small>خارج مصروف المعيشة</small></span></span><span class="bar-value">${WR.money(amount)}</span></span></a>` : '';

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

  /** Days left in the current financial month, as plain words. */
  function daysLeftText(app) {
    const s = app.state, period = F.periodByKey(app.currentKey(), s.settings.monthStartDay), days = F.daysBetween(app.today(), period.end);
    return days < 0 ? '' : days === 0 ? 'آخر يوم' : `باقيلك ${WR.count(days, WR.NOUN.day)}`;
  }
  /** Where «المتاح للصرف» came from this financial month, line by line, so the number never looks unexplained. */
  /** The month the opening balance was carried from, by name («تشرين الثاني 2026»). */
  const prevTitle = (s, key) => F.periodTitle(F.shiftKey(key, -1), s.settings.monthStartDay, s.settings.digits);
  /** «مرحّل من …» when earlier months exist; the very first month just started with the opening balance. */
  function carryName(s, key, start) {
    const from = F.periodByKey(key, s.settings.monthStartDay).start;
    if (!s.transactions.some(t => t.date < from)) return start < 0 ? 'رصيد البداية بالسالب' : 'رصيد البداية';
    return `${start < 0 ? 'عجز مرحّل' : 'مرحّل'} من ${WR.safe(prevTitle(s, key))}`;
  }
  function walletFlowLines(s, key, b) {
    const f = L.walletFlow(s, key, b);
    const rows = [
      [carryName(s, key, f.start), f.start, ''],
      f.income ? ['الدخل', f.income, '+'] : null,
      f.loans ? ['قروض استلمتها', f.loans, '+'] : null,
      f.living ? ['المصروف', f.living, '−'] : null,
      f.debt ? ['سداد ديون', f.debt, '−'] : null,
      f.isolated > 0 ? ['عزلته جانباً', f.isolated, '−'] : f.isolated < 0 ? ['رجّعته من المعزول', -f.isolated, '+'] : null
    ].filter(Boolean);
    if (rows.length < 2 && !f.start) return '';
    return `<details class="wallet-flow"><summary><span class="wallet-flow-q"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 20V5 M4 9l4-4 4 4 M16 4v15 M12 15l4 4 4-4"/></svg></span>شلون صارت هيج؟</summary><dl>
      ${rows.map(([label, v, sign]) => `<div data-sign="${sign || '='}"><dt>${label}</dt><dd>${WR.money(v, { sign })}</dd></div>`).join('')}
      <div class="total"><dt>المتاح الآن</dt><dd>${WR.money(f.end)}</dd></div></dl></details>`;
  }

  /**
   * Where this month's money went, as one bar. Built only from walletFlow, whose parts are additive by
   * construction: money in (start of month when positive, income, loans, money returned from isolation)
   * = available now + living + debt repayments + money isolated (+ the deficit carried from last month).
   * When the balance is negative the parts no longer describe a share of anything, so no bar is drawn.
   */
  function flowParts(f) {
    if (f.end < 0) return null;
    const parts = [
      { k: 'left', label: 'باقي معك', v: f.end },
      { k: 'living', label: 'مصروف', v: f.living },
      { k: 'debt', label: 'سداد ديون', v: f.debt },
      { k: 'iso', label: 'معزول', v: Math.max(0, f.isolated) },
      { k: 'deficit', label: 'عجز سابق', v: Math.max(0, -f.start) }
    ].filter(x => x.v > 0);
    return parts.length >= 2 ? parts : null;
  }
  /** «مرحّل من الشهر الماضي»: what the month started with, so a new month never looks like it began from nothing. */
  function carryLine(s, key, b) {
    const start = L.walletFlow(s, key, b).start;
    if (!start) return '';
    return `<p class="st-meta st-carry" data-tone="${start < 0 ? 'deficit' : 'carry'}">${carryName(s, key, start)}: <b>${WR.safe(WR.moneyText(Math.abs(start)))}</b></p>`;
  }
  function flowBlock(s, key, b) {
    const f = L.walletFlow(s, key, b), parts = flowParts(f);
    if (!parts) return '';
    const sources = [f.start > 0 ? ['المرحّل', f.start] : null, f.income ? ['الدخل', f.income] : null, f.loans ? ['قروض', f.loans] : null,
      f.isolated < 0 ? ['من المعزول', -f.isolated] : null].filter(Boolean);
    const label = parts.map(x => `${x.label} ${WR.moneyText(x.v)}`).join('، ');
    return `<div class="st-flow">
      <div class="st-bar" role="img" aria-label="${WR.safe('وين راحت فلوس هالشهر: ' + label)}">${parts.map(x => `<i data-k="${x.k}" style="flex-grow:${x.v}"></i>`).join('')}</div>
      <ul class="st-stats" style="--cols:${Math.min(parts.length, 3)};--len:${WR.fitLen(...parts.map(x => x.v))}">${parts.map(x => `<li data-k="${x.k}"><span>${x.label}</span><b class="ds-fit">${WR.safe(WR.fmt(x.v))}</b></li>`).join('')}</ul>
      <p class="st-source">من ${WR.safe(sources.map(([n, v]) => n + ' ' + WR.fmt(v)).join(' + '))}</p>
    </div>`;
  }

  /** «التزامات هالشهر»: each debt's saving target this month with its own progress (the plan lives in «ديوني»). */
  function obligations(app) {
    const D = window.WRDebts, P = window.WRDebtPlanner;
    if (!D || !P || !D.list(app.state).length) return '';
    const g = P.perDebt(app.state, { today: app.today() });
    if (!g.rows.length) return '';
    const sums = D.summaries(app.state, { today: app.today() });
    return `<section class="ds-section" aria-labelledby="home-debts-title">
      <header class="ds-section-head"><h2 id="home-debts-title">التزامات هالشهر</h2><a href="#debts" class="link">الخطة${WR.icon('next')}</a></header>
      <div class="ds-list">${g.rows.map(r => {
        const next = sums.find(x => x.id === r.id)?.commitments[0];
        const when = !next ? 'بدون موعد' : next.days < 0 ? `<span class="is-late">متأخر ${WR.count(-next.days, WR.NOUN.day)}</span>`
          : next.days === 0 ? 'موعده اليوم' : next.days === 1 ? 'موعده باچر' : `موعده بعد ${WR.count(next.days, WR.NOUN.day)}`;
        const pct = r.target ? Math.min(100, Math.round(r.done / r.target * 100)) : 100;
        return `<button type="button" class="ds-ob" data-action="debt-details" data-id="${WR.safe(r.id)}">
          <span class="ds-ob-text"><b>${WR.safe(r.person)}</b><small>باقي ${WR.safe(WR.moneyText(r.remaining))} · ${when}</small></span>
          <span class="ds-ob-amt">${r.left ? `<b>${WR.safe(WR.fmt(r.left))}</b><small>هالشهر</small>` : `<b class="is-done">${WR.icon('check')}</b><small>أنجزت</small>`}</span>
          <span class="ds-ob-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${WR.safe('توفير هالشهر لـ ' + r.person)}"><i style="width:${pct}%"></i></span>
        </button>`;
      }).join('')}</div>
    </section>`;
  }

  function render(app) {
    const s = app.state, today = app.today(), key = app.monthKey, current = app.currentKey(), isCurrent = key === current;
    const m = L.monthSummary(s, key, { today }), b = L.balances(s);
    const unified = L.unifiedWallet(s), { available, reserved } = L.walletTotals(s, b);
    const recent = L.sortNewest(L.transactionsIn(s, key)).slice(0, 3);
    const income = isCurrent ? L.incomeStatus(s, key, { today }) : [];
    const missingSchedules = isCurrent ? L.monthlyIncomeSources(s).filter(x => x.day === null) : [];
    const usedPct = m.budgetTotal ? Math.min(100, Math.round(m.budgetedSpent / m.budgetTotal * 100)) : 0;
    const hasReserve = s.accounts.some(a => !a.archived && a.reserveTarget !== undefined && a.debtId === undefined);
    const shown = unified ? available : b.total;
    const hour = new Date().getHours(), name = s.settings.name?.trim();

    // Greeting: a quiet line above the statement, so the statement carries money only.
    const greet = `<p class="ds-greet"><span>${hour < 12 ? 'صباح الخير' : 'مساء الخير'}${name ? '، ' + WR.safe(name) : ''}</span><time datetime="${WR.safe(today)}">${WR.safe(F.dateLabel(today, { long: true, digits: s.settings.digits }))}</time></p>`;

    // 1. Statement: the money you have now (always the current balance), and where this month's money went.
    const statement = `<section class="ds-statement ${shown < 0 ? 'is-negative' : ''}" aria-labelledby="st-label">
      <h1 class="st-label" id="st-label">${shown < 0 ? 'رصيدك بالسالب' : unified ? 'فلوسك المتاحة الآن' : 'مجموع أرصدتك'}</h1>
      <strong class="st-amount ds-fit" style="--len:${WR.fitLen(shown)}">${WR.money(shown)}</strong>
      ${reserved || hasReserve ? `<p class="st-meta">${reserved ? `${unified ? 'المجموع ' + WR.safe(WR.moneyText(b.total)) + ' · ' : ''}معزول ${WR.safe(WR.moneyText(reserved))}` : ''}${hasReserve ? WR.reserveButton() : ''}</p>` : ''}
      ${unified ? carryLine(s, current, b) : ''}
      ${shown < 0 ? `<p class="st-negative">صرفت أكثر من فلوسك المسجلة بـ ${WR.safe(WR.moneyText(-shown))}. سجّل دخلاً ما سجلته بعد، أو صحّح حركة غلط.</p>` : ''}
      ${unified ? '' : `<ul class="st-accounts">${s.accounts.filter(a => !a.archived).map(a => `<li class="${b.accounts[a.id] < 0 ? 'neg' : ''}"><span>${WR.icon(a.id === 'card' ? 'card' : a.id === 'cash' ? 'cash' : 'wallet')}${WR.safe(a.name)}</span><b>${WR.money(b.accounts[a.id])}</b></li>`).join('')}</ul><a href="#settings" class="st-link">الحسابات${WR.icon('next')}</a>`}
      ${unified ? flowBlock(s, current, b) : ''}
      ${unified ? walletFlowLines(s, current, b) : ''}
    </section>`;

    // 2. Month in view: one surface, symmetric arrows, days left as words.
    const set = s.settings;
    const monthHead = `<div class="ds-month" role="group" aria-label="الشهر">
      <button type="button" class="icon-btn" data-action="month" data-step="-1" aria-label="الشهر السابق">${WR.icon('prev')}</button>
      <span class="ds-month-label"><b>${WR.safe(F.periodTitle(key, set.monthStartDay, set.digits))}</b>${isCurrent ? `<small>${WR.safe(daysLeftText(app))}</small>` : set.monthStartDay !== 1 ? `<small>${WR.safe(F.periodLabel(key, set.monthStartDay, set.digits))}</small>` : ''}</span>
      <button type="button" class="icon-btn" data-action="month" data-step="1" aria-label="الشهر التالي" ${key >= current ? 'disabled' : ''}>${WR.icon('next')}</button>
    </div>`;

    // 3. Two metrics. The spending card carries one meter (with a marker for how much of the month has passed) and one warning at most.
    const warning = m.income && m.overBy ? `${m.overByDebt ? 'تجاوزت دخلك بسبب سداد الديون' : (isCurrent ? 'صرفك زايد هالشهر!' : 'صرفك زايد بهالشهر!')} <span class="nowrap">${WR.safe(WR.moneyText(m.overBy))}</span>`
      : isCurrent && m.budgetTotal && m.pace.status !== 'ok' ? PACE[m.pace.status][1] : '';
    const spent = `<section class="ds-metric" aria-labelledby="metric-spent">
      <h2 id="metric-spent">صرفت ${isCurrent ? 'هالشهر' : 'بهذا الشهر'}</h2>
      <strong class="ds-metric-value ds-fit" style="--len:${WR.fitLen(m.living)}">${WR.money(m.living)}</strong>
      ${m.budgetTotal ? `<div class="meter ds-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${usedPct}" aria-label="نسبة المصروف من الميزانية"><i style="width:${usedPct}%" data-level="${m.pace.status}"></i>${isCurrent ? `<em style="inset-inline-start:${Math.min(100, m.pace.elapsed)}%" title="مضى من الشهر"></em>` : ''}</div>
        <p class="ds-metric-sub">${WR.pct(m.pace.used)} من الميزانية</p>${isCurrent ? `<p class="ds-metric-sub ds-pace-note"><span>مضى ${WR.pct(m.pace.elapsed)} من الشهر</span></p>` : ''}
        ${isCurrent && m.pace.status !== 'over' && !warning ? `<p class="ds-metric-sub">تكدر تصرف <span class="nowrap">${WR.safe(WR.moneyText(m.pace.daily))}</span> يومياً</p>` : ''}`
        : `<a href="#budget" class="btn small ghost ds-metric-action">${WR.icon('plus')}حدد ميزانية</a>`}
      ${warning ? `<p class="ds-metric-sub is-over">${warning}</p>` : m.income ? '' : `<p class="ds-metric-sub">بعدك ما سجّلت دخل ${isCurrent ? 'هالشهر' : 'بهذا الشهر'}</p>`}
    </section>`;
    const D = window.WRDebts, P = window.WRDebtPlanner;
    const g = isCurrent && D && P && D.list(s).length ? P.perDebt(s, { today }) : null;
    const gPct = g && g.total ? Math.min(100, Math.round(g.done / g.total * 100)) : 0;
    const fit = g && g.total ? P.incomeFit(s, { today }) : null;
    const second = g && g.total ? `<a href="#debts" class="ds-metric is-link" aria-labelledby="metric-debts">
      <h2 id="metric-debts">للديون هالشهر</h2>
      <strong class="ds-metric-value is-debt ds-fit" style="--len:${WR.fitLen(g.left)}">${WR.money(g.left)}</strong>
      <div class="meter ds-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${gPct}" aria-label="ما أنجزته من توفير الديون"><i style="width:${gPct}%" data-level="debt"></i></div>
      <p class="ds-metric-sub">${g.left ? `باقي من <span class="nowrap">${WR.safe(WR.moneyText(g.total))}</span>` : 'أنجزت مبلغ هالشهر كامل'}</p>
      ${g.done ? `<p class="ds-metric-sub">أنجزت <span class="nowrap">${WR.safe(WR.moneyText(g.done))}</span></p>` : ''}
      ${fit && fit.income ? `<p class="ds-metric-sub ${fit.fits ? 'is-ok' : 'is-over'}">${fit.fits ? 'ضمن دخلك' : 'أكثر من الباقي من دخلك'}</p>` : ''}</a>`
      : `<section class="ds-metric" aria-labelledby="metric-income"><h2 id="metric-income">دخلك ${isCurrent ? 'هالشهر' : 'بهذا الشهر'}</h2>
      <strong class="ds-metric-value is-in ds-fit" style="--len:${WR.fitLen(m.ownIncome)}">${WR.money(m.ownIncome)}</strong>
      ${m.loans ? `<p class="ds-metric-sub">وقروض استلمتها <span class="nowrap">${WR.safe(WR.moneyText(m.loans))}</span></p>` : ''}
      ${m.debtPaid ? `<p class="ds-metric-sub">سددت ديون <span class="nowrap">${WR.safe(WR.moneyText(m.debtPaid))}</span> خارج المعيشة</p>` : ''}</section>`;

    // 3b. Income, once: what arrived (adds up to the total), the extra income (opens its entries), then what is still expected.
    const ownIn = L.transactionsIn(s, key).filter(t => t.type === 'income' && t.debtId === undefined);
    const extraNow = L.additionalIncome(s, key, ownIn), extraNames = new Set(extraNow.groups.map(x => x.name));
    const arrived = L.incomeBySource(s, key, ownIn).filter(x => !extraNames.has(x.name))
      .map(x => ({ ...x, date: L.sortNewest(ownIn.filter(t => L.incomeSourceName(s, t) === x.name))[0].date }));
    const waiting = income.filter(x => x.status !== 'received');
    const when = date => WR.safe(F.dateLabel(date, { digits: set.digits, relativeTo: today }));
    const incomeRow = (icon, tone, title, sub, end) => `<div class="ds-row income-row"><span class="ds-avatar ${tone}" aria-hidden="true">${WR.icon(icon)}</span>
        <span class="ds-row-text"><b>${WR.safe(title)}</b><small>${sub}</small></span>${end}</div>`;
    const extraRow = `<details class="income-extra" ${extraNow.total ? '' : 'data-empty'}><summary class="ds-row"><span class="ds-avatar is-in" aria-hidden="true">${WR.icon('plus')}</span>
        <span class="ds-row-text"><b>دخل إضافي</b><small>${extraNow.total ? WR.safe(extraNow.groups.map(x => x.name).join('، ')) : `ما سجّلت ${isCurrent ? 'هالشهر' : 'بهذا الشهر'}`}</small></span>
        <b class="income-amount">${WR.safe(WR.fmt(extraNow.total))}</b></summary>
        <div class="income-extra-list">${extraNow.groups.flatMap(x => x.transactions.map(t => `<button type="button" data-action="edit-tx" data-id="${WR.safe(t.id)}"><span><b>${WR.safe(t.note || x.name)}</b><small>${when(t.date)}</small></span><b>${WR.safe(WR.fmt(t.amount))}</b>${WR.icon('edit')}</button>`)).join('')}
        <button type="button" class="link ds-link-btn" data-action="income-history" aria-haspopup="dialog">كل الأشهر${WR.icon('next')}</button></div></details>`;
    const incomeCard = ownIn.length || waiting.length || missingSchedules.length || m.loans ? `<section class="ds-income" aria-labelledby="income-now-title">
      <div class="ds-income-head"><h2 id="income-now-title">دخلك ${isCurrent ? 'هالشهر' : 'بهذا الشهر'}</h2><strong class="ds-fit" style="--len:${WR.fitLen(m.ownIncome)}">${WR.money(m.ownIncome)}</strong></div>
      <div class="income-rows">
      ${arrived.map(x => incomeRow('check', 'is-in', x.name, `تم الاستلام · ${when(x.date)}`, `<b class="income-amount">${WR.safe(WR.fmt(x.amount))}</b>`)).join('')}
      ${extraRow}
      ${waiting.map(x => incomeRow('clock', '', L.incomeSourceName(s, { sourceId: x.source.id }), `<span class="status-text" data-tone="${x.status}">${INCOME[x.status][1]}</span> · ${when(x.expected)}${x.source.amount ? ` · <span class="nowrap">${WR.safe(WR.moneyText(x.source.amount))}</span>` : ''}`,
        `<button type="button" class="btn small ghost" data-action="receive" data-id="${WR.safe(x.source.id)}">استلمت</button>`)).join('')}
      ${missingSchedules.map(x => incomeRow('calendar', '', x.virtual ? x.name : L.incomeSourceName(s, { sourceId: x.id }), 'لم تحدد موعد الاستلام الشهري',
        `<button type="button" class="btn small ghost" data-action="edit-source" data-id="${WR.safe(x.id)}">حدد الموعد</button>`)).join('')}
      </div>
      ${m.loans ? `<p class="ds-metric-sub">وقروض استلمتها ${WR.safe(WR.moneyText(m.loans))} (ما تنحسب دخل)</p>` : ''}
    </section>` : '';

    // 4. Calm lists.
    const pendingClose = L.pendingClosing(s, today);
    const closingNotice = pendingClose ? `<button type="button" class="ds-strip" data-action="open-closing">${WR.icon('calendar')}<span><b>${WR.safe(F.periodTitle(pendingClose.start.slice(0, 7), set.monthStartDay, set.digits))}</b> بانتظار الإغلاق</span><em>راجعه${WR.icon('next')}</em></button>` : '';

    const where = `<section class="ds-section" aria-labelledby="home-where-title">
      <header class="ds-section-head"><h2 id="home-where-title">وين راحت فلوسك؟</h2>${m.ranked.length > 3 ? `<a href="#reports" class="link">كل الفئات${WR.icon('next')}</a>` : ''}</header>
      <div class="ds-list ds-pad">${m.ranked.length ? WR.categoryBars(m.ranked, m.living, { limit: 3 }) : m.debtPaid ? '' : WR.empty('pie', 'ما في مصروف بعد', 'كل مصروف تسجله يظهر هنا حسب فئته.')}
      ${WR.debtBar(m.debtPaid)}</div>
    </section>`;

    const latest = `<section class="ds-section" aria-labelledby="home-latest-title">
      <header class="ds-section-head"><h2 id="home-latest-title">آخر الحركات</h2>${recent.length ? `<a href="#transactions" class="link">الكل${WR.icon('next')}</a>` : ''}</header>
      ${recent.length ? `<div class="ds-list tx-list">${recent.map(t => WR.txRow(t)).join('')}</div>` :
        `<div class="ds-list ds-pad">${WR.empty('list', 'ما سجلت شي هذا الشهر', 'ابدأ بأول مصروف، يكفي المبلغ والفئة.', '<button type="button" class="btn primary" data-action="add">' + WR.icon('plus') + 'سجّل مصروف</button>')}</div>`}
    </section>`;

    // Order: what you must act on first (obligations), then what happened, then what is expected and where it went.
    return `<div class="ds-home">
      ${greet}
      ${statement}
      ${monthHead}
      <div class="ds-metrics">${spent}${second}</div>
      ${incomeCard}
      ${isCurrent && WR.advisor ? WR.advisor.card(app) : ''}
      ${closingNotice}
      <div class="ds-columns">
        <div class="col">${isCurrent ? obligations(app) : ''}${latest}</div>
        <div class="col">${where}</div>
      </div>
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
