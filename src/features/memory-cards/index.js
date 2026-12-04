/**
 * 记忆卡片：主界面上可拖拽摆位的知识小卡
 *
 * 存在 state.cards 里的形状：
 *   { id, title, body, x, y, createdAt, updatedAt }
 * x / y 是相对舞台左上角的像素坐标，拖拽结束才落盘。
 */
import { nextSequence, state, update, uid } from '../../store.js';
import { createDialog } from '../../lib/dialog.js';
import { escapeHtml, formatTime } from '../../lib/utils.js';
import {
  addToolbarButton,
  clampIntoContainer,
  createMetaRow,
  ensureToolbar,
  findFreeSlot,
  makeDraggable,
  refreshStageHint,
} from '../../lib/stage-layer.js';

const CARD_SIZE = { width: 200, height: 168 };

let stageEl = null;
let layerEl = null;
let dialog = null;
/** 弹窗当前打开的卡片 id；null 表示「新建」 */
let currentId = null;
const elements = new Map();

export function mountMemoryCards(stage) {
  if (!stage) return;
  stageEl = stage;

  addToolbarButton(ensureToolbar(stage), '＋ 记忆卡片', () => openEditor(null));

  layerEl = document.createElement('div');
  layerEl.className = 'card-layer';
  stage.append(layerEl);

  dialog = createDialog({
    onAction: (action) => {
      switch (action) {
        case 'close':
          dialog.close();
          break;
        case 'edit':
          openEditor(currentId);
          break;
        case 'save':
          saveCard();
          break;
        case 'cancel':
          if (currentId) openViewer(currentId);
          else dialog.close();
          break;
        case 'delete':
          removeCard(currentId);
          break;
        default:
          break;
      }
    },
    onClose: () => {
      currentId = null;
      render();
    },
  });

  window.addEventListener('resize', handleResize);
  render();
}

/* ---------------- 渲染 ---------------- */

function render() {
  if (!layerEl) return;
  layerEl.textContent = '';
  elements.clear();

  for (const card of state.cards) {
    const el = createCardEl(card);
    elements.set(card.id, el);
    layerEl.append(el);
  }

  refreshStageHint(stageEl);
}

function createCardEl(card) {
  const el = document.createElement('article');
  el.className = 'note';
  el.style.left = `${card.x}px`;
  el.style.top = `${card.y}px`;
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', `记忆卡片：${card.title || '无标题'}`);

  const meta = createMetaRow('note', card);

  const title = document.createElement('h3');
  title.className = 'note__title';
  title.textContent = card.title || '无标题';

  const body = document.createElement('p');
  body.className = 'note__body';
  body.textContent = card.body || '';

  el.append(meta, title, body);

  makeDraggable(el, {
    container: stageEl,
    item: card,
    onClick: () => openViewer(card.id),
    onDragEnd: () => update(() => {}, 'memory-cards:drag'),
  });

  el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openViewer(card.id);
    }
  });

  return el;
}

/* ---------------- 弹窗 ---------------- */

function openViewer(id) {
  const card = state.cards.find((item) => item.id === id);
  if (!card) return;
  currentId = id;

  dialog.open(`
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
    </div>`);
}

function openEditor(id) {
  const card = id ? state.cards.find((item) => item.id === id) : null;
  currentId = card ? card.id : null;

  dialog.open(`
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
    </div>`);

  dialog.content.querySelector('#note-title')?.focus();
}

function saveCard() {
  const titleInput = dialog.content.querySelector('#note-title');
  const bodyInput = dialog.content.querySelector('#note-body');
  if (!titleInput || !bodyInput) return;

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
    const { x, y } = findFreeSlot({
      container: stageEl,
      // 把待办也算进去，避免新建卡片压在待办上
      items: [...state.cards, ...state.todos],
      size: CARD_SIZE,
    });
    const now = Date.now();
    const card = { id: uid('card'), title, body, x, y, createdAt: now, updatedAt: now };
    update((s) => {
      // 序号在 mutator 里取，跟条目写入一起落盘
      card.seq = nextSequence(s);
      s.cards.push(card);
    }, 'memory-cards:add');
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
  dialog.close();
  render();
}

/* ---------------- 窗口缩放 ---------------- */

function handleResize() {
  if (clampIntoContainer(stageEl, state.cards, elements)) {
    update(() => {}, 'memory-cards:resize');
    render();
  }
}
