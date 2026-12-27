/* وين راحت؟ — ui.js: escaping, money formatting, sheets (dialogs), confirmations, toasts, downloads. */
(function (WR) {
  'use strict';
  const F = window.WRFormat;
  const $ = (sel, root = document) => root.querySelector(sel);

  WR.safe = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  WR.cur = () => F.currency(WR.app.state?.settings.currency || WR.app.pendingCurrency);
  WR.fmt = minor => F.formatAmount(minor, WR.cur().dec, WR.app.state?.settings.digits);
  /** Amount with its unit kept on one line. The sign follows the number in source order so it renders
   *  on the number's left in right-to-left text ("+150,000"); zero never takes one. unit: false is for
   *  the cells of a table whose heading already names the unit. */
  WR.money = (minor, { sign = '', unit = true } = {}) => {
    const mark = minor ? sign || (minor < 0 ? '−' : '') : '';
    return `<span class="money"><span class="num">${WR.fmt(Math.abs(minor))}</span>${mark ? `<span class="sign">${mark}</span>` : ''}${unit ? `&nbsp;<small>${WR.safe(WR.cur().unit)}</small>` : ''}</span>`;
  };
  /** A percentage that looks the same everywhere: beside Arabic words the sign used to jump to the other side of the number. */
  WR.pct = n => {
    const ar = WR.app.state?.settings.digits === 'ar', text = F.formatAmount(Math.round(n), 0, ar ? 'ar' : 'en');
    return ar ? `<bdi dir="rtl">${text}٪</bdi>` : `<bdi dir="ltr">${text}%</bdi>`;
  };
  /** Plain-text amount for sentences: the number and its unit never split over two lines (non-breaking space),
   *  and a minus stays on the number's left (LRI…PDI isolates) as in WR.money. */
  WR.moneyText = minor => `${minor < 0 ? `\u2066${WR.fmt(minor)}\u2069` : WR.fmt(minor)}\u00a0${WR.cur().unit}`;
  /** Characters of the longest of these amounts: «.ds-fit» shrinks a row of figures together instead of clipping one. */
  WR.fitLen = (...amounts) => Math.max(...amounts.map(v => WR.fmt(Math.abs(v)).length + (v < 0 ? 1 : 0)));
  /** A counted noun in correct Arabic: «حركة وحدة», «حركتين», «5 حركات», «16 حركة». forms: [1, 2, 3–10, 11+]. */
  WR.count = (n, forms) => n === 1 ? forms[0] : n === 2 ? forms[1]
    : `${F.formatAmount(n, 0, WR.app.state?.settings.digits)} ${n % 100 >= 3 && n % 100 <= 10 ? forms[2] : forms[3]}`;
  WR.NOUN = {
    tx: ['حركة وحدة', 'حركتين', 'حركات', 'حركة'], category: ['فئة وحدة', 'فئتين', 'فئات', 'فئة'],
    day: ['يوم واحد', 'يومين', 'أيام', 'يوم'], month: ['شهر واحد', 'شهرين', 'أشهر', 'شهر'],
    debt: ['دين واحد', 'دينين', 'ديون', 'دين'], payment: ['دفعة وحدة', 'دفعتين', 'دفعات', 'دفعة'],
    source: ['مصدر دخل واحد', 'مصدرين للدخل', 'مصادر دخل', 'مصدر دخل'],
    payday: ['راتب واحد', 'راتبين', 'رواتب', 'راتب'], note: ['ملاحظة وحدة', 'ملاحظتين', 'ملاحظات', 'ملاحظة']
  };
  WR.parseAmount = (text, opts) => F.parseAmount(text, WR.cur().dec, opts);

  // ---- toast with an optional action (e.g. undo) ----
  // Every notice uses one look and one place: the floating card at the top centre, like a new transaction.
  let toastTimer;
  const TOAST_MARK = {
    ok: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m5 12 4 4L19 6" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" pathLength="1"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3 22 20H2L12 3Z M12 9v4 M12 16v.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };
  /** Splits a notice into a heading and an optional detail line. */
  function toastParts(message) {
    const [summary, ...warningParts] = String(message).split(' · تنبيه: ');
    const warning = warningParts.join(' · تنبيه: ');
    const transaction = summary.match(/^تم تسجيل (مصروف|دخل|تحويل) (.+)$/);
    if (transaction) {
      const kind = transaction[1], detail = transaction[2];
      const expense = kind === 'مصروف' && detail.match(/^(.*?) في «(.*)»$/);
      return { heading: kind === 'مصروف' ? 'تم تسجيل المصروف' : kind === 'دخل' ? 'تم تسجيل الدخل' : 'تم تسجيل التحويل',
        detail: expense ? expense[1] : detail, extra: expense ? expense[2] : '', warning };
    }
    const split = summary.match(/^(.+?[.؛:])\s+(.+)$/);
    return split ? { heading: split[1].replace(/[.؛:]$/, ''), detail: split[2], extra: '', warning }
      : { heading: summary, detail: '', extra: '', warning };
  }
  WR.toast = (message, { action, tone = 'ok' } = {}) => {
    const el = $('#toast');
    clearTimeout(toastTimer);
    el.classList.remove('show', 'motion-alert');
    el.dataset.tone = tone;
    el.dataset.position = 'top-center';
    el.dataset.layout = 'transaction';
    const { heading, detail, extra, warning } = toastParts(message);
    const duration = action || tone === 'error' || tone === 'warn' || detail.length > 40 ? 5000 : 3500;
    let swipe = null;
    const dismiss = () => {
      clearTimeout(toastTimer);
      el.classList.remove('show', 'motion-alert');
      swipe = null;
    };
    const mark = TOAST_MARK[tone === 'error' ? 'warn' : tone] || TOAST_MARK.ok;
    el.innerHTML = '<span class="transaction-toast-icon" aria-hidden="true">' + mark + '</span>'
      + '<span class="transaction-toast-copy"><strong>' + WR.safe(heading) + '</strong>'
      + (detail ? '<span class="transaction-toast-detail"><bdi>' + WR.safe(detail) + '</bdi>'
        + (extra ? '<span aria-hidden="true"> · </span><bdi>' + WR.safe(extra) + '</bdi>' : '') + '</span>' : '')
      + (warning ? '<span class="transaction-toast-warning">تنبيه: ' + WR.safe(warning) + '</span>' : '') + '</span>'
      + (action ? '<button type="button" class="toast-action">' + WR.safe(action.label) + '</button>' : '')
      + '<span class="transaction-toast-progress" aria-hidden="true"></span>';
    el.style.setProperty('--toast-duration', duration + 'ms');
    if (action) el.querySelector('.toast-action').onclick = () => {
      if (!el.classList.contains('show')) return;
      dismiss();
      action.run();
    };
    el.onpointerdown = event => {
      if (event.pointerType === 'mouse' || event.target.closest('button')) return;
      swipe = { y: event.clientY, x: event.clientX, id: event.pointerId };
      try { el.setPointerCapture(event.pointerId); } catch { /* optional */ }
    };
    el.onpointerup = event => {
      if (swipe && swipe.id === event.pointerId && swipe.y - event.clientY > 35 && Math.abs(swipe.x - event.clientX) < 70) dismiss();
      swipe = null;
    };
    el.onpointercancel = () => { swipe = null; };
    void el.offsetWidth;
    el.classList.add('show');
    toastTimer = setTimeout(dismiss, duration);
  };
  WR.toastVisible = () => $('#toast')?.classList.contains('show') || false;

  // ---- sheet: a modal dialog that slides up on phones ----
  /**
   * WR.sheet({title, subtitle, head, body, submitLabel, onSubmit(data, form, close), secondary, onOpen(root)})
   * onSubmit may throw; the message is shown inside the sheet and the sheet stays open.
   * head: ready markup for one control beside the title.
   */
  WR.sheet = ({ title, subtitle = '', head = '', body, submitLabel = 'حفظ', onSubmit, secondary, onOpen, wide = false }) => {
    const dialog = $('#sheet');
    const wasOpen = dialog.open;
    dialog.classList.toggle('wide', wide);
    dialog.innerHTML = `<form class="sheet" method="dialog" novalidate>
      <header class="sheet-head"><div><h2>${WR.safe(title)}</h2>${subtitle ? `<p>${WR.safe(subtitle)}</p>` : ''}</div>${head}
      <button type="button" class="icon-btn" data-close aria-label="إغلاق">${WR.icon('close')}</button></header>
      <div class="sheet-body">${body}<p class="form-error" role="alert" hidden></p></div>
      ${onSubmit || secondary ? `<footer class="sheet-foot">${secondary ? `<button type="button" class="btn ${secondary.danger ? 'danger' : 'ghost'}" data-secondary>${WR.safe(secondary.label)}</button>` : ''}
      ${onSubmit ? `<button type="submit" class="btn primary">${WR.safe(submitLabel)}</button>` : ''}</footer>` : ''}</form>`;
    const form = dialog.querySelector('form'), error = form.querySelector('.form-error');
    const close = () => { if (dialog.open) dialog.close(); };
    const showError = message => { error.textContent = message; error.hidden = false; };
    form.querySelector('[data-close]').onclick = close;
    form.onsubmit = e => {
      e.preventDefault();
      if (!onSubmit) return;
      error.hidden = true;
      try { onSubmit(Object.fromEntries(new FormData(form)), form, close); }
      catch (ex) { showError(ex.message); }
    };
    if (secondary) form.querySelector('[data-secondary]').onclick = () => { try { secondary.run(close); } catch (ex) { showError(ex.message); } };
    WR.wireAmounts(form);
    if (!dialog.open) dialog.showModal();
    onOpen?.(form, { close, showError });
    WR.motionBeta?.sheetContent(form, wasOpen);
    return { close, form, showError };
  };
  WR.closeSheet = () => { const d = $('#sheet'); if (d.open) d.close(); };

  WR.confirm = ({ title, text, confirmLabel = 'تأكيد', danger = false }) => new Promise(resolve => {
    let answered = false;
    WR.sheet({ title, body: `<p class="lead">${WR.safe(text)}</p>`, submitLabel: confirmLabel,
      onSubmit: (_, __, close) => { answered = true; close(); resolve(true); } });
    const dialog = $('#sheet');
    if (danger) dialog.querySelector('button[type=submit]').classList.replace('primary', 'danger');
    dialog.addEventListener('close', () => { if (!answered) resolve(false); }, { once: true });
  });

  // ---- amount inputs: group digits while typing, accept Arabic digits ----
  function groupTyping(value) {
    const latin = F.latinDigits(value).replace(/[^\d.]/g, '');
    const [whole, ...rest] = latin.split('.');
    const grouped = whole.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return rest.length ? `${grouped}.${rest.join('').slice(0, WR.cur().dec)}` : grouped;
  }
  WR.wireAmounts = root => root.querySelectorAll('input[data-amount]').forEach(input => {
    if (input.dataset.wired) return;
    input.dataset.wired = '1';
    // «data-signed» keeps a leading minus: only an opening balance can be below zero.
    const minus = v => input.dataset.signed !== undefined && /^\s*[-−]/.test(v) ? '-' : '', group = v => minus(v) + groupTyping(v);
    // A saved amount opens grouped (850,000), the same as while typing it.
    if (input.value) input.value = group(input.value);
    input.addEventListener('input', () => {
      const before = input.value, caret = input.selectionStart ?? before.length;
      const digitsBefore = before.slice(0, caret).replace(/[^\d٠-٩.]/g, '').length;
      input.value = group(before);
      let seen = 0, pos = caret && minus(before) ? 1 : 0;
      while (pos < input.value.length && seen < digitsBefore) { if (/[\d.]/.test(input.value[pos])) seen++; pos++; }
      try { input.setSelectionRange(pos, pos); } catch { /* some input types do not support selection */ }
    });
  });

  /** The app's own number pad, so the phone keyboard never covers the window. decimal: a currency with fractions. */
  WR.keypad = ({ decimal = false } = {}) => `<div class="entry-keypad" role="group" aria-label="لوحة إدخال المبلغ" dir="ltr">${['7', '8', '9', '4', '5', '6', '1', '2', '3', decimal ? '.' : '000', '0', 'back'].map(key =>
    `<button type="button" data-entry-key="${key}" ${key === 'back' ? 'aria-label="حذف آخر رقم"' : key === '000' ? 'aria-label="إضافة ثلاثة أصفار"' : key === '.' ? 'aria-label="فاصلة عشرية"' : ''}>${key === 'back' ? '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8 5H21V19H8L2 12L8 5Z M12 9L18 15 M18 9L12 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' : key}</button>`).join('')}</div>`;
  /** What the amount reads after a key of the pad. Throws when the number is too big to keep. */
  WR.keypadPress = (value, key) => {
    const { dec } = WR.cur(), raw = F.latinDigits(value).replace(/[^\d.]/g, '');
    const [whole, ...rest] = (key === 'back' ? raw.slice(0, -1) : raw + key).replace(/^0+(?=\d)/, '').replace(/^\./, '0.').split('.');
    if (!Number.isSafeInteger(Number(whole) * 10 ** dec)) throw new Error('المبلغ أكبر من المسموح.');
    return dec && rest.length ? `${whole}.${rest.join('').slice(0, dec)}` : whole;
  };

  WR.download = (filename, text, type = 'application/json') => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  /** Reusable form controls. */
  WR.field = ({ label, name, value = '', type = 'text', attrs = '', hint = '' }) =>
    `<label class="field"><span>${WR.safe(label)}</span><input name="${name}" type="${type}" value="${WR.safe(value)}" ${attrs}>${hint ? `<small>${WR.safe(hint)}</small>` : ''}</label>`;
  WR.amountField = ({ label = 'المبلغ', name = 'amount', value = '', attrs = 'required', big = false }) =>
    `<label class="field ${big ? 'field-amount' : ''}"><span>${WR.safe(label)}</span><span class="amount-box"><input name="${name}" data-amount inputmode="decimal" autocomplete="off" value="${WR.safe(value)}" ${attrs} placeholder="0"><small>${WR.safe(WR.cur().unit)}</small></span></label>`;
  /** A row of radio "chips" (accessible: real radio inputs). options: [{value,label,icon?,color?,sub?}] */
  WR.chips = ({ name, options, value, label, cls = '' }) => `<fieldset class="chips ${cls}"><legend>${WR.safe(label)}</legend>` +
    options.map(o => `<label class="chip"${o.color ? ` style="--c:${o.color}"` : ''}><input type="radio" name="${name}" value="${WR.safe(o.value)}" ${o.value === value ? 'checked' : ''}>` +
      `<span>${o.icon ? WR.icon(o.icon) : ''}<b>${WR.safe(o.label)}</b>${o.sub ? `<small>${o.sub}</small>` : ''}</span></label>`).join('') + '</fieldset>';
})(window.WR = window.WR || {});
