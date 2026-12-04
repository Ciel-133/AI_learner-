/**
 * 待办 / 计划：贴在主界面上的可勾选小卡片，和记忆卡片同属一个舞台层
 *
 * 存在 state.todos 里的形状：
 *   { id, text, done, x, y, createdAt, updatedAt }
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

const TODO_SIZE = { width: 220, height: 72 };

let stageEl = null;
let layerEl = null;
let dialog = null;
let currentId = null;
const elements = new Map();

export function mountTodos(stage) {
  if (!stage) return;
  stageEl = stage;

  addToolbarButton(ensureToolbar(stage), '＋ 待办', () => openEditor(null));

  layerEl = document.createElement('div');
  layerEl.className = 'todo-layer';
  stage.append(layerEl);

  dialog = createDialog({
    onAction: (action) => {
      switch (action) {
        case 'close':
          dialog.close();
          break;
        case 'save':
          saveTodo();
          break;
        case 'cancel':
          dialog.close();
          break;
        case 'delete':
          removeTodo(currentId);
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

  for (const todo of state.todos) {
    const el = createTodoEl(todo);
    elements.set(todo.id, el);
    layerEl.append(el);
  }

  refreshStageHint(stageEl);
}

function createTodoEl(todo) {
  const el = document.createElement('article');
  el.className = `todo${todo.done ? ' is-done' : ''}`;
  el.style.left = `${todo.x}px`;
  el.style.top = `${todo.y}px`;

  const check = document.createElement('button');
  check.type = 'button';
  check.className = 'todo__check';
  check.dataset.noDrag = '';
  check.setAttribute('aria-label', todo.done ? '标记为未完成' : '标记为已完成');
  check.addEventListener('click', () => toggleTodo(todo.id));

  const text = document.createElement('span');
  text.className = 'todo__text';
  text.textContent = todo.text;

  const main = document.createElement('div');
  main.className = 'todo__main';
  main.append(text, createMetaRow('todo', todo));

  el.append(check, main);

  makeDraggable(el, {
    container: stageEl,
    item: todo,
    onClick: () => openEditor(todo.id),
    onDragEnd: () => update(() => {}, 'todos:drag'),
  });

  return el;
}

/* ---------------- 交互 ---------------- */

function toggleTodo(id) {
  update((s) => {
    const todo = s.todos.find((item) => item.id === id);
    if (!todo) return;
    todo.done = !todo.done;
    todo.updatedAt = Date.now();
  }, 'todos:toggle');
  render();
}

function openEditor(id) {
  const todo = id ? state.todos.find((item) => item.id === id) : null;
  currentId = todo?.id ?? null;

  dialog.open(`
    <h2 class="dialog__title">${todo ? '编辑待办' : '新建待办'}</h2>
    <p class="dialog__meta">${
      todo ? `创建于 ${formatTime(todo.createdAt)}` : '回车保存，拖到主界面任意位置'
    }</p>
    <label class="field">
      <span class="field__label">要做什么</span>
      <input class="field__input" id="todo-text" type="text" maxlength="120"
        placeholder="例如：复习三次握手的三个报文" value="${escapeHtml(todo?.text ?? '')}" />
    </label>
    <div class="dialog__actions">
      ${todo ? '<button type="button" class="btn btn--danger" data-action="delete">删除</button>' : ''}
      <button type="button" class="btn" data-action="cancel">取消</button>
      <button type="button" class="btn btn--accent" data-action="save">保存</button>
    </div>`);

  const input = dialog.content.querySelector('#todo-text');
  input?.focus();
  input?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveTodo();
    }
  });
}

function saveTodo() {
  const input = dialog.content.querySelector('#todo-text');
  if (!input) return;
  const text = input.value.trim();

  if (!text) {
    input.focus();
    return;
  }

  if (currentId) {
    update((s) => {
      const todo = s.todos.find((item) => item.id === currentId);
      if (!todo) return;
      todo.text = text;
      todo.updatedAt = Date.now();
    }, 'todos:update');
  } else {
    const { x, y } = findFreeSlot({
      container: stageEl,
      // 把记忆卡片也算进去，不然新建的待办会叠在卡片上
      items: [...state.cards, ...state.todos],
      size: TODO_SIZE,
    });
    const now = Date.now();
    const todo = { id: uid('todo'), text, done: false, x, y, createdAt: now, updatedAt: now };
    update((s) => {
      // 序号在 mutator 里取，跟条目写入一起落盘
      todo.seq = nextSequence(s);
      s.todos.push(todo);
    }, 'todos:add');
    currentId = todo.id;
  }

  render();
  dialog.close();
}

function removeTodo(id) {
  const todo = state.todos.find((item) => item.id === id);
  if (!todo) return;
  if (!confirm(`确定删除「${todo.text}」？`)) return;

  update((s) => {
    const index = s.todos.findIndex((item) => item.id === id);
    if (index >= 0) s.todos.splice(index, 1);
  }, 'todos:delete');

  currentId = null;
  render();
  dialog.close();
}

function handleResize() {
  if (clampIntoContainer(stageEl, state.todos, elements)) {
    update(() => {}, 'todos:resize');
    render();
  }
}
