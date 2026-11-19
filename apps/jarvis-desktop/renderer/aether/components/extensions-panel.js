/* Вкладка «Расширения» раздела «Дополнения» (Nox Aether):
 * - История буфера обмена (поиск, пауза, срок хранения, очистка)
 * - Быстрые вставки (сниппеты + поле живой проверки триггеров)
 * - Уборка загрузок и состояние диска (анализ + подтверждённое удаление)
 * - Перерывы и забота о глазах (20-20-20, разминка, вода, учёт за день)
 * - Помощник текста и диктовка в любое поле (Ctrl+Alt+D)
 * - Скриншот области экрана и состояние моста браузера */
(() => {
  'use strict';

  const BREAKS_KEY = 'aether.extensions.breaks.v1';

  function loadBreakPrefs() {
    const today = new Date().toISOString().slice(0, 10);
    const def = { eyes: true, stretch: true, water: false, date: today, done: 0, skipped: 0 };
    try {
      const raw = JSON.parse(localStorage.getItem(BREAKS_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return def;
      return {
        eyes: raw.eyes !== false,
        stretch: raw.stretch !== false,
        water: raw.water === true,
        date: raw.date === today ? today : today,
        done: raw.date === today ? Number(raw.done) || 0 : 0,
        skipped: raw.date === today ? Number(raw.skipped) || 0 : 0,
      };
    } catch { return def; }
  }
  function saveBreakPrefs(p) {
    try { localStorage.setItem(BREAKS_KEY, JSON.stringify(p)); } catch { /* ignore */ }
  }

  function fmtBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '—';
    const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
    let v = bytes;
    let u = 0;
    while (v >= 1024 && u < units.length - 1) { v /= 1024; u += 1; }
    return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
  }

  function createExtensionsPanel({ store, bridge, onSendPrompt }) {
    const { icon } = window.NoxAetherIcons;

    const root = document.createElement('div');
    root.className = 'ae-ext-wrap';

    let activeSub = 'clipboard'; // 'clipboard' | 'snippets' | 'downloads' | 'breaks' | 'text' | 'screen'
    let clipState = null;
    let clipItems = [];
    let clipQuery = '';
    let snippets = [];
    let diskInfo = null;
    let dlReport = null;
    let dlMinAge = 30;
    let dlSelected = new Set();
    let dlConfirmOpen = false;
    let browserInfo = null;
    let breakTestVisible = false;

    const SUB_DEFS = [
      ['clipboard', 'Буфер обмена', 'copy'],
      ['snippets', 'Быстрые вставки', 'keyboard'],
      ['downloads', 'Уборка загрузок', 'archive'],
      ['breaks', 'Перерывы', 'clock'],
      ['text', 'Помощник текста', 'pencil'],
      ['screen', 'Экран и браузер', 'target'],
    ];

    const nav = document.createElement('div');
    nav.className = 'ae-ext-nav';
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', 'Встроенные расширения');

    const navBtns = new Map();
    for (const [id, label, glyph] of SUB_DEFS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ae-ext-nav-btn';
      b.dataset.ext = id;
      b.setAttribute('role', 'tab');
      b.append(icon(glyph), document.createTextNode(label));
      b.addEventListener('click', () => {
        activeSub = id;
        dlConfirmOpen = false;
        loadSub(id);
      });
      navBtns.set(id, b);
      nav.append(b);
    }

    const body = document.createElement('div');
    body.className = 'ae-ext-body';
    root.append(nav, body);

    function syncNav() {
      for (const [id, b] of navBtns.entries()) {
        const on = id === activeSub;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', String(on));
      }
    }

    function sendToChat(promptText) {
      if (typeof onSendPrompt === 'function') {
        onSendPrompt(promptText);
      } else {
        store.setDraftText(promptText);
        store.setRoute('chat');
      }
    }

    function makeSwitch(label, desc, checked, onChange) {
      const row = document.createElement('label');
      row.className = 'ae-set-row ae-ext-switch-row';
      const txt = document.createElement('div');
      txt.className = 'ae-set-text';
      const st = document.createElement('strong');
      st.textContent = label;
      txt.append(st);
      if (desc) {
        const d = document.createElement('span');
        d.className = 'ae-item-meta';
        d.textContent = desc;
        txt.append(d);
      }
      const sw = document.createElement('span');
      sw.className = 'lx-toggle-wrap';
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.className = 'lx-toggle-input';
      inp.checked = Boolean(checked);
      inp.setAttribute('role', 'switch');
      inp.setAttribute('aria-checked', String(Boolean(checked)));
      const track = document.createElement('span');
      track.className = 'lx-toggle-track';
      inp.addEventListener('change', () => {
        inp.setAttribute('aria-checked', String(inp.checked));
        onChange(inp.checked);
      });
      sw.append(inp, track);
      row.append(txt, sw);
      return row;
    }

    function renderClipboard() {
      const card = document.createElement('div');
      card.className = 'lx-card ae-ext-card';

      const head = document.createElement('div');
      head.className = 'ae-ext-head';
      const h = document.createElement('h3');
      h.className = 'lx-card-title';
      h.textContent = 'История буфера обмена';
      const acts = document.createElement('div');
      acts.className = 'ae-head-actions';

      const paused = Boolean(clipState?.paused);
      const pauseBtn = document.createElement('button');
      pauseBtn.type = 'button';
      pauseBtn.className = 'ae-btn ae-btn-secondary ae-btn-xs';
      pauseBtn.textContent = paused ? 'Возобновить запись' : 'Пауза';
      pauseBtn.addEventListener('click', async () => {
        const fn = paused ? 'clipboardHistoryResume' : 'clipboardHistoryPause';
        if (bridge.has(fn)) await bridge.call(fn).catch(() => {});
        await loadSub('clipboard');
      });

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'ae-btn ae-btn-ghost ae-btn-xs';
      clearBtn.textContent = 'Очистить всё';
      clearBtn.disabled = !clipItems.length;
      clearBtn.addEventListener('click', async () => {
        if (bridge.has('clipboardHistoryClear')) await bridge.call('clipboardHistoryClear').catch(() => {});
        store.toast('История буфера очищена');
        await loadSub('clipboard');
      });
      acts.append(pauseBtn, clearBtn);
      head.append(h, acts);

      const enabled = store.state.settings?.clipboardHistory === true;
      const enableRow = makeSwitch(
        'Запоминать скопированный текст',
        'Хранится только на вашем компьютере. Пароли не сохраняются.',
        enabled,
        async (v) => {
          await store.setSetting('clipboardHistory', v);
          await loadSub('clipboard');
        },
      );

      const controls = document.createElement('div');
      controls.className = 'ae-ext-toolbar';
      const search = document.createElement('input');
      search.type = 'search';
      search.className = 'lx-input';
      search.placeholder = 'Поиск по буферу…';
      search.value = clipQuery;
      search.addEventListener('input', async () => {
        clipQuery = search.value;
        if (bridge.has('clipboardHistoryList')) {
          const r = await bridge.call('clipboardHistoryList', { limit: 40, query: clipQuery.trim() || null }).catch(() => null);
          clipItems = Array.isArray(r?.items) ? r.items : [];
          renderClipList();
        }
      });

      const ttlSel = document.createElement('select');
      ttlSel.className = 'lx-select ae-ext-ttl';
      ttlSel.setAttribute('aria-label', 'Срок хранения записей');
      const curTtl = clipState?.ttlMs ?? 86400000;
      for (const [ms, label] of [
        ['3600000', 'Хранить 1 час'],
        ['86400000', 'Хранить 1 день'],
        ['604800000', 'Хранить 7 дней'],
        ['null', 'Без срока'],
      ]) {
        const opt = new Option(label, ms);
        if ((ms === 'null' && curTtl === null) || Number(ms) === curTtl) opt.selected = true;
        ttlSel.add(opt);
      }
      ttlSel.addEventListener('change', async () => {
        if (!bridge.has('clipboardHistoryTtl')) return;
        const val = ttlSel.value === 'null' ? null : Number(ttlSel.value);
        await bridge.call('clipboardHistoryTtl', val).catch(() => {});
        store.toast('Срок хранения обновлён', 'ok');
      });
      controls.append(search, ttlSel);

      const listHost = document.createElement('div');
      listHost.className = 'ae-ext-list';

      function renderClipList() {
        listHost.replaceChildren();
        if (!clipItems.length) {
          const emp = document.createElement('p');
          emp.className = 'ae-muted';
          emp.textContent = enabled
            ? (clipQuery ? 'По запросу ничего не найдено.' : 'Скопируйте любой текст — он появится здесь.')
            : 'Включите переключатель выше, чтобы вести историю буфера.';
          listHost.append(emp);
          return;
        }
        for (const it of clipItems) {
          const row = document.createElement('div');
          row.className = 'ae-ext-item';
          const txt = document.createElement('div');
          txt.className = 'ae-ext-item-text';
          txt.textContent = it.text || '';
          const rowActs = document.createElement('div');
          rowActs.className = 'ae-ext-item-acts';
          const toChat = document.createElement('button');
          toChat.type = 'button';
          toChat.className = 'ae-btn ae-btn-secondary ae-btn-xs';
          toChat.textContent = 'В чат';
          toChat.addEventListener('click', () => sendToChat(it.text || ''));
          const rm = document.createElement('button');
          rm.type = 'button';
          rm.className = 'ae-btn ae-btn-ghost ae-btn-xs';
          rm.setAttribute('aria-label', 'Удалить запись');
          rm.append(icon('trash'));
          rm.addEventListener('click', async () => {
            if (bridge.has('clipboardHistoryRemove')) await bridge.call('clipboardHistoryRemove', it.id).catch(() => {});
            await loadSub('clipboard');
          });
          rowActs.append(toChat, rm);
          row.append(txt, rowActs);
          listHost.append(row);
        }
      }

      renderClipList();
      card.append(head, enableRow, controls, listHost);
      body.replaceChildren(card);
    }

    function renderSnippets() {
      const wrap = document.createElement('div');
      wrap.className = 'ae-stack';

      const formCard = document.createElement('div');
      formCard.className = 'lx-card ae-ext-card';
      const h = document.createElement('h3');
      h.className = 'lx-card-title';
      h.textContent = 'Быстрые вставки';
      const hint = document.createElement('p');
      hint.className = 'ae-item-meta';
      hint.textContent = 'Задайте короткий триггер (например /почта или ;адрес) и готовый текст, который раскрывается в один клик.';

      const form = document.createElement('form');
      form.className = 'ae-ext-snip-form';
      const trigInp = document.createElement('input');
      trigInp.type = 'text';
      trigInp.className = 'lx-input';
      trigInp.placeholder = 'Триггер, например /почта';
      trigInp.maxLength = 40;
      const textInp = document.createElement('input');
      textInp.type = 'text';
      textInp.className = 'lx-input';
      textInp.placeholder = 'Текст, который подставится';
      textInp.maxLength = 500;
      const addBtn = document.createElement('button');
      addBtn.type = 'submit';
      addBtn.className = 'ae-btn ae-btn-primary ae-btn-sm';
      addBtn.textContent = 'Добавить';
      form.append(trigInp, textInp, addBtn);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const trigger = trigInp.value.trim();
        const text = textInp.value.trim();
        if (!trigger || !text) {
          store.toast('Укажите и триггер, и текст вставки', 'error');
          return;
        }
        if (!bridge.has('snippetsSave')) return;
        const r = await bridge.call('snippetsSave', { trigger, text }).catch(() => null);
        if (r?.ok) {
          trigInp.value = '';
          textInp.value = '';
          store.toast(`Вставка «${trigger}» сохранена`, 'ok');
          await loadSub('snippets');
        } else {
          store.toast(r?.error || 'Не удалось сохранить вставку', 'error');
        }
      });

      const listHost = document.createElement('div');
      listHost.className = 'ae-ext-list';
      if (!snippets.length) {
        const emp = document.createElement('p');
        emp.className = 'ae-muted';
        emp.textContent = 'Сохранённых вставок пока нет.';
        listHost.append(emp);
      } else {
        for (const sn of snippets) {
          const row = document.createElement('div');
          row.className = 'ae-ext-item';
          const main = document.createElement('div');
          main.className = 'ae-ext-snip-main';
          const code = document.createElement('code');
          code.className = 'ae-ext-trigger';
          code.textContent = sn.trigger;
          const val = document.createElement('span');
          val.className = 'ae-ext-item-text';
          val.textContent = sn.text;
          main.append(code, val);

          const acts = document.createElement('div');
          acts.className = 'ae-ext-item-acts';
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'ae-btn ae-btn-secondary ae-btn-xs';
          copyBtn.textContent = 'В буфер';
          copyBtn.addEventListener('click', async () => {
            if (!bridge.has('snippetsInsert')) return;
            const r = await bridge.call('snippetsInsert', sn.id, true).catch(() => null);
            store.toast(r?.ok === false ? (r.error || 'Не удалось скопировать') : 'Текст скопирован в буфер', r?.ok === false ? 'error' : 'ok');
          });
          const rm = document.createElement('button');
          rm.type = 'button';
          rm.className = 'ae-btn ae-btn-ghost ae-btn-xs';
          rm.setAttribute('aria-label', `Удалить ${sn.trigger}`);
          rm.append(icon('trash'));
          rm.addEventListener('click', async () => {
            if (bridge.has('snippetsRemove')) await bridge.call('snippetsRemove', sn.id).catch(() => {});
            await loadSub('snippets');
          });
          acts.append(copyBtn, rm);
          row.append(main, acts);
          listHost.append(row);
        }
      }
      formCard.append(h, hint, form, listHost);

      // Поле живой проверки (как в Luxify 2.4 «Проверка»)
      const testCard = document.createElement('div');
      testCard.className = 'lx-card ae-ext-card';
      const th = document.createElement('h3');
      th.className = 'lx-card-title';
      th.textContent = 'Проверка вставок';
      const tdesc = document.createElement('p');
      tdesc.className = 'ae-item-meta';
      tdesc.textContent = 'Наберите любой свой триггер и нажмите пробел — он сразу раскроется в поле ниже.';
      const testInp = document.createElement('textarea');
      testInp.className = 'ae-w-scratch';
      testInp.rows = 3;
      testInp.placeholder = 'Попробуйте ввести триггер и пробел…';
      testInp.addEventListener('input', () => {
        let v = testInp.value;
        for (const sn of snippets) {
          if (!sn.trigger) continue;
          const needle = `${sn.trigger} `;
          if (v.includes(needle)) {
            v = v.split(needle).join(`${sn.text} `);
            testInp.value = v;
            store.toast(`Раскрыта вставка «${sn.trigger}»`, 'ok');
            break;
          }
        }
      });
      testCard.append(th, tdesc, testInp);

      wrap.append(formCard, testCard);
      body.replaceChildren(wrap);
    }

    function renderDownloads() {
      const card = document.createElement('div');
      card.className = 'lx-card ae-ext-card';
      const head = document.createElement('div');
      head.className = 'ae-ext-head';
      const h = document.createElement('h3');
      h.className = 'lx-card-title';
      h.textContent = 'Уборка папки «Загрузки»';

      const controls = document.createElement('div');
      controls.className = 'ae-head-actions';
      const ageSel = document.createElement('select');
      ageSel.className = 'lx-select ae-ext-ttl';
      for (const [d, lbl] of [[7, 'Старше 7 дней'], [30, 'Старше 30 дней'], [90, 'Старше 90 дней']]) {
        const o = new Option(lbl, String(d));
        if (d === dlMinAge) o.selected = true;
        ageSel.add(o);
      }
      ageSel.addEventListener('change', () => {
        dlMinAge = Number(ageSel.value) || 30;
        loadSub('downloads');
      });
      const scanBtn = document.createElement('button');
      scanBtn.type = 'button';
      scanBtn.className = 'ae-btn ae-btn-secondary ae-btn-xs';
      scanBtn.textContent = 'Проверить папку';
      scanBtn.addEventListener('click', () => loadSub('downloads'));
      controls.append(ageSel, scanBtn);
      head.append(h, controls);
      card.append(head);

      // Свободное место на диске
      const dData = diskInfo?.data || diskInfo;
      if (dData && Number.isFinite(dData.totalBytes) && dData.totalBytes > 0) {
        const used = Math.max(0, dData.totalBytes - dData.freeBytes);
        const pct = Math.round((used / dData.totalBytes) * 100);
        const meter = document.createElement('div');
        meter.className = 'ae-w-meter';
        const top = document.createElement('div');
        top.className = 'ae-w-meter-top';
        const l = document.createElement('span');
        l.textContent = `Диск ${dData.drive || 'C:'}`;
        const v = document.createElement('strong');
        v.className = 'ae-w-num';
        v.textContent = `Свободно ${fmtBytes(dData.freeBytes)} из ${fmtBytes(dData.totalBytes)}`;
        top.append(l, v);
        const bar = document.createElement('div');
        bar.className = 'ae-w-bar';
        const fill = document.createElement('div');
        fill.className = pct >= 90 ? 'ae-w-bar-fill is-high' : 'ae-w-bar-fill';
        fill.style.width = `${Math.max(2, Math.min(100, pct))}%`;
        bar.append(fill);
        meter.append(top, bar);
        card.append(meter);
      }

      if (!dlReport || dlReport.ok === false) {
        const emp = document.createElement('p');
        emp.className = 'ae-muted';
        emp.textContent = dlReport?.message || 'Нажмите «Проверить папку», чтобы найти старые архивы и установщики.';
        card.append(emp);
        body.replaceChildren(card);
        return;
      }

      const cands = Array.isArray(dlReport.candidates) ? dlReport.candidates : [];
      const sum = document.createElement('p');
      sum.className = 'ae-item-meta';
      sum.textContent = `Всего файлов: ${dlReport.scanned?.files ?? 0} (${fmtBytes(dlReport.scanned?.totalBytes)}) · Кандидатов на уборку: ${cands.length} (${fmtBytes(dlReport.candidateBytes)})`;
      card.append(sum);

      if (!cands.length) {
        const ok = document.createElement('p');
        ok.className = 'ae-muted';
        ok.textContent = 'Чисто: старых временных файлов и установщиков не найдено.';
        card.append(ok);
      } else {
        const list = document.createElement('div');
        list.className = 'ae-ext-list';
        for (const f of cands.slice(0, 25)) {
          const row = document.createElement('label');
          row.className = 'ae-ext-item ae-ext-check-row';
          const chk = document.createElement('input');
          chk.type = 'checkbox';
          chk.checked = dlSelected.has(f.name);
          chk.addEventListener('change', () => {
            if (chk.checked) dlSelected.add(f.name);
            else dlSelected.delete(f.name);
            dlConfirmOpen = false;
            renderDownloads();
          });
          const main = document.createElement('div');
          main.className = 'ae-ext-item-text';
          const nm = document.createElement('strong');
          nm.textContent = f.name;
          const meta = document.createElement('span');
          meta.className = 'ae-item-meta';
          meta.textContent = `${fmtBytes(f.size)}${f.ageDays ? ` · ${f.ageDays} дн.` : ''}${f.reason ? ` · ${f.reason}` : ''}`;
          main.append(nm, document.createElement('br'), meta);
          row.append(chk, main);
          list.append(row);
        }
        card.append(list);

        const foot = document.createElement('div');
        foot.className = 'ae-head-actions';
        const selAll = document.createElement('button');
        selAll.type = 'button';
        selAll.className = 'ae-btn ae-btn-ghost ae-btn-xs';
        selAll.textContent = dlSelected.size === cands.length ? 'Снять выбор' : 'Выбрать все';
        selAll.addEventListener('click', () => {
          if (dlSelected.size === cands.length) dlSelected.clear();
          else cands.forEach((f) => dlSelected.add(f.name));
          dlConfirmOpen = false;
          renderDownloads();
        });
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = dlConfirmOpen ? 'ae-btn ae-btn-danger ae-btn-xs' : 'ae-btn ae-btn-secondary ae-btn-xs';
        delBtn.disabled = dlSelected.size === 0;
        delBtn.textContent = dlConfirmOpen
          ? `Подтвердить удаление (${dlSelected.size})`
          : `Удалить выбранные (${dlSelected.size})`;
        delBtn.addEventListener('click', async () => {
          if (!dlConfirmOpen) {
            dlConfirmOpen = true;
            renderDownloads();
            return;
          }
          if (!bridge.has('downloadsRemove')) return;
          const res = await bridge.call('downloadsRemove', { token: dlReport.token, files: [...dlSelected] }, true).catch(() => null);
          dlConfirmOpen = false;
          if (res?.ok) {
            store.toast(`Удалено файлов: ${(res.removed || []).length}`, 'ok');
            dlSelected.clear();
            await loadSub('downloads');
          } else {
            store.toast(res?.message || res?.error || 'Не удалось удалить файлы', 'error');
          }
        });
        foot.append(selAll, delBtn);
        card.append(foot);
      }

      body.replaceChildren(card);
    }

    function renderBreaks() {
      const prefs = loadBreakPrefs();
      const s = store.state.settings || {};
      const card = document.createElement('div');
      card.className = 'lx-card ae-ext-card';

      const head = document.createElement('div');
      head.className = 'ae-ext-head';
      const h = document.createElement('h3');
      h.className = 'lx-card-title';
      h.textContent = 'Перерывы и забота о глазах';
      const stat = document.createElement('span');
      stat.className = 'ae-w-tag';
      stat.textContent = `Сегодня: ${prefs.done} сделано · ${prefs.skipped} проп.`;
      head.append(h, stat);

      const restToggle = makeSwitch(
        'Напоминать о перерывах в фоне',
        'Работает через встроенный планировщик Nox и не мешает во время тишины.',
        s.restEnabled === true,
        (v) => store.setSetting('restEnabled', v),
      );

      const intRow = document.createElement('label');
      intRow.className = 'ae-field';
      const intSel = document.createElement('select');
      intSel.className = 'lx-select';
      const curMin = Number(s.restInterval) || 60;
      for (const [m, lbl] of [[20, 'Каждые 20 минут (20-20-20)'], [45, 'Каждые 45 минут'], [60, 'Каждый час'], [90, 'Каждые 90 минут']]) {
        const o = new Option(lbl, String(m));
        if (m === curMin) o.selected = true;
        intSel.add(o);
      }
      intSel.addEventListener('change', () => store.setSetting('restInterval', Number(intSel.value)));
      intRow.append('Основной интервал напоминания', intSel);

      const eyesSw = makeSwitch('Правило 20-20-20 для глаз', 'Каждые 20 минут посмотреть вдаль на 20 секунд.', prefs.eyes, (v) => {
        prefs.eyes = v; saveBreakPrefs(prefs);
      });
      const stretchSw = makeSwitch('Разминка для спины и шеи', 'Каждые 55 минут потянуться и встать на пару минут.', prefs.stretch, (v) => {
        prefs.stretch = v; saveBreakPrefs(prefs);
      });
      const waterSw = makeSwitch('Напоминание о воде', 'Каждые 90 минут выпить стакан воды.', prefs.water, (v) => {
        prefs.water = v; saveBreakPrefs(prefs);
      });

      const testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'ae-btn ae-btn-secondary ae-btn-sm';
      testBtn.textContent = breakTestVisible ? 'Скрыть карточку перерыва' : 'Проверить карточку перерыва';
      testBtn.addEventListener('click', () => {
        breakTestVisible = !breakTestVisible;
        renderBreaks();
      });

      card.append(head, restToggle, intRow, eyesSw, stretchSw, waterSw, testBtn);

      if (breakTestVisible) {
        const demo = document.createElement('div');
        demo.className = 'ae-ext-break-demo';
        const dt = document.createElement('strong');
        dt.textContent = 'Перерыв для глаз (20 секунд)';
        const dp = document.createElement('p');
        dp.className = 'ae-item-meta';
        dp.textContent = 'Отведите взгляд от монитора на предмет вдали (5–6 метров) и расслабьте плечи.';
        const acts = document.createElement('div');
        acts.className = 'ae-head-actions';
        const doneB = document.createElement('button');
        doneB.type = 'button';
        doneB.className = 'ae-btn ae-btn-primary ae-btn-xs';
        doneB.textContent = 'Сделал';
        doneB.addEventListener('click', () => {
          prefs.done += 1; saveBreakPrefs(prefs);
          breakTestVisible = false;
          store.toast('Отлично! Перерыв засчитан', 'ok');
          renderBreaks();
        });
        const skipB = document.createElement('button');
        skipB.type = 'button';
        skipB.className = 'ae-btn ae-btn-ghost ae-btn-xs';
        skipB.textContent = 'Пропустить';
        skipB.addEventListener('click', () => {
          prefs.skipped += 1; saveBreakPrefs(prefs);
          breakTestVisible = false;
          renderBreaks();
        });
        acts.append(doneB, skipB);
        demo.append(dt, dp, acts);
        card.append(demo);
      }

      body.replaceChildren(card);
    }

    function renderTextHelper() {
      const s = store.state.settings || {};
      const card = document.createElement('div');
      card.className = 'lx-card ae-ext-card';
      const h = document.createElement('h3');
      h.className = 'lx-card-title';
      h.textContent = 'Помощник текста и диктовка';

      // Главное: работает напрямую голосом и в чате — не нужно открывать эту вкладку каждый раз.
      const voiceBox = document.createElement('div');
      voiceBox.className = 'ae-ext-voice-callout';
      const vTitle = document.createElement('strong');
      vTitle.textContent = 'Работает прямо голосом и в чате — заходить сюда не обязательно';
      const vDesc = document.createElement('p');
      vDesc.className = 'ae-item-meta';
      vDesc.textContent = 'Скопируйте любой текст и просто скажите или напишите Nox, что с ним сделать — он сам прочитает буфер, обработает текст и вернёт готовый вариант.';
      const voiceExamples = document.createElement('div');
      voiceExamples.className = 'ae-chips-row';
      for (const phrase of [
        'Исправь ошибки в тексте из буфера',
        'Сократи скопированный текст',
        'Переведи текст из буфера на английский',
        'Перепиши скопированный текст в деловом стиле',
      ]) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'ae-btn ae-btn-secondary ae-btn-xs';
        chip.textContent = `«${phrase}»`;
        chip.addEventListener('click', () => {
          store.setRoute('chat');
          store.sendChatMessage(phrase, []);
        });
        voiceExamples.append(chip);
      }
      voiceBox.append(vTitle, vDesc, voiceExamples);

      const dictRow = makeSwitch(
        'Диктовка в любое поле другой программы (Ctrl+Alt+D)',
        'Нажмите Ctrl+Alt+D в любом окне, продиктуйте текст — Nox аккуратно вставит его в поле.',
        s.fieldDictation === true,
        (v) => store.setSetting('fieldDictation', v),
      );

      const manualDetails = document.createElement('details');
      manualDetails.className = 'ae-ext-manual-details';
      const manualSum = document.createElement('summary');
      manualSum.className = 'ae-mem-raw-summary';
      manualSum.textContent = 'Или проверить вручную, вставив текст сюда';

      const ta = document.createElement('textarea');
      ta.className = 'ae-w-scratch ae-mt-sm';
      ta.rows = 4;
      ta.placeholder = 'Вставьте сюда текст, если хотите быстро отправить его на правку прямо отсюда…';

      const presets = [
        ['Исправить ошибки', 'Исправь орфографию и пунктуацию, сохранив смысл и стиль:'],
        ['Улучшить стиль', 'Сделай этот текст более ясным, живым и аккуратным:'],
        ['Сделать короче', 'Сократи этот текст вдвое, оставив только главное:'],
        ['Объяснить проще', 'Перепиши этот текст простым понятным языком без канцеляризма:'],
        ['Деловой тон', 'Перепиши в спокойном деловом стиле для рабочего письма:'],
        ['Перевести на EN', 'Переведи этот текст на естественный английский язык:'],
      ];
      const btns = document.createElement('div');
      btns.className = 'ae-chips-row ae-mt-sm';
      for (const [label, prefix] of presets) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ae-btn ae-btn-secondary ae-btn-xs';
        b.textContent = label;
        b.addEventListener('click', () => {
          const raw = ta.value.trim();
          if (!raw) {
            store.toast('Сначала вставьте текст в поле выше', 'error');
            ta.focus();
            return;
          }
          sendToChat(`${prefix}\n\n${raw}`);
        });
        btns.append(b);
      }
      manualDetails.append(manualSum, ta, btns);

      card.append(h, voiceBox, dictRow, manualDetails);
      body.replaceChildren(card);
    }

    function renderScreenAndBrowser() {
      const s = store.state.settings || {};
      const card = document.createElement('div');
      card.className = 'lx-card ae-ext-card';
      const h = document.createElement('h3');
      h.className = 'lx-card-title';
      h.textContent = 'Анализ экрана и расширение браузера';

      const autoRow = makeSwitch(
        'Смотреть экран по контексту вопроса',
        'Nox сделает снимок экрана сам, только если вы спрашиваете о том, что сейчас открыто.',
        s.screenAuto === true,
        (v) => store.setSetting('screenAuto', v),
      );

      const regionRow = document.createElement('div');
      regionRow.className = 'ae-set-row';
      const rTxt = document.createElement('div');
      rTxt.className = 'ae-set-text';
      const rt = document.createElement('strong');
      rt.textContent = 'Обвести область экрана';
      const rd = document.createElement('span');
      rd.className = 'ae-item-meta';
      rd.textContent = 'Выделите фрагмент экрана и сразу спросите Nox, что на нём происходит.';
      rTxt.append(rt, rd);
      const rBtn = document.createElement('button');
      rBtn.type = 'button';
      rBtn.className = 'ae-btn ae-btn-primary ae-btn-sm';
      rBtn.textContent = 'Выбрать область';
      rBtn.disabled = !bridge.has('pickRegion');
      rBtn.addEventListener('click', async () => {
        const res = await bridge.call('pickRegion').catch(() => null);
        if (!res || res.cancelled) return;
        if (!res.ok) {
          store.toast(res.error || 'Область не выбрана', 'error');
          return;
        }
        sendToChat(`Объясни, что я обвёл на экране (${res.label}): что это и как решить?`);
      });
      regionRow.append(rTxt, rBtn);

      const brBox = document.createElement('div');
      brBox.className = 'ae-ext-status-box';
      const brTitle = document.createElement('strong');
      brTitle.textContent = 'Мост расширения браузера';
      const brState = document.createElement('span');
      brState.className = 'ae-item-meta';
      const connected = Boolean(browserInfo?.connected || browserInfo?.active);
      brState.textContent = connected
        ? `Подключено · активная вкладка: ${browserInfo.title || browserInfo.url || 'доступна'}`
        : 'Не подключено. Работает с расширением Nox для Chrome/Edge (локальный мост).';
      brBox.append(brTitle, brState);

      card.append(h, autoRow, regionRow, brBox);
      body.replaceChildren(card);
    }

    function paint() {
      syncNav();
      if (activeSub === 'clipboard') renderClipboard();
      else if (activeSub === 'snippets') renderSnippets();
      else if (activeSub === 'downloads') renderDownloads();
      else if (activeSub === 'breaks') renderBreaks();
      else if (activeSub === 'text') renderTextHelper();
      else renderScreenAndBrowser();
    }

    async function loadSub(sub = activeSub) {
      activeSub = sub;
      syncNav();
      if (sub === 'clipboard') {
        const [st, ls] = await Promise.all([
          bridge.has('clipboardHistoryState') ? bridge.call('clipboardHistoryState').catch(() => null) : null,
          bridge.has('clipboardHistoryList') ? bridge.call('clipboardHistoryList', { limit: 40, query: clipQuery.trim() || null }).catch(() => null) : null,
        ]);
        clipState = st;
        clipItems = Array.isArray(ls?.items) ? ls.items : [];
      } else if (sub === 'snippets') {
        const r = bridge.has('snippetsList') ? await bridge.call('snippetsList').catch(() => null) : null;
        snippets = Array.isArray(r?.items) ? r.items : [];
      } else if (sub === 'downloads') {
        const [dk, dl] = await Promise.all([
          bridge.has('diskFree') ? bridge.call('diskFree').catch(() => null) : null,
          bridge.has('downloadsAnalyze') ? bridge.call('downloadsAnalyze', { minAgeDays: dlMinAge }).catch(() => null) : null,
        ]);
        diskInfo = dk;
        dlReport = dl;
      } else if (sub === 'screen') {
        browserInfo = bridge.has('browserBridgeState') ? await bridge.call('browserBridgeState').catch(() => null) : null;
      }
      paint();
    }

    return {
      el: root,
      load: () => loadSub(activeSub),
      openSub: (sub) => loadSub(sub),
    };
  }

  window.NoxAetherExtensionsPanel = { createExtensionsPanel };
})();
