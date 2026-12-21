/* دبّرها — «محاسبك»: the built-in accountant's wording and screens.
 * WRAdvisor (src/core/advisor.js) finds the numbers; this file only says them in plain Iraqi
 * dialect: a short card on the home page and a sheet with ready questions.
 * Everything is computed on the device; nothing is sent anywhere.
 */
(function (WR) {
  'use strict';
  const A = () => window.WRAdvisor, F = window.WRFormat;
  const m = v => `<span class="nowrap">${WR.safe(WR.moneyText(v))}</span>`;
  const day = (date, app) => WR.safe(F.dateLabel(date, { digits: app.state.settings.digits, relativeTo: app.today() }));
  const n = v => WR.safe(F.formatAmount(v, 0, WR.app.state.settings.digits));
  const months = k => k === 1 ? 'شهر' : WR.count(k, WR.NOUN.month);
  const ICON = { over: 'alert', warn: 'clock', ok: 'check', info: 'trend' };

  /** One finding as {tone, icon, title, text (HTML), action?}. */
  function say(i, app) {
    switch (i.code) {
      case 'over': return { title: 'تجاوزت الميزانية', text: `صرفت ${m(i.spent)} من ميزانية ${m(i.budget)}، يعني زايد ${m(i.overBy)}. خفّف المصاريف غير الضرورية لحد بداية الشهر الجاي.` };
      case 'fast': {
        // Bills paid once are not part of the daily rate; the ones still to come are named, so the numbers add up.
        const bills = i.pending >= 5000 ? ` محسوب وياها ${m(i.pending)} لمصاريف بعدها ما مسجّلة هالشهر.` : '';
        return { title: 'بهالوتيرة تتجاوز الميزانية', text: i.allowed > 0
          ? `مصاريفك اليومية بمعدل ${m(i.rate)} باليوم، وبهالشكل تخلص الميزانية حوالي ${day(i.crossDate, app)}. إذا قللت ${m(i.cut)} باليوم (يعني لا تتجاوز ${m(i.allowed)} يومياً) تبقى ضمن الحدود.${bills}`
          : `باقي من الميزانية ${m(i.budget - i.spent)}، وما تكفي لآخر الشهر: المتوقع تزيد عليها بـ${m(i.overBy)}. اصرف على الضروري بس.${bills}` };
      }
      case 'on-track': return { title: 'صرفك ماشي بالحدود', text: `بهالوتيرة يبقى عندك حوالي ${m(i.spare)} من الميزانية آخر الشهر${i.pending >= 5000 ? `، بعد حساب ${m(i.pending)} لمصاريف بعدها ما مسجّلة` : ''}.` };
      case 'duplicate': return { title: 'حركة مكررة؟', text: `سجّلت ${m(i.amount)} على «${WR.safe(i.name)}» مرتين بنفس اليوم (${day(i.date, app)}). إذا وحدة منهن غلط احذفها.`, action: { label: 'شوف الحركات', id: i.categoryId } };
      case 'large': return { title: 'مبلغ أكبر من المعتاد', text: `${m(i.amount)} على «${WR.safe(i.name)}» (${day(i.date, app)})، والمعتاد حوالي ${m(i.usual)}${i.times <= 10 ? `، يعني ${n(Math.round(i.times))} أضعاف` : ''}. تأكد إنه مسجّل صح.`, action: { label: 'شوف الحركات', id: i.categoryId } };
      case 'rise': return { title: `صرفك على «${WR.safe(i.name)}» زاد ${WR.pct(i.pct)}`, text: `وصل ${m(i.now)} من بداية الشهر، وبنفس الأيام من الشهر الماضي كان ${m(i.before)}.${i.weekendHeavy ? ` و${WR.pct(i.weekendShare)} منه بأيام الجمعة والسبت.` : ''}`, action: { label: 'شوف الحركات', id: i.id } };
      case 'leak': return leakText(i);
      default: return null;
    }
  }
  /** Titles speak about the spending («صرفك»), never the category, whose name can be masculine, feminine or plural. */
  function leakText(i) {
    const ref = i.projected - i.extra, label = ref === i.budget ? 'ميزانيته' : 'المعتاد';
    const text = i.growing ? `إذا بقيت هيج يوصل ${m(i.projected)} آخر الشهر، أكثر من ${label} (${m(ref)}) بـ${m(i.extra)}.`
      : `وصل ${m(i.spent)} لحد هسه، أكثر من ${label} (${m(ref)}) بـ${m(i.extra)}.`;
    return { title: `صرفك على «${WR.safe(i.name)}» عالي`, text, action: { label: 'شوف الحركات', id: i.id } };
  }
  function row(i, app) {
    const t = say(i, app);
    if (!t) return '';
    return `<li class="adv-item" data-tone="${i.tone}"><span class="adv-ic" aria-hidden="true">${WR.icon(ICON[i.tone] || 'spark')}</span>
      <div class="adv-text"><b>${t.title}</b><p>${t.text}</p>
      ${t.action ? `<button type="button" class="btn small ghost" data-action="advisor-show" data-id="${WR.safe(t.action.id)}">${t.action.label}</button>` : ''}</div></li>`;
  }

  /** The same finding as a fold: its title is always there, its text opens on tap. */
  function fold(i, app, open) {
    const t = say(i, app);
    if (!t) return '';
    return `<details class="adv-fold" data-tone="${i.tone}" ${open ? 'open' : ''}><summary><span class="adv-ic" aria-hidden="true">${WR.icon(ICON[i.tone] || 'spark')}</span><b>${t.title}</b></summary>
      <div class="adv-text"><p>${t.text}</p>${t.action ? `<button type="button" class="link ds-link-btn" data-action="advisor-show" data-id="${WR.safe(t.action.id)}">${t.action.label}${WR.icon('next')}</button>` : ''}</div></details>`;
  }

  /** The home card: the two most important findings and the way into the questions. */
  function card(app) {
    if (!A()) return '';
    const list = A().insights(app.state, { today: app.today() }).slice(0, 2);
    return `<section class="ds-section adv-card" aria-labelledby="adv-title">
      <header class="ds-section-head"><h2 id="adv-title">محاسبك</h2>
        <button type="button" class="link ds-link-btn" data-action="advisor" aria-haspopup="dialog">اسأل محاسبك${WR.icon('next')}</button></header>
      ${list.length ? `<div class="adv-list">${list.map((i, k) => fold(i, app, !k)).join('')}</div>`
        : `<p class="ds-quiet">ما عندي ملاحظات هسه. أول ما تسجّل مصاريف أكثر أكلك شلون ماشي صرفك.</p>`}
    </section>`;
  }

  // ---- ready questions ----
  function weekText(app) {
    const w = A().week(app.state, { today: app.today() });
    if (!w.count) return `<p>ما سجّلت مصاريف بآخر ${n(7)} أيام.</p>`;
    const cmp = w.pct === null ? '' : w.delta > 0 ? `، أكثر من الأسبوع اللي قبله بـ${WR.pct(w.pct)}` : w.delta < 0 ? `، أقل من الأسبوع اللي قبله بـ${WR.pct(-w.pct)}` : '، نفس الأسبوع اللي قبله';
    return `<p>بآخر ${n(7)} أيام صرفت ${m(w.total)}${cmp}. أغلبه على «${WR.safe(w.top.name)}» (${m(w.top.amount)}).</p>`;
  }
  function monthText(app) {
    const f = A().forecast(app.state, { today: app.today() });
    const lead = f.status === 'no-budget' ? `<p>صرفت ${m(f.spent)} لحد هسه. حدد ميزانية حتى أكلك إذا ماشي بالحدود.</p>`
      : f.status === 'early' ? `<p>بعده أول الشهر: صرفت ${m(f.spent)} من ${m(f.budget)}. أكلك الوتيرة بعد كم يوم.</p>`
      : `<p><b>${say({ ...f, code: f.status === 'ok' ? 'on-track' : f.status }, app).title}.</b> ${say({ ...f, code: f.status === 'ok' ? 'on-track' : f.status }, app).text}</p>`;
    return lead + weekText(app);
  }
  function leaksText(app) {
    const list = A().leaks(app.state, { today: app.today() });
    if (!list.length) return '<p>ما شايف تسرب واضح هالشهر: كل فئة ماشية قريب من معدلها وميزانيتها.</p>';
    return `<ul class="adv-answer-list">${list.map(i => { const t = leakText(i); return `<li><b>${t.title}</b><p>${t.text}</p></li>`; }).join('')}</ul>`;
  }
  function debtText(app) {
    const r = A().debtFree(app.state, { today: app.today() }), st = app.state.settings;
    if (r.status === 'none') return '<p>ما عليك ديون مفتوحة. حافظ عليها هيج.</p>';
    const title = key => WR.safe(F.periodTitle(key, st.monthStartDay, st.digits));
    const what = `${WR.count(r.count, WR.NOUN.debt)} (${m(r.remaining)})`, each = r.source === 'approved' ? 'شهرياً حسب خطتك المعتمدة' : 'هالشهر حسب خطتك';
    const head = `<p>عليك ${what}. إذا وفّرت ${m(r.monthly)} ${each} تخلص منها كلها <b>ب${title(r.payoffKey)}</b>${r.months > 1 ? `، خلال ${months(r.months)}` : ''}.</p>`;
    const rows = r.count > 1 ? `<ul class="adv-answer-list">${r.rows.map(x => `<li><b>${WR.safe(x.person)}</b><p>${m(x.remaining)}، تخلصه ب${title(x.endKey)}${x.monthly ? ` إذا وفّرت ${m(x.monthly)} هالشهر` : ''}.</p></li>`).join('')}</ul>` : '';
    const fit = r.fits === false ? '<p>بس انتبه: هذا أكثر من الباقي من دخلك بعد المصاريف. شوف «هل يتوافق مع دخلك؟» بصفحة الديون.</p>' : '';
    return head + rows + fit + '<p><a href="#debts" class="link" data-action="advisor-debts">غيّر موعد أي دين من صفحة الديون</a></p>';
  }
  function affordText(app, amount) {
    const r = A().canAfford(app.state, amount, { today: app.today() });
    const needs = [r.budgets ? `مصاريفك لباقي الشهر (${m(r.budgets)})` : '', r.debts ? `توفير الديون (${m(r.debts)})` : ''].filter(Boolean).join(' و') || 'التزامات الشهر';
    if (r.verdict === 'no-cash') return `<p class="adv-verdict" data-tone="over"><b>لا.</b> المتاح للصرف عندك ${m(r.available)} بس، أقل من ${m(amount)}.</p>`;
    if (r.verdict === 'yes') return `<p class="adv-verdict" data-tone="ok"><b>إي تكدر.</b> بعد ما تغطي ${needs} يبقى عندك ${m(r.left)}.</p>`;
    if (r.verdict === 'after-income') return `<p class="adv-verdict" data-tone="warn"><b>الأفضل تنتظر الدخل الجاي.</b> إذا اشتريت هسه ينقصك ${m(r.short)} حتى تغطي ${needs}، بس دخلك المتوقع (${m(r.expected)}) يغطيه.</p>`;
    return `<p class="adv-verdict" data-tone="over"><b>لا، مو هالشهر.</b> ينقصك ${m(r.short)} حتى تغطي ${needs}${r.expected ? ' حتى مع الدخل المتوقع' : ''}. أجّلها أو قلل ميزانية فئة.</p>`;
  }

  const QUESTIONS = [
    ['month', 'شلون ماشي هالشهر؟', 'chart'],
    ['afford', 'أكدر أشتري شي؟', 'cart'],
    ['debts', 'متى أخلص ديوني؟', 'debt'],
    ['leaks', 'وين فلوسي تتسرب؟', 'pie']
  ];
  function open() {
    const app = WR.app, list = A().insights(app.state, { today: app.today() });
    WR.sheet({
      title: 'محاسبك', subtitle: 'يحسب على جهازك، وبياناتك ما تطلع منه.',
      body: `<div class="adv-sheet">
        <div class="adv-questions" role="group" aria-label="اسأل محاسبك">${QUESTIONS.map(([id, label, icon]) => `<button type="button" class="adv-q" data-q="${id}" aria-pressed="false">${WR.icon(icon)}<span>${label}</span></button>`).join('')}</div>
        <div class="adv-afford" hidden>${WR.amountField({ label: 'سعر الشي اللي تريد تشتريه', name: 'advAmount', attrs: '' })}
          <button type="button" class="btn primary" data-afford>احسب</button></div>
        <div class="adv-answer" aria-live="polite"></div>
        ${list.length ? `<h3 class="adv-sub">ملاحظاتي هالشهر</h3><ul class="adv-list">${list.map(i => row(i, app)).join('')}</ul>` : ''}
      </div>`,
      onOpen(form) {
        const answer = form.querySelector('.adv-answer'), afford = form.querySelector('.adv-afford');
        const show = html => { answer.innerHTML = html; };
        form.querySelectorAll('.adv-q').forEach(b => b.addEventListener('click', () => {
          form.querySelectorAll('.adv-q').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
          const q = b.dataset.q;
          afford.hidden = q !== 'afford';
          if (q === 'afford') { show(''); afford.querySelector('input').focus(); return; }
          show(q === 'month' ? monthText(app) : q === 'debts' ? debtText(app) : leaksText(app));
        }));
        const calc = () => {
          let amount = 0;
          try { amount = WR.parseAmount(afford.querySelector('input').value); } catch (ex) { show(`<p class="adv-verdict" data-tone="over">${WR.safe(ex.message)}</p>`); return; }
          show(affordText(app, amount));
        };
        afford.querySelector('[data-afford]').addEventListener('click', calc);
        afford.querySelector('input').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); calc(); } });
      }
    });
  }

  WR.advisor = { card, open, say };
  WR.actions = Object.assign(WR.actions || {}, {
    advisor: () => open(),
    'advisor-debts': () => { WR.closeSheet(); WR.app.go('debts'); },
    'advisor-show': d => { WR.closeSheet(); WR.app.go('transactions', { filter: { type: 'expense', categoryId: d.id, q: '' } }); }
  });
})(window.WR = window.WR || {});
