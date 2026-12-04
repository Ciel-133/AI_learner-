import { state, flush, getStorageInfo, reset, subscribe } from './store.js';
import { mountMemoryCards } from './features/memory-cards/index.js';

const navEl = document.getElementById('app-nav');
const statusEl = document.getElementById('app-status');
const views = new Map(
  [...document.querySelectorAll('.view')].map((el) => [el.dataset.view, el]),
);

let currentView = 'home';

function setView(name) {
  if (!views.has(name)) return;
  currentView = name;
  for (const [key, el] of views) el.classList.toggle('is-active', key === name);
  for (const btn of navEl.querySelectorAll('.app-nav__item')) {
    btn.classList.toggle('is-active', btn.dataset.view === name);
  }
  renderStatus();
}

navEl.addEventListener('click', (event) => {
  const btn = event.target.closest('.app-nav__item');
  if (btn) setView(btn.dataset.view);
});

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function renderStatus() {
  const { bytes, lastSavedAt } = getStorageInfo();
  statusEl.textContent = `卡片 ${state.cards.length} · 题目 ${state.questions.length} · 待办 ${state.todos.length} · ${formatBytes(bytes)}`;
  statusEl.title = `当前视图：${currentView}；数据自动保存在本机浏览器`;

  const sizeEl = document.getElementById('storage-size');
  const savedEl = document.getElementById('storage-saved');
  if (sizeEl) sizeEl.textContent = formatBytes(bytes);
  if (savedEl) {
    savedEl.textContent = lastSavedAt
      ? new Date(lastSavedAt).toLocaleTimeString('zh-CN')
      : '本次会话尚未写入';
  }
}

subscribe(renderStatus);

// 设置页：清空本地数据
document.getElementById('btn-reset')?.addEventListener('click', () => {
  if (!confirm('确定清空本机保存的全部学习数据？此操作不可撤销。')) return;
  reset();
});

// 主界面特性：记忆卡片（待办计划将在阶段 3 挂到同一层）
mountMemoryCards(document.getElementById('stage'));

setView('home');

// 暴露到 window 便于在控制台手查状态（开发期用，正式版可删）
if (import.meta.env.DEV) {
  window.__aiLearn = { state, flush };
}
