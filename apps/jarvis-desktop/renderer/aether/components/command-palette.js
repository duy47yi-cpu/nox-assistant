/* Быстрая палитра действий Ctrl+K (Nox Aether):
 * мгновенный поиск по сохранённым командам, столам, разделам, темам и быстрым действиям.
 * Без задержек анимации, с полной поддержкой клавиатуры (↑/↓/Enter/Esc). */
(() => {
  'use strict';

  function createCommandPalette({ store, bridge, onOpenSettings, onOpenExtensions, onOpenDesk, getDesks }) {
    const { icon } = window.NoxAetherIcons;
    const T = window.JarvisTheme;

    const backdrop = document.createElement('div');
    backdrop.id = 'aeCommandPaletteBackdrop';
    backdrop.className = 'ae-pal-backdrop';
    backdrop.hidden = true;
    backdrop.setAttribute('role', 'presentation');

    const dialog = document.createElement('div');
    dialog.className = 'ae-pal-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', 'Быстрые действия Nox');

    const head = document.createElement('div');
    head.className = 'ae-pal-head';
    const inp = document.createElement('input');
    inp.type = 'search';
    inp.className = 'ae-pal-input';
    inp.placeholder = 'Команда, стол, раздел или тема…';
    inp.setAttribute('aria-label', 'Поиск быстрого действия');
    const escHint = document.createElement('kbd');
    escHint.className = 'ae-pal-kbd';
    escHint.textContent = 'Esc';
    head.append(icon('search'), inp, escHint);

    const list = document.createElement('div');
    list.className = 'ae-pal-list';
    list.setAttribute('role', 'listbox');

    dialog.append(head, list);
    backdrop.append(dialog);

    let lastFocus = null;
    let allItems = [];
    let filtered = [];
    let activeIdx = 0;

    async function buildItems() {
      const items = [];

      // 1. Быстрые действия
      items.push(
        { group: 'Действия', title: 'Новый чат', hint: 'Ctrl+N', glyph: 'plus', run: () => { store.createNewChat(); store.setRoute('chat'); } },
        { group: 'Действия', title: 'Обвести область экрана', hint: 'Скриншот в чат', glyph: 'target', run: async () => {
          if (!bridge.has('pickRegion')) return;
          const res = await bridge.call('pickRegion').catch(() => null);
          if (res?.ok && !res.cancelled) {
            store.setRoute('chat');
            await store.sendChatMessage(`Объясни, что я обвёл на экране (${res.label}): что это и как решить?`, []);
          }
        } },
        { group: 'Действия', title: store.state.settings?.quiet ? 'Выключить тихий режим' : 'Включить тихий режим', hint: 'Звук', glyph: 'volume', run: () => store.setSetting('quiet', !store.state.settings?.quiet) },
        { group: 'Действия', title: 'Открыть расширения (буфер, вставки, перерывы)', hint: 'Дополнения', glyph: 'layers', run: () => {
          if (typeof onOpenExtensions === 'function') onOpenExtensions();
          else store.setRoute('mcp');
        } },
      );

      // 2. Разделы
      items.push(
        { group: 'Разделы', title: 'Главная и виджеты', hint: 'Столы', glyph: 'home', run: () => store.setRoute('personal') },
        { group: 'Разделы', title: 'Чат Nox AI', hint: 'Диалог', glyph: 'chat', run: () => store.setRoute('chat') },
        { group: 'Разделы', title: 'Готовые команды', hint: 'Автоматизация', glyph: 'commands', run: () => store.setRoute('commands') },
        { group: 'Разделы', title: 'Дополнения и плагины', hint: 'MCP', glyph: 'mcp', run: () => store.setRoute('mcp') },
        { group: 'Разделы', title: 'Настройки → Оформление и темы', hint: 'Дизайн', glyph: 'palette', run: () => onOpenSettings && onOpenSettings('appearance') },
        { group: 'Разделы', title: 'Настройки → Память и календарь', hint: 'Планы', glyph: 'file', run: () => onOpenSettings && onOpenSettings('memory') },
      );

      // 3. Рабочие столы
      const desks = typeof getDesks === 'function' ? getDesks() : [];
      for (const d of desks) {
        items.push({
          group: 'Столы',
          title: `Стол: ${d.name}`,
          hint: `${(d.widgets || []).length} видж.`,
          glyph: 'personal',
          run: () => {
            store.setRoute('personal');
            if (typeof onOpenDesk === 'function') onOpenDesk(d.id);
          },
        });
      }

      // 4. Сохранённые команды пользователя
      if (bridge.has('listCommands')) {
        const cmds = await bridge.call('listCommands').catch(() => []);
        for (const c of (Array.isArray(cmds) ? cmds : []).slice(0, 40)) {
          if (!c || !c.id || !c.name) continue;
          items.push({
            group: 'Команды',
            title: c.name,
            hint: (c.phrases && c.phrases[0]) || 'Запустить',
            glyph: 'play',
            run: async () => {
              if (!bridge.has('runCommand')) return;
              const r = await bridge.call('runCommand', c.id).catch(() => null);
              store.toast(r?.ok === false ? (r.error || 'Не удалось запустить') : `Команда «${c.name}» запущена`, r?.ok === false ? 'error' : 'ok');
            },
          });
        }
      }

      // 5. Популярные темы
      if (T && Array.isArray(T.ALL_IDS)) {
        const quickThemes = [
          ['dark', 'Тёмная (Nox)'], ['liquid', 'Жидкое стекло'], ['frost', 'Матовое стекло'],
          ['oled', 'Глубокая чёрная'], ['midnight', 'Полночь'], ['dusk', 'Сумерки'],
          ['obsidian', 'Обсидиан'], ['paper', 'Бумага'], ['snow', 'Снег'], ['nord', 'Фьорд'],
        ];
        for (const [id, name] of quickThemes) {
          if (!T.ALL_IDS.includes(id)) continue;
          items.push({
            group: 'Темы',
            title: `Тема: ${name}`,
            hint: id,
            glyph: 'palette',
            run: () => {
              try { localStorage.setItem('jarvis.theme', JSON.stringify(id)); } catch { /* ignore */ }
              T.apply(id);
              document.dispatchEvent(new Event('jarvis:themechange'));
              store.toast(`Тема «${name}»`, 'ok');
            },
          });
        }
      }

      return items;
    }

    function paint() {
      const q = inp.value.trim().toLowerCase();
      filtered = q
        ? allItems.filter((it) => `${it.title} ${it.hint} ${it.group}`.toLowerCase().includes(q))
        : allItems.slice(0, 14);
      if (activeIdx >= filtered.length) activeIdx = Math.max(0, filtered.length - 1);

      list.replaceChildren();
      if (!filtered.length) {
        const emp = document.createElement('p');
        emp.className = 'ae-pal-empty';
        emp.textContent = 'Ничего не найдено';
        list.append(emp);
        return;
      }

      let lastGroup = '';
      filtered.forEach((item, idx) => {
        if (item.group !== lastGroup) {
          lastGroup = item.group;
          const g = document.createElement('div');
          g.className = 'ae-pal-group';
          g.textContent = item.group;
          list.append(g);
        }
        const row = document.createElement('button');
        row.type = 'button';
        row.role = 'option';
        row.className = idx === activeIdx ? 'ae-pal-item is-active' : 'ae-pal-item';
        row.setAttribute('aria-selected', String(idx === activeIdx));
        const main = document.createElement('span');
        main.className = 'ae-pal-item-main';
        main.append(icon(item.glyph), document.createTextNode(item.title));
        const hint = document.createElement('span');
        hint.className = 'ae-pal-item-hint';
        hint.textContent = item.hint || '';
        row.append(main, hint);
        row.addEventListener('mouseenter', () => {
          activeIdx = idx;
          syncSelection();
        });
        row.addEventListener('click', () => runItem(item));
        list.append(row);
      });
    }

    function syncSelection() {
      const rows = list.querySelectorAll('.ae-pal-item');
      rows.forEach((el, i) => {
        const on = i === activeIdx;
        el.classList.toggle('is-active', on);
        el.setAttribute('aria-selected', String(on));
        if (on) el.scrollIntoView({ block: 'nearest' });
      });
    }

    function runItem(item) {
      close();
      if (item && typeof item.run === 'function') item.run();
    }

    function onDocKey(e) {
      if (backdrop.hidden) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }

    async function open() {
      if (!backdrop.hidden) return;
      lastFocus = document.activeElement;
      inp.value = '';
      activeIdx = 0;
      backdrop.hidden = false;
      document.addEventListener('keydown', onDocKey, true);
      allItems = await buildItems();
      paint();
      inp.focus();
    }

    function close() {
      if (backdrop.hidden) return;
      document.removeEventListener('keydown', onDocKey, true);
      backdrop.hidden = true;
      if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    }

    inp.addEventListener('input', () => { activeIdx = 0; paint(); });
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (filtered.length) {
          activeIdx = (activeIdx + 1) % filtered.length;
          syncSelection();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (filtered.length) {
          activeIdx = (activeIdx - 1 + filtered.length) % filtered.length;
          syncSelection();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (filtered[activeIdx]) runItem(filtered[activeIdx]);
      }
    });

    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

    return {
      el: backdrop,
      open,
      close,
      isOpen: () => !backdrop.hidden,
    };
  }

  window.NoxAetherCommandPalette = { createCommandPalette };
})();
