/**
 * 主界面浮层的公共行为：工具条、拖拽摆位、越界回收、空位查找
 *
 * 记忆卡片和待办计划都铺在同一个舞台上，所以这些东西必须共用一份，
 * 否则两者会抢控件、抢位置、各写一套拖拽代码。
 */
import { state } from '../store.js';
import { clamp, formatSeq, formatShortTime } from './utils.js';

const GAP = 16;
const DRAG_THRESHOLD = 4;
/** 自动摆位时顶部留出的高度，给工具条让位，否则新便签会盖在按钮上 */
const SLOT_TOP = 64;

/** 舞台左上角的工具条，多个功能共用一条 */
export function ensureToolbar(stage) {
  let toolbar = stage.querySelector('.stage__toolbar');
  if (!toolbar) {
    toolbar = document.createElement('div');
    toolbar.className = 'stage__toolbar';
    stage.append(toolbar);
  }
  return toolbar;
}

export function addToolbarButton(toolbar, label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn--accent';
  button.textContent = label;
  button.addEventListener('click', onClick);
  toolbar.append(button);
  return button;
}

/** 舞台上一个东西都没有时显示中央提示 */
export function refreshStageHint(stage) {
  const hint = stage.querySelector('#stage-hint');
  if (!hint) return;
  hint.hidden = state.cards.length + state.todos.length > 0;
}

/**
 * 建一张便签的身份行：序号 + 创建时间。
 * 卡片和待办的渲染都用它，保证两者长得一致、字段不跑偏。
 */
export function createMetaRow(prefix, item) {
  const row = document.createElement('div');
  row.className = `${prefix}__meta`;

  const seq = document.createElement('span');
  seq.className = `${prefix}__seq`;
  seq.textContent = formatSeq(item.seq);
  row.append(seq);

  if (item.createdAt) {
    const time = document.createElement('time');
    time.className = `${prefix}__time`;
    time.dateTime = new Date(item.createdAt).toISOString();
    time.textContent = formatShortTime(item.createdAt);
    row.append(time);
  }

  return row;
}

/**
 * 让元素可拖拽摆位。
 * 坐标直接写回 item.x / item.y；拖拽结束后调 onDragEnd 落盘。
 * ignoreSelector 匹配到的子元素（比如待办的勾选框）不触发拖拽也不触发 onClick。
 */
export function makeDraggable(el, options) {
  const {
    container,
    item,
    onClick,
    onDragEnd,
    ignoreSelector = '[data-no-drag]',
    threshold = DRAG_THRESHOLD,
  } = options;

  /** 本次交互是否发生了拖拽，用来吞掉拖拽结束后的那次 click */
  let dragged = false;

  const isIgnored = (target) =>
    Boolean(ignoreSelector) && target instanceof Element && Boolean(target.closest(ignoreSelector));

  el.addEventListener('click', (event) => {
    if (dragged) return;
    if (isIgnored(event.target)) return;
    onClick?.(event);
  });

  el.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (isIgnored(event.target)) return;
    dragged = false;

    const rect = container.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const originX = item.x;
    const originY = item.y;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    let moving = false;

    el.setPointerCapture(event.pointerId);

    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!moving && Math.hypot(dx, dy) < threshold) return;
      moving = true;
      dragged = true;
      el.classList.add('is-dragging');

      // 只在舞台范围内移动，避免拖出可视区后再也点不到
      item.x = clamp(Math.round(originX + dx), 0, Math.max(0, rect.width - width));
      item.y = clamp(Math.round(originY + dy), 0, Math.max(0, rect.height - height));
      el.style.left = `${item.x}px`;
      el.style.top = `${item.y}px`;
    };

    const finish = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', finish);
      el.removeEventListener('pointercancel', finish);
      el.classList.remove('is-dragging');
      if (moving) onDragEnd?.();
    };

    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', finish);
  });
}

/**
 * 窗口缩小后把越界的元素拉回可视区，返回是否真的调整过。
 * elementById 是 id → 元素 的映射，用来拿每项的真实尺寸。
 */
export function clampIntoContainer(container, items, elementById) {
  const rect = container.getBoundingClientRect();
  let changed = false;

  for (const item of items) {
    const el = elementById.get(item.id);
    const width = el?.offsetWidth ?? 0;
    const height = el?.offsetHeight ?? 0;
    const nextX = clamp(item.x, 0, Math.max(0, rect.width - width));
    const nextY = clamp(item.y, 0, Math.max(0, rect.height - height));
    if (nextX !== item.x || nextY !== item.y) {
      item.x = nextX;
      item.y = nextY;
      changed = true;
    }
  }

  return changed;
}

/**
 * 在网格里找第一个没被占用的位置。
 * items 传全舞台的所有东西（卡片 + 待办），这样新建的东西不会叠在旧东西上面。
 */
export function findFreeSlot({ container, items, size, gap = GAP, top = SLOT_TOP }) {
  const rect = container.getBoundingClientRect();
  const columns = Math.max(1, Math.floor((rect.width - gap) / (size.width + gap)));
  const rows = Math.max(1, Math.floor((rect.height - top) / (size.height + gap)));

  for (let index = 0; index < columns * rows; index += 1) {
    const x = gap + (index % columns) * (size.width + gap);
    const y = top + Math.floor(index / columns) * (size.height + gap);
    // 用 60% 尺寸做重叠判定，稍微错开就算两个位置
    const occupied = items.some(
      (item) =>
        Math.abs(item.x - x) < size.width * 0.6 && Math.abs(item.y - y) < size.height * 0.6,
    );
    if (!occupied) return { x, y };
  }

  // 整屏铺满了就回到起点，总比抛异常好
  return { x: gap, y: top };
}
