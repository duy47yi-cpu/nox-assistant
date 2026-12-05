/* Карточка подтверждения опасных/заметных шагов (R3-01 инварианты безопасности):
 * - кнопки разрешения блокируются на 700 мс + до получения shownToken от ядра;
 * - кнопка «Отклонить» работает всегда и мгновенно;
 * - если предыдущий запрос закрылся, включается затвор (gate) вместо подмены под курсором;
 * - показывается обратный отсчёт автоотмены и читаемое превью параметров/diff без технических токенов. */
(() => {
  'use strict';

  function createApprovalCard({ store, getReturnFocus }) {
    const ui = window.JarvisUI || {};
    const { icon } = window.NoxAetherIcons;
    const scrub = typeof ui.scrub === 'function' ? ui.scrub : (s) => String(s || '');
    const toolTitle = typeof ui.toolTitle === 'function' ? ui.toolTitle : (t) => String(t || 'Действие');

    const root = document.createElement('section');
    root.className = 'ae-approval-dock';
    root.id = 'aeApprovalDock';
    root.hidden = true;

    let timerId = 0;
    let announcedSeq = 0;
    // Решение принято: после закрытия запроса фокус возвращается в поле ввода.
    let returnFocusToComposer = false;

    // Скрытая строка объявления: экранный диктор слышит запрос один раз, а не весь диалог.
    // .ae-day-sr-only — уже существующий в aether.css визуально-скрытый класс;
    // свой CSS по условию задачи не трогаем, а CSP окна запрещает inline-стили.
    function makeAnnouncer(text) {
      const el = document.createElement('div');
      el.className = 'ae-approval-announcer ae-day-sr-only';
      el.setAttribute('role', 'alert');
      el.setAttribute('aria-live', 'assertive');
      el.setAttribute('aria-atomic', 'true');
      el.textContent = text;
      return el;
    }

    function focusComposer() {
      const target = getReturnFocus?.() || document.getElementById('chatInput');
      if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
    }

    function focusSnapshot() {
      const el = document.activeElement;
      if (!el || !root.contains(el)) return '';
      return el.getAttribute('data-decision') || 'card';
    }

    function restoreFocus(snapshot, card) {
      if (!snapshot) return;
      const wanted = snapshot === 'card' ? card : root.querySelector(`[data-decision="${snapshot}"]`);
      const fallback = root.querySelector('[data-decision="reject"]');
      const target = wanted && !wanted.disabled ? wanted : (fallback && !fallback.disabled ? fallback : null);
      if (target) target.focus({ preventScroll: true });
    }

    // Забирать фокус можно, когда он нигде (body/лента), но не из поля ввода и не из модалки.
    function shouldTakeFocus() {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return true;
      return Boolean(el.closest && el.closest('#feed'));
    }

    // Esc на карточке отклоняет запрос (безопасное действие) и не запускает глобальный стоп.
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      const view = store.state.approvals.view;
      if (!view) {
        focusComposer();
        return;
      }
      if (store.state.approvals.sending.has(view.id)) return;
      returnFocusToComposer = true;
      store.respondApproval('reject', view.seq).catch(() => {});
    });

    function stopTimer() {
      if (timerId) {
        clearInterval(timerId);
        timerId = 0;
      }
    }

    const HUMAN_ARG_LABELS = {
      name: 'Программа',
      program: 'Программа',
      path: 'Файл',
      from: 'Откуда',
      to: 'Кому',
      recipient: 'Получатель',
      subject: 'Тема',
      text: 'Текст',
      message: 'Сообщение',
      body: 'Текст',
      url: 'Адрес',
      command: 'Команда',
      cwd: 'Папка',
      percent: 'Уровень',
      action: 'Действие',
      query: 'Запрос',
      except: 'Кроме',
      title: 'Заголовок',
    };

    function formatHumanValue(key, value) {
      if (value === null || value === undefined || value === '') return '';
      if (Array.isArray(value)) {
        const list = value.map((v) => String(v ?? '').trim()).filter(Boolean);
        return list.length ? list.join(', ') : '';
      }
      if (typeof value === 'boolean') return value ? 'да' : 'нет';
      if (typeof value === 'number') return key === 'percent' ? `${value}%` : String(value);
      if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim();
      return '';
    }

    function formatHumanDetails(item) {
      const lines = [];
      const tool = String(item.tool || item.name || '').trim();
      const args = item.args && typeof item.args === 'object' && !Array.isArray(item.args) ? item.args : {};

      if (tool === 'windows_close_all' || tool === 'windows_minimize_all') {
        const except = formatHumanValue('except', args.except);
        if (except) lines.push(`Оставить открытым: ${scrub(except)}`);
        else lines.push(tool === 'windows_close_all' ? 'Закрыть все окна, кроме Nox' : 'Свернуть все окна, кроме Nox');
        return lines;
      }
      if (tool === 'telegram_send_desktop') {
        const who = formatHumanValue('to', args.to || args.recipient || args.chat);
        const body = formatHumanValue('text', args.text || args.message);
        if (who) lines.push(`Получатель: ${scrub(who)}`);
        if (body) lines.push(`Сообщение: «${scrub(body).slice(0, 240)}»`);
        return lines;
      }
      if (tool === 'mail_send') {
        if (args.to) lines.push(`Кому: ${scrub(formatHumanValue('to', args.to))}`);
        if (args.subject) lines.push(`Тема: ${scrub(formatHumanValue('subject', args.subject))}`);
        if (args.body || args.text) lines.push(`Текст: ${scrub(formatHumanValue('body', args.body || args.text)).slice(0, 220)}`);
        return lines;
      }
      if (item.path) lines.push(`Файл: ${scrub(item.path)}`);
      if (item.command) lines.push(`Команда: ${scrub(item.command)}`);
      for (const [k, v] of Object.entries(args)) {
        if ((k === 'path' && item.path) || (k === 'command' && item.command)) continue;
        if (k === 'allowNoSession' || k === 'dryRun' || k === 'auto') continue;
        const formatted = formatHumanValue(k, v);
        if (!formatted) continue;
        const label = HUMAN_ARG_LABELS[k] || k;
        lines.push(`${label}: ${scrub(formatted).slice(0, 220)}`);
        if (lines.length >= 4) break;
      }
      return lines;
    }

    function formatPreview(item) {
      const lines = [];
      if (item.tool || item.name) lines.push(`Действие: ${scrub(item.tool || item.name)}`);
      if (item.path) lines.push(`Путь: ${scrub(item.path)}`);
      if (item.command) lines.push(`Команда: ${scrub(item.command)}`);
      if (item.diff || item.patch) {
        lines.push(scrub(String(item.diff || item.patch)).slice(0, 700));
      } else if (item.args && typeof ui.argsPretty === 'function') {
        const pretty = ui.argsPretty(item.args);
        if (pretty) lines.push(scrub(pretty).slice(0, 500));
      }
      return lines.join('\n').trim();
    }

    function renderCountdownEl(el, item) {
      if (!item || !item.autoCancelAt) {
        el.hidden = true;
        return;
      }
      const leftMs = Math.max(0, Number(item.autoCancelAt) - Date.now());
      const sec = Math.ceil(leftMs / 1000);
      el.hidden = false;
      el.textContent = sec > 0 ? `Автоотмена через ${sec} с` : 'Время ожидания истекло';
    }

    let lastRenderKey = '';

    function render(st) {
      stopTimer();
      const ap = st.approvals;
      const hasQueue = ap.queue && ap.queue.length > 0;
      if (!hasQueue && !ap.gate) {
        const hadFocus = root.contains(document.activeElement);
        const wasOpen = Boolean(lastRenderKey);
        root.hidden = true;
        root.replaceChildren();
        lastRenderKey = '';
        // Запрос закрыли решением или автоотменой: фокус не остаётся на body.
        if (hadFocus || returnFocusToComposer || (wasOpen && document.activeElement === document.body)) focusComposer();
        returnFocusToComposer = false;
        return;
      }

      root.hidden = false;

      // Состояние затвора (предыдущий запрос закрылся, пока пользователь решал)
      if (ap.gate && hasQueue) {
        const gateKey = `gate:${ap.queue.length}:${ap.queue[0].id}`;
        if (lastRenderKey === gateKey) return;
        lastRenderKey = gateKey;

        const focusBefore = focusSnapshot();
        const card = document.createElement('div');
        card.className = 'ae-approval-card is-gate';
        card.setAttribute('role', 'region');
        card.setAttribute('aria-label', 'Очередь запросов на подтверждение');
        const head = document.createElement('div');
        head.className = 'ae-approval-head';
        const titleWrap = document.createElement('div');
        titleWrap.className = 'ae-approval-title-wrap';
        titleWrap.append(icon('shield', 'ae-approval-ico'));
        const h = document.createElement('strong');
        h.textContent = 'Предыдущий запрос уже закрыт';
        titleWrap.append(h);
        head.append(titleWrap);

        const body = document.createElement('p');
        body.className = 'ae-approval-summary';
        body.textContent = `В очереди ещё ожидает решений: ${ap.queue.length}. Открыть следующий запрос отдельно, чтобы не нажать случайно?`;

        const btns = document.createElement('div');
        btns.className = 'ae-approval-actions';
        const showNextBtn = document.createElement('button');
        showNextBtn.type = 'button';
        showNextBtn.className = 'ae-btn ae-btn-primary';
        showNextBtn.textContent = 'Показать следующий запрос';
        showNextBtn.addEventListener('click', () => store.showApprovalById(ap.queue[0].id));
        btns.append(showNextBtn);

        card.append(head, body, btns);
        root.replaceChildren(card);
        restoreFocus(focusBefore, card);
        return;
      }

      const view = ap.view;
      const item = view ? ap.queue.find((q) => q.id === view.id) : ap.queue[0];
      if (!item || !view) {
        root.hidden = true;
        root.replaceChildren();
        lastRenderKey = '';
        return;
      }

      const sending = ap.sending && ap.sending.has(item.id);
      const allowEnabled = Boolean(view.armed) && !sending;
      const highRisk = Boolean(item.highRisk || item.risk === 'high' || item.danger === 'high');
      const allowSession = item.allowSession !== false && !highRisk;

      const renderKey = `${view.seq}:${item.id}:${allowEnabled ? 1 : 0}:${sending ? 1 : 0}:${ap.queue.length}`;
      if (lastRenderKey === renderKey) {
        const cdExisting = root.querySelector('.ae-approval-countdown');
        if (cdExisting && item.autoCancelAt) {
          renderCountdownEl(cdExisting, item);
          timerId = setInterval(() => renderCountdownEl(cdExisting, item), 1000);
        }
        return;
      }
      lastRenderKey = renderKey;

      const focusBefore = focusSnapshot();
      const isNewRequest = Boolean(view.seq && view.seq !== announcedSeq);
      const card = document.createElement('div');
      card.className = highRisk ? 'ae-approval-card is-high-risk' : 'ae-approval-card';
      card.setAttribute('role', 'region');
      card.setAttribute('aria-labelledby', `aeApprovalTitle-${view.seq}`);
      card.setAttribute('aria-describedby', `aeApprovalSummary-${view.seq}`);
      card.tabIndex = -1;
      if (sending) card.setAttribute('aria-busy', 'true');

      const head = document.createElement('div');
      head.className = 'ae-approval-head';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'ae-approval-title-wrap';
      titleWrap.append(icon(highRisk ? 'alert' : 'shield', 'ae-approval-ico'));
      const titleEl = document.createElement('strong');
      titleEl.className = 'ae-approval-title';
      titleEl.id = `aeApprovalTitle-${view.seq}`;
      titleEl.textContent = scrub(item.actionTitle || toolTitle(item.tool || item.name) || 'Требуется подтверждение');
      titleWrap.append(titleEl);

      const meta = document.createElement('div');
      meta.className = 'ae-approval-meta';

      const riskTag = document.createElement('span');
      riskTag.className = highRisk ? 'ae-badge is-danger' : 'ae-badge is-warn';
      riskTag.textContent = highRisk ? 'Повышенный риск' : 'Нужно разрешение';
      meta.append(riskTag);

      if (ap.queue.length > 1) {
        const qTag = document.createElement('span');
        qTag.className = 'ae-badge';
        qTag.textContent = `1 из ${ap.queue.length}`;
        meta.append(qTag);
      }

      const countdown = document.createElement('span');
      countdown.className = 'ae-approval-countdown';
      countdown.setAttribute('aria-hidden', 'true');
      renderCountdownEl(countdown, item);
      meta.append(countdown);

      head.append(titleWrap, meta);

      const summary = document.createElement('p');
      summary.className = 'ae-approval-summary';
      summary.id = `aeApprovalSummary-${view.seq}`;
      summary.textContent = scrub(item.summary || item.reason || 'Ассистент запрашивает разрешение на выполнение этого шага.');

      card.append(head, summary);

      const humanLines = formatHumanDetails(item);
      if (humanLines.length) {
        const list = document.createElement('div');
        list.className = 'ae-approval-human';
        for (const text of humanLines) {
          const line = document.createElement('div');
          line.className = 'ae-approval-human-line';
          line.textContent = text;
          list.append(line);
        }
        card.append(list);
      }

      const previewTxt = formatPreview(item);
      if (previewTxt) {
        const detailsEl = document.createElement('details');
        detailsEl.className = 'ae-approval-details';
        if (item.diff || item.patch) detailsEl.open = true;
        const sumEl = document.createElement('summary');
        sumEl.textContent = 'Подробности';
        const pre = document.createElement('pre');
        pre.className = 'ae-approval-preview';
        pre.textContent = previewTxt;
        detailsEl.append(sumEl, pre);
        card.append(detailsEl);
      }

      const actions = document.createElement('div');
      actions.className = 'ae-approval-actions';

      const rejectBtn = document.createElement('button');
      rejectBtn.type = 'button';
      rejectBtn.className = 'ae-btn ae-btn-ghost';
      rejectBtn.dataset.decision = 'reject';
      rejectBtn.disabled = Boolean(sending);
      rejectBtn.textContent = 'Отклонить';
      rejectBtn.title = 'Отклонить запрос (Esc)';
      rejectBtn.setAttribute('aria-keyshortcuts', 'Escape');
      rejectBtn.addEventListener('click', () => {
        returnFocusToComposer = true;
        store.respondApproval('reject', view.seq);
      });

      const onceBtn = document.createElement('button');
      onceBtn.type = 'button';
      onceBtn.className = highRisk ? 'ae-btn ae-btn-danger' : 'ae-btn ae-btn-primary';
      onceBtn.dataset.decision = 'once';
      onceBtn.disabled = !allowEnabled;
      onceBtn.textContent = view.armed ? 'Разрешить один раз' : 'Разрешить…';
      onceBtn.addEventListener('click', () => {
        returnFocusToComposer = true;
        store.respondApproval('once', view.seq);
      });

      actions.append(rejectBtn);

      if (allowSession) {
        const sessBtn = document.createElement('button');
        sessBtn.type = 'button';
        sessBtn.className = 'ae-btn ae-btn-secondary';
        sessBtn.dataset.decision = 'session';
        sessBtn.disabled = !allowEnabled;
        sessBtn.textContent = 'На этот чат';
        sessBtn.addEventListener('click', () => {
          returnFocusToComposer = true;
          store.respondApproval('session', view.seq);
        });
        actions.append(sessBtn);
      }

      actions.append(onceBtn);

      // Живая область живёт всё время запроса: при новой заявке она говорит текст,
      // при перерисовке (взвод кнопок) остаётся пустой и не повторяет объявление.
      if (isNewRequest) announcedSeq = view.seq;
      card.append(makeAnnouncer(isNewRequest
        ? `Требуется подтверждение: ${titleEl.textContent}. ${summary.textContent}`
        : ''));
      card.append(actions);
      root.replaceChildren(card);

      if (focusBefore) restoreFocus(focusBefore, card);
      else if (isNewRequest && shouldTakeFocus()) card.focus({ preventScroll: true });

      if (item.autoCancelAt) {
        timerId = setInterval(() => renderCountdownEl(countdown, item), 1000);
      }
    }

    return { el: root, render };
  }

  window.NoxAetherApprovalCard = { createApprovalCard };
})();
