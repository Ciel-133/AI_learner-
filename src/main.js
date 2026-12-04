import { state, flush, getStorageInfo, reset, subscribe } from './store.js';
import { formatBytes } from './lib/utils.js';
import { mountMemoryCards } from './features/memory-cards/index.js';
import { mountTodos } from './features/todos/index.js';
import { mountQuestions } from './features/questions/index.js';
import { mountSettings } from './features/settings/index.js';
import { mountQuiz } from './features/quiz/index.js';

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

// 主界面特性：记忆卡片与待办计划共用同一个舞台层，挂载顺序决定工具条按钮顺序
const stageEl = document.getElementById('stage');
mountMemoryCards(stageEl);
mountTodos(stageEl);

// 题库视图
mountQuestions(document.getElementById('library-root'), {
  // 文件拖进来时自动切到题库视图
  activate: () => setView('library'),
});

// 设置视图
mountSettings(document.getElementById('settings-root'));

// 答题视图
mountQuiz(document.getElementById('quiz-root'));

setView('home');

// 暴露到 window 便于在控制台手查状态（开发期用，正式版可删）
if (import.meta.env.DEV) {
  window.__aiLearn = { state, flush };
}
