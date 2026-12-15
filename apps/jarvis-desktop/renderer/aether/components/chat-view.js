/* Экран чата Nox Aether:
 * - единая композиция диалога и сферы (#noxChat + OrbStage через родительский контейнер);
 * - при действительно пустом чате строка ввода по центру;
 * - при первой отправке — плавная FLIP-анимация в нижний док (или мгновенно при reduced-motion);
 * - при открытии непустого чата из истории — сразу внизу без лишней анимации;
 * - подпись Nox и многоточие в ожидании, панель действий над вводом и короткий итог проверки;
 * - все 8 состояний: пустой, диалог, длинный ответ, работа инструментов, подтверждение, ошибка+повтор, голос, узкое/широкое окно. */
(() => {
  'use strict';

  const PARTIAL_LABELS = {
    done: 'Выполнено', failed: 'Не удалось выполнить', unverified: 'Не подтверждено',
  };
  const WORK_LABELS = {
    failed: 'Не выполнено', unverified: 'Не подтверждено', succeeded: 'Готово',
    answered: 'Ответ', partial: 'Выполнено частично', cancelled: 'Остановлено',
  };
  const ARTIFACT_ICONS = {
    pptx: 'layers', ppt: 'layers', odp: 'layers',
    xlsx: 'listChecks', xls: 'listChecks', ods: 'listChecks', csv: 'listChecks', tsv: 'listChecks',
  };
  const countPlural = new Intl.PluralRules('ru');

  function countLabel(value, words) {
    return `${value} ${words[countPlural.select(value)] || words.many}`;
  }
  const ACTION_LABELS = {
    confirmed: 'Результат проверен', unverified: 'Результат не подтверждён',
    failed: 'Проверка не прошла', error: 'Не удалось выполнить', refused: 'Действие отклонено',
    done: 'Выполнено', running: 'Выполняется', pending: 'Ждёт решения',
    cancelled: 'Остановлено',
  };
  const ISSUE_STATES = new Set(['unverified', 'failed', 'error', 'refused']);
  const WEB_LOOKUPS = new Set(['web_search', 'web_fetch', 'web_wiki', 'web_research']);

  function unresolvedActions(turn) {
    return (turn.actions || []).filter((action) => ISSUE_STATES.has(action.status)
      && !(turn.searchSources?.length && WEB_LOOKUPS.has(action.tool) && action.status !== 'refused'));
  }
  const SAVE_DENY_TOOLS = new Set([
    'mail_send', 'telegram_send_desktop', 'pc_shutdown', 'shell_run', 'terminal_exec', 'terminal_start', 'terminal_write', 'terminal_stop',
    'os_kill', 'app_close', 'ui_close_window',
    'app_install', 'windows_close_all', 'window_close_active',
    'forget', 'deal_clear', 'cancel_reminder', 'study_session',
  ]);
  const SAVE_FORBIDDEN_PREFIXES = ['mission_', 'command_'];
  const SAVE_READ_ONLY_TOOLS = new Set([
    'ui_windows', 'ui_elements', 'desktop_observe', 'windows_list',
    'screen_look', 'screen_region_look', 'image_look', 'image_read_text',
    'clipboard_get', 'workspace_read', 'workspace_list', 'workspace_search',
    'document_read', 'document_batch', 'project_brief', 'project_diagnostics',
    'project_commands', 'code_read', 'web_search', 'web_wiki', 'web_fetch',
    'web_research', 'web_check_claims', 'browser_read', 'browser_tab_read',
    'browser_tabs', 'browser_snapshot', 'recall', 'memory_about',
    'disk_free_space', 'disk_cleanup_suggest', 'weather_now', 'currency_rate',
    'calendar_upcoming', 'calendar_briefing', 'calendar_prep', 'mail_unread',
    'apps_find', 'apps_scan', 'apps_usage', 'app_search', 'deals_hanging',
    'list_reminders', 'library_list', 'skills_list', 'skill_read',
    'goal_list', 'long_task_list', 'task_list', 'command_list',
    'terminal_read', 'os_sysinfo', 'os_processes', 'fs_glob', 'fs_grep', 'fs_read_lines',
    'messenger_contacts', 'web_images', 'tools_discover',
  ]);
  const SAVE_FAILED_STATUSES = new Set(['error', 'failed', 'refused', 'unverified', 'cancelled', 'canceled', 'pending', 'running', 'skipped']);

  function hasSaveableTurnActions(item, fallbackPhrase = '') {
    if (!item || item.kind !== 'assistant' || item.cancelled) return false;
    const phrase = String(item.userPhrase || fallbackPhrase || '').trim();
    if (phrase) {
      if (Array.from(phrase).length > 200) return false;
      const storeMod = typeof window !== 'undefined' ? window.NoxAetherStore : null;
      if (storeMod && typeof storeMod.buildClientCommandDraft === 'function') {
        const probe = storeMod.buildClientCommandDraft(phrase, item.actions || [], []);
        return Boolean(probe && probe.ok);
      }
    }
    const actions = Array.isArray(item.actions) ? item.actions : [];
    return actions.some((a) => {
      if (!a || typeof a !== 'object') return false;
      const tool = typeof a.tool === 'string' ? a.tool.trim() : '';
      if (!tool) return false;
      const st = typeof a.status === 'string' ? a.status.trim().toLowerCase() : '';
      if (a.ok === false || SAVE_FAILED_STATUSES.has(st)) return false;
      if (st !== 'confirmed' && st !== 'done' && !(st === '' && a.ok === true)) return false;
      if (SAVE_DENY_TOOLS.has(tool) || SAVE_FORBIDDEN_PREFIXES.some((p) => tool.startsWith(p))) return false;
      if (SAVE_READ_ONLY_TOOLS.has(tool)) return false;
      return true;
    });
  }

  function createChatView({ store, bridge, orbStage }) {
    const ui = window.JarvisUI || {};
    const md = window.NoxAetherMarkdown;
    const { icon } = window.NoxAetherIcons;
    const time = window.NoxAetherTime;
    const scrub = typeof ui.scrub === 'function' ? ui.scrub : (s) => String(s || '');
    const toolTitle = typeof ui.toolTitle === 'function' ? ui.toolTitle : (t) => String(t || 'Шаг');
    const argsPretty = typeof ui.argsPretty === 'function' ? ui.argsPretty : () => '';

    const root = document.createElement('section');
    root.className = 'ae-chat-view is-empty';
    root.id = 'noxChat';
    root.setAttribute('aria-label', 'Чат с Nox');

    // Верхний баннер статуса (лимит / пауза / важное предупреждение — по умолчанию скрыт)
    const bannerWrap = document.createElement('div');
    bannerWrap.className = 'ae-banner-wrap';
    bannerWrap.id = 'bannerWrap';
    bannerWrap.hidden = true;

    const column = document.createElement('div');
    column.className = 'ae-chat-column';

    // Приветствие занимает свободное место между шапкой и полем ввода.
    const emptyHero = document.createElement('div');
    emptyHero.className = 'ae-empty-hero';

    const emptyTitle = document.createElement('h1');
    emptyTitle.className = 'ae-empty-title';
    emptyTitle.setAttribute('aria-live', 'polite');
    emptyHero.append(emptyTitle);

    function renderGreeting(st) {
      const easterEgg = /^nox\.\.\?$/i.test(st.currentDraftText.trim());
      const hour = new Date().getHours();
      let greeting = 'Я рядом';
      if (easterEgg) greeting = 'Nox..?';
      else if (st.dictation.recording) greeting = 'Слушаю.';
      else if (hour >= 5 && hour < 12) greeting = 'Кофе, чай, что желаете?';
      else if (hour >= 18) greeting = 'Добрый вечер.';
      if (emptyTitle.textContent !== greeting) emptyTitle.textContent = greeting;
      emptyHero.classList.toggle('is-easter-egg', easterEgg);
    }

    // Лента сообщений
    const feedWrap = document.createElement('div');
    feedWrap.className = 'ae-feed-wrap';
    feedWrap.hidden = true;

    const feed = document.createElement('div');
    feed.className = 'ae-feed';
    feed.id = 'feed';
    feed.setAttribute('role', 'log');
    feed.setAttribute('aria-live', 'polite');
    feed.setAttribute('aria-relevant', 'additions text');
    feed.setAttribute('aria-label', 'Лента сообщений');

    // .ae-day-sr-only — существующий визуально-скрытый класс aether.css (CSP запрещает inline-стили).
    const answerAnnouncer = document.createElement('div');
    answerAnnouncer.id = 'aeAnswerAnnouncer';
    answerAnnouncer.className = 'ae-answer-announcer ae-day-sr-only';
    answerAnnouncer.setAttribute('role', 'status');
    answerAnnouncer.setAttribute('aria-live', 'polite');
    answerAnnouncer.setAttribute('aria-atomic', 'true');
    root.append(answerAnnouncer);

    let lastAnnouncementId = '';
    function announce(text) {
      const value = String(text || '').trim();
      if (!value) return;
      if (typeof store.announce === 'function') {
        store.announce(value);
        return;
      }
      answerAnnouncer.textContent = value;
    }

    function syncAnnouncement(st) {
      const item = st.announcement;
      if (!item || item.id === lastAnnouncementId) return;
      lastAnnouncementId = item.id;
      answerAnnouncer.textContent = item.text || '';
    }

    const toBottomBtn = document.createElement('button');
    toBottomBtn.type = 'button';
    toBottomBtn.id = 'toBottom';
    toBottomBtn.className = 'ae-to-bottom';
    toBottomBtn.hidden = true;
    toBottomBtn.setAttribute('aria-label', 'К последним сообщениям');
    toBottomBtn.append(icon('arrowDown'), (() => { const s = document.createElement('span'); s.textContent = 'Вниз'; return s; })());

    feedWrap.append(feed, toBottomBtn);

    // Слот подтверждения (показывается над полем ввода, фокусируя внимание без шума)
    const approvalCard = window.NoxAetherApprovalCard.createApprovalCard({
      store,
      getReturnFocus: () => store.state.route === 'personal' && orbStage?.el.querySelector('.ae-orb-canvas-wrap'),
    });

    // Одно поле ввода внизу пустого и открытого чата.
    let stickBottom = true;

    const composer = window.NoxAetherComposer.createComposer({
      store,
      bridge,
      onSendTrigger: () => {
        stickBottom = true;
        if (orbStage) orbStage.gesture('send', 0);
      },
      onTyping: (text, caret, input) => {
        if (store.isEmptyChat()) renderGreeting(store.state);
        if (orbStage) {
          orbStage.setComposer(true, text.length > 0, caret);
          if (!text.length || !input) return;
          const inputType = String(input.inputType || '');
          let gesture = 'type';
          if (inputType.startsWith('delete')) gesture = 'delete';
          else if (input.data === ' ' || inputType === 'insertSpaceName') gesture = 'space';
          else if (inputType.startsWith('insertFromPaste')) gesture = 'paste';
          orbStage.gesture(gesture, caret);
        }
      },
    });

    const dockWrap = document.createElement('div');
    dockWrap.className = 'ae-composer-dock';
    dockWrap.append(approvalCard.el, composer.el);

    column.append(feedWrap, emptyHero, dockWrap);
    root.append(bannerWrap, column);

    // Управление прокруткой ленты
    function isNearBottom() {
      return (feed.scrollHeight - feed.scrollTop - feed.clientHeight) <= 52;
    }

    function scrollBottom(force = false) {
      if (!force && !stickBottom) return;
      feed.scrollTop = feed.scrollHeight;
      toBottomBtn.hidden = true;
    }

    feed.addEventListener('scroll', () => {
      const near = isNearBottom();
      stickBottom = near;
      toBottomBtn.hidden = near || feedWrap.hidden;
    }, { passive: true });

    toBottomBtn.addEventListener('click', () => {
      stickBottom = true;
      scrollBottom(true);
      composer.focus();
    });

    function openSourceUrl(url) {
      if (!url) return;
      if (bridge.has('openSource')) bridge.call('openSource', url).catch(() => {});
      else if (bridge.has('openUrl')) bridge.call('openUrl', url).catch(() => {});
    }

    let pendingFocusTurnId = null;
    let knownAssistantIds = null;
    let lastAnnounceChatId = null;

    // Новый законченный ответ объявляем один раз; история чата при открытии не озвучивается.
    function announceFinished(st) {
      const items = Array.isArray(st.feedItems) ? st.feedItems : [];
      if (!st.activeChatId || st.activeChatId !== lastAnnounceChatId) {
        lastAnnounceChatId = st.activeChatId;
        knownAssistantIds = new Set(items.filter((item) => item.kind === 'assistant').map((item) => item.id));
        return;
      }
      if (!knownAssistantIds) knownAssistantIds = new Set();
      let latest = null;
      for (const item of items) {
        if (item.kind !== 'assistant' || knownAssistantIds.has(item.id)) continue;
        knownAssistantIds.add(item.id);
        latest = item;
      }
      if (!latest) return;
      const text = String(latest.text || '').trim();
      if (text) announce(text.slice(0, 400));
      else if (latest.cancelled) announce('Ответ остановлен.');
    }

    function focusInFeedSnapshot() {
      const el = document.activeElement;
      if (!el || !feed.contains(el)) return null;
      const turn = el.closest ? el.closest('.ae-msg') : null;
      return {
        id: el.id || '',
        turnId: turn ? turn.dataset.id || '' : '',
        classes: typeof el.className === 'string' ? el.className : '',
        text: (el.textContent || '').trim().slice(0, 80),
      };
    }

    function restoreFeedFocus(snapshot) {
      if (!snapshot) return false;
      let target = snapshot.id ? document.getElementById(snapshot.id) : null;
      if (target && !feed.contains(target)) target = null;
      if (!target && snapshot.turnId) {
        const turn = feed.querySelector(`.ae-msg[data-id="${snapshot.turnId}"]`);
        if (turn) {
          target = [...turn.querySelectorAll('button, summary, [tabindex]')].find((el) =>
            (typeof el.className === 'string' ? el.className : '') === snapshot.classes
            && (el.textContent || '').trim().slice(0, 80) === snapshot.text) || null;
        }
      }
      if (target && typeof target.focus === 'function') {
        target.focus({ preventScroll: true });
        return true;
      }
      composer.focus();
      return true;
    }

    function elapsedLabel(ms) {
      return `${(Math.max(0, ms) / 1000).toFixed(1)} с`;
    }

    function buildDetailsPanel(turn, liveWork) {
      const acts = Array.isArray(turn.actions) ? turn.actions : [];
      const searchUrls = new Set((turn.searchSources || []).map((source) => source.url));
      const srcs = Array.isArray(turn.sources) ? turn.sources.filter((source) => !searchUrls.has(source.url)) : [];
      const expandable = acts.length > 0 || srcs.length > 0;
      if (!expandable && !liveWork) return null;

      const wrap = document.createElement('div');
      wrap.className = 'ae-details-wrap';

      const row = document.createElement('div');
      row.className = 'ae-step-line';
      const panelId = `aeTurnDetails-${turn.id}`;
      const toggle = document.createElement(expandable ? 'button' : 'div');
      toggle.className = 'ae-details-toggle';
      if (expandable) {
        toggle.type = 'button';
        toggle.setAttribute('aria-expanded', String(Boolean(turn.detailsOpen)));
        toggle.setAttribute('aria-controls', panelId);
        toggle.addEventListener('click', () => {
          pendingFocusTurnId = turn.id;
          store.toggleTurnDetails(turn.id);
        });
      }
      const status = turn.cancelled ? 'cancelled' : turn.workStatus;
      const issues = unresolvedActions(turn);
      const issue = !liveWork && ['unverified', 'failed'].includes(status) && issues.length === 1 ? issues[0] : null;
      const labelText = liveWork?.text || (issue && toolTitle(issue.tool)) || WORK_LABELS[status] || 'Ход работы';
      row.dataset.state = liveWork?.state || status || '';

      const dot = document.createElement('span');
      dot.className = 'ae-step-dot';
      dot.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.className = 'ae-step-label';
      label.textContent = labelText;
      toggle.title = labelText;
      if (liveWork) label.setAttribute('role', 'status');
      toggle.append(dot, label);
      const elapsedMs = liveWork ? Date.now() - turn.startedAt : turn.workElapsedMs;
      if (Number.isFinite(elapsedMs)) {
        const elapsed = document.createElement('span');
        elapsed.className = 'ae-work-time';
        elapsed.setAttribute('aria-hidden', 'true');
        elapsed.textContent = elapsedLabel(elapsedMs);
        toggle.append(elapsed);
      }
      if (expandable) toggle.append(icon(turn.detailsOpen ? 'chevronDown' : 'chevronRight', 'ae-details-chev'));
      row.append(toggle);
      if (liveWork) {
        const stop = document.createElement('button');
        stop.type = 'button';
        stop.className = 'ae-btn ae-btn-ghost ae-live-stop';
        stop.setAttribute('aria-keyshortcuts', 'Escape');
        stop.title = 'Остановить текущий ход (Esc)';
        stop.append(icon('stop'), 'Стоп');
        stop.addEventListener('click', async () => {
          stop.disabled = true;
          try {
            await store.stopRun();
            announce('Выполнение остановлено.');
          } finally {
            stop.disabled = false;
          }
          // Кнопка исчезнет вместе с живой строкой — фокус не должен пропасть.
          if (!document.activeElement || document.activeElement === document.body
            || document.activeElement === stop) composer.focus();
        });
        row.append(stop);
      }
      wrap.append(row);

      if (expandable) {
        const panel = document.createElement('div');
        panel.className = 'ae-details-panel';
        panel.id = panelId;
        panel.hidden = !turn.detailsOpen;
        if (!turn.detailsOpen) {
          wrap.append(panel);
          return wrap;
        }

        if (acts.length) {
          const actList = document.createElement('div');
          actList.className = 'ae-details-actions';
          for (const a of acts) {
            const row = document.createElement('div');
            row.className = 'ae-act-row';

            const top = document.createElement('div');
            top.className = 'ae-act-top';
            const title = document.createElement('span');
            title.className = 'ae-act-name';
            title.textContent = toolTitle(a.tool);

            const badge = document.createElement('span');
            badge.className = 'ae-act-state';
            badge.dataset.status = a.status || '';
            badge.textContent = ACTION_LABELS[a.status] || 'Статус неизвестен';

            top.append(title, badge);
            row.append(top);

            if (a.summary) {
              const sum = document.createElement('div');
              sum.className = 'ae-act-summary';
              sum.textContent = scrub(a.summary);
              row.append(sum);
            }
            if (a.evidence && !String(a.summary || '').includes(a.evidence)) {
              const evidence = document.createElement('div');
              evidence.className = 'ae-act-evidence';
              evidence.textContent = scrub(a.evidence);
              row.append(evidence);
            }
            const argStr = a.args ? argsPretty(a.args) : '';
            if (argStr) {
              const argsEl = document.createElement('pre');
              argsEl.className = 'ae-act-args';
              argsEl.textContent = scrub(argStr).slice(0, 320);
              row.append(argsEl);
            }
            actList.append(row);
          }
          panel.append(actList);
        }

        if (srcs.length) {
          const srcWrap = document.createElement('div');
          srcWrap.className = 'ae-details-sources';
          const h = document.createElement('div');
          h.className = 'ae-sources-title';
          h.textContent = 'Источники';
          srcWrap.append(h);
          for (const s of srcs) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ae-source-card';
            const st = document.createElement('span');
            st.className = 'ae-source-name';
            st.textContent = scrub(s.title || s.domain || s.url || 'Источник');
            const urlSp = document.createElement('span');
            urlSp.className = 'ae-source-url';
            urlSp.textContent = scrub(s.domain || s.url || '');
            btn.append(st, urlSp, icon('external', 'ae-source-ext'));
            btn.addEventListener('click', () => openSourceUrl(s.url));
            srcWrap.append(btn);
          }
          panel.append(srcWrap);
        }

        wrap.append(panel);
      }

      return wrap;
    }

    function buildOutcomeActionsBar(item) {
      const actionsBar = document.createElement('div');
      actionsBar.className = item.savedCommandId ? 'ae-outcome-actions is-saved' : 'ae-outcome-actions';

      if (item.savedCommandId) {
        const row = document.createElement('div');
        row.className = 'ae-save-cmd-row';

        const savedBtn = document.createElement('button');
        savedBtn.type = 'button';
        savedBtn.className = 'ae-save-cmd-btn is-saved';
        savedBtn.disabled = true;
        savedBtn.setAttribute('aria-pressed', 'true');
        savedBtn.append(icon('check'));
        const savedLabel = document.createElement('span');
        savedLabel.textContent = 'Сохранено как команда';
        savedBtn.append(savedLabel);

        const openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'ae-save-cmd-open';
        openBtn.append(icon('external'));
        const openLabel = document.createElement('span');
        openLabel.textContent = 'Открыть';
        openBtn.append(openLabel);
        openBtn.addEventListener('click', () => {
          if (typeof store.openSavedCommand === 'function') store.openSavedCommand(item.savedCommandId);
        });

        row.append(savedBtn, openBtn);

        const sub = document.createElement('div');
        sub.className = 'ae-save-cmd-sub';
        sub.textContent = 'В следующий раз — сразу, без нейросети';

        actionsBar.append(row, sub);
        return actionsBar;
      }

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'ae-save-cmd-btn';
      saveBtn.disabled = Boolean(item.savingCommand);
      saveBtn.append(icon('commands'));
      const saveLabel = document.createElement('span');
      saveLabel.textContent = item.savingCommand ? 'Сохраняем…' : 'Сохранить как команду';
      saveBtn.append(saveLabel);
      saveBtn.addEventListener('click', () => {
        if (typeof store.saveTurnAsCommand === 'function') store.saveTurnAsCommand(item.id);
      });
      actionsBar.append(saveBtn);

      if (item.savedCommandError) {
        const errSpan = document.createElement('span');
        errSpan.className = 'ae-save-cmd-error';
        errSpan.textContent = scrub(item.savedCommandError);
        actionsBar.append(errSpan);
      }

      return actionsBar;
    }

    const thumbCache = new Map();
    const BUNDLED_THUMBS = new Set(['cyrus-cylinder', 'crab-nebula']);

    function loadSafeThumb(card, image, onReady) {
      if (!card || typeof card.id !== 'string') return false;
      if (BUNDLED_THUMBS.has(card.id)) {
        image.src = `${card.id}.jpg`;
        return true;
      }
      if (!/^[a-f0-9]{64}$/.test(card.id) || !bridge.has('illustrationThumbnail')) return false;
      const cached = thumbCache.get(card.id);
      if (cached) {
        image.src = cached;
        if (typeof onReady === 'function') onReady();
        return true;
      }
      bridge.call('illustrationThumbnail', card.id).then((data) => {
        if (/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data || '')) {
          if (thumbCache.size >= 64) thumbCache.delete(thumbCache.keys().next().value);
          thumbCache.set(card.id, data);
          image.src = data;
          if (typeof onReady === 'function') onReady();
        }
      }).catch(() => {});
      return true;
    }

    function buildIllustration(card) {
      if (!card || typeof card.caption !== 'string' || typeof card.sourceUrl !== 'string') return null;
      const bundled = BUNDLED_THUMBS.has(card.id);
      if (!bundled && (!/^[a-f0-9]{64}$/.test(card.id) || !bridge.has('illustrationThumbnail'))) return null;
      const figure = document.createElement('figure');
      figure.className = 'ae-illustration';
      figure.hidden = true;
      const preview = document.createElement('button');
      preview.type = 'button';
      preview.title = 'Открыть источник изображения';
      preview.addEventListener('click', () => openSourceUrl(card.sourceUrl));
      const image = document.createElement('img');
      image.alt = card.caption;
      image.decoding = 'async';
      image.addEventListener('load', () => { figure.hidden = false; }, { once: true });
      preview.append(image);
      const caption = document.createElement('figcaption');
      caption.textContent = card.caption;
      const attribution = document.createElement('button');
      attribution.type = 'button';
      attribution.className = 'ae-illustration-license';
      attribution.textContent = `${card.author} · ${card.license}`;
      attribution.addEventListener('click', () => openSourceUrl(card.licenseUrl));
      caption.append(attribution);
      figure.append(preview, caption);
      loadSafeThumb(card, image);
      return figure;
    }

    function buildImageGalleryBlock(block, { live = false } = {}) {
      const items = Array.isArray(block?.items) ? block.items.filter((c) => c && typeof c.id === 'string') : [];
      if (!items.length) return null;
      const layout = live
        ? (items.length >= 2 ? 'strip' : 'single')
        : (['bento', 'strip', 'single'].includes(block.layout)
          ? block.layout
          : (items.length >= 3 ? 'bento' : items.length === 2 ? 'strip' : 'single'));
      const visible = layout === 'bento' ? items.slice(0, 3) : layout === 'strip' ? items.slice(0, 2) : items.slice(0, 1);
      const totalCount = Number.isInteger(block.totalCount) && block.totalCount >= visible.length ? block.totalCount : items.length;
      const extraCount = totalCount > visible.length ? totalCount - visible.length : 0;

      const wrap = document.createElement('div');
      wrap.className = `ae-gallery is-${layout}${live ? ' is-live' : ''}`;

      const grid = document.createElement('div');
      grid.className = 'ae-gallery-grid';
      let anyValid = false;
      visible.forEach((card, idx) => {
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = `ae-gallery-tile${layout === 'bento' && idx === 0 ? ' is-hero' : ''}`;
        tile.title = card.caption ? `${card.caption} — открыть источник` : 'Открыть источник изображения';
        tile.addEventListener('click', () => openSourceUrl(card.sourceUrl));

        const img = document.createElement('img');
        img.alt = card.caption || 'Иллюстрация';
        img.decoding = 'async';
        img.className = 'ae-gallery-img';
        const ok = loadSafeThumb(card, img, () => { tile.classList.add('is-loaded'); });
        if (!ok) return;
        anyValid = true;
        tile.append(img);

        if (extraCount > 0 && idx === visible.length - 1) {
          const badge = document.createElement('span');
          badge.className = 'ae-gallery-more';
          badge.append(icon('image', 'ae-gallery-more-ico'), document.createTextNode(`+${extraCount}`));
          tile.append(badge);
        }
        grid.append(tile);
      });
      if (!anyValid) return null;
      wrap.append(grid);

      if (!live) {
        const credit = document.createElement('div');
        credit.className = 'ae-gallery-credit';
        const first = visible[0];
        if (first?.author || first?.license) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ae-illustration-license';
          btn.textContent = `Фото: ${[first.author, first.license].filter(Boolean).join(' · ')}`;
          btn.addEventListener('click', () => openSourceUrl(first.licenseUrl || first.sourceUrl));
          credit.append(btn);
          wrap.append(credit);
        }
      }
      return wrap;
    }

    function buildAdaptiveBlock(block) {
      if (!block || typeof block !== 'object') return null;
      if (block.type === 'image_gallery') return buildImageGalleryBlock(block);
      if (block.type === 'fact_table') {
        if (!Array.isArray(block.columns) || block.columns.length < 2 || !Array.isArray(block.rows) || block.rows.length < 2) return null;
        const wrap = document.createElement('div');
        wrap.className = 'ae-block ae-fact-card';
        if (block.title) {
          const head = document.createElement('div');
          head.className = 'ae-block-title';
          head.textContent = scrub(block.title);
          wrap.append(head);
        }
        const scroll = document.createElement('div');
        scroll.className = 'md-table-wrap';
        const table = document.createElement('table');
        table.className = 'ae-fact-table';
        const thead = document.createElement('thead');
        const htr = document.createElement('tr');
        for (const col of block.columns) {
          const th = document.createElement('th');
          th.textContent = scrub(col);
          htr.append(th);
        }
        thead.append(htr);
        const tbody = document.createElement('tbody');
        for (const row of block.rows) {
          if (!Array.isArray(row)) continue;
          const tr = document.createElement('tr');
          for (let i = 0; i < block.columns.length; i += 1) {
            const td = document.createElement('td');
            td.textContent = scrub(row[i] ?? '');
            tr.append(td);
          }
          tbody.append(tr);
        }
        table.append(thead, tbody);
        scroll.append(table);
        wrap.append(scroll);
        return wrap;
      }
      if (block.type === 'pros_cons') {
        const pros = Array.isArray(block.pros) ? block.pros.filter(Boolean) : [];
        const cons = Array.isArray(block.cons) ? block.cons.filter(Boolean) : [];
        if (!pros.length && !cons.length) return null;
        const wrap = document.createElement('div');
        wrap.className = 'ae-block ae-pros-cons';
        if (block.title) {
          const head = document.createElement('div');
          head.className = 'ae-block-title';
          head.textContent = scrub(block.title);
          wrap.append(head);
        }
        const cols = document.createElement('div');
        cols.className = 'ae-pros-cons-grid';
        for (const [cls, heading, list] of [
          ['is-pros', 'Плюсы', pros],
          ['is-cons', 'Минусы', cons],
        ]) {
          if (!list.length) continue;
          const col = document.createElement('div');
          col.className = `ae-pros-cons-col ${cls}`;
          const h = document.createElement('div');
          h.className = 'ae-pros-cons-head';
          h.textContent = heading;
          const ul = document.createElement('ul');
          for (const entry of list) {
            const li = document.createElement('li');
            li.textContent = scrub(entry);
            ul.append(li);
          }
          col.append(h, ul);
          cols.append(col);
        }
        wrap.append(cols);
        return wrap;
      }
      if (block.type === 'callout' && block.text) {
        const wrap = document.createElement('div');
        wrap.className = 'ae-block ae-callout';
        wrap.dataset.tone = ['info', 'note', 'warn'].includes(block.tone) ? block.tone : 'info';
        if (block.title) {
          const h = document.createElement('div');
          h.className = 'ae-callout-title';
          h.textContent = scrub(block.title);
          wrap.append(h);
        }
        const p = document.createElement('p');
        p.className = 'ae-callout-text';
        p.textContent = scrub(block.text);
        wrap.append(p);
        return wrap;
      }
      return null;
    }

    function buildLiveActivityPanel(item, isActive, liveWork = null) {
      const steps = Array.isArray(item.activitySteps) ? item.activitySteps : [];
      const findings = Array.isArray(item.liveFindings) ? item.liveFindings : [];
      const liveImgs = Array.isArray(item.liveIllustrations) ? item.liveIllustrations : [];
      const acts = Array.isArray(item.actions) ? item.actions : [];
      if (isActive) {
        if (!steps.length && !findings.length && !liveImgs.length) return null;
        const box = document.createElement('div');
        box.className = 'ae-activity-live';
        box.setAttribute('role', 'status');
        box.setAttribute('aria-live', 'polite');

        const latest = steps.at(-1);
        if (latest) {
          const head = document.createElement('div');
          head.className = 'ae-activity-head';
          const headStatus = latest.status || 'running';
          head.dataset.status = headStatus;
          const dot = document.createElement('span');
          dot.className = 'ae-step-dot';
          dot.setAttribute('aria-hidden', 'true');
          head.append(dot, icon(latest.icon || 'search', 'ae-activity-ico'));
          const lbl = document.createElement('span');
          lbl.className = 'ae-activity-label';
          lbl.textContent = scrub(latest.label || 'Работаю…');
          head.append(lbl);

          const right = document.createElement('div');
          right.className = 'ae-activity-head-right';
          const elapsedMs = Number.isFinite(item.startedAt) ? Date.now() - item.startedAt : null;
          if (Number.isFinite(elapsedMs)) {
            const elapsed = document.createElement('span');
            elapsed.className = 'ae-work-time';
            elapsed.setAttribute('aria-hidden', 'true');
            elapsed.textContent = elapsedLabel(elapsedMs);
            right.append(elapsed);
          }
          if (liveWork || isActive) {
            const stop = document.createElement('button');
            stop.type = 'button';
            stop.className = 'ae-btn ae-btn-ghost ae-live-stop';
            stop.setAttribute('aria-keyshortcuts', 'Escape');
            stop.title = 'Остановить текущий ход (Esc)';
            stop.append(icon('stop'), 'Стоп');
            stop.addEventListener('click', async () => {
              stop.disabled = true;
              try {
                await store.stopRun();
                announce('Выполнение остановлено.');
              } finally {
                stop.disabled = false;
              }
              if (!document.activeElement || document.activeElement === document.body
                || document.activeElement === stop) composer.focus();
            });
            right.append(stop);
          }
          if (right.children.length) head.append(right);

          box.append(head);
          if (latest.detail && !String(latest.label || '').includes(latest.detail)) {
            const det = document.createElement('div');
            det.className = 'ae-activity-sub';
            det.textContent = scrub(latest.detail);
            box.append(det);
          }
        }
        if (findings.length && !item.text?.trim()) {
          const preview = document.createElement('div');
          preview.className = 'ae-activity-findings';
          for (const f of findings.slice(0, 2)) {
            const line = document.createElement('div');
            line.className = 'ae-activity-finding';
            line.textContent = f.snippet ? `${f.title} — ${f.snippet}` : f.title;
            preview.append(line);
          }
          box.append(preview);
        }
        if (liveImgs.length) {
          const strip = buildImageGalleryBlock({ items: liveImgs.slice(0, 2), layout: liveImgs.length >= 2 ? 'strip' : 'single' }, { live: true });
          if (strip) box.append(strip);
          if (!item.text?.trim()) {
            const foot = document.createElement('div');
            foot.className = 'ae-activity-sub';
            foot.textContent = 'Подготовка итогового ответа…';
            box.append(foot);
          }
        }
        return box;
      }

      if (!steps.length) return null;
      const details = document.createElement('details');
      details.className = 'ae-activity-fold';
      const summary = document.createElement('summary');
      summary.className = 'ae-activity-fold-summary';
      const isSearch = item.route === 'SEARCH' || steps.some((s) => s.kind === 'search.started' || s.kind === 'search.results');
      const isFailed = !item.cancelled && (item.workStatus === 'failed' || steps.some((s) => s.status === 'failed'));
      const lead = item.cancelled
        ? 'Остановлено'
        : isFailed
          ? 'Завершено с ошибкой'
          : isSearch
            ? 'Поиск завершён'
            : 'Готово';
      const n = steps.length;
      const word = countLabel(n, { one: 'этап', few: 'этапа', many: 'этапов' });
      const timePart = Number.isFinite(item.workElapsedMs) ? ` · ${elapsedLabel(item.workElapsedMs)}` : '';
      summary.append(
        icon((item.cancelled || isFailed) ? 'alert' : 'checkCircle', 'ae-activity-done-ico'),
        (() => { const s = document.createElement('span'); s.textContent = `${lead} · ${word}${timePart}`; return s; })(),
        icon('chevronDown', 'ae-process-chev'),
      );
      const list = document.createElement('ul');
      list.className = 'ae-activity-fold-list';
      for (const st of steps) {
        const li = document.createElement('li');
        li.className = 'ae-activity-fold-item';
        li.dataset.status = st.status || 'done';
        li.append(icon(st.icon || 'check', 'ae-activity-item-ico'));
        const txt = document.createElement('span');
        const cleanLbl = scrub(st.label);
        const cleanDet = st.detail ? scrub(st.detail) : '';
        txt.textContent = (cleanDet && !cleanLbl.includes(cleanDet)) ? `${cleanLbl} — ${cleanDet}` : cleanLbl;
        li.append(txt);
        list.append(li);
      }
      details.append(summary, list);
      // Технические подробности шагов убираем в отдельный раскрываемый блок «Подробности», не загромождая основной ответ.
      if (acts.length) {
        const tech = document.createElement('details');
        tech.className = 'ae-activity-tech';
        const techSum = document.createElement('summary');
        techSum.textContent = `Подробности (${acts.length})`;
        const techList = document.createElement('div');
        techList.className = 'ae-details-actions';
        for (const a of acts) {
          const row = document.createElement('div');
          row.className = 'ae-act-row';
          const top = document.createElement('div');
          top.className = 'ae-act-top';
          const title = document.createElement('span');
          title.className = 'ae-act-name';
          title.textContent = toolTitle(a.tool);
          const badge = document.createElement('span');
          badge.className = 'ae-act-state';
          badge.dataset.status = a.status || '';
          badge.textContent = ACTION_LABELS[a.status] || 'Статус неизвестен';
          top.append(title, badge);
          row.append(top);
          if (a.summary) {
            const sum = document.createElement('div');
            sum.className = 'ae-act-summary';
            sum.textContent = scrub(a.summary);
            row.append(sum);
          }
          techList.append(row);
        }
        tech.append(techSum, techList);
        details.append(tech);
      }
      return details;
    }

    function buildArtifactCard(artifact) {
      const card = document.createElement('div');
      card.className = 'ae-artifact-card';
      const extension = /\.([a-z\d]+)$/i.exec(artifact.path)?.[1].toLowerCase();
      const typeIcon = icon(Object.hasOwn(ARTIFACT_ICONS, extension) ? ARTIFACT_ICONS[extension] : 'file', 'ae-artifact-icon');
      const info = document.createElement('div');
      info.className = 'ae-artifact-info';
      const name = document.createElement('strong');
      name.className = 'ae-artifact-name';
      name.textContent = artifact.name || artifact.path.split(/[\\/]/).at(-1);
      name.title = name.textContent;
      info.append(name);

      const meta = document.createElement('span');
      meta.className = 'ae-artifact-meta';
      const bits = [window.NoxAetherComposer.formatFileSize(artifact.size)];
      if (Number.isInteger(artifact.slides)) bits.push(countLabel(artifact.slides, { one: 'слайд', few: 'слайда', many: 'слайдов' }));
      if (Number.isInteger(artifact.rows)) bits.push(countLabel(artifact.rows, { one: 'строка', few: 'строки', many: 'строк' }));
      meta.textContent = bits.filter(Boolean).join(' · ');
      if (meta.textContent) info.append(meta);

      if (artifact.path !== name.textContent) {
        const location = document.createElement('span');
        location.className = 'ae-artifact-path';
        location.textContent = artifact.path;
        location.title = artifact.path;
        info.append(location);
      }
      const controls = document.createElement('div');
      controls.className = 'ae-artifact-actions';
      for (const [action, buttonText, glyph, failure] of [
        ['open', 'Открыть', 'external', 'Не удалось открыть файл.'],
        ['reveal', 'Показать в папке', 'folder', 'Не удалось показать файл в папке.'],
      ]) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ae-btn ae-btn-secondary ae-btn-sm';
        btn.disabled = !bridge.has('artifactAction');
        btn.append(icon(glyph), buttonText);
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            const res = await bridge.call('artifactAction', { path: artifact.path, action });
            if (res?.ok === false) store.toast(failure, 'error');
          } catch {
            store.toast(failure, 'error');
          } finally {
            btn.disabled = false;
          }
        });
        controls.append(btn);
      }
      card.append(typeIcon, info, controls);
      return card;
    }

    function buildPartialCard(items) {
      const doneCount = items.filter((p) => p.status === 'done').length;
      const unverifiedCount = items.filter((p) => p.status === 'unverified').length;
      const failedCount = items.filter((p) => p.status === 'failed').length;
      const summaryParts = [];
      if (doneCount) summaryParts.push(`Выполнено ${doneCount}`);
      if (unverifiedCount) summaryParts.push(`Не подтверждено ${unverifiedCount}`);
      if (failedCount) summaryParts.push(`Не удалось ${failedCount}`);

      const card = document.createElement('details');
      card.className = 'ae-partial-card';
      const summary = document.createElement('summary');
      summary.className = 'ae-partial-summary';
      const label = document.createElement('span');
      label.textContent = summaryParts.join(' · ') || `Шаги: ${items.length}`;
      const chev = icon('chevronDown', 'ae-partial-chev');
      summary.append(label, chev);

      const list = document.createElement('ul');
      list.className = 'ae-partial-list';
      for (const item of items) {
        const row = document.createElement('li');
        const status = document.createElement('span');
        status.className = 'ae-partial-state';
        status.dataset.status = item.status;
        status.textContent = PARTIAL_LABELS[item.status];
        const text = document.createElement('span');
        text.textContent = scrub(item.label);
        if (item.reason) {
          const reason = document.createElement('span');
          reason.className = 'ae-partial-reason';
          reason.textContent = ` — ${scrub(item.reason)}`;
          text.append(reason);
        }
        row.append(status, text);
        list.append(row);
      }
      card.append(summary, list);
      return card;
    }

    function buildProcessNotes(notes, isActive) {
      const list = (Array.isArray(notes) ? notes : []).map((n) => scrub(n).trim()).filter(Boolean);
      if (!list.length) return null;
      if (isActive) {
        const live = document.createElement('div');
        live.className = 'ae-process-live';
        for (const text of list) {
          const line = document.createElement('p');
          line.className = 'ae-process-live-line';
          line.textContent = text;
          live.append(line);
        }
        return live;
      }
      const details = document.createElement('details');
      details.className = 'ae-process-fold';
      const sum = document.createElement('summary');
      sum.className = 'ae-process-summary';
      const n = list.length;
      const word = n === 1 ? 'этап' : (n < 5 ? 'этапа' : 'этапов');
      const lbl = document.createElement('span');
      lbl.textContent = `Ход поиска · ${n} ${word}`;
      sum.append(lbl, icon('chevronDown', 'ae-process-chev'));
      const ul = document.createElement('div');
      ul.className = 'ae-process-list';
      for (const text of list) {
        const p = document.createElement('p');
        p.className = 'ae-process-item';
        p.textContent = text;
        ul.append(p);
      }
      details.append(sum, ul);
      return details;
    }

    function buildClarification(options, enabled) {
      const row = document.createElement('div');
      row.className = 'ae-clarification';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', 'Варианты ответа');
      for (const option of options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ae-btn ae-btn-secondary ae-btn-sm';
        btn.textContent = scrub(option);
        btn.disabled = !enabled;
        btn.addEventListener('click', () => composer.sendChoice(option));
        row.append(btn);
      }
      return row;
    }

    const expandedReplies = new WeakSet();
    function foldReply(item, body) {
      const wrapper = document.createElement('div');
      wrapper.className = 'ae-long-reply';
      const preview = document.createElement('p');
      preview.className = 'ae-long-preview';
      const text = [...body.children].map((block) => block.textContent).join(' ').replace(/\s+/g, ' ').trim();
      const characters = Array.from(text);
      preview.textContent = characters.length > 360 ? `${characters.slice(0, 360).join('').replace(/\s+\S*$/, '')}…` : text;
      const details = document.createElement('details');
      details.open = expandedReplies.has(item);
      details.addEventListener('toggle', () => {
        if (details.open) expandedReplies.add(item);
        else expandedReplies.delete(item);
      });
      const summary = document.createElement('summary');
      const show = document.createElement('span');
      show.className = 'ae-long-show';
      show.textContent = 'Показать полностью';
      const hide = document.createElement('span');
      hide.className = 'ae-long-hide';
      hide.textContent = 'Свернуть ответ';
      summary.append(show, hide);
      details.append(summary, body);
      wrapper.append(preview, details);
      return wrapper;
    }

    function renderTurnItem(item, {
      isActive = false, isLastError = false, canClarify = false, existing = null,
      fallbackPhrase = '', liveWork = null, keepWork = false,
    } = {}) {
      if (item.kind === 'user') {
        const msg = document.createElement('article');
        msg.className = 'ae-msg is-user';
        msg.dataset.id = item.id;
        msg.setAttribute('aria-label', 'Ваше сообщение');

        const bubble = document.createElement('div');
        bubble.className = 'ae-user-bubble';
        const txt = document.createElement('div');
        txt.className = 'ae-user-text';
        txt.textContent = item.text || '';
        bubble.append(txt);

        if (Array.isArray(item.files) && item.files.length) {
          const fl = document.createElement('div');
          fl.className = 'ae-user-files';
          for (const f of item.files) {
            const tag = document.createElement('span');
            tag.className = 'ae-user-file-tag';
            tag.textContent = f.name || 'Файл';
            fl.append(tag);
          }
          bubble.append(fl);
        }
        msg.append(bubble);
        const userStamp = time.formatClock(Number(item.at));
        if (userStamp) {
          const stampEl = document.createElement('span');
          stampEl.className = 'ae-msg-time';
          stampEl.textContent = userStamp;
          msg.insertBefore(stampEl, bubble);
        }
        return msg;
      }

      if (item.kind === 'error') {
        const card = document.createElement('article');
        card.className = 'ae-msg is-error';
        card.dataset.id = item.id;
        card.setAttribute('role', 'alert');
        card.setAttribute('aria-live', 'assertive');
        card.setAttribute('aria-label', 'Ошибка');

        const row = document.createElement('div');
        row.className = 'ae-error-card';

        const head = document.createElement('div');
        head.className = 'ae-error-head';
        head.append(icon('alert', 'ae-error-ico'));
        const msgEl = document.createElement('span');
        msgEl.className = 'ae-error-text';
        msgEl.textContent = scrub(item.text || 'Не удалось выполнить запрос');
        head.append(msgEl);
        row.append(head);

        const bar = document.createElement('div');
        bar.className = 'ae-error-actions';

        if (isLastError && (item.retryPayload || store.state.lastSentPayload)) {
          const retryBtn = document.createElement('button');
          retryBtn.type = 'button';
          retryBtn.className = 'ae-btn ae-btn-secondary ae-btn-sm';
          retryBtn.append(icon('refresh'), 'Повторить');
          retryBtn.addEventListener('click', () => {
            const p = item.retryPayload || store.state.lastSentPayload;
            composer.focus();
            if (p) store.sendChatMessage(p.text, p.files);
          });
          bar.append(retryBtn);
        }

        if (bar.children.length) row.append(bar);
        card.append(row);
        return card;
      }

      if (item.kind === 'notice') {
        const n = document.createElement('div');
        n.className = 'ae-msg is-notice';
        n.textContent = scrub(item.text || '');
        return n;
      }

      if (item.kind === 'task') {
        const t = document.createElement('div');
        t.className = 'ae-msg is-task';
        const line = document.createElement('div');
        line.className = 'ae-task-pill';
        line.textContent = scrub(item.summary || item.title || 'Задача обновлена');
        t.append(line);
        return t;
      }

      // Сообщение ассистента (включая активный поток)
      const msg = existing || document.createElement('article');
      msg.className = isActive ? 'ae-msg is-assistant is-live' : 'ae-msg is-assistant';
      msg.dataset.id = item.id;
      msg.setAttribute('aria-label', 'Ответ Nox');
      msg.setAttribute('aria-busy', String(Boolean(isActive)));

      const hasText = Boolean(item.text?.trim());
      const cancelled = !isActive && item.cancelled;
      const hasStructuredActivity = Boolean(
        (item.activitySteps && item.activitySteps.length)
        || (isActive && ((item.liveFindings && item.liveFindings.length) || (item.liveIllustrations && item.liveIllustrations.length))),
      );
      const hasLiveActivity = isActive && hasStructuredActivity;
      const preparing = isActive && !hasText && !liveWork && !hasLiveActivity;
      const working = isActive && liveWork?.state === 'running' && !hasLiveActivity;
      const savedWork = keepWork && !hasStructuredActivity ? msg.querySelector('.ae-details-wrap') : null;
      const focusedWork = document.activeElement?.closest?.('.ae-step-line, .ae-activity-head');
      const restoreStop = !savedWork && focusedWork?.closest('.ae-msg') === msg
        && document.activeElement.classList.contains('ae-live-stop');
      let reply = msg.querySelector('.ae-reply');
      for (const child of Array.from(msg.children)) {
        if (child !== reply && child !== savedWork) child.remove();
      }
      if (hasText || preparing || working || cancelled) {
        if (!reply) {
          reply = document.createElement('div');
          reply.className = 'ae-reply';
          const head = document.createElement('div');
          head.className = 'ae-reply-head';
          const author = document.createElement('div');
          author.className = 'ae-reply-author';
          author.textContent = 'Nox';
          head.append(author);
          const content = document.createElement('div');
          content.className = 'ae-reply-content';
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'ae-msg-copy';
          copyBtn.title = 'Скопировать ответ';
          copyBtn.setAttribute('aria-label', 'Скопировать ответ');
          copyBtn.append(icon('copy'));
          reply.append(head, content, copyBtn);
          msg.append(reply);
        }
      } else {
        reply?.remove();
      }

      if (reply) {
        const head = reply.querySelector('.ae-reply-head');
        const routeLabels = store.ROUTE_LABELS || {};
        const showRoute = item.route && item.route !== 'CHAT' && routeLabels[item.route];
        let routeEl = head.querySelector('.ae-route-badge');
        if (showRoute) {
          if (!routeEl) {
            routeEl = document.createElement('span');
            routeEl.className = 'ae-route-badge';
            head.append(routeEl);
          }
          routeEl.dataset.route = item.route;
          routeEl.textContent = routeLabels[item.route];
        } else {
          routeEl?.remove();
        }
        const stamp = time.formatClock(Number(item.at ?? item.startedAt));
        let stampEl = head.querySelector('.ae-msg-time');
        if (stamp) {
          if (!stampEl) {
            stampEl = document.createElement('span');
            stampEl.className = 'ae-msg-time';
            head.append(stampEl);
          }
          stampEl.textContent = stamp;
        } else {
          stampEl?.remove();
        }
      }

      const replyContent = reply?.querySelector('.ae-reply-content');
      if (preparing && !replyContent.querySelector('.ae-reply-thinking')) {
        const status = document.createElement('div');
        status.className = 'ae-reply-thinking';
        status.setAttribute('role', 'status');
        const label = document.createElement('span');
        label.className = 'ae-reply-thinking-label';
        label.textContent = 'Думаю';
        const dots = document.createElement('span');
        dots.className = 'ae-reply-dots';
        dots.setAttribute('aria-hidden', 'true');
        dots.textContent = '…';
        status.append(label, dots);
        replyContent.replaceChildren(status);
      }

      if (hasText || cancelled) {
        if (isActive && hasText && !cancelled && typeof md.renderStreamingMarkdown === 'function') {
          let body = replyContent.querySelector(':scope > .ae-assistant-body.md');
          if (!body) {
            body = document.createElement('div');
            body.className = 'ae-assistant-body md';
            replyContent.replaceChildren(body);
          }
          md.renderStreamingMarkdown(body, scrub(item.text), { onOpenUrl: openSourceUrl });
        } else {
          const prevBody = replyContent.querySelector('.ae-assistant-body.md');
          if (prevBody && typeof md.resetStreamingMarkdown === 'function') md.resetStreamingMarkdown(prevBody);
          const body = document.createElement('div');
          body.className = 'ae-assistant-body md';
          if (hasText) body.append(md.renderMarkdown(scrub(item.text), { onOpenUrl: openSourceUrl }));
          if (cancelled) {
            const stopped = document.createElement('p');
            stopped.className = 'ae-reply-stopped';
            stopped.textContent = hasText ? 'Остановлено. Ответ не завершён.' : 'Остановлено.';
            body.append(stopped);
          }
          const shouldFold = !isActive && !cancelled && item.text?.length > 1600;
          replyContent.replaceChildren(shouldFold ? foldReply(item, body) : body);
        }
      } else if (!preparing && replyContent) {
        replyContent.replaceChildren();
      }

      if (reply?.parentElement === msg) {
        const copyBtn = reply.querySelector('.ae-msg-copy');
        let workEl = reply.querySelector('.ae-reply-working');
        if (working) {
          const nextLabel = liveWork.workLabel || 'Работаю';
          if (!workEl) {
            workEl = document.createElement('div');
            workEl.className = 'ae-reply-working';
            workEl.setAttribute('aria-hidden', 'true');
            const label = document.createElement('span');
            label.className = 'ae-reply-working-label';
            label.textContent = nextLabel;
            const dots = document.createElement('span');
            dots.className = 'ae-reply-working-dots';
            dots.textContent = '…';
            workEl.append(label, dots);
            reply.insertBefore(workEl, copyBtn);
          } else {
            const label = workEl.querySelector('.ae-reply-working-label');
            if (label && label.textContent !== nextLabel) label.textContent = nextLabel;
          }
        } else {
          workEl?.remove();
        }
        const copyText = cancelled ? replyContent.innerText || replyContent.textContent : item.text;
        const canCopy = !preparing && (hasText || cancelled);
        copyBtn.disabled = !canCopy;
        copyBtn.hidden = !canCopy;
        copyBtn.onclick = async () => {
          if (await md.copyPlain(copyText)) {
            copyBtn.replaceChildren(icon('check'));
            copyBtn.setAttribute('aria-label', 'Ответ скопирован');
            announce('Ответ скопирован.');
            setTimeout(() => {
              copyBtn.replaceChildren(icon('copy'));
              copyBtn.setAttribute('aria-label', 'Скопировать ответ');
            }, 1500);
          }
        };
      }

      // Единый спокойный индикатор активности: при наличии структурированных этапов НЕ дублируем
      // отдельную строку .ae-details-wrap и .ae-process-fold поверх одного и того же хода.
      const activityNode = buildLiveActivityPanel(item, isActive, liveWork);
      if (activityNode) {
        msg.insertBefore(activityNode, reply?.parentElement === msg ? reply : null);
        if (restoreStop) activityNode.querySelector('.ae-live-stop')?.focus({ preventScroll: true });
      } else {
        const details = savedWork || buildDetailsPanel(item, liveWork);
        if (details && !savedWork) {
          msg.insertBefore(details, reply?.parentElement === msg ? reply : null);
          if (restoreStop) details.querySelector('.ae-live-stop')?.focus({ preventScroll: true });
        }
        const processNode = buildProcessNotes(item.progressNotes, isActive);
        if (processNode) {
          msg.insertBefore(processNode, reply?.parentElement === msg ? reply : null);
        }
      }

      const blocks = !isActive && !cancelled && Array.isArray(item.blocks) ? item.blocks : [];
      const galleryBlocks = blocks.filter((b) => b && b.type === 'image_gallery');
      const bodyBlocks = blocks.filter((b) => b && b.type !== 'image_gallery');
      for (const gb of galleryBlocks) {
        const el = buildAdaptiveBlock(gb);
        if (el) msg.insertBefore(el, reply?.parentElement === msg ? reply : null);
      }

      const partial = Array.isArray(item.partial) ? item.partial.filter((part) => part?.label && Object.hasOwn(PARTIAL_LABELS, part.status)) : [];
      if (partial.length) msg.append(buildPartialCard(partial));

      for (const blk of bodyBlocks) {
        const el = buildAdaptiveBlock(blk);
        if (el) msg.append(el);
      }

      if (!isActive && !cancelled && !galleryBlocks.length && Array.isArray(item.illustrations)) {
        for (const card of item.illustrations.slice(0, 3)) {
          const figure = buildIllustration(card);
          if (figure) msg.append(figure);
        }
      }
      for (const artifact of Array.isArray(item.artifacts) ? item.artifacts : []) {
        if (typeof artifact?.path === 'string' && artifact.path) msg.append(buildArtifactCard(artifact));
      }

      const options = Array.isArray(item.clarification) ? item.clarification.filter((option) => typeof option === 'string' && option.trim()) : [];
      if (options.length >= 2) msg.append(buildClarification(options.slice(0, 3), canClarify));

      if (!isActive && hasText && item.searchSources?.length) {
        const loadIcon = bridge.has('sourceIcon') ? (host) => bridge.call('sourceIcon', host) : null;
        msg.append(window.NoxAetherSources.createSourcesPopover(item.searchSources, openSourceUrl, loadIcon));
      }

      for (const action of !isActive && !item.cancelled && !partial.length ? unresolvedActions(item) : []) {
        const outcome = document.createElement('div');
        outcome.className = 'ae-action-outcome';
        outcome.dataset.status = action.status;
        const label = document.createElement('span');
        label.textContent = `${toolTitle(action.tool)} · ${ACTION_LABELS[action.status]}`;
        outcome.append(icon('alert'), label);
        const reason = action.evidence || action.summary;
        if (reason) {
          const evidence = document.createElement('span');
          evidence.className = 'ae-action-evidence';
          evidence.textContent = scrub(reason);
          outcome.append(evidence);
        }
        msg.append(outcome);
      }

      if (!isActive && !item.cancelled && (item.savedCommandId || hasSaveableTurnActions(item, fallbackPhrase))) {
        msg.append(buildOutcomeActionsBar(item));
      }

      return msg;
    }

    function renderBanner(st) {
      if (st.limitBanner) {
        bannerWrap.hidden = false;
        const banner = document.createElement('div');
        banner.className = 'ae-banner is-warn';
        banner.setAttribute('role', 'status');
        banner.textContent = st.limitBanner;
        bannerWrap.replaceChildren(banner);
        return;
      }
      if (st.link === 'none') {
        bannerWrap.hidden = false;
        const b = document.createElement('div');
        b.className = 'ae-banner is-warn';
        b.setAttribute('role', 'status');
        b.textContent = 'Открыто в автономном режиме предпросмотра: связь с ядром отключена.';
        bannerWrap.replaceChildren(b);
        return;
      }
      if (!st.hasKey && !st.account?.signedIn && st.link === 'electron') {
        bannerWrap.hidden = false;
        const b = document.createElement('div');
        b.className = 'ae-banner is-info';
        b.setAttribute('role', 'status');
        const sp = document.createElement('span');
        sp.textContent = 'Команды «Открой Блокнот» и «Открой Калькулятор» работают без аккаунта. Для свободного диалога подключите аккаунт или ключ.';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ae-link-btn';
        btn.textContent = 'Открыть настройки';
        btn.addEventListener('click', () => {
          store.setRoute('settings');
          // После смены раздела фокус переходит на его вкладку в шапке, а не теряется.
          const tab = document.getElementById('aeNav_settings');
          if (tab) tab.focus({ preventScroll: true });
        });
        b.append(sp, btn);
        bannerWrap.replaceChildren(b);
        return;
      }
      bannerWrap.hidden = true;
      bannerWrap.replaceChildren();
    }

    let lastFeedItems = null;
    let lastInteractiveKey = '';
    let lastActiveSig = '';
    let lastLiveWorkSig = '';
    let activeMessage = null;
    let liveElapsedTimer = null;

    function renderElapsed() {
      const startedAt = store.state.activeTurn?.startedAt;
      if (!Number.isFinite(startedAt)) return;
      const text = elapsedLabel(Date.now() - startedAt);
      const elapsed = activeMessage?.querySelector('.ae-work-time');
      if (elapsed && elapsed.textContent !== text) elapsed.textContent = text;
    }

    function getLiveWork(st) {
      const active = st.activeTurn;
      if (!active || !(st.trackerBusy || st.sendingLock)) return null;
      if (st.approvals.queue.length || st.trackerState === 'waiting_approval') {
        return { state: 'waiting', text: 'Ждёт решения' };
      }
      if (active.actions.length || st.handsActive || ['searching', 'verifying'].includes(st.trackerState)) {
        const sourceCount = active.sources?.length || 0;
        const lastAct = active.actions.at(-1);
        const text = store.getLiveWorkText() || 'Работаю…';
        const isSearching = st.trackerState === 'searching'
          || (lastAct?.status === 'running' && /^(web_search|web_wiki|web_fetch|web_research|workspace_search|fs_glob|fs_grep)$/.test(lastAct.tool || ''));
        let workLabel = 'Работаю';
        if (lastAct?.progress && lastAct.status === 'running') {
          workLabel = text.replace(/…$/, '');
        } else if (sourceCount > 0 && isSearching) {
          const a = Math.abs(sourceCount) % 100;
          const b = a % 10;
          const sitesWord = (a > 10 && a < 20) ? 'сайтах' : (b === 1 ? 'сайте' : 'сайтах');
          workLabel = `Поиск на ${sourceCount} ${sitesWord}`;
        } else if (isSearching) {
          workLabel = 'Ищу в интернете';
        } else if (st.trackerState === 'verifying') {
          workLabel = 'Проверяю';
        }
        return { state: 'running', text, workLabel };
      }
      return null;
    }

    function toggleElapsedTimer(on) {
      if (on && !liveElapsedTimer) {
        liveElapsedTimer = setInterval(renderElapsed, 100);
      } else if (!on && liveElapsedTimer) {
        clearInterval(liveElapsedTimer);
        liveElapsedTimer = null;
      }
    }

    function render(st) {
      syncAnnouncement(st);
      renderBanner(st);
      approvalCard.render(st);
      composer.render(st);
      const liveWork = getLiveWork(st);
      toggleElapsedTimer(Boolean(liveWork));

      const isEmpty = store.isEmptyChat();
      root.classList.toggle('is-empty', isEmpty);
      root.classList.toggle('is-docked', !isEmpty);
      emptyHero.hidden = !isEmpty;
      feedWrap.hidden = isEmpty;
      if (isEmpty) {
        renderGreeting(st);
        toBottomBtn.hidden = true;
        return;
      }

      // При поступлении текста меняется только текущий ответ.
      const active = st.activeTurn;
      const interactive = !st.trackerBusy && !st.sendingLock;
      const lastRetry = interactive ? st.feedItems.findLast((item) => item.kind === 'error' || item.kind === 'user') : null;
      const lastDialogItem = interactive ? st.feedItems.findLast((item) => ['assistant', 'user', 'error'].includes(item.kind)) : null;
      const retryId = lastRetry?.kind === 'error' ? lastRetry.id : '';
      const clarifyId = lastDialogItem?.clarification?.length ? lastDialogItem.id : '';
      const interactiveKey = `${st.activeChatId}:${retryId}:${clarifyId}`;
      const liveWorkSig = active ? JSON.stringify([
        active.id, active.route || '', liveWork, active.detailsOpen, active.sources.length,
        active.actions.map((action) => [action.id, action.status, action.summary, action.evidence]),
      ]) : '';
      const lastActStep = active?.activitySteps?.at(-1);
      const activitySig = active ? JSON.stringify([
        (active.activitySteps || []).length,
        lastActStep?.id || '', lastActStep?.label || '', lastActStep?.status || '',
        (active.liveFindings || []).length,
        (active.liveIllustrations || []).map((c) => c.id),
      ]) : '';
      const activeSig = active ? `${liveWorkSig}:${activitySig}:${(active.progressNotes || []).length}:${active.text}` : '';
      const rebuilt = st.feedItems !== lastFeedItems || interactiveKey !== lastInteractiveKey;

      if (rebuilt) {
        lastFeedItems = st.feedItems;
        lastInteractiveKey = interactiveKey;
        const feedFocus = focusInFeedSnapshot();
        const frag = document.createDocumentFragment();
        let prevUserPhrase = '';
        for (const item of st.feedItems) {
          if (item.kind === 'user' && item.text) prevUserPhrase = String(item.text).trim();
          const existing = activeMessage?.dataset.id === item.id ? activeMessage : null;
          frag.append(renderTurnItem(item, {
            isLastError: item.id === retryId,
            canClarify: item.id === clarifyId,
            existing,
            fallbackPhrase: prevUserPhrase,
          }));
        }
        feed.replaceChildren(frag);
        activeMessage = null;
        // Пересборка ленты не должна выбрасывать фокус на body.
        restoreFeedFocus(feedFocus);
      }
      if (rebuilt || activeSig !== lastActiveSig) {
        lastActiveSig = activeSig;
        if (activeMessage && activeMessage.dataset.id !== active?.id) {
          activeMessage.remove();
          activeMessage = null;
        }
        if (active) {
          activeMessage = renderTurnItem(active, {
            isActive: true, existing: activeMessage, liveWork, keepWork: liveWorkSig === lastLiveWorkSig,
          });
          if (activeMessage.parentElement !== feed) feed.append(activeMessage);
        }
        if (pendingFocusTurnId) {
          const focusId = pendingFocusTurnId;
          pendingFocusTurnId = null;
          const msgs = feed.querySelectorAll('.ae-msg');
          for (const m of msgs) {
            if (m.dataset.id === focusId) {
              const btn = m.querySelector('.ae-details-toggle');
              if (btn) btn.focus({ preventScroll: true });
              break;
            }
          }
        }
        scrollBottom(false);
      }
      lastLiveWorkSig = liveWorkSig;
      if (liveWork) renderElapsed();

      // Экранный диктор слышит законченный ответ один раз, а не всю пересобранную ленту.
      announceFinished(st);
    }

    return {
      el: root,
      focusComposer: () => composer.focus(),
      insertStarter: (text) => {
        composer.insertStarter(text);
        composer.focus();
      },
      widgetDock: dockWrap,
      placeApproval(host, st) {
        const target = host || dockWrap;
        if (approvalCard.el.parentNode !== target) target.prepend(approvalCard.el);
        if (host) approvalCard.render(st);
      },
      render,
      destroy: () => {
        if (liveElapsedTimer) clearInterval(liveElapsedTimer);
      },
    };
  }

  window.NoxAetherChatView = { createChatView };
})();
