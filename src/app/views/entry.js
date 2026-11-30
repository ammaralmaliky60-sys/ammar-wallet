/* وين راحت؟ — entry.js: one sheet to record or edit an expense, income or transfer. */
(function (WR) {
  'use strict';
  const L = window.WRLedger, F = window.WRFormat;
  const TYPES = [['expense', 'مصروف', 'expense'], ['income', 'دخل', 'income'], ['transfer', 'تحويل', 'transfer']];
  const INFERRED_OPTION = '@inferred';
  const IQD_BANKNOTES = [1000, 5000, 10000, 50000, 250, 500, 25000];

  /** The account used most recently for this type (a sensible default). */
  function lastAccount(state, type) {
    const t = L.sortNewest(state.transactions).find(x => x.type === type);
    const active = state.accounts.filter(a => !a.archived && a.reserveTarget === undefined);
    return active.some(a => a.id === t?.accountId) ? t.accountId : active[0].id;
  }

  function open({ type = 'expense', tx = null, preset = {} } = {}) {
    const app = WR.app, s = app.state, today = app.today(), unified = L.unifiedWallet(s);
    const { dec } = WR.cur(), isIqd = s.settings.currency === 'IQD';
    const quickSteps = isIqd ? IQD_BANKNOTES : dec ? [1, 5, 10, 50] : [1000, 5000, 10000, 25000];
    const minorUnits = 10 ** dec;
    const customKeys = isIqd && dec === 0;
    const v = tx || { type, date: today, ...preset };
    const accounts = s.accounts.filter(a => !a.archived || a.id === v.accountId || a.id === v.toAccountId);
    const selected = accounts.find(a => a.id === v.accountId);
    const reservePayment = tx?.type === 'expense' && selected?.reserveTarget !== undefined;
    const lockedType = reservePayment || (unified && tx?.type === 'transfer');
    const accountOption = a => ({ value: a.id, label: a.name, icon: a.id === 'card' ? 'card' : a.id === 'cash' ? 'cash' : 'wallet' });
    const regular = accounts.filter(a => a.reserveTarget === undefined);
    const cashOrCard = regular.filter(a => a.pooled !== true);
    const accountId = v.accountId || (unified ? '' : lastAccount(s, v.type));
    const transferFrom = tx?.type === 'transfer' ? tx.accountId : lastAccount(s, 'transfer');
    const transferTo = v.toAccountId || accounts.find(a => a.id !== transferFrom)?.id;
    const types = unified ? TYPES.slice(0, 2) : TYPES;
    const payment = unified ? (cashOrCard.length ? `<label class="field"><span>طريقة الدفع أو الاستلام (اختياري)</span><select name="accountId">
        <option value="">بدون تحديد</option>${cashOrCard.map(a =>
          `<option value="${WR.safe(a.id)}" ${a.id === accountId ? 'selected' : ''}>${WR.safe(a.name)}</option>`).join('')}
      </select></label>` : '') : WR.chips({ name: 'accountId', value: accountId, label: 'الحساب', options: regular.map(accountOption) });
    const categories = s.categories.filter(c => !c.archived || c.id === v.categoryId);
    // Rank actual active categories by frequency among recent expense entries.
    const counts = new Map();
    for (const item of L.sortNewest(s.transactions).filter(item => item.type === 'expense').slice(0, 90)) {
      counts.set(item.categoryId, (counts.get(item.categoryId) || 0) + 1);
    }
    categories.sort((a, b) => Number(b.id === v.categoryId) - Number(a.id === v.categoryId) || (counts.get(b.id) || 0) - (counts.get(a.id) || 0));
    const frequent = categories.slice(0, 4);
    const remaining = categories.slice(4);
    const selectedMore = remaining.some(c => c.id === v.categoryId);
    const categoryChips = WR.chips({ name: 'categoryQuick', value: v.categoryId, label: 'الفئات الأكثر استخداماً', cls: 'chips-grid entry-category-grid entry-category-single',
      options: frequent.map(c => ({ value: c.id, label: c.name, icon: c.icon, color: c.color })) });
    const chosenMore = remaining.find(c => c.id === v.categoryId);
    const categoryMore = remaining.length ? `<button type="button" class="entry-category-combo${selectedMore ? ' is-selected' : ''}" data-category-open aria-haspopup="dialog" aria-controls="entry-category-dialog" aria-expanded="false">
      <span aria-hidden="true">⌄</span><b>${WR.safe(chosenMore?.name || 'المزيد')}</b></button>` : '';
    const categoryMarkup = categoryChips.replace('</fieldset>', categoryMore + '</fieldset>')
      + `<input type="hidden" name="categoryId" value="${WR.safe(v.categoryId || '')}">`;
    const categoryPicker = remaining.length ? `<div class="entry-category-overlay" hidden>
      <section class="entry-category-popup" id="entry-category-dialog" role="dialog" aria-modal="true" aria-labelledby="entry-category-title" tabindex="-1">
        <header><div><h3 id="entry-category-title">المزيد من الفئات</h3><small>اختر فئة المصروف</small></div><button type="button" class="icon-btn" data-category-close aria-label="إغلاق">${WR.icon('close')}</button></header>
        <div class="entry-category-options" role="group" aria-label="بقية الفئات">
          ${remaining.map(c => `<button type="button" class="entry-category-option" data-category-value="${WR.safe(c.id)}" aria-pressed="${c.id === v.categoryId}" style="--c:${WR.safe(c.color || '')}"><span class="entry-category-option-icon">${WR.icon(c.icon)}</span><b>${WR.safe(c.name)}</b><span class="entry-category-check" aria-hidden="true">✓</span></button>`).join('')}
        </div>
      </section></div>` : '';
    const income = L.incomeEntryChoices(s, v);
    const dateChoice = v.date === today ? 'today' : v.date === F.addDays(today, -1) ? 'yesterday' : 'other';

    const body = `<div class="entry entry-hybrid" data-type="${v.type}" data-entry-switch="${customKeys}">
      ${customKeys ? '<div class="entry-main-fields">' : ''}
      ${lockedType ? '' :
      `<fieldset class="seg" role="radiogroup"><legend class="sr-only">نوع الحركة</legend>${types.map(([id, label, icon]) =>
        `<label><input type="radio" name="type" value="${id}" ${v.type === id ? 'checked' : ''}><span>${WR.icon(icon)}${label}</span></label>`).join('')}</fieldset>`}
      ${WR.amountField({ big: true, value: v.amount ? F.amountInputValue(v.amount, dec) : '', attrs: customKeys ? 'required' : 'required autofocus' })}
      <div class="quick-amounts entry-quick" role="group" aria-label="إضافة مبلغ سريع">${quickSteps.slice(0, 4).map(n => `<button type="button" data-quick="${n}"><bdi dir="ltr">+${WR.fmt(n * minorUnits)}</bdi></button>`).join('')}</div>
      <div class="when-expense">${categoryMarkup}</div>
      <div class="when-income">${WR.chips({ name: 'sourceId', value: income.selected, label: 'مصدر الدخل', cls: 'chips-row',
        options: income.options })}</div>
      ${reservePayment || unified ? '' : `<div class="when-money">${payment}</div>`}
      ${unified ? '' : `<div class="when-transfer">
        ${WR.chips({ name: 'fromAccountId', value: transferFrom, label: 'من حساب', options: accounts.map(accountOption) })}
        ${WR.chips({ name: 'toAccountId', value: transferTo, label: 'إلى حساب', options: accounts.map(accountOption) })}</div>`}
      <fieldset class="chips chips-row date-pick entry-date-picker"><legend>تاريخ الحركة</legend>
        <label class="chip"><input type="radio" name="when" value="today" ${dateChoice === 'today' ? 'checked' : ''}><span><b>اليوم</b></span></label>
        <label class="chip"><input type="radio" name="when" value="yesterday" ${dateChoice === 'yesterday' ? 'checked' : ''}><span><b>أمس</b></span></label>
        <label class="chip"><input type="radio" name="when" value="other" ${dateChoice === 'other' ? 'checked' : ''}><span>${WR.icon('calendar')}<b>تاريخ آخر</b></span></label>
        <input type="date" name="date" value="${WR.safe(v.date)}" max="${today}" aria-label="التاريخ" ${dateChoice === 'other' ? '' : 'hidden'}>
      </fieldset>
      ${customKeys ? `</div>
      <div class="entry-mode-switch" role="group" aria-label="طريقة الإدخال">
        <button type="button" data-entry-mode="keys" aria-controls="entry-keys-panel" aria-pressed="true">لوحة الأرقام</button>
        <button type="button" data-entry-mode="details" aria-controls="entry-details-panel" aria-pressed="false">تفاصيل إضافية</button>
      </div>
      <div class="entry-mode-area">
        <div id="entry-keys-panel" class="entry-mode-panel" data-entry-panel="keys">` : ''}
      ${customKeys ? `<div class="entry-keypad" role="group" aria-label="لوحة إدخال المبلغ" dir="ltr">${['7','8','9','4','5','6','1','2','3','000','0','back'].map(key => `<button type="button" data-entry-key="${key}" ${key === 'back' ? 'aria-label="حذف آخر رقم"' : key === '000' ? 'aria-label="إضافة ثلاثة أصفار"' : ''}>${key === 'back' ? '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8 5H21V19H8L2 12L8 5Z M12 9L18 15 M18 9L12 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' : key}</button>`).join('')}</div>` : ''}
      ${customKeys ? `</div><div id="entry-details-panel" class="entry-mode-panel entry-details-panel" data-entry-panel="details" hidden inert>` : `<details class="entry-extra" ${v.note || (unified && selected && !selected.pooled) ? 'open' : ''}>
      <summary><span>تفاصيل إضافية <small>(اختياري)</small></span></summary>`}
      <div class="entry-extra-body">
      ${isIqd ? `<div class="entry-extra-amounts" role="group" aria-label="مبالغ إضافية">${quickSteps.slice(4).map(n => `<button type="button" data-quick="${n}"><bdi dir="ltr">+${WR.fmt(n * minorUnits)}</bdi></button>`).join('')}</div>` : ''}
      ${unified && !reservePayment ? `<div class="when-money">${payment}</div>` : ''}
      ${WR.field({ label: 'ملاحظة (اختيارية)', name: 'note', value: v.note || '', attrs: 'maxlength="140" placeholder="مثلاً: خضار وفواكه"' })}</div>
      ${customKeys ? '</div></div>' : '</details>'}
    </div>`;

    WR.sheet({
      title: tx ? 'تعديل الحركة' : 'سجّل حركة', body, submitLabel: tx ? 'حفظ التعديل' : 'حفظ',
      secondary: tx ? { label: 'حذف', danger: true, run: () => remove(tx) } : null,
      onOpen: form => {
        const root = form.querySelector('.entry'), date = form.querySelector('input[name=date]');
        const input = form.querySelector('input[name=amount]');
        const save = form.querySelector('button[type=submit]');
        const error = form.querySelector('.form-error');
        if (customKeys) input.inputMode = 'none';
        const categoryTrigger = root.querySelector('[data-category-open]');
        // Mount beside the sheet body, so its scrolling never clips the picker.
        if (categoryPicker) form.insertAdjacentHTML('beforeend', categoryPicker);
        const overlay = form.querySelector('.entry-category-overlay');
        const popup = overlay?.querySelector('.entry-category-popup');
        const covered = [...form.children].filter(child => child !== overlay);
        const syncCategory = id => {
          root.querySelector('input[name=categoryId]').value = id;
          root.querySelectorAll('input[name=categoryQuick]').forEach(radio => { radio.checked = radio.value === id; });
          const extra = remaining.find(c => c.id === id);
          if (categoryTrigger) {
            categoryTrigger.classList.toggle('is-selected', !!extra);
            categoryTrigger.querySelector('b').textContent = extra?.name || 'المزيد';
          }
          overlay?.querySelectorAll('[data-category-value]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.categoryValue === id));
          });
        };
        function closeCategoryPicker() {
          if (!overlay || overlay.hidden) return;
          overlay.hidden = true;
          covered.forEach(child => { child.inert = false; });
          categoryTrigger.setAttribute('aria-expanded', 'false');
          categoryTrigger.focus({ preventScroll: true });
        }
        function openCategoryPicker() {
          if (!overlay) return;
          overlay.hidden = false;
          covered.forEach(child => { child.inert = true; });
          categoryTrigger.setAttribute('aria-expanded', 'true');
          const chosen = overlay.querySelector('[aria-pressed="true"]');
          (chosen || popup.querySelector('[data-category-value]') || popup).focus({ preventScroll: true });
          chosen?.scrollIntoView({ block: 'nearest' });
        }
        categoryTrigger?.addEventListener('click', openCategoryPicker);
        overlay?.addEventListener('click', event => {
          const option = event.target.closest('[data-category-value]');
          if (option) {
            syncCategory(option.dataset.categoryValue);
            error.hidden = true;
            closeCategoryPicker();
          } else if (event.target === overlay || event.target.closest('[data-category-close]')) closeCategoryPicker();
        });
        overlay?.addEventListener('keydown', event => {
          if (event.key === 'Escape') {
            event.preventDefault(); event.stopPropagation(); closeCategoryPicker(); return;
          }
          if (event.key !== 'Tab') return;
          const buttons = [...overlay.querySelectorAll('button')];
          if (!buttons.length) return;
          const first = buttons[0], last = buttons[buttons.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        });
        if (overlay) {
          const dialog = form.closest('dialog');
          const onCancel = event => {
            if (!overlay.hidden && overlay.isConnected) { event.preventDefault(); closeCategoryPicker(); }
          };
          dialog.addEventListener('cancel', onCancel);
          dialog.addEventListener('close', () => dialog.removeEventListener('cancel', onCancel), { once: true });
        }
        function setEntryMode(mode) {
          const details = mode === 'details';
          root.querySelectorAll('[data-entry-mode]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.entryMode === mode));
          });
          root.querySelectorAll('[data-entry-panel]').forEach(panel => {
            const visible = panel.dataset.entryPanel === mode;
            panel.hidden = !visible;
            panel.inert = !visible;
            if (visible) panel.scrollTop = 0;
          });
          if (!details && root.querySelector('input[name=note]') === document.activeElement) document.activeElement.blur();
        }
        function refreshSave() {
          const kind = root.dataset.type;
          const title = tx ? 'حفظ التعديل' : kind === 'expense' ? 'تسجيل المصروف' : kind === 'income' ? 'تسجيل الدخل' : 'تسجيل التحويل';
          let amount = 0;
          try { amount = WR.parseAmount(input.value, { allowZero: true }); } catch { /* original submit validation remains */ }
          save.textContent = title + (amount > 0 ? ' · ' + WR.moneyText(amount) : '');
        }
        function setAmount(value) {
          input.value = value;
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        form.addEventListener('change', e => {
          if (e.target.name === 'type') root.dataset.type = e.target.value;
          if (e.target.name === 'categoryQuick') syncCategory(e.target.value);
          if (e.target.name === 'when') {
            date.hidden = e.target.value !== 'other';
          }
          error.hidden = true;
          refreshSave();
        });
        input.addEventListener('input', () => { error.hidden = true; refreshSave(); });
        root.addEventListener('click', e => {
          const mode = e.target.closest('[data-entry-mode]')?.dataset.entryMode;
          if (mode) { setEntryMode(mode); return; }
          const quick = e.target.closest('[data-quick]');
          if (quick) {
            try {
              const current = input.value.trim() ? WR.parseAmount(input.value, { allowZero: true }) : 0;
              const next = current + Number(quick.dataset.quick) * minorUnits;
              if (!Number.isSafeInteger(next)) throw new Error('المبلغ أكبر من المسموح.');
              setAmount(F.amountInputValue(next, dec));
            } catch (ex) { error.textContent = ex.message; error.hidden = false; }
            return;
          }
          const key = e.target.closest('[data-entry-key]')?.dataset.entryKey;
          if (!key) return;
          const raw = F.latinDigits(input.value).replace(/[^0-9]/g, '');
          const next = (key === 'back' ? raw.slice(0, -1) : raw + key).replace(/^0+(?=\d)/, '');
          if (next && !Number.isSafeInteger(Number(next))) {
            error.textContent = 'المبلغ أكبر من المسموح.'; error.hidden = false; return;
          }
          setAmount(next);
        });
        refreshSave();
      },
      onSubmit: (data, form, close) => {
        const t = lockedType ? v.type : data.type, amount = WR.parseAmount(data.amount || '');
        const date = data.when === 'today' ? today : data.when === 'yesterday' ? F.addDays(today, -1) : data.date;
        if (!F.isDate(date)) throw new Error('اختر تاريخاً صحيحاً.');
        const entry = { type: t, amount, date, note: data.note || '' };
        let current = app.state;
        if (t === 'transfer') {
          const from = unified ? v.accountId : data.fromAccountId;
          const to = unified ? v.toAccountId : data.toAccountId;
          if (!from || !to || from === to) throw new Error('اختر حسابين مختلفين للتحويل.');
          Object.assign(entry, { accountId: from, toAccountId: to });
        } else {
          if (t === 'expense' && !data.categoryId) throw new Error('اختر فئة المصروف.');
          let accountId = reservePayment ? v.accountId : data.accountId;
          if (unified && !accountId) ({ state: current, accountId } = L.ensureWallet(current));
          if (!accountId) throw new Error('اختر الحساب.');
          entry.accountId = accountId;
          if (t === 'expense') entry.categoryId = data.categoryId;
          else if (data.sourceId === INFERRED_OPTION || (tx?.type === 'income' && !tx.sourceId && data.sourceId === income.selected)) {
            entry.sourceId = null;
          } else {
            ({ state: current, sourceId: entry.sourceId } = L.ensureIncomeEntrySource(current, data.sourceId, accountId));
            if (!entry.sourceId && income.selected) entry.inferIncomeSource = false;
          }
        }
        const next = tx ? L.updateTransaction(current, tx.id, entry, { today }) : L.addTransaction(current, entry, { today }).state;
        const negative = warning(next, entry);
        app.commit(next, message(entry, !!tx, negative), { tone: negative ? 'warn' : 'ok', toastPosition: tx ? 'bottom' : 'top-center' });
        close();
      }
    });
  }

  function warning(state, entry) {
    const totals = L.balances(state);
    if (L.unifiedWallet(state)) return L.walletTotals(state, totals).available < 0 ? 'المتاح للصرف' : '';
    const id = [entry.accountId, entry.toAccountId].find(a => totals.accounts[a] < 0);
    return id ? 'رصيد «' + state.accounts.find(a => a.id === id).name + '»' : '';
  }

  function message(entry, edited, negative) {
    const verb = edited ? 'تم تعديل' : 'تم تسجيل';
    const what = entry.type === 'expense' ? `مصروف ${WR.moneyText(entry.amount)} في «${WR.category(entry.categoryId).name}»`
      : entry.type === 'income' ? `دخل ${WR.moneyText(entry.amount)}` : `تحويل ${WR.moneyText(entry.amount)}`;
    return `${verb} ${what}` + (negative ? ` · تنبيه: ${negative} صار سالباً.` : '');
  }

  async function remove(tx) {
    const ok = await WR.confirm({ title: 'حذف الحركة؟', text: `ستُحذف الحركة (${WR.moneyText(tx.amount)}) ويُعاد حساب الأرصدة.`, confirmLabel: 'حذف', danger: true });
    if (!ok) return;
    try { WR.app.commit(L.removeTransaction(WR.app.state, tx.id), 'تم حذف الحركة'); }
    catch (error) { WR.toast(error.message, { tone: 'error' }); }
  }

  WR.entry = { open };
  WR.actions = Object.assign(WR.actions || {}, {
    add: d => open({ type: d.type || 'expense', preset: d.category ? { categoryId: d.category } : {} }),
    'edit-tx': d => { const tx = WR.app.state.transactions.find(t => t.id === d.id); if (tx) open({ tx }); }
  });
})(window.WR = window.WR || {});
