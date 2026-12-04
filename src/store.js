/**
 * 全局状态 + localStorage 持久化层
 *
 * 设计取舍：数据量很小（几 KB 到几 MB 的题库），所以直接用可变对象 + 显式通知，
 * 不引入不可变数据结构，也不引第三方状态库。所有功能模块共用这一个 store。
 *
 * 用法：
 *   import { state, update, subscribe } from './store.js';
 *   update((s) => { s.cards.push({ ... }); });
 */

const STORAGE_KEY = 'ai-learn::state';
const CORRUPT_KEY = 'ai-learn::state.corrupt';
const SCHEMA_VERSION = 1;
const SAVE_DELAY = 180;

/** 生成短 id，仅用于本地区分，不保证全局唯一 */
export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultState() {
  return {
    meta: { version: SCHEMA_VERSION, createdAt: Date.now(), nextSeq: 1 },
    /** 记忆卡片 */
    cards: [],
    /** 待办 / 计划 */
    todos: [],
    /** 题库 */
    questions: [],
    /** 题库分组：[{ id, name, createdAt }] */
    decks: [],
    /** 当前正在看的题库 */
    activeDeckId: '',
    /** 导入过的文件（已解析 / 待模型分析） */
    sources: [],
    /** 答题记录（含错题） */
    attempts: [],
    /** 问老师对话 */
    chats: [],
    /** 设置：导师跑本地 Ollama，教授跑云端，key 只存本浏览器 */
    settings: {
      mentor: { baseURL: 'http://127.0.0.1:11434/v1', apiKey: '', model: 'qwen3.5:9b' },
      professor: { baseURL: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-chat' },
      search: { provider: 'ddgs', endpoint: '' },
      /** 提炼用哪个模型：auto=有教授就用教授，否则导师 */
      extract: { with: 'auto', rounds: 0 },
    },
  };
}

/**
 * 用默认值补齐缺失字段，避免旧版本存档缺 key 导致读取时崩。
 * 数组整体替换，对象逐层合并。
 */
function fillDefaults(base, patch) {
  if (Array.isArray(base)) return Array.isArray(patch) ? patch : base;
  if (base && typeof base === 'object') {
    const out = { ...base };
    if (patch && typeof patch === 'object') {
      for (const [key, value] of Object.entries(patch)) {
        out[key] = key in base ? fillDefaults(base[key], value) : value;
      }
    }
    return out;
  }
  return patch === undefined ? base : patch;
}

function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch (err) {
    console.warn('[store] 无法访问 localStorage，本次以内存模式运行', err);
    return createDefaultState();
  }
  if (!raw) return createDefaultState();

  try {
    return fillDefaults(createDefaultState(), JSON.parse(raw));
  } catch (err) {
    // 存档损坏时先备份原始文本，避免直接把用户数据丢掉
    console.error('[store] 本地数据解析失败，已备份原始内容到', CORRUPT_KEY, err);
    try {
      localStorage.setItem(CORRUPT_KEY, raw);
    } catch {
      /* 备份失败就算了，但不能阻断启动 */
    }
    return createDefaultState();
  }
}

/**
 * 给没有序号的历史待办补上序号。
 * 按创建时间排序发放，保证每次启动结果一致、不会因为刷新而变号。
 * 记忆卡片不参与编号，只有待办顺序号。
 */
function backfillSequence(target) {
  const items = [...target.todos].sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));

  let highest = 0;
  for (const item of items) {
    if (Number.isFinite(item.seq)) highest = Math.max(highest, item.seq);
  }

  let next = Math.max(target.meta.nextSeq ?? 1, highest + 1);
  for (const item of items) {
    if (!Number.isFinite(item.seq)) {
      item.seq = next;
      next += 1;
    }
  }
  target.meta.nextSeq = next;
}

/** 第一个题库的固定 id，旧数据都归到这里 */
export const DEFAULT_DECK_ID = 'deck_default';

/**
 * 题库分组迁移：
 * - 没有任何题库时建一个「未分类」
 * - 没有 deckId 的历史题目全部归入第一个题库（不丢数据）
 * - activeDeckId 指向不存在的题库时拉回第一个
 */
function backfillDecks(target) {
  if (!Array.isArray(target.decks)) target.decks = [];
  if (!target.decks.length) {
    target.decks.push({ id: DEFAULT_DECK_ID, name: '未分类', createdAt: Date.now() });
  }

  const fallback = target.decks[0].id;
  for (const question of target.questions) {
    if (!question.deckId) question.deckId = fallback;
  }

  if (!target.activeDeckId || !target.decks.some((deck) => deck.id === target.activeDeckId)) {
    target.activeDeckId = fallback;
  }
}

export const state = load();
backfillSequence(state);
backfillDecks(state);

/**
 * 取下一个序号。必须在 update() 的 mutator 里调，
 * 这样序号自增和条目写入会一起落盘。
 */
export function nextSequence(target = state) {
  const seq = target.meta.nextSeq ?? 1;
  target.meta.nextSeq = seq + 1;
  return seq;
}

let saveTimer = 0;
let lastSavedAt = 0;
let savedBytes = 0;

/** 立即同步落盘（切页 / 关闭前调用） */
export function flush() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = 0;
  }

  let json;
  try {
    json = JSON.stringify(state);
  } catch (err) {
    console.error('[store] 状态无法序列化', err);
    return;
  }

  try {
    localStorage.setItem(STORAGE_KEY, json);
    lastSavedAt = Date.now();
    // 只用写入那一刻的序列化结果算体积，避免每次渲染都重新序列化整个状态
    savedBytes = new Blob([json]).size;
  } catch (err) {
    console.error('[store] 保存失败（可能超出浏览器配额）', err);
  }
}

/** 延迟落盘，避免拖拽等高频操作把主线程写满 */
function persist() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, SAVE_DELAY);
}

const listeners = new Set();

/** 订阅状态变化，返回取消订阅函数 */
export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(reason) {
  for (const listener of listeners) {
    try {
      listener(state, reason);
    } catch (err) {
      console.error('[store] 订阅者执行出错', err);
    }
  }
}

/**
 * 修改状态：mutator 直接改传入的对象，返回后自动落盘并通知订阅者。
 * reason 用于订阅者区分变化来源，避免自己触发自己重绘。
 */
export function update(mutator, reason = 'update') {
  mutator(state);
  persist();
  notify(reason);
}

/** 清空全部本地数据（设置页用） */
export function reset() {
  Object.assign(state, createDefaultState());
  // 重置后也要保证至少有一个题库，否则界面会指向不存在的 activeDeckId
  backfillDecks(state);
  flush();
  notify('reset');
}

/** 存储用量与时间，设置页 / 顶栏展示用 */
export function getStorageInfo() {
  return { key: STORAGE_KEY, bytes: savedBytes, lastSavedAt };
}

// 关页前补一次同步写入，防止防抖窗口内的改动丢失
window.addEventListener('pagehide', flush);
window.addEventListener('beforeunload', flush);
