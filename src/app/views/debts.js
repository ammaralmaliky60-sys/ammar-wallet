/* دبّرها — debts.js: «ديوني — طريقك للحرية المالية».
 * Interface only: every figure comes from WRDebts / WRDebtPlanner, every change goes through app.commit
 * (one save, with undo). Simulations never write to the ledger.
 */
(function (WR) {
  'use strict';
  const L = window.WRLedger, F = window.WRFormat, D = window.WRDebts, P = window.WRDebtPlanner;
  const TABS = [['people', 'الأشخاص', 'user'], ['installments', 'الأقساط والسلف', 'receipt'], ['plan', 'خطة السداد', 'trend'], ['payments', 'الدفعات', 'list'], ['paid', 'المسددة', 'check']];
  const STATUS_TONE = { paid: 'ok', overdue: 'over', ready: 'ok', soon: 'warn', active: 'muted' };
  const COMMITMENT = { promise: 'وعد سداد', installment: 'قسط', due: 'موعد السداد' };
  let sim = null, animated = false;
  const openFolds = new Set(); // folds the user opened stay open when the page is redrawn after a choice
  const foldAttrs = id => `data-fold="${WR.safe(id)}" ${openFolds.has(id) ? 'open' : ''}`;

  // ------------------------------------------------------------------ wording
  const digits = () => WR.app.state.settings.digits;
  const n = v => F.formatAmount(v, 0, digits());
  const daysWord = d => WR.count(d, WR.NOUN.day), monthsWord = m => WR.count(m, WR.NOUN.month);
  const dateText = date => F.dateLabel(date, { digits: digits(), long: date.slice(0, 4) !== WR.app.today().slice(0, 4) });
  // A financial month is named the same way everywhere (home, reports, «محاسبك»).
  const monthText = key => F.periodTitle(key, WR.app.state.settings.monthStartDay, digits());
  function whenText(days) {
    if (days < 0) return `متأخر ${daysWord(-days)}`;
    if (days === 0) return 'اليوم';
    if (days === 1) return 'باچر';
    return `باقي ${daysWord(days)}`;
  }
  const cell = (v, sign = '') => WR.money(v, { sign, unit: false });
  const pill = (tone, icon, label) => `<span class="pill" data-tone="${tone}">${WR.icon(icon)}${WR.safe(label)}</span>`;
  const statusPill = status => pill(STATUS_TONE[status], status === 'overdue' ? 'alert' : status === 'paid' || status === 'ready' ? 'check' : 'clock', D.STATUS[status]);
  const bar = (pct, tone = 'ok', label = 'نسبة السداد') => `<span class="meter debt-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${WR.safe(label)}"><i style="width:${Math.max(pct ? 2 : 0, pct)}%" data-level="${tone}"></i></span>`;
  /** The avatar letter skips «ابو/ام» and «ال»: «ابو علي» → ع, «البنك» → ب. */
  const initial = name => WR.safe(name.trim().replace(/^(?:[اأ]بو|[اأ]م)\s+/, '').replace(/^ال(?=\S)/, '')[0] || '؟');

  const REASON = {
    overdue: r => `متأخر ${daysWord(r.days)} عن موعد ${dateText(r.date)}`,
    promise: r => `وعد بـ ${WR.moneyText(r.amount)} يوم ${dateText(r.date)}`,
    due: r => `موعد سداد متفق عليه ${dateText(r.date)}`,
    installment: r => `قسط ${WR.moneyText(r.amount)} يوم ${dateText(r.date)}`,
    minimum: r => `دفعة شهرية لا تقل عن ${WR.moneyText(r.amount)}`,
    priority: r => `الأولوية: ${D.PRIORITIES[r.priority]}`,
    strict: () => 'صاحب الدين ينتظر التزاماً دقيقاً',
    flexible: () => 'سداده مرن، يتأخر لصالح الالتزامات الأقرب',
    smallest: r => `من أصغر المتبقي (${WR.moneyText(r.amount)})`,
    largest: r => `من أكبر المتبقي (${WR.moneyText(r.amount)})`,
    'no-date': () => 'بدون موعد؛ ياخذ من الفائض حسب الترتيب'
  };
  /** The approved plan is one amount every month; the goals say what this month needs. */
  const savePeriod = x => x.source === 'approved' ? 'شهرياً' : 'هالشهر';
  function insightText(i) {
    const who = WR.safe(i.person || ''), label = COMMITMENT[i.type] || 'موعد';
    switch (i.code) {
      case 'overdue': return `فات ${label} <b>${who}</b> من ${daysWord(i.days)}، والمطلوب ${WR.money(i.amount)}.`;
      case 'ready': return `المبلغ المعزول لـ${label} <b>${who}</b> صار جاهز للسداد (${WR.money(i.amount)}).`;
      case 'save': return i.days === 0 ? `اليوم ${label} <b>${who}</b>، وناقصك ${WR.money(i.amount)}.`
        : `باقيلك ${daysWord(i.days)} على ${label} <b>${who}</b>، وتحتاج توفّر ${WR.money(i.daily)} يومياً.`;
      case 'surplus': return `عندك ${WR.money(i.amount)} معزولة زيادة على دين <b>${who}</b>، تكدر ترجعها للمتاح.`;
      case 'over-capacity': return `خطة هذا الشهر أعلى من قدرتك المالية بـ ${WR.money(i.amount)}.`;
      case 'deficit': return `التزامات هذا الشهر أكثر من المبلغ المخصص للسداد بـ ${WR.money(i.amount)}.`;
      case 'custom-over': return `المبالغ اللي حددتها أكثر من المبلغ الشهري بـ ${WR.money(i.amount)}.`;
      case 'no-capacity': return `تحتاج توفّر ${WR.money(i.monthly)} ${savePeriod(i)}. حدد مبلغ الراتب والحافز من الإعدادات حتى أكلك إذا يناسب دخلك.`;
      case 'no-fit': return `حتى تخلص ديونك <b>ب${WR.safe(monthText(i.key))}</b> تحتاج توفّر ${WR.money(i.monthly)} ${savePeriod(i)}، ${i.room ? `وهذا أكثر من الباقي من دخلك بعد المصاريف بـ ${WR.money(i.shortBy)}` : 'بس مصاريفك المخططة تاخذ دخلك كله'}. قلّل ميزانية أو مدّد موعد دين من «خطة السداد».`;
      case 'payoff': return `إذا وفّرت ${WR.money(i.monthly)} ${savePeriod(i)} ومشيت على الخطة، تخلص ديونك كلها خلال ${monthsWord(i.months)} (${WR.safe(monthText(i.key))}).`;
      default: return '';
    }
  }
  const TONE_ICON = { over: 'alert', warn: 'clock', ok: 'check', info: 'spark' };

  // ------------------------------------------------------------------ dashboard
  function hero(t, free) {
    return `<section class="card debt-hero" aria-labelledby="debt-hero-title">
      <header class="debt-hero-head"><h2 id="debt-hero-title">المتبقي عليك</h2><span class="hero-icon" aria-hidden="true">${WR.icon('debt')}</span></header>
      <strong class="debt-hero-amount" data-count="${t.remaining}">${WR.money(t.remaining)}</strong>
      ${bar(t.progress, 'ok', 'نسبة الإنجاز الكلية')}
      <p class="debt-hero-progress"><b>${WR.pct(t.progress)}</b> من ديونك تسددت</p>
      <dl class="debt-hero-grid" style="--len:${WR.fitLen(t.principal, t.paid, t.isolated, t.toSave)}">
        <div><dt>الديون الأصلية</dt><dd>${WR.money(t.principal)}</dd></div>
        <div><dt>المسدد</dt><dd class="ok">${WR.money(t.paid)}</dd></div>
        <div><dt>المعزول للسداد</dt><dd>${WR.money(t.isolated)}</dd></div>
        <div><dt>باقي توفيره</dt><dd>${WR.money(t.toSave)}</dd></div>
      </dl>
      <p class="debt-hero-free">${WR.icon('calendar')}<span>${free ? `تخلص ديونك كلها: <b>${WR.safe(monthText(free.key))}</b>
        <small>${free.source === 'approved' ? 'حسب خطتك المعتمدة' : 'إذا وفّرت'} ${WR.safe(WR.moneyText(free.monthly))} ${savePeriod(free)}</small>` : '<b>ما عليك ديون مفتوحة</b>'}</span></p>
    </section>`;
  }

  function nextCard(t) {
    const items = t.open.flatMap(s => s.commitments.map(c => ({ c, s }))).sort((a, b) => a.c.date.localeCompare(b.c.date));
    if (!items.length) return '';
    const { c, s } = items[0], plan = D.savingPlan(WR.app.state, c, { today: WR.app.today() });
    const tone = c.overdue ? 'over' : c.need === 0 ? 'ok' : c.days <= 3 ? 'warn' : 'muted';
    return `<section class="card debt-next" data-tone="${tone}" aria-labelledby="debt-next-title">
      <header class="card-head"><h2 id="debt-next-title">أقرب موعد سداد</h2>${pill(tone, c.overdue ? 'alert' : 'clock', whenText(c.days))}</header>
      <div class="debt-next-main"><span class="debt-avatar" aria-hidden="true">${initial(s.person)}</span>
        <span><b>${WR.safe(s.person)}</b><small>${COMMITMENT[c.type]} · ${WR.safe(dateText(c.date))}</small></span>
        <strong>${WR.money(c.amount)}</strong></div>
      <dl class="debt-mini" style="--len:${WR.fitLen(c.isolated, c.need, plan.kind === 'plan' ? plan.daily : 0)}">
        <div><dt>المعزول له</dt><dd>${WR.money(c.isolated)}</dd></div>
        <div><dt>باقي توفيره</dt><dd>${WR.money(c.need)}</dd></div>
        <div><dt>${plan.kind === 'plan' ? 'يومياً' : 'الحالة'}</dt><dd>${plan.kind === 'plan' ? WR.money(plan.daily) : plan.kind === 'ready' ? 'جاهز' : 'مطلوب الآن'}</dd></div>
      </dl>
      <div class="btn-row debt-actions">
        ${c.need ? `<button type="button" class="btn small primary" data-action="debt-isolate" data-id="${WR.safe(s.id)}">${WR.icon('shield')}اعزل</button>` : ''}
        <button type="button" class="btn small ${c.need ? 'ghost' : 'primary'}" data-action="debt-pay" data-id="${WR.safe(s.id)}">${WR.icon('check')}سدّد</button>
        <button type="button" class="btn small ghost" data-action="debt-details" data-id="${WR.safe(s.id)}">التفاصيل</button></div>
    </section>`;
  }

  function assistant(items) {
    if (!items.length) return '';
    const shown = items.slice(0, 3), more = items.slice(3);
    const row = i => `<li data-tone="${i.tone}">${WR.icon(TONE_ICON[i.tone] || 'spark')}<span>${insightText(i)}</span></li>`;
    return `<section class="card debt-assistant" aria-labelledby="debt-assistant-title">
      <header class="card-head"><h2 id="debt-assistant-title">مساعد السداد</h2><small class="muted">حسابات محلية على جهازك</small></header>
      <ul class="debt-insights">${shown.map(row).join('')}</ul>
      ${more.length ? `<details class="debt-more"><summary>${WR.count(more.length, WR.NOUN.note)} بعد</summary><ul class="debt-insights">${more.map(row).join('')}</ul></details>` : ''}
    </section>`;
  }

  function tabs(active) {
    return `<nav class="debt-tabs" aria-label="أقسام ديوني"><div class="debt-tabs-track">${TABS.map(([id, label, icon]) =>
      `<button type="button" data-action="debt-tab" data-tab="${id}" aria-pressed="${id === active}">${WR.icon(icon)}<span>${label}</span></button>`).join('')}</div></nav>`;
  }

  // ------------------------------------------------------------------ cards
  function groupCard(g) {
    const open = g.open.length ? g.open : g.items, single = open.length === 1 ? open[0] : null;
    const target = single ? `data-id="${WR.safe(single.id)}"` : `data-person="${WR.safe(g.person)}"`;
    const next = g.next, last = g.last;
    return `<article class="card debt-card" data-status="${g.status}">
      <header class="debt-card-head"><span class="debt-avatar" aria-hidden="true">${initial(g.person)}</span>
        <span class="debt-card-title"><b>${WR.safe(g.person)}</b><small>${g.items.length > 1 ? WR.count(g.items.length, WR.NOUN.debt) + ' · ' : ''}من ${WR.money(g.principal)}</small></span>
        ${statusPill(g.status)}</header>
      <div class="debt-card-amount"><span>المتبقي</span><strong>${WR.money(g.remaining)}</strong></div>
      ${bar(g.progress, g.status === 'overdue' ? 'over' : 'ok', 'نسبة سداد ' + g.person)}
      <dl class="debt-mini" style="--len:${WR.fitLen(g.paid, g.reserve, g.toSave)}">
        <div><dt>المسدد <b>${WR.pct(g.progress)}</b></dt><dd>${WR.money(g.paid)}</dd></div>
        <div><dt>المعزول</dt><dd>${WR.money(g.reserve)}</dd></div>
        <div><dt>باقي توفيره</dt><dd>${WR.money(g.toSave)}</dd></div>
      </dl>
      ${next || last ? `<ul class="debt-facts">
        ${next ? `<li data-tone="${next.overdue ? 'over' : next.days <= 3 ? 'warn' : ''}">${WR.icon('calendar')}<span>${COMMITMENT[next.type]} ${WR.money(next.amount)} · ${WR.safe(dateText(next.date))} <b>(${WR.safe(whenText(next.days))})</b></span></li>` : ''}
        ${last ? `<li>${WR.icon('check')}<span>آخر دفعة ${WR.money(last.amount)} · ${WR.safe(dateText(last.date))}</span></li>` : ''}</ul>` : ''}
      ${g.remaining > 0 ? `<div class="debt-actions">
        <button type="button" class="btn small primary" data-action="debt-isolate" ${target}>${WR.icon('shield')}اعزل</button>
        <button type="button" class="btn small ghost" data-action="debt-pay" ${target}>${WR.icon('check')}سدّد</button>
        <button type="button" class="btn small ghost" data-action="debt-edit" ${target}>${WR.icon('edit')}الخطة</button>
        <button type="button" class="btn small ghost" data-action="debt-details" ${target}>التفاصيل</button></div>`
        : `<div class="debt-actions"><button type="button" class="btn small ghost" data-action="debt-details" ${target}>السجل الكامل</button></div>`}
    </article>`;
  }

  function listPanel(app, kind) {
    const all = D.groups(app.state, { today: app.today(), kind });
    const open = all.filter(g => g.remaining > 0).sort((a, b) => ({ overdue: 0, soon: 1, ready: 2, active: 3 }[a.status] - { overdue: 0, soon: 1, ready: 2, active: 3 }[b.status]) || (a.next?.date || '9').localeCompare(b.next?.date || '9'));
    const label = kind === 'personal' ? 'دين لشخص' : 'قسط أو سلفة';
    return open.length ? `<div class="debt-grid">${open.map(groupCard).join('')}</div>` :
      WR.empty(kind === 'personal' ? 'user' : 'receipt', kind === 'personal' ? 'ما عليك ديون أشخاص مفتوحة' : 'ما عندك أقساط أو سلف مفتوحة',
        'سجّل الدين بمبلغه واسم صاحبه، والتفاصيل اختيارية.', `<button type="button" class="btn primary" data-action="debt-new" data-kind="${kind}">${WR.icon('plus')}${label}</button>`);
  }

  function paymentsPanel(app) {
    const rows = D.list(app.state).flatMap(d => d.payments.map(p => ({ p, d }))).sort((a, b) => b.p.date.localeCompare(a.p.date));
    const prior = D.list(app.state).filter(d => d.priorPaid);
    if (!rows.length && !prior.length) return WR.empty('list', 'ما سجلت دفعات بعد', 'كل دفعة تسجلها من «سدّد» تظهر هنا مع مصدرها.');
    return `<section class="card"><div class="tx-list debt-payments">${rows.map(({ p, d }) => `<button type="button" class="tx" data-action="debt-payment" data-id="${WR.safe(d.id)}" data-payment="${WR.safe(p.id)}">
        <span class="tx-ic" style="--c:#4F9D69">${WR.icon('check')}</span>
        <span class="tx-text"><b>${WR.safe(d.person)}</b><small>${WR.safe(dateText(p.date))} · ${p.fromReserve === p.amount ? 'من المعزول' : p.fromReserve ? `${WR.safe(WR.moneyText(p.fromReserve))} من المعزول والباقي من المتاح` : 'من المتاح'}${p.note ? ' · ' + WR.safe(p.note) : ''}</small></span>
        <span class="tx-amount">${WR.money(p.amount)}</span></button>`).join('')}
      ${prior.map(d => `<div class="tx debt-prior"><span class="tx-ic">${WR.icon('clock')}</span><span class="tx-text"><b>${WR.safe(d.person)}</b><small>مسدد قبل استخدام ديوني (لا يغيّر رصيدك)</small></span><span class="tx-amount">${WR.money(d.priorPaid)}</span></div>`).join('')}
    </div></section>`;
  }

  function journey(app, t) {
    const paid = D.paidByMonth(app.state, { today: app.today(), months: 6 }), max = Math.max(1, ...paid.map(x => x.amount));
    return `<section class="card" aria-labelledby="debt-journey-title"><header class="card-head"><h2 id="debt-journey-title">رحلة التحرر من الديون</h2></header>
      <dl class="debt-mini debt-journey-kpis">
        <div><dt>الإنجاز الكلي</dt><dd>${WR.pct(t.progress)}</dd></div>
        <div><dt>أشخاص تسددت ديونهم</dt><dd>${n(t.peoplePaid)}</dd></div>
        <div><dt>ديون مكتملة</dt><dd>${n(t.closed.length)}</dd></div></dl>
      <div class="debt-bars" role="img" aria-label="المسدد شهرياً لآخر ستة أشهر">${paid.map(x => `<span><em><b>${x.amount ? WR.safe(WR.fmt(x.amount)) : '—'}</b><i style="--h:${Math.round(x.amount / max * 100)}"${x.amount ? '' : ' data-empty'}></i></em><small>${WR.safe(F.AR_MONTHS[Number(x.key.slice(5)) - 1])}</small></span>`).join('')}</div>
      <p class="muted">المسدد شهرياً من دفعاتك المسجلة.</p></section>`;
  }

  function paidPanel(app, t) {
    const closed = [...t.closed].sort((a, b) => (b.debt.paidOffAt || '').localeCompare(a.debt.paidOffAt || ''));
    const list = closed.length ? `<section class="card"><header class="card-head"><h2>ديون مسددة بالكامل</h2></header><div class="tx-list">${closed.map(s => `<button type="button" class="tx" data-action="debt-details" data-id="${WR.safe(s.id)}">
        <span class="tx-ic" style="--c:#4F9D69">${WR.icon('check')}</span><span class="tx-text"><b>${WR.safe(s.person)}</b><small>اكتمل ${WR.safe(dateText(s.debt.paidOffAt))} · ${WR.count(s.debt.payments.length, WR.NOUN.payment)}${s.surplus ? ' · بقي معزول ' + WR.safe(WR.moneyText(s.surplus)) : ''}</small></span>
        <span class="tx-amount">${WR.money(s.principal)}</span></button>`).join('')}</div></section>`
      : WR.empty('check', 'بعدك ما كملت دين', 'أول ما تكمل تسديد أي دين ينتقل هنا مع سجله الكامل.');
    return journey(app, t) + list;
  }

  // ------------------------------------------------------------------ plan & simulator
  function simState(app) {
    const prefs = D.settings(app.state), cap = D.capacity(app.state, { today: app.today() });
    // The trial starts from the user's own plan (this month's saving for all debts), so it opens on a real date.
    if (!sim) sim = { strategy: prefs.strategy, monthlyBudget: prefs.monthlyBudget ?? (P.perDebt(app.state, { today: app.today() }).total || cap.budget), extra: 0, extraKey: app.currentKey(), payday: D.payday(app.state), order: [...prefs.order], custom: { ...prefs.custom } };
    return sim;
  }
  const simOptions = (app, s) => ({ today: app.today(), strategy: s.strategy, monthlyBudget: s.monthlyBudget, extra: s.extra ? [{ key: s.extraKey, amount: s.extra }] : [], order: s.order, custom: s.custom });

  /** Past points are calendar months (when each payment happened); plan points are financial months. */
  const chartMonth = p => p.kind === 'plan' ? monthText(p.key) : F.periodTitle(p.key, 1, digits());
  function lineChart(app, result) {
    const past = D.remainingHistory(app.state, { today: app.today(), months: 6 });
    const future = result.timeline.slice(1, 13);
    const points = [...past.map(p => ({ ...p, kind: 'actual' })), ...future.map(p => ({ ...p, kind: 'plan' }))];
    if (points.length < 2) return '';
    const max = Math.max(1, ...points.map(p => p.remaining)), w = 320, h = 120, edge = 5, stepX = (w - 2 * edge) / (points.length - 1);
    const xy = (p, i) => `${(w - edge - i * stepX).toFixed(1)},${(h - 8 - p.remaining / max * (h - 24)).toFixed(1)}`;
    const split = past.length - 1;
    const actual = points.slice(0, split + 1).map((p, i) => xy(p, i)).join(' ');
    const planned = points.slice(split).map((p, i) => xy(p, i + split)).join(' ');
    return `<figure class="debt-chart"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="انخفاض إجمالي الدين: الفعلي ثم المتوقع حسب الخطة">
        <line x1="0" y1="${h - 8}" x2="${w}" y2="${h - 8}" class="axis"/>
        ${actual.includes(' ') ? `<polyline points="${actual}" class="actual"/>` : ''}<polyline points="${planned}" class="plan"/>
        ${points.map((p, i) => `<circle cx="${xy(p, i).split(',')[0]}" cy="${xy(p, i).split(',')[1]}" r="3" class="${p.kind}"/>`).join('')}
      </svg><figcaption><span class="key actual">الفعلي</span><span class="key plan">المتوقع حسب الخطة</span><span class="muted">${WR.safe(chartMonth(points[0]))} ← ${WR.safe(chartMonth(points[points.length - 1]))}</span></figcaption></figure>`;
  }

  function planResults(app, result, approved) {
    const s = sim, first = result.months[0], cap = result.capacity;
    const freeText = result.monthsToFree ? `${monthsWord(result.monthsToFree)} · ${monthText(result.payoffKey)}` : result.status === 'done' ? 'ما عليك ديون مفتوحة' : 'ما يكتمل بهذا المبلغ';
    const approvedPlan = approved ? P.plan(WR.app.state, { today: app.today(), strategy: approved.strategy, monthlyBudget: approved.monthlyBudget }) : null;
    const actual = P.committedIn(app.state, app.currentKey());
    const persons = new Map(D.list(app.state).map(d => [d.id, d.person]));
    return `<div class="debt-sim-results" aria-live="polite">
      <div class="debt-compare" style="--len:${WR.fitLen(actual)}">
        <div data-kind="proposed"><small>بهالتجربة</small><b>${WR.safe(freeText)}</b><span>${WR.money(s.monthlyBudget)} شهرياً</span></div>
        <div data-kind="approved"><small>المعتمدة</small><b>${approvedPlan ? WR.safe(approvedPlan.monthsToFree ? monthsWord(approvedPlan.monthsToFree) : 'ما تكتمل') : 'لم تعتمد خطة'}</b><span>${approved ? WR.money(approved.monthlyBudget) + ' شهرياً' : '—'}</span></div>
        <div data-kind="actual"><small>المنفّذ هالشهر</small><b>${WR.money(actual)}</b><span>دفعات وعزل فعلي</span></div>
      </div>
      ${first && first.deficit ? `<p class="debt-warning" data-tone="over">${WR.icon('alert')}<span>عجز هذا الشهر: ${WR.money(first.deficit)} — الالتزامات المستحقة ${WR.money(first.required)} والمتوفر للسداد ${WR.money(first.cash)}.</span></p>` : ''}
      ${cap.overBy && cap.incomeSource !== 'none' && s.monthlyBudget > cap.capacity ? `<p class="debt-warning" data-tone="warn">${WR.icon('clock')}<span>المبلغ الشهري أعلى من قدرتك التقديرية (${WR.money(cap.capacity)}) بـ ${WR.money(s.monthlyBudget - cap.capacity)}.</span></p>` : ''}
      ${result.customOver ? `<p class="debt-warning" data-tone="warn">${WR.icon('clock')}<span>المبالغ المخصصة أكثر من المبلغ الشهري بـ ${WR.money(result.customOver)}؛ الزايد ما يدخل الخطة.</span></p>` : ''}
      ${lineChart(app, result)}
      <h3 class="debt-sub">ترتيب الديون ولماذا</h3>
      <ol class="debt-order">${result.order.map((o, i) => {
        const info = result.debts.find(d => d.id === o.id);
        return `<li><span class="debt-rank">${n(i + 1)}</span><div><b>${WR.safe(o.person)}</b>
          <small>${o.reasons.map(r => WR.safe(REASON[r.code](r))).join(' · ')}</small>
          <small>هذا الشهر: <b>${WR.money(info.first)}</b>${info.payoffKey ? ` · يكتمل ${WR.safe(monthText(info.payoffKey))}` : ' · ما يكتمل بهذه الخطة'}</small></div>
          ${['hybrid', 'humane', 'custom'].includes(s.strategy) ? `<span class="debt-move"><button type="button" class="icon-btn" data-sim-move="-1" data-id="${WR.safe(o.id)}" aria-label="${WR.safe('قدّم ' + o.person)}" ${i ? '' : 'disabled'}>▲</button><button type="button" class="icon-btn" data-sim-move="1" data-id="${WR.safe(o.id)}" aria-label="${WR.safe('أخّر ' + o.person)}" ${i < result.order.length - 1 ? '' : 'disabled'}>▼</button></span>` : ''}</li>`;
      }).join('')}</ol>
      ${result.months.length ? `<h3 class="debt-sub">جدول الأشهر القادمة <small>المبالغ بـ${WR.safe(WR.cur().unit)}</small></h3><div class="debt-schedule" role="table" aria-label="جدول السداد المقترح">
        <div role="row" class="head"><span role="columnheader">الشهر</span><span role="columnheader">للسداد</span><span role="columnheader">مستحق</span><span role="columnheader">عجز</span></div>
        ${result.months.slice(0, 6).map(m => {
          const parts = Object.entries(m.allocations).filter(([, a]) => a.amount).map(([id, a]) => `${WR.safe(persons.get(id) || '')} ${WR.safe(WR.fmt(a.amount))}`).join('، ');
          return `<div role="row"><span role="cell">${WR.safe(monthText(m.key))}</span><span role="cell">${cell(m.cash - m.unallocated)}</span><span role="cell">${cell(m.required)}</span><span role="cell" class="${m.deficit ? 'neg' : ''}">${m.deficit ? cell(m.deficit) : '—'}</span><small role="cell" class="debt-schedule-detail">${parts || 'لا شيء'}</small></div>`;
        }).join('')}</div>` : ''}
    </div>`;
  }

  // ------------------------------------------------------------------ «هل يتوافق مع دخلك؟»
  const SPEND_SOURCE = { manual: 'حددته بنفسك', budgets: 'مجموع ميزانياتك الشهرية', history: 'متوسط الأشهر السابقة', 'this-month': 'صرفك لحد الآن هالشهر' };
  function fitCard(app) {
    const f = P.incomeFit(app.state, { today: app.today() });
    if (!f.target) return '';
    const digits = app.state.settings.digits, day = d => d ? `يوم ${F.formatAmount(d, 0, digits)}` : 'بدون موعد';
    const verdict = !f.income
      ? `<p class="debt-fit-verdict" data-tone="warn">${WR.icon('alert')}<span>ما حددت مبالغ لمصادر دخلك. حدد مبلغ الراتب والحافز من الإعدادات حتى أقارن.</span></p>`
      : f.fits
        ? `<p class="debt-fit-verdict" data-tone="ok">${WR.icon('check')}<span>يتوافق مع دخلك. بعد الديون يبقى لك ${WR.safe(WR.moneyText(f.room - f.target))} شهرياً.</span></p>`
        : `<p class="debt-fit-verdict" data-tone="over">${WR.icon('alert')}<span>ما يتوافق: مصاريفك وتوفير الديون أكبر من دخلك بـ <b>${WR.safe(WR.moneyText(f.cut))}</b>. قلّل ميزانياتك، أو مدّد موعد دين من فوق.</span></p>`;
    return `<section class="card debt-fit" aria-labelledby="debt-fit-title">
      <header class="card-head"><h2 id="debt-fit-title">هل يتوافق مع دخلك؟</h2><button type="button" class="btn small ghost" data-action="debt-capacity">${WR.icon('edit')}عدّل</button></header>
      ${verdict}
      ${f.income ? `<h3 class="debt-sub">اعزل مع كل استلام</h3>
      <ul class="debt-fit-paydays">${f.paydays.filter(x => x.isolate > 0).map(x => `<li><span><b>${WR.safe(x.name)}</b><small>${day(x.day)}</small></span><b>${WR.money(x.isolate)}</b></li>`).join('')}</ul>` : ''}
      <details class="debt-fold-in" ${foldAttrs('fit')}><summary>شلون انحسبت؟</summary>
      <dl class="debt-ledger-lines">
        ${f.sources.map(x => `<div><dt>${WR.safe(x.name)} <small>${day(x.day)}</small></dt><dd>${WR.money(x.amount)}</dd></div>`).join('')}
        <div class="total"><dt>دخلك الشهري</dt><dd>${WR.money(f.income)}</dd></div>
        <div><dt>مصاريفك المخططة <small>${SPEND_SOURCE[f.spendingSource]}</small></dt><dd>${WR.money(f.spending, { sign: '−' })}</dd></div>
        ${f.fixed ? `<div><dt>التزامات ثابتة أخرى</dt><dd>${WR.money(f.fixed, { sign: '−' })}</dd></div>` : ''}
        ${f.emergency ? `<div><dt>احتياطي الطوارئ</dt><dd>${WR.money(f.emergency, { sign: '−' })}</dd></div>` : ''}
        <div class="total"><dt>يبقى للديون</dt><dd class="${f.room < 0 ? 'neg' : ''}">${WR.money(f.room)}</dd></div>
        <div><dt>تحتاج للديون هالشهر</dt><dd>${WR.money(f.target)}</dd></div>
      </dl></details>
    </section>`;
  }

  // ------------------------------------------------------------------ «كم لازم أوفّر شهرياً؟» لكل دين
  function goalCard(app) {
    const g = P.perDebt(app.state, { today: app.today() });
    if (!g.rows.length) return '';
    const current = app.currentKey();
    const pct = g.total ? Math.min(100, Math.round(g.done / g.total * 100)) : 0;
    const SOURCE = { due: 'حسب تاريخ السداد المتفق عليه', goal: 'حسب الموعد اللي اخترته', default: 'افتراضياً 12 شهر من تسجيل الدين — غيّره إذا تريد' };
    const options = (row) => Array.from({ length: 36 }, (_, i) => F.shiftKey(current, i))
      .map(k => `<option value="${k}" ${k === row.endKey ? 'selected' : ''}>${WR.safe(monthText(k))}</option>`).join('');
    return `<section class="card debt-goal" aria-labelledby="debt-goal-title" data-goal>
      <header class="card-head"><h2 id="debt-goal-title">كم لازم أوفّر لكل دين؟</h2><small class="muted">${WR.safe(monthText(g.key))}</small></header>
      <div class="debt-goal-answer"><p><small>المجموع هالشهر</small><strong>${WR.money(g.total)}</strong></p>
        ${bar(pct, 'debt', 'ما أنجزته من توفير هالشهر')}
        <span>${g.left ? `أنجزت ${WR.money(g.done)} · باقي <b>${WR.money(g.left)}</b>` : 'أنجزت توفير هالشهر لكل الديون'}</span></div>
      <div class="debt-goal-rows">${g.rows.map(r => {
        const p = r.target ? Math.min(100, Math.round(r.done / r.target * 100)) : 100;
        return `<article class="debt-goal-row" data-tone="${r.left ? 'open' : 'done'}">
          <header><span class="debt-avatar" aria-hidden="true">${initial(r.person)}</span>
            <span class="debt-goal-who"><b>${WR.safe(r.person)}</b><small>${r.left ? `باقي هالشهر <b>${WR.money(r.left)}</b>` : `${WR.icon('check')} أنجزت توفير هالشهر`}</small></span>
            ${r.left ? `<button type="button" class="btn small primary" data-action="debt-isolate" data-id="${WR.safe(r.id)}">${WR.icon('shield')}اعزل</button>` : ''}</header>
          ${bar(p, 'debt', 'توفير هالشهر لـ ' + r.person)}
          <details class="debt-fold-in" ${foldAttrs('goal-' + r.id)}><summary><span>تخلصه ب${WR.safe(monthText(r.endKey))}</span><em>${r.source === 'due' ? 'التفاصيل' : 'غيّر الموعد'}</em></summary>
            <label class="field debt-goal-end"><span>أخلّصه بحلول</span>
              ${r.source === 'due' ? `<b>${WR.safe(monthText(r.endKey))}</b>` : `<select data-goal-end="${WR.safe(r.id)}" aria-label="${WR.safe('موعد إنهاء دين ' + r.person)}">${options(r)}</select>`}
              <small class="muted">${SOURCE[r.source]} · ${WR.safe(monthsWord(r.monthsLeft))}</small></label>
            <dl class="debt-ledger-lines">
              <div><dt>توفير هالشهر</dt><dd>${WR.money(r.target)}</dd></div>
              ${r.monthsLeft > 1 && r.next ? `<div><dt>وبعدها شهرياً</dt><dd>${WR.money(r.next)}</dd></div>` : ''}
              ${r.held ? `<div><dt>معزول لهذا الدين</dt><dd>${WR.money(r.held)}</dd></div>` : ''}
              <div><dt>المتبقي من الدين</dt><dd>${WR.money(r.remaining)}</dd></div>
            </dl>
            <button type="button" class="btn small ghost" data-action="debt-pay" data-id="${WR.safe(r.id)}">${WR.icon('check')}سدّد دفعة</button>
            <p class="muted small-note">«اعزل» يحجز المبلغ للدين من فلوسك حتى ما تصرفه، و«سدّد» تسجل دفعة. إذا تأخرت شهر، المبلغ يتوزع تلقائياً على الأشهر الباقية.</p>
          </details>
        </article>`;
      }).join('')}</div>
    </section>`;
  }

  /** A section used now and then: one line that says what is inside, opened on tap. */
  const fold = (id, cls, title, note, body) => `<details class="card debt-fold ${cls}" ${foldAttrs(id)}><summary><span><b>${title}</b><small>${note}</small></span></summary>${body}</details>`;

  function planPanel(app) {
    const s = simState(app), prefs = D.settings(app.state), cap = D.capacity(app.state, { today: app.today() });
    const result = P.plan(app.state, simOptions(app, s));
    const dec = WR.cur().dec, open = D.totals(app.state, { today: app.today() }).open;
    const sourceNote = { history: `متوسط آخر ${monthsWord(cap.months)}`, budgets: 'مجموع ميزانياتك الشهرية', sources: 'من مصادر الدخل المجدولة', manual: 'حددته بنفسك', none: 'غير معروف' };
    const keys = [0, 1, 2, 3].map(i => F.shiftKey(app.currentKey(), i));
    return `${open.length ? goalCard(app) + fitCard(app) : ''}${fold('capacity', 'debt-capacity', 'قدرتك على السداد', `محسوبة على ${WR.safe(sourceNote[cap.incomeSource])}`, `
        <dl class="debt-ledger-lines">
          <div><dt>الدخل المتوقع شهرياً <small>${WR.safe(sourceNote[cap.incomeSource])}</small></dt><dd>${WR.money(cap.income)}</dd></div>
          <div><dt>المصروف الأساسي <small>${WR.safe(sourceNote[cap.essentialsSource])}</small></dt><dd>${WR.money(cap.essentials, { sign: '−' })}</dd></div>
          <div><dt>التزامات ثابتة أخرى</dt><dd>${WR.money(cap.fixed, { sign: '−' })}</dd></div>
          <div><dt>احتياطي الطوارئ</dt><dd>${WR.money(cap.emergency, { sign: '−' })}</dd></div>
          <div class="total"><dt>القدرة الشهرية التقديرية</dt><dd>${WR.money(cap.capacity)}</dd></div>
        </dl>
        <dl class="debt-mini" style="--len:${WR.fitLen(cap.availableNow, cap.isolated, result.months[0]?.required || 0)}">
          <div><dt>متاح فعلياً الآن</dt><dd>${WR.money(cap.availableNow)}</dd></div>
          <div><dt>معزول للديون</dt><dd>${WR.money(cap.isolated)}</dd></div>
          <div><dt>مستحق هالشهر</dt><dd>${WR.money(result.months[0]?.required || 0)}</dd></div>
        </dl>
        <p class="muted small-note">الدخل المتوقع ما ينحسب مال متاح قبل ما تستلمه. المعزول مستبعد أصلاً من المتاح، فما ينخصم مرتين.</p>
        <button type="button" class="btn small ghost" data-action="debt-capacity">${WR.icon('edit')}عدّل الأرقام</button>`)}
      ${open.length ? fold('sim', 'debt-sim', 'جرّب قبل ما تعتمد', 'محاكاة فقط، ما تحرك أي فلوس', `<div class="debt-sim-body" data-sim>
        <fieldset class="chips debt-strategies"><legend>طريقة السداد</legend>${Object.entries(D.STRATEGIES).map(([id, label]) =>
          `<label class="chip"><input type="radio" name="simStrategy" value="${id}" ${s.strategy === id ? 'checked' : ''}><span><b>${label}</b>${id === 'hybrid' ? '<small>مقترحة</small>' : ''}</span></label>`).join('')}</fieldset>
        <label class="field"><span>المبلغ الشهري للسداد</span>
          <span class="debt-range"><input type="range" name="simBudget" min="0" max="${Math.max(cap.capacity * 2, s.monthlyBudget, 10 ** dec * 1000, Math.ceil(D.totals(app.state, { today: app.today() }).remaining / 2))}" step="${WR.app.state.settings.currency === 'IQD' ? 5000 : 10 ** dec}" value="${s.monthlyBudget}" aria-label="المبلغ الشهري للسداد"><output>${WR.money(s.monthlyBudget)}</output></span></label>
        <div class="debt-sim-row">
          ${WR.amountField({ label: 'دفعة إضافية (اختياري)', name: 'simExtra', value: s.extra ? F.amountInputValue(s.extra, dec) : '', attrs: '' })}
          <fieldset class="chips chips-row"><legend>شهر الدفعة الإضافية</legend>${keys.map(k => `<label class="chip"><input type="radio" name="simExtraKey" value="${k}" ${s.extraKey === k ? 'checked' : ''}><span><b>${WR.safe(F.AR_MONTHS[Number(k.slice(5)) - 1])}</b></span></label>`).join('')}</fieldset>
          <label class="field"><span>يوم الراتب</span><input name="simPayday" type="number" inputmode="numeric" min="1" max="31" value="${s.payday || ''}" placeholder="مثلاً 1"></label>
        </div>
        ${s.strategy === 'custom' ? `<div class="debt-custom">${open.map(o => WR.amountField({ label: 'شهرياً لـ ' + o.person, name: 'custom-' + o.id, value: s.custom[o.id] ? F.amountInputValue(s.custom[o.id], dec) : '', attrs: 'data-custom="' + WR.safe(o.id) + '"' })).join('')}</div>` : ''}
        <div data-sim-results>${planResults(app, result, prefs.approved)}</div>
        <div class="btn-row debt-sim-actions"><button type="button" class="btn primary" data-action="debt-approve">${WR.icon('check')}اعتمد هذه الخطة</button>
          <button type="button" class="btn ghost" data-action="debt-sim-reset">رجّع للمعتمدة</button></div>
      </div>`) : WR.empty('check', 'ما في ديون مفتوحة للتخطيط', 'لما تسجل دين تظهر هنا خطة السداد والمحاكاة.')}
      ${planVsActual(app)}`;
  }

  function planVsActual(app) {
    const cmp = P.compare(app.state, { today: app.today() });
    if (!cmp || !cmp.rows.length) return '';
    return `<section class="card"><header class="card-head"><h2>الخطة مقابل التنفيذ</h2><small class="muted">اعتمدتها ${WR.safe(dateText(cmp.approved.at))} · المبالغ بـ${WR.safe(WR.cur().unit)}</small></header>
      <div class="debt-schedule" role="table" aria-label="الخطة مقابل التنفيذ"><div role="row" class="head"><span role="columnheader">الشهر</span><span role="columnheader">المخطط</span><span role="columnheader">الفعلي</span><span role="columnheader">الفرق</span></div>
      ${cmp.rows.map(r => `<div role="row"><span role="cell">${WR.safe(monthText(r.key))}</span><span role="cell">${cell(r.planned)}</span><span role="cell">${cell(r.actual)}</span><span role="cell" class="${r.gap < 0 ? 'neg' : 'pos'}">${cell(r.gap, r.gap > 0 ? '+' : '')}</span></div>`).join('')}</div></section>`;
  }

  function bindSim(root, app) {
    root.querySelector('[data-goal]')?.addEventListener('change', e => {
      const id = e.target.dataset.goalEnd;
      if (!id) return;
      try { app.commit(D.saveSettings(app.state, { goals: { ...D.settings(app.state).goals, [id]: e.target.value } }), ''); }
      catch (ex) { WR.toast(ex.message, { tone: 'error' }); }
    });
    const box = root.querySelector('[data-sim]');
    if (!box) return;
    const results = box.querySelector('[data-sim-results]'), output = box.querySelector('.debt-range output');
    let timer;
    const refresh = (now = false) => {
      clearTimeout(timer);
      const run = () => { results.innerHTML = planResults(app, P.plan(app.state, simOptions(app, sim)), D.settings(app.state).approved); };
      if (now) run(); else timer = setTimeout(run, 120);
    };
    box.addEventListener('input', e => {
      const t = e.target;
      try {
        if (t.name === 'simBudget') { sim.monthlyBudget = Number(t.value); output.innerHTML = WR.money(sim.monthlyBudget); }
        else if (t.name === 'simExtra') sim.extra = t.value.trim() ? WR.parseAmount(t.value, { allowZero: true }) : 0;
        else if (t.name === 'simPayday') { const v = Number(t.value); sim.payday = v >= 1 && v <= 31 ? Math.trunc(v) : null; }
        else if (t.dataset.custom) sim.custom[t.dataset.custom] = t.value.trim() ? WR.parseAmount(t.value, { allowZero: true }) : 0;
        else return;
        refresh();
      } catch { /* incomplete typing: keep the last valid simulation */ }
    });
    box.addEventListener('change', e => {
      if (e.target.name === 'simStrategy') { sim.strategy = e.target.value; rerenderPanel(app); }
      if (e.target.name === 'simExtraKey') { sim.extraKey = e.target.value; refresh(true); }
    });
    box.addEventListener('click', e => {
      const btn = e.target.closest('[data-sim-move]');
      if (!btn) return;
      const ids = P.plan(app.state, simOptions(app, sim)).order.map(o => o.id), i = ids.indexOf(btn.dataset.id), j = i + Number(btn.dataset.simMove);
      if (i < 0 || j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      sim.order = ids;
      refresh(true);
      results.querySelector(`[data-sim-move="${btn.dataset.simMove}"][data-id="${CSS.escape(btn.dataset.id)}"]:not(:disabled)`)?.focus();
    });
  }
  function rerenderPanel(app) {
    const panel = document.querySelector('[data-debt-panel]');
    if (!panel) return;
    panel.innerHTML = planPanel(app);
    WR.wireAmounts(panel);
    bindSim(panel, app);
  }

  // ------------------------------------------------------------------ page
  function render(app) {
    const s = app.state, t = D.totals(s, { today: app.today() });
    const head = WR.pageHead('ديوني', 'طريقك للحرية المالية', `<button type="button" class="btn primary" data-action="debt-new">${WR.icon('plus')}دين جديد</button>`);
    if (!D.list(s).length) {
      return head + `<section class="card debt-welcome">
        <span class="empty-art">${WR.icon('debt')}</span><h2>ابدأ رحلة التخلص من ديونك</h2>
        <ul><li>سجّل كل دين باسم صاحبه، حتى لو جزء منه مسدد.</li><li>اعزل مبالغ للسداد بدون ما تنحسب مصروف.</li><li>خطة شهرية واقعية حسب قدرتك، تحافظ على وعودك.</li></ul>
        <p class="muted">إضافة دين قديم ما تغيّر رصيدك. بياناتك تبقى على جهازك.</p>
        <div class="btn-row"><button type="button" class="btn primary" data-action="debt-new">${WR.icon('plus')}سجّل أول دين</button></div></section>`;
    }
    if (!TABS.some(x => x[0] === app.debtTab)) app.debtTab = t.open.some(x => x.debt.kind === 'personal') || !t.open.length ? 'people' : 'installments';
    sim = null;
    const result = P.plan(s, { today: app.today() });
    // On the plan itself, whether it fits the income and when it ends are already said by the plan's own cards.
    const insights = P.insights(s, { today: app.today(), result }).filter(i => app.debtTab !== 'plan' || !['no-fit', 'no-capacity', 'payoff'].includes(i.code));
    const panel = { people: () => listPanel(app, 'personal'), installments: () => listPanel(app, 'installment'), plan: () => planPanel(app),
      payments: () => paymentsPanel(app), paid: () => paidPanel(app, t) }[app.debtTab]();
    return head + `<div class="debt-layout">
        <div class="debt-top">${hero(t, P.freeDate(s, { today: app.today() }))}<div class="debt-side">${nextCard(t)}${assistant(insights)}</div></div>
        ${tabs(app.debtTab)}<div class="debt-panel" data-debt-panel>${panel}</div></div>`;
  }

  function bind(root, app) {
    root.querySelector('[data-debt-panel]')?.addEventListener('toggle', e => { const id = e.target.dataset?.fold; if (id) openFolds[e.target.open ? 'add' : 'delete'](id); }, true);
    if (app.debtTab === 'plan') bindSim(root, app);
    // The row of tabs is redrawn with the page, so it would jump back to its start: keep the open tab in view.
    const track = root.querySelector('.debt-tabs-track'), open = track?.querySelector('[aria-pressed="true"]');
    if (open) {
      const t = track.getBoundingClientRect(), o = open.getBoundingClientRect();
      track.scrollLeft += (o.left + o.right) / 2 - (t.left + t.right) / 2;
    }
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const el = root.querySelector('.debt-hero-amount[data-count] .num');
    if (!el || animated || reduce) return;
    animated = true;
    const target = Number(root.querySelector('.debt-hero-amount').dataset.count), start = performance.now(), duration = 650;
    const frame = now => {
      const k = Math.min(1, (now - start) / duration), eased = 1 - (1 - k) ** 3;
      el.textContent = WR.fmt(Math.round(target * eased));
      if (k < 1 && el.isConnected) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ sheets
  const isIqdPad = () => WR.app.state.settings.currency === 'IQD' && WR.cur().dec === 0;
  /** The approved hybrid amount entry: big field, quick fills, and the IQD keypad with 000. */
  function amountPad({ label = 'المبلغ', value = 0, fills = [] } = {}) {
    const dec = WR.cur().dec;
    const quick = fills.filter(f => f.value > 0);
    return WR.amountField({ big: true, label, value: value ? F.amountInputValue(value, dec) : '', attrs: isIqdPad() ? 'required' : 'required autofocus' }) +
      (quick.length ? `<div class="debt-fills" role="group" aria-label="مبالغ جاهزة">${quick.map(f => `<button type="button" data-fill="${f.value}"><b>${WR.safe(f.label)}</b><small>${WR.safe(WR.moneyText(f.value))}</small></button>`).join('')}</div>` : '') +
      (isIqdPad() ? `<div class="entry-keypad debt-keypad" role="group" aria-label="لوحة إدخال المبلغ" dir="ltr">${['7', '8', '9', '4', '5', '6', '1', '2', '3', '000', '0', 'back'].map(key => `<button type="button" data-entry-key="${key}" ${key === 'back' ? 'aria-label="حذف آخر رقم"' : key === '000' ? 'aria-label="إضافة ثلاثة أصفار"' : ''}>${key === 'back' ? '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8 5H21V19H8L2 12L8 5Z M12 9L18 15 M18 9L12 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' : key}</button>`).join('')}</div>` : '');
  }
  function wirePad(form, onChange = () => {}) {
    const input = form.querySelector('input[name=amount]');
    if (!input) return;
    if (isIqdPad()) input.inputMode = 'none';
    const set = value => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); onChange(); };
    form.addEventListener('click', e => {
      const fill = e.target.closest('[data-fill]');
      if (fill) { set(F.amountInputValue(Number(fill.dataset.fill), WR.cur().dec)); return; }
      const key = e.target.closest('[data-entry-key]')?.dataset.entryKey;
      if (!key) return;
      const raw = F.latinDigits(input.value).replace(/[^0-9]/g, '');
      const next = (key === 'back' ? raw.slice(0, -1) : raw + key).replace(/^0+(?=\d)/, '');
      if (next && !Number.isSafeInteger(Number(next))) return;
      set(next);
    });
    input.addEventListener('input', onChange);
  }
  const hybrid = inner => `<div class="entry entry-hybrid debt-form">${inner}</div>`;
  function accountChips(state, label) {
    if (L.unifiedWallet(state)) return '';
    const accounts = state.accounts.filter(a => !a.archived && a.reserveTarget === undefined);
    return WR.chips({ name: 'accountId', label, value: accounts[0]?.id, cls: 'chips-row', options: accounts.map(a => ({ value: a.id, label: a.name, icon: a.id === 'card' ? 'card' : a.id === 'cash' ? 'cash' : 'wallet' })) });
  }
  const optionChips = (name, label, map, value) => WR.chips({ name, label, value, cls: 'chips-row debt-option-chips', options: Object.entries(map).map(([v, l]) => ({ value: v, label: l })) });
  const parseOptional = v => (v || '').trim() ? WR.parseAmount(v, { allowZero: true }) : 0;

  /** Resolves a card action to one debt: directly, or by asking which of the person's debts. */
  function withDebt(d, run, { includePaid = false } = {}) {
    const app = WR.app;
    if (d.id) { if (D.find(app.state, d.id)) run(d.id); return; }
    const items = D.summaries(app.state, { today: app.today() }).filter(s => s.person.trim() === d.person && (includePaid || s.remaining > 0));
    if (items.length === 1) { run(items[0].id); return; }
    if (!items.length) return;
    WR.sheet({ title: `ديون ${d.person}`, subtitle: 'اختر الدين', body: `<div class="debt-choose">${items.map(s => `<button type="button" class="list-row" data-choose="${WR.safe(s.id)}">
        <span class="tx-text"><b>${WR.safe(s.debt.reason || D.KINDS[s.debt.kind])}</b><small>من ${WR.safe(dateText(s.debt.borrowedOn))} · المتبقي ${WR.safe(WR.moneyText(s.remaining))}${s.next ? ' · ' + COMMITMENT[s.next.type] + ' ' + WR.safe(dateText(s.next.date)) : ''}</small></span>${WR.icon('next')}</button>`).join('')}</div>`,
      onOpen: (form, { close }) => form.addEventListener('click', e => { const b = e.target.closest('[data-choose]'); if (b) { close(); run(b.dataset.choose); } }) });
  }

  function debtForm(id, { kind } = {}) {
    const app = WR.app, state = app.state, debt = id ? D.find(state, id) : null, today = app.today(), dec = WR.cur().dec;
    if (id && !debt) return;
    const v = debt || { kind: kind || 'personal', person: '', principal: 0, priorPaid: 0, borrowedOn: today, dueDate: null, minPayment: 0, priority: 'medium', flexibility: 'normal', agreement: 'none', payDay: null, reason: '', notes: '', origin: 'historical' };
    const people = [...new Set(D.list(state).map(d => d.person.trim()))].slice(0, 8);
    const locked = !!debt?.receiptTxId;
    const body = hybrid(`
      ${debt ? '' : `<fieldset class="seg" role="radiogroup"><legend class="sr-only">نوع الدين</legend>${Object.entries(D.KINDS).map(([k, l]) => `<label><input type="radio" name="kind" value="${k}" ${v.kind === k ? 'checked' : ''}><span>${WR.icon(k === 'personal' ? 'user' : 'receipt')}${l}</span></label>`).join('')}</fieldset>`}
      ${WR.field({ label: 'اسم الشخص أو الجهة', name: 'person', value: v.person, attrs: 'required maxlength="40" autocomplete="off" placeholder="مثلاً: أبو علي"' })}
      ${people.length && !debt ? `<div class="debt-people" role="group" aria-label="أشخاص سابقين">${people.map(p => `<button type="button" data-person-fill="${WR.safe(p)}">${WR.safe(p)}</button>`).join('')}</div>` : ''}
      ${locked ? `<p class="muted">مبلغ الدين ${WR.money(v.principal)} مرتبط بحركة الاستلام.</p>` : amountPad({ label: 'مبلغ الدين الأصلي', value: v.principal })}
      ${debt ? '' : optionChips('origin', 'هل استلمت المبلغ الآن؟', D.ORIGINS, 'historical')}
      <div data-receive-account hidden>${accountChips(state, 'استلمته في')}</div>
      <details class="entry-extra debt-details" ${debt ? 'open' : ''}><summary><span>تفاصيل الاتفاق <small>(اختياري)</small></span></summary>
        <div class="entry-extra-body">
          <label class="field"><span>تاريخ الاستدانة</span><input type="date" name="borrowedOn" value="${WR.safe(v.borrowedOn)}" max="${today}" ${locked ? 'disabled' : ''}></label>
          ${WR.field({ label: 'سبب الدين', name: 'reason', value: v.reason, attrs: 'maxlength="140" placeholder="مثلاً: تصليح السيارة"' })}
          <div data-prior ${v.origin === 'received' ? 'hidden' : ''}>${WR.amountField({ label: 'مسدد منه سابقاً (ما ينخصم من رصيدك)', name: 'priorPaid', value: v.priorPaid ? F.amountInputValue(v.priorPaid, dec) : '', attrs: '' })}</div>
          ${optionChips('agreement', 'نوع الاتفاق', D.AGREEMENTS, v.agreement)}
          <label class="field"><span>تاريخ السداد المتفق عليه (إن وجد)</span><input type="date" name="dueDate" value="${WR.safe(v.dueDate || '')}" min="${WR.safe(v.borrowedOn)}"></label>
          <div class="debt-two">${WR.amountField({ label: 'القسط أو الحد الأدنى الشهري', name: 'minPayment', value: v.minPayment ? F.amountInputValue(v.minPayment, dec) : '', attrs: '' })}
            <label class="field"><span>يوم القسط بالشهر</span><input type="number" name="payDay" inputmode="numeric" min="1" max="31" value="${v.payDay || ''}" placeholder="مثلاً 25"></label></div>
          ${optionChips('priority', 'الأولوية', D.PRIORITIES, v.priority)}
          ${optionChips('flexibility', 'مرونة السداد', D.FLEXIBILITY, v.flexibility)}
          <label class="field"><span>ملاحظات الاتفاق</span><textarea name="notes" maxlength="400" rows="2" placeholder="مثلاً: اتفقنا أسدد على دفعات من الراتب">${WR.safe(v.notes)}</textarea></label>
          ${debt ? '' : `<div class="debt-two">${WR.amountField({ label: 'وعد بالسداد: المبلغ', name: 'promiseAmount', attrs: '' })}<label class="field"><span>تاريخ الوعد</span><input type="date" name="promiseDate" min="${today}"></label></div>`}
        </div></details>`);
    WR.sheet({
      title: debt ? `تعديل دين ${debt.person}` : 'دين جديد', subtitle: debt ? 'التعديل ما يغيّر أي رصيد أو دفعة مسجلة.' : 'المبلغ واسم صاحبه يكفون، والباقي اختياري.',
      body, submitLabel: debt ? 'حفظ التعديل' : 'حفظ الدين',
      secondary: debt ? { label: 'حذف الدين', danger: true, run: close => removeDebt(debt.id, close) } : null,
      onOpen: form => {
        wirePad(form);
        const receive = form.querySelector('[data-receive-account]'), prior = form.querySelector('[data-prior]');
        form.addEventListener('change', e => {
          if (e.target.name === 'origin') { receive.hidden = e.target.value !== 'received' || L.unifiedWallet(app.state); prior.hidden = e.target.value === 'received'; }
        });
        form.addEventListener('click', e => { const b = e.target.closest('[data-person-fill]'); if (b) form.querySelector('[name=person]').value = b.dataset.personFill; });
      },
      onSubmit: (data, form, close) => {
        const current = app.state;
        const payDay = data.payDay ? Number(data.payDay) : null;
        if (payDay !== null && (!Number.isInteger(payDay) || payDay < 1 || payDay > 31)) throw new Error('يوم القسط بين 1 و31.');
        const input = { person: data.person || '', reason: data.reason || '', notes: data.notes || '', agreement: data.agreement || 'none', priority: data.priority || 'medium',
          flexibility: data.flexibility || 'normal', dueDate: data.dueDate || null, minPayment: parseOptional(data.minPayment), payDay,
          priorPaid: parseOptional(data.priorPaid) };
        if (!locked) { input.principal = WR.parseAmount(data.amount || ''); input.borrowedOn = data.borrowedOn || today; }
        if (debt) {
          if (debt.origin === 'received') delete input.priorPaid;
          app.commit(D.updateDebt(current, debt.id, input, { today }), `تم حفظ دين ${input.person.trim()}`);
        } else {
          input.kind = data.kind || 'personal';
          input.origin = data.origin || 'historical';
          input.accountId = data.accountId;
          const promiseAmount = parseOptional(data.promiseAmount);
          if (promiseAmount || data.promiseDate) {
            if (!promiseAmount || !data.promiseDate) throw new Error('للوعد اكتب المبلغ والتاريخ معاً.');
            input.promise = { amount: promiseAmount, date: data.promiseDate };
          }
          const { state: next } = D.addDebt(current, input, { today });
          app.debtTab = input.kind === 'personal' ? 'people' : 'installments';
          app.commit(next, input.origin === 'received' ? `أُضيف الدين وسُجّل استلام ${WR.moneyText(input.principal)}` : 'أُضيف الدين بدون تغيير رصيدك');
        }
        close();
      }
    });
  }

  async function removeDebt(id, close) {
    const app = WR.app, debt = D.find(app.state, id);
    const count = debt.payments.length, paid = debt.payments.reduce((n, p) => n + p.amount, 0);
    const payText = count ? `تنحذف ${WR.count(count, WR.NOUN.payment)} بمجموع ${WR.moneyText(paid)} مع حركاتها، ويرجع المبلغ لرصيدك. ` : '';
    const keepText = debt.receiptTxId ? 'حركة استلام مبلغ القرض تبقى في حركاتك.' : 'تنحذف الوعود أيضاً.';
    const ok = await WR.confirm({ title: `حذف دين ${debt.person}؟`, text: payText + keepText + (count ? ' إذا سددت فعلاً، خلّه مسجلاً بدل الحذف.' : ' رصيدك ما يتغير.'), confirmLabel: count ? 'حذف الدين ودفعاته' : 'حذف', danger: true });
    if (!ok) return;
    try { app.commit(D.removeDebt(app.state, id, { withPayments: true }), count ? 'تم حذف الدين ودفعاته. رجع ' + WR.moneyText(paid) + ' لرصيدك' : 'تم حذف الدين'); close?.(); }
    catch (e) { WR.toast(e.message, { tone: 'error' }); }
  }

  /** Where the money goes, with each side's balance now and after, updated while typing. */
  const flowBox = () => `<div class="debt-flow" data-flow aria-live="polite">
      <div data-side="from"><small>من</small><b data-name></b><span><bdi data-now></bdi> ← <bdi data-after></bdi></span></div>
      <span class="debt-flow-arrow" aria-hidden="true">${WR.icon('next')}</span>
      <div data-side="to"><small>إلى</small><b data-name></b><span><bdi data-now></bdi> ← <bdi data-after></bdi></span></div></div>`;
  /** sides(accountId) → { from:{name, now}, to:{name, now} }; the amount moves from one to the other. */
  function wireFlow(form, sides) {
    const box = form.querySelector('[data-flow]');
    const sync = () => {
      let amount = 0;
      try { amount = WR.parseAmount(form.querySelector('input[name=amount]').value || '0', { allowZero: true }); } catch { /* shown on submit */ }
      const { from, to } = sides(form.querySelector('input[name=accountId]:checked')?.value);
      for (const [key, side, sign] of [['from', from, -1], ['to', to, 1]]) {
        const el = box.querySelector(`[data-side="${key}"]`), after = side.now + sign * amount;
        el.querySelector('[data-name]').textContent = side.name;
        el.querySelector('[data-now]').textContent = WR.moneyText(side.now);
        el.querySelector('[data-after]').textContent = WR.moneyText(after);
        el.dataset.negative = String(after < 0);
      }
    };
    form.addEventListener('input', sync);
    form.addEventListener('change', sync);
    form.addEventListener('click', e => { if (e.target.closest('[data-fill],[data-entry-key]')) sync(); });
    sync();
  }
  /** The spendable side: «المتاح للصرف» in the unified wallet, otherwise the chosen account. */
  function spendable(state, accountId) {
    if (L.unifiedWallet(state)) return { name: 'المتاح للصرف', now: L.walletTotals(state).available };
    const a = state.accounts.find(x => x.id === accountId) || state.accounts.find(x => !x.archived && x.reserveTarget === undefined);
    return { name: a.name, now: L.balances(state).accounts[a.id] };
  }

  function isolateSheet(id, { suggest = 0 } = {}) {
    const app = WR.app, state = app.state, today = app.today(), s = D.summary(state, D.find(state, id), { today });
    if (s.remaining <= 0) return;
    const available = L.unifiedWallet(state) ? L.walletTotals(state).available : null;
    const next = s.next, plan = D.savingPlan(state, next, { today });
    WR.sheet({
      title: `اعزل لدين ${s.person}`, subtitle: `باقي توفيره ${WR.moneyText(s.toSave)}${available !== null ? ' · المتاح للصرف ' + WR.moneyText(available) : ''}`,
      body: hybrid(flowBox() + amountPad({ fills: [
        suggest > 0 ? { label: 'مقترح هالشهر', value: Math.min(suggest, s.toSave) } : null,
        next && next.need ? { label: COMMITMENT[next.type], value: Math.min(next.need, s.toSave) } : null,
        plan.kind === 'plan' ? { label: 'توفير اليوم', value: Math.min(plan.daily, s.toSave) } : null,
        { label: 'كل الباقي', value: available === null ? s.toSave : Math.min(s.toSave, Math.max(0, available)) }
      ].filter(Boolean) }) + accountChips(state, 'من حساب') + '<p class="muted small-note">العزل ما يعتبر مصروف وما ينقص الدين؛ يحجز المبلغ من المتاح للصرف فقط، ومجموع فلوسك يبقى نفسه.</p>'),
      submitLabel: 'اعزل المبلغ',
      onOpen: form => { wirePad(form); wireFlow(form, accountId => ({ from: spendable(state, accountId), to: { name: `معزول لسداد ${s.person}`, now: s.reserve } })); },
      onSubmit: (data, form, close) => {
        const amount = WR.parseAmount(data.amount || '');
        app.commit(D.isolate(app.state, id, amount, { accountId: data.accountId, today }), `تم عزل ${WR.moneyText(amount)} لدين ${s.person}`);
        close();
      }
    });
  }

  function releaseSheet(id) {
    const app = WR.app, state = app.state, today = app.today(), s = D.summary(state, D.find(state, id), { today });
    if (!s.reserve) return;
    WR.sheet({
      title: `رجّع من المعزول لـ ${s.person}`, subtitle: `المعزول الآن ${WR.moneyText(s.reserve)}`,
      body: hybrid(flowBox() + amountPad({ fills: [s.surplus ? { label: 'الزايد عن الدين', value: s.surplus } : null, { label: 'كل المعزول', value: s.reserve }].filter(Boolean) }) + accountChips(state, 'إلى حساب')),
      submitLabel: 'رجّع للمتاح',
      onOpen: form => { wirePad(form); wireFlow(form, accountId => ({ from: { name: `معزول لسداد ${s.person}`, now: s.reserve }, to: spendable(state, accountId) })); },
      onSubmit: (data, form, close) => {
        const amount = WR.parseAmount(data.amount || '');
        app.commit(D.release(app.state, id, amount, { accountId: data.accountId, today }), `رجع ${WR.moneyText(amount)} للمتاح للصرف`);
        close();
      }
    });
  }

  function paySheet(id) {
    const app = WR.app, state = app.state, today = app.today(), debt = D.find(state, id), s = D.summary(state, debt, { today });
    if (s.remaining <= 0) return;
    const paymentId = L.uid(); // fixed when the form opens: a resubmission cannot record it twice
    const available = L.unifiedWallet(state) ? L.walletTotals(state).available : null;
    const next = s.next;
    const body = hybrid(`
      ${amountPad({ label: 'مبلغ الدفعة', value: next ? next.amount : 0, fills: [next ? { label: COMMITMENT[next.type], value: next.amount } : null, s.reserve ? { label: 'كل المعزول', value: Math.min(s.reserve, s.remaining) } : null, { label: 'كامل المتبقي', value: s.remaining }].filter(Boolean) })}
      ${s.reserve ? `<fieldset class="seg debt-source" role="radiogroup"><legend class="sr-only">مصدر الدفعة</legend>
        <label><input type="radio" name="source" value="auto" checked><span>المعزول أولاً</span></label>
        <label><input type="radio" name="source" value="available"><span>من المتاح فقط</span></label></fieldset>` : ''}
      <p class="debt-split" data-split aria-live="polite"></p>
      <div data-pay-account>${accountChips(state, 'دفعت من')}</div>
      <fieldset class="chips chips-row entry-date-picker"><legend>تاريخ الدفعة</legend>
        <label class="chip"><input type="radio" name="when" value="today" checked><span><b>اليوم</b></span></label>
        <label class="chip"><input type="radio" name="when" value="yesterday"><span><b>أمس</b></span></label>
        <label class="chip"><input type="radio" name="when" value="other"><span>${WR.icon('calendar')}<b>تاريخ آخر</b></span></label>
        <input type="date" name="date" value="${today}" max="${today}" min="${WR.safe(debt.borrowedOn)}" aria-label="التاريخ" hidden></fieldset>
      ${WR.field({ label: 'ملاحظة (اختيارية)', name: 'note', attrs: 'maxlength="100" placeholder="مثلاً: دفعة من الراتب"' })}`);
    WR.sheet({
      title: `سدّد لـ ${s.person}`, subtitle: `المتبقي ${WR.moneyText(s.remaining)}${s.reserve ? ' · المعزول ' + WR.moneyText(s.reserve) : ''}${available !== null ? ' · المتاح ' + WR.moneyText(available) : ''}`,
      body, submitLabel: 'سجّل الدفعة',
      onOpen: form => {
        const split = form.querySelector('[data-split]'), date = form.querySelector('input[name=date]'), save = form.querySelector('button[type=submit]');
        const sync = () => {
          let amount = 0;
          try { amount = WR.parseAmount(form.querySelector('input[name=amount]').value || '0', { allowZero: true }); } catch { /* shown on submit */ }
          const source = form.querySelector('input[name=source]:checked')?.value || 'available';
          const fromReserve = source === 'auto' ? Math.min(s.reserve, amount) : 0;
          split.textContent = amount ? (fromReserve ? `${WR.moneyText(fromReserve)} من المعزول` + (amount - fromReserve ? ` + ${WR.moneyText(amount - fromReserve)} من المتاح` : '') : `${WR.moneyText(amount)} من المتاح للصرف`) : source === 'auto' ? 'تنخصم من المعزول أولاً' : 'تنخصم من المتاح للصرف';
          split.dataset.idle = String(!amount);
          form.querySelector('[data-pay-account]').hidden = amount > 0 && amount === fromReserve;
          save.textContent = 'سجّل الدفعة' + (amount ? ' · ' + WR.moneyText(amount) : '');
        };
        wirePad(form, sync);
        form.addEventListener('change', e => { if (e.target.name === 'when') date.hidden = e.target.value !== 'other'; sync(); });
        sync();
      },
      onSubmit: (data, form, close) => {
        const amount = WR.parseAmount(data.amount || '');
        const fromReserve = data.source === 'auto' ? Math.min(D.summary(app.state, D.find(app.state, id), { today }).reserve, amount) : 0;
        const date = data.when === 'yesterday' ? F.addDays(today, -1) : data.when === 'other' ? data.date : today;
        if (!F.isDate(date)) throw new Error('اختر تاريخاً صحيحاً.');
        const next = D.pay(app.state, id, { id: paymentId, amount, fromReserve, date, accountId: data.accountId, note: data.note || '' }, { today });
        const done = D.summary(next, D.find(next, id), { today }).remaining === 0;
        app.commit(next, done ? `مبروك! تسدد دين ${s.person} بالكامل` : `تم تسجيل دفعة ${WR.moneyText(amount)} لـ ${s.person}`);
        close();
      }
    });
  }

  function promiseSheet(id) {
    const app = WR.app, today = app.today(), s = D.summary(app.state, D.find(app.state, id), { today });
    WR.sheet({ title: `وعد سداد لـ ${s.person}`, subtitle: 'مثلاً: «راح أسدد لك 150,000 يوم 15».',
      body: hybrid(amountPad({ label: 'مبلغ الوعد', fills: [{ label: 'كامل المتبقي', value: s.remaining }] }) + `<label class="field"><span>تاريخ الوعد</span><input type="date" name="date" min="${today}" required></label>` +
        WR.field({ label: 'ملاحظة (اختيارية)', name: 'note', attrs: 'maxlength="140"' })),
      submitLabel: 'حفظ الوعد', onOpen: form => wirePad(form),
      onSubmit: (data, form, close) => {
        const amount = WR.parseAmount(data.amount || '');
        if (!data.date) throw new Error('اختر تاريخ الوعد.');
        app.commit(D.addPromise(app.state, id, { amount, date: data.date, note: data.note || '' }, { today }), 'تم حفظ الوعد');
        close();
      } });
  }

  function details(id) {
    const app = WR.app, state = app.state, today = app.today(), debt = D.find(state, id);
    if (!debt) return;
    const s = D.summary(state, debt, { today });
    const commitments = s.commitments.map(c => {
      const plan = D.savingPlan(state, c, { today });
      const save = plan.kind === 'plan' ? `يومياً ${WR.money(plan.daily)} · أسبوعياً ${WR.money(plan.weekly)}${plan.perPayday ? ` · من كل راتب ${WR.money(plan.perPayday)} (${WR.count(plan.paydays, WR.NOUN.payday)})` : ' · ما في راتب قبل الموعد'}`
        : plan.kind === 'ready' ? 'المبلغ معزول وجاهز' : 'مطلوب الآن';
      return `<li data-tone="${c.overdue ? 'over' : c.need ? '' : 'ok'}"><div><b>${COMMITMENT[c.type]} · ${WR.safe(dateText(c.date))}</b> <span class="muted">${WR.safe(whenText(c.days))}</span></div>
        <div class="debt-commit-nums"><span>المطلوب ${WR.money(c.amount)}</span><span>معزول ${WR.money(c.isolated)}</span><span>باقي ${WR.money(c.need)}</span></div><small>${save}</small>
        ${c.type === 'promise' ? `<button type="button" class="link" data-remove-promise="${WR.safe(c.id)}">حذف الوعد</button>` : ''}</li>`;
    }).join('');
    const doneDate = (() => {
      if (s.remaining <= 0) return null;
      const row = P.freeDate(state, { today })?.rows.find(r => r.id === id);
      return row ? monthText(row.endKey) : null;
    })();
    const payments = [...debt.payments].sort((a, b) => b.date.localeCompare(a.date));
    const body = `<div class="debt-detail">
      <div class="debt-card-amount"><span>المتبقي</span><strong>${WR.money(s.remaining)}</strong></div>
      ${bar(s.progress)}
      <dl class="debt-mini" style="--len:${WR.fitLen(s.principal, s.paid, s.reserve)}"><div><dt>الأصلي</dt><dd>${WR.money(s.principal)}</dd></div><div><dt>المسدد</dt><dd>${WR.money(s.paid)}</dd></div><div><dt>المعزول</dt><dd>${WR.money(s.reserve)}</dd></div></dl>
      <dl class="debt-ledger-lines">
        <div><dt>باقي توفيره</dt><dd>${WR.money(s.toSave)}</dd></div>
        <div><dt>الحالة</dt><dd>${statusPill(s.status)}</dd></div>
        <div><dt>نوع الاتفاق</dt><dd>${WR.safe(D.AGREEMENTS[debt.agreement])}</dd></div>
        <div><dt>الأولوية · المرونة</dt><dd>${WR.safe(D.PRIORITIES[debt.priority])} · ${WR.safe(D.FLEXIBILITY[debt.flexibility])}</dd></div>
        <div><dt>تاريخ الاستدانة</dt><dd>${WR.safe(dateText(debt.borrowedOn))}</dd></div>
        ${debt.minPayment ? `<div><dt>الدفعة الشهرية</dt><dd>${WR.money(debt.minPayment)}${debt.payDay ? ' · يوم ' + n(debt.payDay) : ''}</dd></div>` : ''}
        ${debt.minPayment && s.remaining > 0 ? `<div><dt>باقي عليه</dt><dd>${WR.count(Math.ceil(s.remaining / debt.minPayment), WR.NOUN.payment)}</dd></div>` : ''}
        <div><dt>الانتهاء المتوقع</dt><dd>${s.remaining <= 0 ? 'اكتمل ' + WR.safe(dateText(debt.paidOffAt)) : doneDate ? WR.safe(doneDate) : 'حسب توفر المبلغ الشهري'}</dd></div>
        ${debt.origin === 'received' ? `<div><dt>الاستلام</dt><dd>${debt.receiptTxId ? 'سُجّل كدخل يوم ' + WR.safe(dateText(debt.borrowedOn)) : '—'}</dd></div>` : ''}
      </dl>
      ${debt.reason ? `<p><b>السبب:</b> ${WR.safe(debt.reason)}</p>` : ''}${debt.notes ? `<p class="debt-notes">${WR.safe(debt.notes)}</p>` : ''}
      ${commitments ? `<h3 class="debt-sub">الالتزامات القادمة</h3><ul class="debt-commitments">${commitments}</ul>` : s.remaining > 0 ? '<p class="muted">ما في موعد أو وعد محدد لهذا الدين.</p>' : ''}
      <h3 class="debt-sub">سجل الدفعات</h3>
      ${payments.length || debt.priorPaid ? `<div class="tx-list">${payments.map(p => `<button type="button" class="tx" data-detail-payment="${WR.safe(p.id)}"><span class="tx-text"><b>${WR.safe(dateText(p.date))}</b><small>${p.fromReserve ? WR.safe(WR.moneyText(p.fromReserve)) + ' من المعزول' : 'من المتاح'}${p.note ? ' · ' + WR.safe(p.note) : ''}</small></span><span class="tx-amount">${WR.money(p.amount)}</span></button>`).join('')}
        ${debt.priorPaid ? `<div class="tx debt-prior"><span class="tx-text"><b>قبل ديوني</b><small>ما ينخصم من رصيدك</small></span><span class="tx-amount">${WR.money(debt.priorPaid)}</span></div>` : ''}</div>` : '<p class="muted">ما في دفعات بعد.</p>'}
      <div class="btn-row debt-detail-actions">
        ${s.remaining > 0 ? `<button type="button" class="btn small primary" data-go="debt-pay">${WR.icon('check')}سدّد</button><button type="button" class="btn small ghost" data-go="debt-isolate">${WR.icon('shield')}اعزل</button><button type="button" class="btn small ghost" data-go="debt-promise">${WR.icon('calendar')}وعد</button>` : ''}
        ${s.reserve ? `<button type="button" class="btn small ghost" data-go="debt-release">${WR.icon('transfer')}رجّع المعزول</button>` : ''}
        <button type="button" class="btn small ghost" data-go="debt-edit">${WR.icon('edit')}تعديل</button></div>
    </div>`;
    WR.sheet({ title: `${debt.person}${debt.reason ? ' · ' + debt.reason : ''}`, subtitle: D.KINDS[debt.kind], body, wide: true,
      onOpen: (form, { close }) => form.addEventListener('click', async e => {
        const go = e.target.closest('[data-go]');
        if (go) { close(); WR.actions[go.dataset.go]({ id }); return; }
        const pay = e.target.closest('[data-detail-payment]');
        if (pay) { close(); paymentSheet(id, pay.dataset.detailPayment); return; }
        const promise = e.target.closest('[data-remove-promise]');
        if (promise) {
          close();
          if (await WR.confirm({ title: 'حذف الوعد؟', text: 'يُحذف الوعد فقط، والدفعات والأرصدة تبقى كما هي.', confirmLabel: 'حذف', danger: true })) {
            try { app.commit(D.removePromise(app.state, id, promise.dataset.removePromise), 'تم حذف الوعد'); } catch (ex) { WR.toast(ex.message, { tone: 'error' }); }
          }
        }
      }) });
  }

  function paymentSheet(id, paymentId) {
    const app = WR.app, debt = D.find(app.state, id), p = debt?.payments.find(x => x.id === paymentId);
    if (!p) return;
    WR.sheet({ title: `دفعة لـ ${debt.person}`, subtitle: dateText(p.date),
      body: `<dl class="debt-ledger-lines"><div><dt>المبلغ</dt><dd>${WR.money(p.amount)}</dd></div><div><dt>من المعزول</dt><dd>${WR.money(p.fromReserve)}</dd></div><div><dt>من المتاح</dt><dd>${WR.money(p.amount - p.fromReserve)}</dd></div>${p.note ? `<div><dt>ملاحظة</dt><dd>${WR.safe(p.note)}</dd></div>` : ''}</dl>
        <p class="muted small-note">سُجّلت بالحركات كمصروف بفئة «${WR.safe(D.CATEGORY.name)}». لتصحيح خطأ احذف الدفعة: تنحذف حركاتها معها ويرجع المبلغ لمصدره.</p>`,
      secondary: { label: 'حذف الدفعة', danger: true, run: async close => {
        close();
        if (!await WR.confirm({ title: 'حذف الدفعة؟', text: `تنحذف الدفعة (${WR.moneyText(p.amount)}) وحركاتها، ويرجع المبلغ لمصدره ويزيد المتبقي من الدين.`, confirmLabel: 'حذف الدفعة', danger: true })) return;
        try { app.commit(D.removePayment(app.state, id, paymentId), 'تم حذف الدفعة'); } catch (ex) { WR.toast(ex.message, { tone: 'error' }); }
      } } });
  }

  function capacitySheet() {
    const app = WR.app, prefs = D.settings(app.state), cap = D.capacity(app.state, { today: app.today() }), dec = WR.cur().dec;
    const val = v => v ? F.amountInputValue(v, dec) : '';
    WR.sheet({ title: 'قدرتك على السداد', subtitle: 'اترك الحقل فارغاً حتى نحسبه من سجلك. ما تتحرك أي أموال.',
      body: `<div class="entry debt-capacity-form">
        ${WR.amountField({ label: `الدخل المتوقع شهرياً (التقدير ${WR.moneyText(cap.income)})`, name: 'income', value: prefs.income === null ? '' : val(prefs.income), attrs: '' })}
        ${WR.amountField({ label: `المصروف الأساسي شهرياً (التقدير ${WR.moneyText(cap.essentials)})`, name: 'essentials', value: prefs.essentials === null ? '' : val(prefs.essentials), attrs: '' })}
        ${WR.amountField({ label: 'التزامات ثابتة أخرى', name: 'fixed', value: val(prefs.fixed), attrs: '' })}
        ${WR.amountField({ label: 'احتياطي الطوارئ شهرياً', name: 'emergency', value: val(prefs.emergency), attrs: '' })}
        ${WR.amountField({ label: 'المبلغ الشهري للسداد (فارغ = القدرة كلها)', name: 'monthlyBudget', value: prefs.monthlyBudget === null ? '' : val(prefs.monthlyBudget), attrs: '' })}
        <label class="field"><span>يوم الراتب</span><input type="number" name="payday" inputmode="numeric" min="1" max="31" value="${prefs.payday || ''}" placeholder="${D.payday(app.state) || 'مثلاً 1'}"></label></div>`,
      submitLabel: 'حفظ',
      onSubmit: (data, form, close) => {
        const opt = v => (v || '').trim() ? WR.parseAmount(v, { allowZero: true }) : null;
        const payday = data.payday ? Number(data.payday) : null;
        if (payday !== null && (!Number.isInteger(payday) || payday < 1 || payday > 31)) throw new Error('يوم الراتب بين 1 و31.');
        app.commit(D.saveSettings(app.state, { income: opt(data.income), essentials: opt(data.essentials), fixed: opt(data.fixed) || 0, emergency: opt(data.emergency) || 0, monthlyBudget: opt(data.monthlyBudget), payday }), 'تم حفظ إعدادات القدرة. ما تحركت أي أموال.');
        sim = null; close();
      } });
  }

  async function approve() {
    const app = WR.app, s = simState(app), result = P.plan(app.state, simOptions(app, s));
    const text = `${D.STRATEGIES[s.strategy]} بمبلغ ${WR.moneyText(s.monthlyBudget)} شهرياً` + (result.monthsToFree ? `، وتتخلص من ديونك خلال ${monthsWord(result.monthsToFree)} تقريباً.` : '.') + ' الاعتماد يحفظ الخطة فقط، وما يعزل أو يسدد أي مبلغ.';
    if (!await WR.confirm({ title: 'اعتماد الخطة؟', text, confirmLabel: 'اعتمد' })) return;
    try {
      app.commit(D.saveSettings(app.state, { strategy: s.strategy, monthlyBudget: s.monthlyBudget, order: s.order, custom: Object.fromEntries(Object.entries(s.custom).filter(([id, v]) => D.find(app.state, id) && v > 0)), payday: s.payday, approved: P.snapshot(result, app.today()) }), 'اعتُمدت الخطة. ما تحركت أي أموال.');
    } catch (e) { WR.toast(e.message, { tone: 'error' }); }
  }

  // ------------------------------------------------------------------ home card and integration
  function monthLine(app) {
    const g = P.perDebt(app.state, { today: app.today() });
    if (!g.total) return '';
    const pct = Math.min(100, Math.round(g.done / g.total * 100));
    return `<div class="debt-month-goal"><div><small>هالشهر وفّر للديون</small><b>${WR.money(g.total)}</b></div>
      ${bar(pct, 'debt', 'ما أنجزته من توفير هالشهر')}
      <small class="muted">${g.left ? `أنجزت ${WR.safe(WR.moneyText(g.done))} · باقي ${WR.safe(WR.moneyText(g.left))}` : 'أنجزت مبلغ هالشهر كامل'}</small>
      <ul class="debt-month-people">${g.rows.filter(r => r.left).slice(0, 4).map(r => `<li><span>${WR.safe(r.person)}</span><b>${WR.money(r.left)}</b></li>`).join('')}</ul></div>`;
  }
  WR.debtsHomeCard = app => {
    if (!window.WRDebts || !D.list(app.state).length) return '';
    const t = D.totals(app.state, { today: app.today() });
    if (!t.open.length) return '';
    const next = t.open.flatMap(s => s.commitments.map(c => ({ c, s }))).sort((a, b) => a.c.date.localeCompare(b.c.date))[0];
    return `<section class="card debt-home"><header class="card-head"><h2>ديوني</h2><a href="#debts" class="link">التفاصيل${WR.icon('next')}</a></header>
      <div class="debt-card-amount"><span>المتبقي</span><strong>${WR.money(t.remaining)}</strong></div>${bar(t.progress)}
      ${monthLine(app)}
      ${next ? `<p class="muted">${COMMITMENT[next.c.type]} ${WR.safe(next.s.person)} · ${WR.safe(dateText(next.c.date))} (${WR.safe(whenText(next.c.days))})${next.c.need ? ' · باقي توفيره ' + WR.safe(WR.moneyText(next.c.need)) : ' · جاهز'}</p>` : ''}</section>`;
  };
  const openDebts = () => { if (location.hash !== '#debts') WR.app.go('debts'); };

  WR.views = WR.views || {};
  WR.views.debts = { render, bind };
  const editTx = WR.actions?.['edit-tx'];
  WR.actions = Object.assign(WR.actions || {}, {
    'debt-new': d => debtForm(null, { kind: d.kind }),
    'debt-edit': d => withDebt(d, id => debtForm(id)),
    'debt-details': d => withDebt(d, details, { includePaid: true }),
    'debt-isolate': d => withDebt(d, id => isolateSheet(id, { suggest: Number(d.suggest) || 0 })),
    'debt-release': d => withDebt(d, releaseSheet),
    'debt-pay': d => withDebt(d, paySheet),
    'debt-promise': d => withDebt(d, promiseSheet),
    'debt-payment': d => paymentSheet(d.id, d.payment),
    'debt-capacity': capacitySheet,
    'debt-approve': approve,
    'debt-sim-reset': () => { sim = null; rerenderPanel(WR.app); },
    'debt-tab': d => { WR.app.debtTab = d.tab; WR.render(); document.querySelector(`[data-action="debt-tab"][data-tab="${d.tab}"]`)?.focus({ preventScroll: true }); },
    'go-debts': openDebts,
    // A repayment or a received loan is edited from «ديوني», where its links stay consistent.
    'edit-tx': d => {
      const tx = WR.app.state.transactions.find(t => t.id === d.id);
      if (tx && tx.debtId !== undefined && D.find(WR.app.state, tx.debtId)) {
        if (tx.debtPaymentId) paymentSheet(tx.debtId, tx.debtPaymentId); else details(tx.debtId);
        return;
      }
      editTx?.(d);
    }
  });
})(window.WR = window.WR || {});
