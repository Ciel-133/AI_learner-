/**
 * 记忆卡片：主界面上可拖拽摆位的知识小卡
 *
 * 存在 state.cards 里的形状：
 *   { id, title, body, x, y, createdAt, updatedAt }
 * x / y 是相对舞台左上角的像素坐标，拖拽结束才落盘。
 */
import { state, update, uid } from '../../store.js';

const CARD_W = 200;
const CARD_H = 140;
const GAP = 16;
const DRAG_THRESHOLD = 4;

let stageEl = null;
let layerEl = null;
let hintEl = null;
let dialogEl = null;
let contentEl = null;

/** 弹窗当前打开的卡片 id；null 表示“新建” */
let currentId = null;
/** 拖拽刚结束时要吃掉随后那次 click，避免误触发放大 */
let lastDragMoved = false;

export function mountMemoryCards(stage) {
  if (!stage) return;
  stageEl = stage;
  hintEl = stage.querySelector('#stage-hint');

  const toolbar = document.createElement('div');
  toolbar.className = 'stage__toolbar';
  const newBtn = document.createElement('button');
  newBtn.type = 'button';
  newBtn.className = 'btn btn--accent';
  newBtn.textContent = '＋ 记忆卡片';
  newBtn.addEventListener('click', () => openEditor(null));
  toolbar.append(newBtn);
  stage.append(toolbar);

  layerEl = document.createElement('div');
  layerEl.className = 'card-layer';
  stage.append(layerEl);

  buildDialog();
  window.addEventListener('resize', handleResize);
  render();
}

/* ---------------- 渲染 ---------------- */

function render() {
  if (!layerEl) return;
  layerEl.textContent = '';
  for (const card of state.cards) layerEl.append(createCardEl(card));
  if (hintEl) hintEl.hidden = state.cards.length > 0;
}

function createCardEl(card) {
  const el = document.createElement('article');
  el.className = 'note';
  el.style.left = `${card.x}px`;
  el.style.top = `${card.y}px`;
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', `记忆卡片：${card.title || '无标题'}`);

  const title = document.createElement('h3');
  title.className = 'note__title';
  title.textContent = card.title || '无标题';

  const body = document.createElement('p');
  body.className = 'note__body';
  body.textContent = card.body || '';

  el.append(title, body);

  el.addEventListener('pointerdown', (event) => startDrag(event, card, el));
  el.addEventListener('click', () => {
    if (lastDragMoved) return;
    openViewer(card.id);
  });
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openViewer(card.id);
    }
  });

  return el;
}

/* ---------------- 拖拽 ---------------- */

function startDrag(event, card, el) {
  if (event.button !== 0) return;
  lastDragMoved = false;

  const rect = stageEl.getBoundingClientRect();
  const startX = event.clientX;
  const startY = event.clientY;
  const originX = card.x;
  const originY = card.y;
  const width = el.offsetWidth;
  const height = el.offsetHeight;
  let moved = false;

  el.setPointerCapture(event.pointerId);

  const onMove = (moveEvent) => {
    const dx = moveEvent.clientX - startX;
    const dy = moveEvent.clientY - startY;
    if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    moved = true;
    el.classList.add('is-dragging');

    // 只在舞台范围内移动，避免卡片被拖出可视区后再也点不到
    card.x = clamp(Math.round(originX + dx), 0, Math.max(0, rect.width - width));
    card.y = clamp(Math.round(originY + dy), 0, Math.max(0, rect.height - height));
    el.style.left = `${card.x}px`;
    el.style.top = `${card.y}px`;
  };

  const finish = () => {
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', finish);
    el.removeEventListener('pointercancel', finish);
    el.classList.remove('is-dragging');

    if (moved) {
      lastDragMoved = true;
      // 空 mutator：位置已经原地改好，这里只需要落盘 + 通知
      update(() => {}, 'memory-cards:drag');
    }
  };

  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', finish);
  el.addEventListener('pointercancel', finish);
}

function handleResize() {
  // 窗口变小后把越界的卡片拉回来
  const rect = stageEl.getBoundingClientRect();
  let changed = false;
  for (const card of state.cards) {
    const maxX = Math.max(0, rect.width - CARD_W);
    const maxY = Math.max(0, rect.height - CARD_H);
    const nx = clamp(card.x, 0, maxX);
    const ny = clamp(card.y, 0, maxY);
    if (nx !== card.x || ny !== card.y) {
      card.x = nx;
      card.y = ny;
      changed = true;
    }
  }
  if (changed) {
    update(() => {}, 'memory-cards:resize');
    render();
  }
}

/** 新卡片按网格顺序铺开，铺满一屏后回到左上角 */
function nextPosition() {
  const rect = stageEl?.getBoundingClientRect() ?? { width: 1200, height: 700 };
  const columns = Math.max(1, Math.floor((rect.width - GAP) / (CARD_W + GAP)));
  const index = state.cards.length;
  let x = GAP + (index % columns) * (CARD_W + GAP);
  let y = GAP + Math.floor(index / columns) * (CARD_H + GAP);
  if (y + CARD_H > rect.height) {
    x = GAP;
    y = GAP;
  }
  return { x, y };
}

/* ---------------- 弹窗 ---------------- */

function buildDialog() {
  dialogEl = document.createElement('dialog');
  dialogEl.className = 'dialog';
  dialogEl.innerHTML = `
    <div class="dialog__inner">
      <button type="button" class="dialog__close" data-action="close" aria-label="关闭">×</button>
      <div class="dialog__content"></div>
    </div>`;
  contentEl = dialogEl.querySelector('.dialog__content');
  document.body.append(dialogEl);

  dialogEl.addEventListener('click', handleDialogClick);
  dialogEl.addEventListener('close', () => {
    currentId = null;
    render();
  });
}

function handleDialogClick(event) {
  // 点遮罩关闭
  if (event.target === dialogEl) {
    dialogEl.close();
    return;
  }

  const action = event.target.closest('[data-action]')?.dataset.action;
  if (!action) return;

  switch (action) {
    case 'close':
      dialogEl.close();
      break;
    case 'edit':
      openEditor(currentId);
      break;
    case 'save':
      saveCard();
      break;
    case 'cancel':
      if (currentId) openViewer(currentId);
      else dialogEl.close();
      break;
    case 'delete':
      removeCard(currentId);
      break;
    default:
      break;
  }
}

function openViewer(id) {
  const card = state.cards.find((item) => item.id === id);
  if (!card) return;
  currentId = id;

  contentEl.innerHTML = `
    <h2 class="dialog__title">${escapeHtml(card.title || '无标题')}</h2>
    <p class="dialog__meta">创建于 ${formatTime(card.createdAt)}${
      card.updatedAt && card.updatedAt !== card.createdAt
        ? ` · 修改于 ${formatTime(card.updatedAt)}`
        : ''
    }</p>
    <div class="dialog__text">${escapeHtml(card.body || '（暂无内容）')}</div>
    <div class="dialog__actions">
      <button type="button" class="btn btn--danger" data-action="delete">删除</button>
      <button type="button" class="btn btn--accent" data-action="edit">编辑</button>
    </div>`;

  if (!dialogEl.open) dialogEl.showModal();
}

function openEditor(id) {
  const card = id ? state.cards.find((item) => item.id === id) : null;
  currentId = card ? card.id : null;

  contentEl.innerHTML = `
    <h2 class="dialog__title">${card ? '编辑记忆卡片' : '新建记忆卡片'}</h2>
    <label class="field">
      <span class="field__label">标题</span>
      <input class="field__input" id="note-title" type="text" maxlength="80"
        placeholder="例如：TCP 三次握手" value="${escapeHtml(card?.title ?? '')}" />
    </label>
    <label class="field">
      <span class="field__label">内容</span>
      <textarea class="field__textarea" id="note-body"
        placeholder="一句话讲清楚这个知识点">${escapeHtml(card?.body ?? '')}</textarea>
    </label>
    <div class="dialog__actions">
      <button type="button" class="btn" data-action="cancel">取消</button>
      <button type="button" class="btn btn--accent" data-action="save">保存</button>
    </div>`;

  if (!dialogEl.open) dialogEl.showModal();
  contentEl.querySelector('#note-title')?.focus();
}

function saveCard() {
  const titleInput = contentEl.querySelector('#note-title');
  const bodyInput = contentEl.querySelector('#note-body');
  const title = titleInput.value.trim();
  const body = bodyInput.value.trim();

  if (!title && !body) {
    titleInput.focus();
    return;
  }

  if (currentId) {
    update((s) => {
      const card = s.cards.find((item) => item.id === currentId);
      if (!card) return;
      card.title = title;
      card.body = body;
      card.updatedAt = Date.now();
    }, 'memory-cards:update');
  } else {
    const { x, y } = nextPosition();
    const now = Date.now();
    const card = { id: uid('card'), title, body, x, y, createdAt: now, updatedAt: now };
    update((s) => s.cards.push(card), 'memory-cards:add');
    currentId = card.id;
  }

  render();
  openViewer(currentId);
}

function removeCard(id) {
  const card = state.cards.find((item) => item.id === id);
  if (!card) return;
  if (!confirm(`确定删除「${card.title || '无标题'}」？`)) return;

  update((s) => {
    const index = s.cards.findIndex((item) => item.id === id);
    if (index >= 0) s.cards.splice(index, 1);
  }, 'memory-cards:delete');

  currentId = null;
  dialogEl.close();
  render();
}

/* ---------------- 小工具 ---------------- */

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatTime(timestamp) {
  if (!timestamp) return '未知时间';
  return new Date(timestamp).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
