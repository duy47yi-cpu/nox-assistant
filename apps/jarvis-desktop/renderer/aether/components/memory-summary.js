/* «Сводка памяти» в стиле живого профиля Nox:
 * - связная персональная сводка на основе реальных записей памяти (без шаблонов и выдумок);
 * - индивидуальные вопросы «Узнать больше», открывающие чат с выбранным вопросом;
 * - нижняя строка «Спросить или обновить» (запомнить / забыть / задать вопрос);
 * - меню «···» для обновления, редактирования отдельных записей на всю ширину и очистки памяти. */
(() => {
  'use strict';

  function formatRelativeTime(iso) {
    const ms = iso ? Date.parse(iso) : NaN;
    if (!Number.isFinite(ms)) return 'Обновлено только что';
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 60) return 'Обновлено только что';
    const min = Math.floor(diffSec / 60);
    if (min < 60) return `Обновлено ${min} мин назад`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `Обновлено ${hr} ч назад`;
    return `Обновлено ${new Date(ms).toLocaleDateString('ru-RU')}`;
  }

  function openMemorySummaryModal({ store, bridge, onSendToChat, onChanged }) {
    const prev = document.getElementById('aeMemorySummaryBackdrop');
    if (prev) prev.remove();

    const { icon } = window.NoxAetherIcons;

    const backdrop = document.createElement('div');
    backdrop.id = 'aeMemorySummaryBackdrop';
    backdrop.className = 'lx-modal-backdrop ae-mem-backdrop';

    const modal = document.createElement('div');
    modal.className = 'lx-modal ae-mem-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Сводка памяти');

    let viewMode = 'summary'; // 'summary' | 'raw'
    let summaryData = null;
    let rawItems = [];
    let loading = true;
    let askBusy = false;
    let askReply = '';
    let menuOpen = false;
    let clearArmed = false;

    // ── Шапка ─────────────────────────────────────────────────────
    const head = document.createElement('div');
    head.className = 'ae-mem-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'ae-mem-head-left';
    const titleEl = document.createElement('h2');
    titleEl.className = 'ae-mem-title';
    titleEl.textContent = 'Сводка памяти';
    const updatedEl = document.createElement('span');
    updatedEl.className = 'ae-mem-updated';
    updatedEl.textContent = 'Загрузка…';
    titleWrap.append(titleEl, updatedEl);

    const headRight = document.createElement('div');
    headRight.className = 'ae-mem-head-right';

    const menuWrap = document.createElement('div');
    menuWrap.className = 'ae-mem-menu-wrap';

    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'ae-mem-icon-btn';
    menuBtn.title = 'Действия с памятью';
    menuBtn.setAttribute('aria-label', 'Действия с памятью');
    menuBtn.setAttribute('aria-haspopup', 'menu');
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.textContent = '···';

    const menuPop = document.createElement('div');
    menuPop.className = 'ae-mem-menu-pop';
    menuPop.setAttribute('role', 'menu');
    menuPop.hidden = true;

    menuWrap.append(menuBtn, menuPop);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ae-mem-icon-btn';
    closeBtn.title = 'Закрыть';
    closeBtn.setAttribute('aria-label', 'Закрыть');
    closeBtn.append(icon('x'));

    headRight.append(menuWrap, closeBtn);
    head.append(titleWrap, headRight);

    // ── Тело модального окна ──────────────────────────────────────
    const body = document.createElement('div');
    body.className = 'ae-mem-body';

    // ── Нижняя строка «Спросить или обновить» ─────────────────────
    const foot = document.createElement('div');
    foot.className = 'ae-mem-foot';

    const replyBanner = document.createElement('div');
    replyBanner.className = 'ae-mem-ask-reply';
    replyBanner.hidden = true;

    const askForm = document.createElement('form');
    askForm.className = 'ae-mem-ask-pill';
    const askInput = document.createElement('input');
    askInput.type = 'text';
    askInput.className = 'ae-mem-ask-input';
    askInput.placeholder = 'Спросить или обновить';
    askInput.setAttribute('aria-label', 'Спросить Nox о памяти или обновить запись');

    const askSend = document.createElement('button');
    askSend.type = 'submit';
    askSend.className = 'ae-mem-ask-send';
    askSend.title = 'Отправить';
    askSend.setAttribute('aria-label', 'Отправить');
    askSend.append(icon('arrowUp'));

    askForm.append(askInput, askSend);
    foot.append(replyBanner, askForm);

    modal.append(head, body, foot);
    backdrop.append(modal);
    document.body.append(backdrop);

    const lastFocus = document.activeElement;
    function close() {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('click', onDocClick, true);
      backdrop.remove();
      if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    }
    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (menuOpen) {
          menuOpen = false;
          syncMenu();
        } else {
          close();
        }
      }
    }
    function onDocClick(e) {
      if (menuOpen && !menuWrap.contains(e.target)) {
        menuOpen = false;
        syncMenu();
      }
    }
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('click', onDocClick, true);
    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      menuOpen = !menuOpen;
      clearArmed = false;
      syncMenu();
    });

    function syncMenu() {
      menuPop.hidden = !menuOpen;
      menuBtn.setAttribute('aria-expanded', String(menuOpen));
      if (!menuOpen) return;
      menuPop.replaceChildren();

      const mkItem = (label, onClick, danger = false) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.role = 'menuitem';
        b.className = danger ? 'ae-mem-menu-item is-danger' : 'ae-mem-menu-item';
        b.textContent = label;
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onClick();
        });
        return b;
      };

      menuPop.append(
        mkItem(viewMode === 'raw' ? 'Показать сводку' : `Все записи памяти (${rawItems.length})`, () => {
          viewMode = viewMode === 'raw' ? 'summary' : 'raw';
          menuOpen = false;
          syncMenu();
          renderBody();
        }),
        mkItem('Обновить сводку', async () => {
          menuOpen = false;
          syncMenu();
          await fetchAll(true);
        }),
        mkItem(clearArmed ? 'Точно очистить всю память?' : 'Очистить всю память', async () => {
          if (!clearArmed) {
            clearArmed = true;
            syncMenu();
            return;
          }
          clearArmed = false;
          menuOpen = false;
          syncMenu();
          if (bridge.has('memoryClear')) await bridge.call('memoryClear', true).catch(() => {});
          store.toast('Память очищена');
          if (typeof onChanged === 'function') onChanged();
          await fetchAll(true);
        }, true),
      );
    }

    function renderSummaryBody() {
      body.replaceChildren();
      if (loading) {
        const sk = document.createElement('div');
        sk.className = 'ae-mem-loading';
        sk.textContent = 'Собираю персональную сводку…';
        body.append(sk);
        return;
      }

      const sections = Array.isArray(summaryData?.sections) ? summaryData.sections : [];
      const suggestions = Array.isArray(summaryData?.suggestions) ? summaryData.suggestions : [];

      if (!sections.length) {
        const empty = document.createElement('div');
        empty.className = 'ae-mem-empty';
        const h = document.createElement('h3');
        h.textContent = 'Память пока чистая';
        const p = document.createElement('p');
        p.textContent = 'Расскажите Nox о себе внизу — например, «Меня зовут…», чем занимаетесь, что любите или как вам удобнее получать ответы. Сводка соберётся автоматически и подстроится под вас.';
        empty.append(h, p);
        body.append(empty);
        return;
      }

      const prose = document.createElement('div');
      prose.className = 'ae-mem-prose';
      for (const sec of sections) {
        const block = document.createElement('section');
        block.className = 'ae-mem-section';
        const h = document.createElement('h3');
        h.className = 'ae-mem-sec-title';
        h.textContent = sec.title;
        const p = document.createElement('p');
        p.className = 'ae-mem-sec-body';
        p.textContent = sec.body;
        block.append(h, p);
        prose.append(block);
      }
      body.append(prose);

      if (suggestions.length) {
        const more = document.createElement('section');
        more.className = 'ae-mem-more';
        const mh = document.createElement('h3');
        mh.className = 'ae-mem-sec-title';
        mh.textContent = 'Узнать больше';
        const list = document.createElement('div');
        list.className = 'ae-mem-suggest-list';
        for (const q of suggestions) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ae-mem-suggest-btn';
          const arrow = document.createElement('span');
          arrow.className = 'ae-mem-suggest-arrow';
          arrow.setAttribute('aria-hidden', 'true');
          arrow.textContent = '↳';
          const txt = document.createElement('span');
          txt.className = 'ae-mem-suggest-text';
          txt.textContent = q;
          btn.append(arrow, txt);
          btn.addEventListener('click', () => {
            close();
            if (typeof onSendToChat === 'function') {
              onSendToChat(q);
            } else {
              store.setRoute('chat');
              store.sendChatMessage(q, []);
            }
          });
          list.append(btn);
        }
        more.append(mh, list);
        body.append(more);
      }
    }

    function renderRawBody() {
      body.replaceChildren();
      const top = document.createElement('div');
      top.className = 'ae-mem-raw-bar';
      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'ae-btn ae-btn-ghost ae-btn-xs';
      backBtn.textContent = '← Назад к сводке';
      backBtn.addEventListener('click', () => {
        viewMode = 'summary';
        renderBody();
      });
      const cnt = document.createElement('span');
      cnt.className = 'ae-item-meta';
      cnt.textContent = `Записей: ${rawItems.length}`;
      top.append(backBtn, cnt);
      body.append(top);

      if (!rawItems.length) {
        const p = document.createElement('p');
        p.className = 'ae-muted';
        p.textContent = 'Записей памяти пока нет.';
        body.append(p);
        return;
      }

      const list = document.createElement('div');
      list.className = 'ae-mem-raw-list';
      for (const it of rawItems) {
        const card = document.createElement('div');
        card.className = 'ae-mem-raw-item';
        const ta = document.createElement('textarea');
        ta.className = 'ae-mem-raw-textarea';
        ta.rows = Math.max(1, Math.min(4, Math.ceil((it.text || '').length / 68)));
        ta.value = it.text || '';
        ta.setAttribute('aria-label', 'Текст записи памяти');
        ta.addEventListener('change', async () => {
          const val = ta.value.trim();
          if (!val || !bridge.has('memoryUpdate')) return;
          await bridge.call('memoryUpdate', it.id, { text: val }).catch(() => {});
          it.text = val;
          store.toast('Запись сохранена', 'ok');
          if (typeof onChanged === 'function') onChanged();
          await fetchSummaryOnly(true);
        });
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'ae-mem-icon-btn';
        del.title = 'Удалить запись';
        del.setAttribute('aria-label', 'Удалить запись памяти');
        del.append(icon('trash'));
        del.addEventListener('click', async () => {
          if (bridge.has('memoryRemove')) await bridge.call('memoryRemove', it.id).catch(() => {});
          if (typeof onChanged === 'function') onChanged();
          await fetchAll(true);
        });
        card.append(ta, del);
        list.append(card);
      }
      body.append(list);
    }

    function renderBody() {
      titleEl.textContent = viewMode === 'raw' ? 'Записи памяти' : 'Сводка памяти';
      updatedEl.textContent = loading
        ? 'Обновляю…'
        : formatRelativeTime(summaryData?.updatedAt);
      if (askReply) {
        replyBanner.hidden = false;
        replyBanner.textContent = askReply;
      } else {
        replyBanner.hidden = true;
      }
      if (viewMode === 'raw') renderRawBody();
      else renderSummaryBody();
    }

    async function fetchSummaryOnly(force = false) {
      if (bridge.has('memorySummary')) {
        const res = await bridge.call('memorySummary', { force }).catch(() => null);
        if (res && res.ok !== false) summaryData = res;
      }
    }

    async function fetchAll(force = false) {
      loading = true;
      renderBody();
      try {
        const [sumRes, listRes] = await Promise.all([
          bridge.has('memorySummary') ? bridge.call('memorySummary', { force }).catch(() => null) : null,
          bridge.has('memoryList') ? bridge.call('memoryList', { limit: 200 }).catch(() => null) : null,
        ]);
        rawItems = Array.isArray(listRes) ? listRes : (Array.isArray(listRes?.items) ? listRes.items : []);
        if (sumRes && sumRes.ok !== false) {
          summaryData = sumRes;
        } else {
          summaryData = {
            empty: rawItems.length === 0,
            count: rawItems.length,
            updatedAt: new Date().toISOString(),
            sections: rawItems.length ? [{ title: 'Что я о тебе помню', body: rawItems.map((x) => x.text).join('. ') }] : [],
            suggestions: [],
          };
        }
      } finally {
        loading = false;
        renderBody();
      }
    }

    askForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (askBusy) return;
      const text = askInput.value.trim();
      if (!text) return;
      if (!bridge.has('memoryAsk')) {
        close();
        if (typeof onSendToChat === 'function') onSendToChat(text);
        else { store.setRoute('chat'); store.sendChatMessage(text, []); }
        return;
      }
      askBusy = true;
      askSend.disabled = true;
      askInput.disabled = true;
      askReply = 'Обрабатываю…';
      renderBody();
      try {
        const res = await bridge.call('memoryAsk', text).catch((err) => ({ ok: false, error: bridge.errText(err) }));
        if (!res || res.ok === false) {
          askReply = (res && res.error) || 'Не удалось обновить память.';
        } else if (res.openInChat) {
          close();
          if (typeof onSendToChat === 'function') onSendToChat(res.prompt || text);
          else { store.setRoute('chat'); store.sendChatMessage(res.prompt || text, []); }
          return;
        } else {
          askInput.value = '';
          askReply = res.reply || 'Готово.';
          if (res.changed) {
            if (typeof onChanged === 'function') onChanged();
            await fetchAll(true);
          }
        }
      } finally {
        askBusy = false;
        askSend.disabled = false;
        askInput.disabled = false;
        renderBody();
        askInput.focus();
      }
    });

    fetchAll(false);
    askInput.focus();
    return { close };
  }

  window.NoxAetherMemorySummary = { openMemorySummaryModal };
})();
