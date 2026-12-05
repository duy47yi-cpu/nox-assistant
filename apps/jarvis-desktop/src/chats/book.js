'use strict';

// Вкладки чатов. У каждого чата своя история; активная — тот же массив, что agent.history.
const fs = require('fs');
const path = require('path');
const { randomUUID, createHash } = require('crypto');

const TITLE_MAX = 32;
const NEW_TITLE = 'Новый чат';
const DAMAGED_SUFFIX = '.damaged-';

const makeChat = (history = [], updatedAt = Date.now()) => ({ id: randomUUID(), history, updatedAt });

function titleOf(chat) {
  if (!chat) return NEW_TITLE;
  if (chat._loaded === false && typeof chat._title === 'string' && chat._title.trim()) return chat._title;
  const first = Array.isArray(chat.history)
    ? chat.history.find((m) => m.role === 'user' && !m.fromTool && typeof m.content === 'string' && m.content.trim())
    : null;
  if (!first) return NEW_TITLE;
  const line = first.content.trim().split('\n')[0];
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1)}…` : line;
}

class ChatBook {
  // data — содержимое файла разговора: v2-каталог, v1 {activeId, chats} или старый {history} одного разговора.
  constructor(data, { loadHistory = null } = {}) {
    this._loadHistory = typeof loadHistory === 'function' ? loadHistory : null;
    const stored = data && Array.isArray(data.chats) ? data.chats : [];
    const isV2 = data && data.version === 2;
    this.chats = stored
      .filter((c) => c && typeof c.id === 'string' && (Array.isArray(c.history) || isV2))
      .map((c) => {
        const hasHistory = Array.isArray(c.history);
        return {
          id: c.id,
          history: hasHistory ? c.history : [],
          updatedAt: Number.isFinite(c.updatedAt) ? c.updatedAt : 0,
          _loaded: hasHistory || !this._loadHistory,
          _title: typeof c.title === 'string' && c.title.trim() ? c.title.trim() : null,
        };
      });
    if (!this.chats.length) {
      this.chats.push({ ...makeChat(data && Array.isArray(data.history) ? data.history : [], 0), _loaded: true, _title: null });
    }
    this.activeId = this.chats.some((c) => c.id === data?.activeId) ? data.activeId : this.chats[0].id;
    this._ensureLoaded(this.active());
  }

  _ensureLoaded(chat) {
    if (!chat || chat._loaded !== false) return chat;
    chat.history = this._loadHistory ? this._loadHistory(chat.id) : [];
    chat._loaded = true;
    chat._title = null;
    return chat;
  }

  active() {
    const chat = this.chats.find((c) => c.id === this.activeId);
    return this._ensureLoaded(chat);
  }

  list() {
    return { activeId: this.activeId, chats: this.chats.map((c) => ({ id: c.id, title: titleOf(c), updatedAt: c.updatedAt || 0 })) };
  }

  // Отметка времени последней работы с чатом: по ней экран Nox делит список на «Сегодня» и «Ранее».
  touch(id = this.activeId) {
    const chat = this.chats.find((c) => c.id === id);
    if (!chat) return false;
    chat.updatedAt = Date.now();
    return true;
  }

  // Пустой чат уже есть — переходим в него, а не копим одинаковые вкладки.
  create() {
    const empty = this.chats.find((c) => (c._loaded === false ? c._title === NEW_TITLE : c.history.length === 0));
    const chat = empty ? this._ensureLoaded(empty) : { ...makeChat(), _loaded: true, _title: null };
    if (!empty) this.chats.push(chat);
    this.activeId = chat.id;
    this.touch(chat.id);
    return chat;
  }

  select(id) {
    const chat = this.chats.find((c) => c.id === id);
    if (!chat) return false;
    this._ensureLoaded(chat);
    this.activeId = id;
    return true;
  }

  // Закрыт активный — становится активным сосед; закрыт последний — остаётся новый пустой.
  close(id) {
    const at = this.chats.findIndex((c) => c.id === id);
    if (at < 0) return false;
    this.chats.splice(at, 1);
    if (!this.chats.length) this.chats.push({ ...makeChat(), _loaded: true, _title: null });
    if (this.activeId === id) {
      this.activeId = this.chats[Math.min(at, this.chats.length - 1)].id;
      this._ensureLoaded(this.active());
    }
    return true;
  }

  toCatalog() {
    return {
      version: 2,
      activeId: this.activeId,
      chats: this.chats.map((c) => ({ id: c.id, title: titleOf(c), updatedAt: c.updatedAt || 0 })),
    };
  }

  toJSON(mapHistory = (h) => h) {
    return {
      activeId: this.activeId,
      chats: this.chats.map((c) => {
        this._ensureLoaded(c);
        return { id: c.id, history: mapHistory(c.history), updatedAt: c.updatedAt || 0 };
      }),
    };
  }
}

function safeChatFile(chatsDir, id) {
  const raw = String(id || '');
  const clean = raw.replace(/[^a-zA-Z0-9._-]/g, '_');
  const name = clean && clean.length <= 80 && clean === raw && !clean.startsWith('.')
    ? clean
    : `chat_${createHash('sha256').update(raw).digest('hex').slice(0, 24)}`;
  return path.join(chatsDir, `${name}.json`);
}

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

// Раздельное хранение чатов: лёгкий каталог в conversation.json + отдельный файл на каждый чат в chats/.
// Обычное сообщение перезаписывает только активный чат и маленький каталог, не трогая десятки старых чатов.
class ChatStorage {
  constructor(indexFile, { chatsDir, normalizeHistory = (h) => h, serializeHistory = (h) => h } = {}) {
    this.indexFile = path.resolve(indexFile);
    this.chatsDir = path.resolve(chatsDir || path.join(path.dirname(this.indexFile), 'chats'));
    this.normalizeHistory = normalizeHistory;
    this.serializeHistory = serializeHistory;
    this._persistedIds = new Set();
    this._unreadableFiles = new Set();
  }

  chatFile(id) {
    return safeChatFile(this.chatsDir, id);
  }

  _readStored(file, decode) {
    try {
      const value = decode(JSON.parse(fs.readFileSync(file, 'utf8')));
      if (value !== null) {
        this._unreadableFiles.delete(file);
        return value;
      }
    } catch (err) {
      if (err.code === 'ENOENT') return null;
    }
    this._unreadableFiles.add(file);
    return null;
  }

  _writeStored(file, data) {
    if (this._unreadableFiles.has(file)) {
      const backup = `${file}${DAMAGED_SUFFIX}${randomUUID()}`;
      try {
        fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
        console.warn(`Повреждённый файл чата сохранён для восстановления: ${path.basename(backup)}`);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
      this._unreadableFiles.delete(file);
    }
    writeAtomic(file, JSON.stringify(data));
  }

  readChatHistory(id) {
    const history = this._readStored(this.chatFile(id), (data) => {
      const raw = Array.isArray(data) ? data : data?.history;
      return Array.isArray(raw) ? this.normalizeHistory(raw) : null;
    });
    return history ?? [];
  }

  load() {
    const data = this._readStored(this.indexFile, (value) => (
      Array.isArray(value?.chats) || Array.isArray(value?.history) ? value : null
    ));
    const isV2 = Boolean(data && data.version === 2 && Array.isArray(data.chats));
    const book = new ChatBook(data, isV2 ? { loadHistory: (id) => this.readChatHistory(id) } : {});
    this._persistedIds.clear();
    if (isV2) {
      for (const chat of book.chats) this._persistedIds.add(chat.id);
    } else {
      // Старый формат (v1 или одиночный {history}): нормализуем все чаты; на диск они разойдутся при первом save().
      for (const chat of book.chats) chat.history = this.normalizeHistory(chat.history);
    }
    return book;
  }

  save(book, { chatId = book.activeId, touch = false, deletedIds = [] } = {}) {
    if (touch) book.touch(chatId);
    // При переходе со старого общего файла сперва выкладываем все ещё не сохранённые чаты, чтобы ничего не потерять.
    for (const chat of book.chats) {
      if (!this._persistedIds.has(chat.id)) {
        const history = this.serializeHistory(chat.history);
        this._writeStored(this.chatFile(chat.id), { id: chat.id, updatedAt: chat.updatedAt || 0, history });
        this._persistedIds.add(chat.id);
      }
    }
    const target = book.chats.find((c) => c.id === chatId);
    if (target && target._loaded !== false) {
      const history = this.serializeHistory(target.history);
      this._writeStored(this.chatFile(target.id), { id: target.id, updatedAt: target.updatedAt || 0, history });
      this._persistedIds.add(target.id);
    }
    this._writeStored(this.indexFile, book.toCatalog());
    for (const id of deletedIds) {
      this._persistedIds.delete(id);
      try { fs.rmSync(this.chatFile(id), { force: true }); } catch { /* уже удалён */ }
    }
    return true;
  }
}

// Ход оборвался (приложение закрылось до ответа): в истории остаётся реплика владельца без ответа.
// Дописываем честную пометку; действия при старте не повторяются.
const INTERRUPTED_TEXT = 'Ход прерван: приложение закрылось до ответа. Незаконченные действия я не повторял — проверьте результат и напишите, что продолжить.';
function markCutTurn(history) {
  const last = history[history.length - 1];
  const closed = last?.role === 'assistant' && !last.tool_calls?.length && (last.content || last.artifacts?.length || last.partial?.length);
  if (last && !closed) history.push({ role: 'assistant', content: INTERRUPTED_TEXT });
  return history;
}

module.exports = { ChatBook, ChatStorage, NEW_TITLE, markCutTurn, INTERRUPTED_TEXT };
