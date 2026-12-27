/* دبّرها — batch.js: «عدة حركات», many entries in one window. The day is chosen once; an amount joins the list with
   one tap on its category, and the whole list is saved in one step with one undo. The unsaved list stays on this
   device, so closing the window (or the app) loses nothing. */
(function (WR) {
  'use strict';
  const L = window.WRLedger, F = window.WRFormat;
  const count = n => WR.count(n, WR.NOUN.tx);
  let unwatch = null; // stops the open window's «list not saved» reminder

  /** «الخميس 18 كانون الأول»; «اليوم» and «أمس» are said first, and the year only when it is another one. */
  function dayLabel(date, today) {
    const near = date === today ? 'اليوم، ' : date === F.addDays(today, -1) ? 'أمس، ' : '';
    return `${near}${F.dayName(date)} ${F.dateLabel(date, { digits: WR.app.state.settings.digits, long: date.slice(0, 4) !== today.slice(0, 4) })}`;
  }
  /** Every income source, none chosen yet. */
  const incomeOptions = state => L.incomeEntryChoices(state, { type: 'expense' }).options;
  const moneyNow = state => L.unifiedWallet(state) ? L.walletTotals(state).available : L.balances(state).total;

  /** The list left unsaved last time, without rows that no longer fit the data (another currency, a deleted category). */
  function leftover(state, today) {
    const d = WR.store.draft();
    if (!d || d.currency !== state.settings.currency || !Array.isArray(d.rows)) return { day: '', rows: [] };
    const categories = new Set(state.categories.filter(c => !c.archived).map(c => c.id)), sources = incomeOptions(state);
    const rows = d.rows.filter(r => r && F.isDate(r.date) && r.date <= today && Number.isSafeInteger(r.amount) && r.amount > 0).flatMap(r => {
      if (r.type === 'expense') return categories.has(r.categoryId) ? [r] : [];
      // A ready-made source gets a real id once it is used for the first time: find it again by its name.
      const source = sources.find(o => o.value === r.sourceId) || sources.find(o => o.label === r.source);
      return source ? [{ ...r, sourceId: source.value }] : [];
    });
    return { day: F.isDate(d.day) && d.day <= today ? d.day : '', rows };
  }

  /** The book after saving these rows: all of them, or an error that names the day of the wrong one. */
  function build(state, rows, today, keepBalance) {
    const unified = L.unifiedWallet(state);
    let next = state;
    const list = rows.map(r => {
      let accountId = r.accountId;
      if (unified) ({ state: next, accountId } = L.ensureWallet(next));
      const entry = { type: r.type, amount: r.amount, date: r.date, note: r.note, accountId };
      if (r.type === 'expense') entry.categoryId = r.categoryId;
      else ({ state: next, sourceId: entry.sourceId } = L.ensureIncomeEntrySource(next, r.sourceId, accountId));
      return entry;
    });
    try { return L.addTransactions(next, list, { today, keepBalance }); }
    catch (error) { throw error.index === undefined ? error : new Error(`${dayLabel(rows[error.index].date, today)}: ${error.message}`); }
  }

  function finish(rows, keepBalance, close) {
    const app = WR.app, today = app.today(), draft = WR.store.draft();
    const { state, transactions } = build(app.state, rows, today, keepBalance);
    const total = type => rows.reduce((n, r) => n + (r.type === type ? r.amount : 0), 0);
    const what = [['مصروف', total('expense')], ['دخل', total('income')]].filter(([, n]) => n).map(([word, n]) => `${word} ${WR.moneyText(n)}`);
    if (keepBalance) what.push('وفلوسك الحالية مثل ما هي');
    const low = keepBalance ? '' : WR.entry.warning(state, transactions);
    app.commit(state, `تم تسجيل ${count(rows.length)}: ${what.join('، ')}${low ? ` · تنبيه: ${low} صار سالباً.` : ''}`, { tone: low ? 'warn' : 'ok',
      onUndo: () => { WR.store.setDraft(draft); return 'تم التراجع. القائمة رجعت لنافذة «عدة حركات».'; } });
    unwatch?.();
    WR.store.setDraft(null);
    close();
    // Show them where they went: their own month, without a leftover search or filter.
    const last = rows.reduce((date, r) => r.date > date ? r.date : date, '');
    app.go('transactions', { monthKey: F.periodFor(last, app.state.settings.monthStartDay).key, filter: null, fresh: transactions.map(t => t.id) });
  }

  /** An old entry changes the money held now, like any other. Ask first: the amount shown may already allow for it. */
  function askMoney(rows, before, after) {
    WR.sheet({
      title: 'فلوسك الحالية',
      body: `<p class="lead">هاي حركات أيام فاتت. ${L.unifiedWallet(WR.app.state) ? '«فلوسك المتاحة الآن»' : '«مجموع أرصدتك»'} بالتطبيق ${WR.safe(WR.moneyText(before))}، يطابق اللي عندك فعلاً؟</p>
        <div class="batch-choices">
          <button type="button" data-keep="yes"><b>إي، يطابق</b><small>يبقى ${WR.safe(WR.moneyText(before))}، والحركات تنضاف لأيامها.</small></button>
          <button type="button" data-keep="no"><b>لا، هاي الحركات بعدها ما محسوبة بيه</b><small>يصير ${WR.safe(WR.moneyText(after))}.</small></button>
        </div>
        <p class="muted small-note">إذا اخترت «إي» يتعدل «رصيد البداية» بنفس المبلغ، حتى يبقى الحساب مضبوط.</p>`,
      secondary: { label: 'رجوع للقائمة', run: () => open() },
      onOpen: (form, { close, showError }) => {
        form.querySelector('[data-keep]').focus({ preventScroll: true });
        form.addEventListener('click', event => {
          const choice = event.target.closest('[data-keep]')?.dataset.keep;
          if (!choice) return;
          try { finish(rows, choice === 'yes', close); } catch (error) { showError(error.message); }
        });
      }
    });
  }

  /** type, date, amount and note: what was already typed in «سجّل حركة» before coming here. */
  function open({ type, date, amount = '', note = '' } = {}) {
    const app = WR.app, s = app.state, today = app.today(), { dec, unit } = WR.cur();
    const sources = incomeOptions(s), left = leftover(s, today), rows = left.rows;
    const accounts = L.unifiedWallet(s) ? [] : s.accounts.filter(a => !a.archived && a.reserveTarget === undefined);
    const now = { type: type === 'income' ? 'income' : 'expense', day: F.isDate(date) && date < today ? date : left.day || today,
      account: accounts.length ? WR.entry.lastAccount(s, 'expense') : '', editing: '', from: '' };
    for (const r of rows) if (accounts.length && !accounts.some(a => a.id === r.accountId)) r.accountId = now.account;
    const nameOf = r => r.type === 'expense' ? WR.category(r.categoryId).name : sources.find(o => o.value === r.sourceId).label;
    const targets = (kind, label, items) => `<div class="batch-cats when-${kind}" role="group" aria-label="${label}">${items.map(o =>
      `<button type="button" data-batch-add="${WR.safe(o.id)}"${o.color ? ` style="--c:${WR.safe(o.color)}"` : ''}>${WR.icon(o.icon)}<b>${WR.safe(o.name)}</b></button>`).join('')}</div>`;
    let submit;

    WR.sheet({
      title: 'عدة حركات',
      head: `<fieldset class="seg batch-type" role="radiogroup"><legend class="sr-only">نوع الحركة</legend>${[['expense', 'مصروف'], ['income', 'دخل']].map(([id, label]) =>
        `<label><input type="radio" name="type" value="${id}" ${now.type === id ? 'checked' : ''}><span>${label}</span></label>`).join('')}</fieldset>`,
      body: `<div class="batch">
        <div class="batch-date" role="group" aria-label="تاريخ الحركات">
          <button type="button" class="icon-btn" data-batch-day="-1" aria-label="اليوم السابق">${WR.icon('prev')}</button>
          <label><span class="batch-date-text"></span><input type="date" name="day" max="${today}" aria-label="اختر اليوم"></label>
          <button type="button" class="icon-btn" data-batch-day="1" aria-label="اليوم التالي">${WR.icon('next')}</button>
        </div>
        ${accounts.length > 1 ? WR.chips({ name: 'accountId', value: now.account, label: 'الحساب', cls: 'chips-row batch-accounts', options: accounts.map(a => ({ value: a.id, label: a.name })) }) : ''}
        <div class="batch-list"></div>
        <div class="batch-now">
          <label class="amount-box"><input name="amount" data-amount inputmode="none" autocomplete="off" placeholder="0" value="${WR.safe(amount)}" aria-label="المبلغ"><small>${WR.safe(unit)}</small></label>
          <input name="note" value="${WR.safe(note)}" maxlength="140" autocomplete="off" enterkeyhint="done" placeholder="ملاحظة (اختيارية)" aria-label="ملاحظة (اختيارية)">
        </div>
        ${targets('expense', 'اضغط على الفئة حتى تنضاف الحركة', L.categoriesByUse(s))}
        ${targets('income', 'اضغط على مصدر الدخل حتى تنضاف الحركة', sources.map(o => ({ id: o.value, name: o.label, icon: o.icon })))}
        ${WR.keypad({ decimal: dec > 0 })}
        <p class="sr-only" role="status"></p>
      </div>`,
      onOpen: (form, { showError }) => {
        const $ = sel => form.querySelector(sel), dialog = form.closest('dialog');
        const root = $('.batch'), list = $('.batch-list'), input = $('input[name=amount]'), noteInput = $('input[name=note]'), dayInput = $('input[name=day]');
        const typed = () => input.value.trim() ? WR.parseAmount(input.value, { allowZero: true }) : 0;
        const keep = () => WR.store.setDraft(rows.length ? { currency: s.settings.currency, day: now.day, rows } : null);
        /** Ready for the next amount: a real keyboard types straight into it; on a phone the note's keyboard just closes. */
        const ready = () => matchMedia('(pointer: fine)').matches ? input.focus({ preventScroll: true }) : noteInput.blur();
        const place = () => now.type === 'expense' ? 'فئته' : 'مصدره';
        const say = text => { $('[role=status]').textContent = text; };
        const attempt = run => { $('.form-error').hidden = true; try { run(); } catch (error) { showError(error.message); } };
        /** A long number gets a smaller size and a wider box, so all of it shows. */
        const fit = () => { root.style.setProperty('--len', Math.max(1, input.value.length)); root.classList.toggle('is-long', input.value.length > 8); };
        input.addEventListener('input', fit);
        function write(value, text = noteInput.value) {
          input.value = value;
          input.dispatchEvent(new Event('input', { bubbles: true })); // groups the digits
          noteInput.value = text;
        }
        function setType(kind) {
          now.type = root.dataset.type = kind;
          $(`input[name=type][value=${kind}]`).checked = true;
        }

        const row = (r, fresh) => {
          const name = nameOf(r), account = accounts.length > 1 ? accounts.find(a => a.id === r.accountId).name : '', detail = [r.note && name, account].filter(Boolean).join(' · ');
          const source = r.type === 'income' && sources.find(o => o.value === r.sourceId), c = !source && WR.category(r.categoryId);
          return `<li class="batch-row${r.id === fresh ? ' is-new' : ''}">
            <button type="button" class="batch-item" data-batch-edit="${WR.safe(r.id)}" aria-pressed="${now.editing === r.id}" aria-label="تعديل ${WR.safe(`${r.note || name}، ${WR.moneyText(r.amount)}`)}">
              <span class="batch-ic" style="--c:${WR.safe(c ? c.color : 'var(--ds-in)')}">${WR.icon(c ? c.icon : 'income')}</span>
              <span class="batch-text"><b>${WR.safe(r.note || name)}</b>${detail ? `<small>${WR.safe(detail)}</small>` : ''}</span>
              <span class="batch-amount" data-type="${r.type}">${WR.money(r.amount, { sign: r.type === 'expense' ? '−' : '+' })}</span></button>
            <button type="button" class="icon-btn" data-batch-remove="${WR.safe(r.id)}" aria-label="حذف ${WR.safe(`${r.note || name}، ${WR.moneyText(r.amount)}`)}">${WR.icon('close')}</button></li>`;
        };
        const sum = items => items.reduce((n, r) => n + (r.type === 'expense' ? -r.amount : r.amount), 0);
        /** What the ledger already has on this day, so nothing is written twice. */
        function recorded(unfolded) {
          const items = app.state.transactions.filter(t => t.date === now.day && t.type !== 'transfer');
          return items.length ? `<details class="batch-before"${unfolded ? ' open' : ''}><summary>مسجّل بهذا اليوم من قبل: ${count(items.length)}</summary><ul>${items.map(t => {
            const name = t.type === 'expense' ? WR.category(t.categoryId).name : L.incomeSourceName(app.state, t);
            return `<li><span>${WR.safe(t.note ? `${t.note} · ${name}` : name)}</span>${WR.money(t.amount, { sign: t.type === 'expense' ? '−' : '+' })}</li>`;
          }).join('')}</ul></details>` : '';
        }
        /** One line over the list: the day a changed row will move to, or the row deleted last, which can come back until the next step. */
        function notice() {
          if (now.editing) return rows.find(r => r.id === now.editing).date === now.day ? '' : '<p class="batch-hint">«ثبّت التعديل» ينقل الحركة لهذا اليوم.</p>';
          return now.removed ? `<button type="button" class="batch-move" data-batch-restore>انحذفت «${WR.safe(now.removed.row.note || nameOf(now.removed.row))}» ${WR.safe(WR.moneyText(now.removed.row.amount))}. رجّعها؟</button>` : '';
        }
        function empty(closed) {
          if (closed) return `<div class="batch-empty"><p>${WR.safe(closed)}</p><button type="button" class="btn ghost small" data-batch-reports>روح للتقارير</button></div>`;
          if (!rows.length) return '<ol class="batch-steps"><li>اختر اليوم من فوق.</li><li>اكتب المبلغ واضغط على فئته، تنزل الحركة هنا.</li><li>كمّل الباقي، واحفظهن سوة.</li></ol>';
          if (now.editing) return '';
          // Coming straight from today with rows on it: most likely the date was forgotten at the start.
          const stray = now.from === today && now.day !== today && rows.filter(r => r.date === today).length;
          return `<div class="batch-empty"><p>اكتب أول حركة لهذا اليوم.</p>${stray ? `<button type="button" class="batch-move" data-batch-move>كتبت ${count(stray)} بتاريخ اليوم بالغلط؟ انقلها لهنا</button>` : ''}</div>`;
        }
        function draw(fresh = '') {
          const here = rows.filter(r => r.date === now.day).reverse();
          const others = [...new Set(rows.map(r => r.date))].filter(d => d !== now.day).sort().reverse();
          let closed = '';
          try { L.checkDate(app.state, now.day); } catch (error) { closed = error.message; }
          $('.batch-date-text').innerHTML = `<b>${WR.safe(dayLabel(now.day, today))}</b><small>${here.length ? `${count(here.length)} · ${WR.safe(WR.moneyText(sum(here)))}` : closed ? 'شهر مغلق' : 'اضغط هنا حتى تختار يوم ثاني'}</small>`;
          dayInput.value = now.day;
          $('[data-batch-day="1"]').disabled = now.day >= today;
          const unfolded = now.drawn === now.day && $('.batch-before')?.open;
          now.drawn = now.day;
          list.innerHTML = notice() + (here.length ? `<ul class="batch-rows">${here.map(r => row(r, fresh)).join('')}</ul>` : empty(closed)) + recorded(unfolded)
            + others.map(d => { const items = rows.filter(r => r.date === d).reverse(); return `<section class="batch-day"><header><b>${WR.safe(dayLabel(d, today))}</b><span>${WR.safe(WR.moneyText(sum(items)))}</span></header>
              <ul class="batch-rows">${items.map(r => row(r, fresh)).join('')}</ul></section>`; }).join('');
          const edited = rows.find(r => r.id === now.editing);
          // While a row is being changed its category is marked; otherwise these are plain buttons.
          for (const b of root.querySelectorAll('[data-batch-add]')) {
            if (edited) b.setAttribute('aria-pressed', String(b.parentElement.classList.contains(`when-${edited.type}`) && b.dataset.batchAdd === (edited.type === 'expense' ? edited.categoryId : edited.sourceId)));
            else b.removeAttribute('aria-pressed');
          }
          $('button[type=submit]').textContent = edited ? 'ثبّت التعديل' : !rows.length ? 'حفظ الحركات'
            : `حفظ ${count(rows.length)}${rows.every(r => r.type === 'expense') ? ` · ${WR.moneyText(-sum(rows))}` : ''}`;
        }

        function setDay(day) {
          if (day > today) throw new Error('لا يمكن تسجيل حركة بتاريخ في المستقبل.');
          if (rows.some(r => r.date === now.day)) now.from = now.day;
          now.day = day;
          now.removed = null;
          keep(); draw();
          list.scrollTop = 0;
        }
        function stopEditing() {
          now.editing = '';
          if (accounts.length > 1) { now.account = now.wasAccount; $(`input[name=accountId][value="${CSS.escape(now.account)}"]`).checked = true; }
          write('', '');
        }
        /** The typed amount joins the list under the category or source just tapped; an edited row takes the new values. */
        function add(target) {
          const value = typed();
          if (!value) throw new Error(`اكتب المبلغ أول، وبعدها اضغط على ${place()}.`);
          const old = rows.find(r => r.id === now.editing);
          L.checkDate(app.state, now.day);
          const r = { id: old ? old.id : L.uid(), date: now.day, type: now.type, amount: value, note: noteInput.value.trim(), accountId: now.account };
          if (now.type === 'expense') r.categoryId = target;
          else Object.assign(r, { sourceId: target, source: sources.find(o => o.value === target).label });
          if (old) { rows[rows.indexOf(old)] = r; stopEditing(); }
          else { rows.push(r); write('', ''); }
          now.removed = null;
          keep(); draw(r.id);
          if (!old) list.scrollTop = 0;
          say(`${old ? 'تعدّلت' : 'انضافت'}: ${nameOf(r)}، ${WR.moneyText(r.amount)}`);
          ready();
        }
        function edit(id) {
          if (now.editing === id) { stopEditing(); draw(); return; }
          const other = rows.find(r => r.id === now.editing);
          if (!other && typed()) throw new Error(notListed());
          if (other && (typed() !== other.amount || noteInput.value.trim() !== other.note || now.type !== other.type || now.day !== other.date || now.account !== other.accountId)) {
            throw new Error('التعديل بعده ما ثبت. اضغط «ثبّت التعديل»، أو اضغط على نفس الحركة حتى تلغيه.');
          }
          if (other) stopEditing();
          const r = rows.find(x => x.id === id);
          now.editing = id;
          now.day = r.date; // the date bar shows its day, and changing it there moves the row
          now.removed = null;
          if (accounts.length > 1) { now.wasAccount = now.account; now.account = r.accountId; $(`input[name=accountId][value="${CSS.escape(r.accountId)}"]`).checked = true; }
          setType(r.type);
          write(F.amountInputValue(r.amount, dec), r.note);
          draw();
          for (const chosen of root.querySelectorAll('[aria-pressed="true"]')) chosen.scrollIntoView({ block: 'nearest', inline: 'center' });
          ready();
        }
        const notListed = () => `المبلغ ${WR.moneyText(typed())} بعده مو بالقائمة. اضغط على ${place()}، أو امسحه.`;

        submit = close => {
          const edited = rows.find(r => r.id === now.editing);
          if (edited) {
            if (now.type !== edited.type) throw new Error(`اضغط على ${place()} حتى تتعدل.`);
            add(edited.type === 'expense' ? edited.categoryId : edited.sourceId);
            return;
          }
          if (typed()) throw new Error(notListed());
          if (!rows.length) throw new Error(`القائمة فارغة. اكتب المبلغ واضغط على ${place()}.`);
          const before = moneyNow(app.state), after = moneyNow(build(app.state, rows, today, false).state);
          if (before !== after && rows.some(r => r.date < F.addDays(today, -1))) askMoney(rows, before, after);
          else finish(rows, false, close);
        };

        form.addEventListener('click', event => {
          const button = event.target.closest('button');
          if (event.target === dayInput && event.pointerType === 'mouse') { try { dayInput.showPicker(); } catch { /* the field itself still works */ } }
          if (!button) return;
          const d = button.dataset;
          if (d.entryKey) attempt(() => write(WR.keypadPress(input.value, d.entryKey)));
          else if (d.batchAdd !== undefined) attempt(() => add(d.batchAdd));
          else if (d.batchDay) attempt(() => setDay(F.addDays(now.day, Number(d.batchDay))));
          else if (d.batchEdit) attempt(() => edit(d.batchEdit));
          else if (d.batchRemove) attempt(() => {
            const r = rows.find(x => x.id === d.batchRemove);
            if (now.editing === r.id) stopEditing();
            now.removed = { row: r, at: rows.indexOf(r) };
            rows.splice(now.removed.at, 1);
            keep(); draw();
            list.scrollTop = 0;
            say(`انحذفت: ${nameOf(r)}، ${WR.moneyText(r.amount)}`);
            ready();
          });
          else if (d.batchRestore !== undefined) attempt(() => {
            const { row: r, at } = now.removed;
            now.removed = null;
            rows.splice(at, 0, r);
            keep(); draw(r.id);
          });
          else if (d.batchMove !== undefined) attempt(() => {
            for (const r of rows) if (r.date === today) r.date = now.day;
            keep(); draw();
          });
          else if (d.batchReports !== undefined) {
            WR.closeSheet();
            app.go('reports', { monthKey: F.periodFor(now.day, s.settings.monthStartDay).key, reportView: 'closing' });
          }
        });
        form.addEventListener('change', event => {
          const { name, value } = event.target;
          if (name === 'type') attempt(() => setType(value));
          else if (name === 'accountId') now.account = value;
          else if (name === 'day') attempt(() => { if (F.isDate(value)) { try { setDay(value); } finally { dayInput.value = now.day; } } else draw(); });
        });
        // «تم» on the phone keyboard closes it, so the categories show again; it must not save the list.
        noteInput.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); ready(); } });

        unwatch?.();
        const left = () => {
          unwatch = null;
          if (rows.length) WR.toast(`${count(rows.length)} بعدها ما محفوظة. تلكاها بنافذة «عدة حركات».`, { tone: 'info', action: { label: 'كمّلها', run: () => open() } });
          if (app.page === 'transactions') WR.render();
        };
        dialog.addEventListener('close', left, { once: true });
        unwatch = () => { dialog.removeEventListener('close', left); unwatch = null; };

        // The message sits above the amount box: the list gives it room, so the number pad does not move under the finger.
        $('.batch-now').before($('.form-error'));
        fit();
        setType(now.type);
        draw();
        ready();
      },
      onSubmit: (data, form, close) => submit(close)
    });
  }

  /** The button that opens the window, with the number of entries still waiting to be saved. */
  function button() {
    const n = leftover(WR.app.state, WR.app.today()).rows.length;
    return `<button type="button" class="btn ghost batch-open" data-action="batch"${n ? ` aria-label="عدة حركات، ${count(n)} بعدها ما محفوظة"` : ''}>${WR.icon('list')}عدة حركات${n ? `<span class="batch-badge">${F.formatAmount(n, 0, WR.app.state.settings.digits)}</span>` : ''}</button>`;
  }

  WR.batch = { open, button };
  WR.actions = Object.assign(WR.actions || {}, { batch: () => open() });
})(window.WR = window.WR || {});
