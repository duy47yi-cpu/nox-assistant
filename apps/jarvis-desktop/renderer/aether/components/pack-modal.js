/* Окно просмотра и настройки пака команд (общее для «Команды → Паки» и «Дополнения → Команды»):
 * - показывает полный список команд внутри пака: название, голосовые фразы и действие/клавиши;
 * - позволяет снять галочки с ненужных команд, удалить установленные или установить только выбранные;
 * - позволяет внизу попросить Nox добавить новую команду в этот пак через ИИ-конструктор. */
(() => {
  'use strict';

  function formatStepsBadge(steps) {
    if (!Array.isArray(steps) || !steps.length) return '';
    const first = steps[0];
    const args = first?.args || {};
    if (first.tool === 'ui_keys' && args.keys) return String(args.keys).toUpperCase();
    if (first.tool === 'url_open' && args.url) {
      try { return new URL(args.url).hostname.replace(/^www\./, ''); } catch { return String(args.url).slice(0, 28); }
    }
    if (first.tool === 'app_open' && args.name) return `Запуск: ${args.name}`;
    if (first.tool === 'volume_set' && args.percent !== undefined) return `Звук ${args.percent}%`;
    if (first.tool === 'media_control' && args.action) return `Плеер: ${args.action}`;
    return steps.length > 1 ? `${steps.length} шагов` : (first.tool || '');
  }

  function openPackInspectorModal({ pack, store, bridge, onApplied, onDraftCreated }) {
    if (!pack) return null;
    const prev = document.getElementById('aePackModalBackdrop');
    if (prev) prev.remove();

    const { icon } = window.NoxAetherIcons;
    const cmds = Array.isArray(pack.commands) ? pack.commands : [];
    const initiallyInstalled = new Set(cmds.filter((c) => c.installed).map((c) => c.name));
    // Если ничего ещё не стоит — отмечаем все по умолчанию (удобно снять лишние и установить остальные).
    // Если часть или всё стоит — отмечаем ровно установленные (удобно добавить недостающие или снять ненужные).
    const checked = new Set(
      initiallyInstalled.size > 0
        ? [...initiallyInstalled]
        : cmds.map((c) => c.name)
    );

    const backdrop = document.createElement('div');
    backdrop.id = 'aePackModalBackdrop';
    backdrop.className = 'lx-modal-backdrop';

    const modal = document.createElement('div');
    modal.className = 'lx-modal ae-pack-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', `Пак команд: ${pack.title || pack.id}`);

    // ── Шапка ─────────────────────────────────────────────────────
    const head = document.createElement('div');
    head.className = 'lx-modal-head ae-pack-head';
    const titleBox = document.createElement('div');
    const h = document.createElement('h3');
    h.className = 'lx-modal-title';
    h.textContent = pack.title || pack.id;
    const sub = document.createElement('p');
    sub.className = 'ae-item-meta ae-pack-sub';
    sub.textContent = pack.hint || pack.description || '';
    titleBox.append(h, sub);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lx-icon-btn';
    closeBtn.setAttribute('aria-label', 'Закрыть');
    closeBtn.append(icon('x'));
    head.append(titleBox, closeBtn);

    // ── Панель выбора ─────────────────────────────────────────────
    const bar = document.createElement('div');
    bar.className = 'ae-pack-bar';
    const countMeta = document.createElement('span');
    countMeta.className = 'ae-item-meta';
    const toggleAllBtn = document.createElement('button');
    toggleAllBtn.type = 'button';
    toggleAllBtn.className = 'ae-btn ae-btn-ghost ae-btn-xs';
    bar.append(countMeta, toggleAllBtn);

    // ── Список команд ─────────────────────────────────────────────
    const listWrap = document.createElement('div');
    listWrap.className = 'ae-pack-cmd-list';

    const checkboxes = new Map();
    for (const c of cmds) {
      const row = document.createElement('label');
      row.className = c.installed ? 'ae-pack-cmd-row is-installed' : 'ae-pack-cmd-row';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'ae-pack-cmd-cb';
      cb.checked = checked.has(c.name);
      cb.addEventListener('change', () => {
        if (cb.checked) checked.add(c.name);
        else checked.delete(c.name);
        syncFooter();
      });
      checkboxes.set(c.name, cb);

      const main = document.createElement('div');
      main.className = 'ae-pack-cmd-main';
      const top = document.createElement('div');
      top.className = 'ae-pack-cmd-top';
      const nm = document.createElement('strong');
      nm.className = 'ae-pack-cmd-name';
      nm.textContent = c.name;
      top.append(nm);
      if (c.installed) {
        const tag = document.createElement('span');
        tag.className = 'ae-badge is-ok';
        tag.textContent = 'установлена';
        top.append(tag);
      }

      const phrases = Array.isArray(c.phrases) && c.phrases.length ? c.phrases : (c.phrase ? [c.phrase] : []);
      const ph = document.createElement('span');
      ph.className = 'ae-pack-cmd-phrases';
      ph.textContent = phrases.length ? `Сказать: ${phrases.slice(0, 3).map((p) => `«${p}»`).join(', ')}` : '';
      main.append(top, ph);

      const actBadge = formatStepsBadge(c.steps);
      row.append(cb, main);
      if (actBadge) {
        const kbd = document.createElement('span');
        kbd.className = 'ae-pack-cmd-kbd';
        kbd.textContent = actBadge;
        row.append(kbd);
      }
      listWrap.append(row);
    }

    // ── Попросить Nox добавить команду в этот пак ─────────────────
    const aiBox = document.createElement('form');
    aiBox.className = 'ae-pack-ai-box';
    const aiLbl = document.createElement('label');
    aiLbl.className = 'ae-pack-ai-label';
    aiLbl.textContent = `Попросить Nox добавить свою команду в «${pack.title || pack.id}»`;
    const aiRow = document.createElement('div');
    aiRow.className = 'ae-pack-ai-row';
    const aiInput = document.createElement('input');
    aiInput.type = 'text';
    aiInput.className = 'lx-input';
    aiInput.placeholder = 'Например: закрепить вкладку или сделать скриншот окна';
    const aiBtn = document.createElement('button');
    aiBtn.type = 'submit';
    aiBtn.className = 'ae-btn ae-btn-secondary ae-btn-sm';
    aiBtn.append(icon('sparkles'), document.createTextNode('Собрать с Nox'));
    aiRow.append(aiInput, aiBtn);
    aiBox.append(aiLbl, aiRow);

    // ── Подвал с кнопками применения ──────────────────────────────
    const foot = document.createElement('div');
    foot.className = 'ae-pack-foot';

    const leftFoot = document.createElement('div');
    leftFoot.className = 'ae-pack-foot-left';
    const removeAllBtn = document.createElement('button');
    removeAllBtn.type = 'button';
    removeAllBtn.className = 'ae-btn ae-btn-ghost ae-btn-sm';
    removeAllBtn.textContent = 'Удалить все из пака';
    removeAllBtn.hidden = initiallyInstalled.size === 0;
    leftFoot.append(removeAllBtn);

    const rightFoot = document.createElement('div');
    rightFoot.className = 'ae-pack-foot-right';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ae-btn ae-btn-ghost ae-btn-sm';
    cancelBtn.textContent = 'Отмена';
    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'ae-btn ae-btn-primary ae-btn-sm';
    rightFoot.append(cancelBtn, applyBtn);
    foot.append(leftFoot, rightFoot);

    modal.append(head, bar, listWrap, aiBox, foot);
    backdrop.append(modal);
    document.body.append(backdrop);

    const lastFocus = document.activeElement;
    function close() {
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    }
    document.addEventListener('keydown', onKey, true);
    closeBtn.addEventListener('click', close);
    cancelBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

    function computeDiff() {
      const toAdd = [];
      const toRemove = [];
      for (const c of cmds) {
        const want = checked.has(c.name);
        const have = initiallyInstalled.has(c.name);
        if (want && !have) toAdd.push(c.name);
        if (!want && have) toRemove.push(c.name);
      }
      return { toAdd, toRemove };
    }

    function syncFooter() {
      const allChecked = cmds.length > 0 && checked.size === cmds.length;
      toggleAllBtn.textContent = allChecked ? 'Снять все' : 'Выбрать все';
      countMeta.textContent = `Выбрано ${checked.size} из ${cmds.length} · установлено ${initiallyInstalled.size}`;
      const { toAdd, toRemove } = computeDiff();
      if (toAdd.length === 0 && toRemove.length === 0) {
        applyBtn.disabled = true;
        applyBtn.textContent = initiallyInstalled.size === cmds.length ? 'Всё установлено' : 'Нет изменений';
      } else {
        applyBtn.disabled = false;
        if (initiallyInstalled.size === 0) {
          applyBtn.textContent = `Установить выбранные (${toAdd.length})`;
        } else {
          const parts = [];
          if (toAdd.length) parts.push(`+${toAdd.length}`);
          if (toRemove.length) parts.push(`−${toRemove.length}`);
          applyBtn.textContent = `Применить (${parts.join(' / ')})`;
        }
      }
    }

    toggleAllBtn.addEventListener('click', () => {
      const allChecked = checked.size === cmds.length;
      checked.clear();
      for (const c of cmds) {
        if (!allChecked) checked.add(c.name);
        const cb = checkboxes.get(c.name);
        if (cb) cb.checked = !allChecked;
      }
      syncFooter();
    });

    async function runApply(includeNames, removeNames) {
      if (!bridge.has('installPack')) return;
      applyBtn.disabled = true;
      removeAllBtn.disabled = true;
      try {
        const res = await bridge.call('installPack', {
          id: pack.id,
          includeNames,
          removeNames,
        });
        if (!res || res.ok === false) throw new Error((res && res.error) || 'Не удалось обновить пак');
        const msgParts = [];
        if (res.added) msgParts.push(`добавлено: ${res.added}`);
        if (res.removed) msgParts.push(`удалено: ${res.removed}`);
        store.toast(msgParts.length ? `«${pack.title}»: ${msgParts.join(', ')}` : `Пак «${pack.title}» обновлён`, 'ok');
        close();
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(new CustomEvent('nox:commands-updated'));
        }
        if (typeof onApplied === 'function') await onApplied(res);
      } catch (err) {
        applyBtn.disabled = false;
        removeAllBtn.disabled = false;
        store.toast(bridge.errText(err), 'error');
      }
    }

    applyBtn.addEventListener('click', () => {
      const { toAdd, toRemove } = computeDiff();
      runApply(toAdd, toRemove);
    });

    removeAllBtn.addEventListener('click', () => {
      runApply([], [...initiallyInstalled]);
    });

    aiBox.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const text = aiInput.value.trim();
      if (!text) {
        aiInput.focus();
        return;
      }
      if (!bridge.has('buildCommandFromText')) {
        store.toast('Сборка команд через ИИ недоступна', 'error');
        return;
      }
      aiBtn.disabled = true;
      aiBtn.textContent = 'Собираю…';
      try {
        const prompt = `${text} (для пака «${pack.title || pack.id}»)`;
        const res = await bridge.call('buildCommandFromText', { text: prompt });
        if (!res || res.ok === false || !res.command) {
          throw new Error((res && res.error) || 'Не удалось собрать команду — уточните действие');
        }
        const draftCmd = { ...res.command, folder: res.command.folder || pack.title || '' };
        close();
        if (typeof onDraftCreated === 'function') {
          onDraftCreated(draftCmd);
        } else {
          store.toast(`Команда «${draftCmd.name}» собрана`, 'ok');
        }
      } catch (err) {
        aiBtn.disabled = false;
        aiBtn.replaceChildren(icon('sparkles'), document.createTextNode('Собрать с Nox'));
        store.toast(bridge.errText(err), 'error');
      }
    });

    syncFooter();
    return { close };
  }

  window.NoxAetherPackModal = { openPackInspectorModal };
})();
