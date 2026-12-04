/**
 * 题库：录入 / 粘贴导入 / 卡片式浏览 / 编辑
 *
 * 存在 state.questions 里的形状：
 *   { id, type: 'choice' | 'written', stem, options: string[], answer, explanation, createdAt, updatedAt }
 * options 不存 A/B/C 字母，字母按顺序实时算，改选项时不会错位。
 */
import { state, update, uid } from '../../store.js';
import { createDialog } from '../../lib/dialog.js';
import { escapeHtml, formatTime } from '../../lib/utils.js';
import { parseQuestions } from './parse.js';

const TYPE_LABEL = { choice: '选择题', written: '书面题' };

let rootEl = null;
let dialog = null;
let currentId = null;
/** 'all' | 'choice' | 'written' */
let filter = 'all';

export function mountQuestions(root) {
  if (!root) return;
  rootEl = root;

  dialog = createDialog({
    onAction: (action) => {
      switch (action) {
        case 'close':
          dialog.close();
          break;
        case 'save':
          saveQuestion();
          break;
        case 'cancel':
          dialog.close();
          break;
        case 'delete':
          removeQuestion(currentId);
          break;
        case 'import':
          runImport();
          break;
        default:
          break;
      }
    },
    onClose: () => {
      currentId = null;
    },
  });

  // 事件委派：列表会整体重绘，不给每张卡绑监听
  rootEl.addEventListener('click', (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (actionEl) {
      handleAction(actionEl.dataset.action, actionEl.dataset);
      return;
    }
    const card = event.target.closest('[data-question-id]');
    if (card) openEditor(card.dataset.questionId);
  });

  render();
}

/* ---------------- 渲染 ---------------- */

function render() {
  const items = state.questions.filter((q) => filter === 'all' || q.type === filter);

  rootEl.innerHTML = `
    <div class="library__bar">
      <div class="library__filters">
        ${chip('all', '全部')}
        ${chip('choice', '选择题')}
        ${chip('written', '书面题')}
      </div>
      <div class="library__actions">
        <button type="button" class="btn" data-action="import">粘贴导入</button>
        <button type="button" class="btn" data-action="export">导出 JSON</button>
        <button type="button" class="btn btn--accent" data-action="new">＋ 新建题目</button>
      </div>
    </div>
    <div class="library__list">
      ${
        items.length
          ? items.map(renderCard).join('')
          : '<p class="library__empty">题库还是空的。点「＋ 新建题目」，或用「粘贴导入」把成批题目灌进来。</p>'
      }
    </div>`;
}

function chip(value, label) {
  const active = filter === value ? ' is-active' : '';
  return `<button type="button" class="chip${active}" data-action="filter" data-filter="${value}">${label}</button>`;
}

function renderCard(question) {
  const options =
    question.type === 'choice' && question.options.length
      ? `<ul class="question__options">${question.options
          .map(
            (option, index) =>
              `<li><span class="question__key">${letterOf(index)}</span>${escapeHtml(option)}</li>`,
          )
          .join('')}</ul>`
      : '';

  const answer = question.answer
    ? `<p class="question__answer"><span>答案</span>${escapeHtml(question.answer)}</p>`
    : '';

  return `
    <article class="question" data-question-id="${question.id}">
      <header class="question__head">
        <span class="question__type question__type--${question.type}">${TYPE_LABEL[question.type]}</span>
        <time class="question__time">${formatTime(question.createdAt)}</time>
      </header>
      <p class="question__stem">${escapeHtml(question.stem)}</p>
      ${options}
      ${answer}
    </article>`;
}

/* ---------------- 交互 ---------------- */

function handleAction(action, dataset) {
  switch (action) {
    case 'new':
      openEditor(null);
      break;
    case 'import':
      openImport();
      break;
    case 'export':
      exportJson();
      break;
    case 'filter':
      filter = dataset.filter;
      render();
      break;
    default:
      break;
  }
}

function openEditor(id) {
  const question = id ? state.questions.find((item) => item.id === id) : null;
  currentId = question?.id ?? null;
  const type = question?.type ?? 'choice';

  dialog.open(`
    <h2 class="dialog__title">${question ? '编辑题目' : '新建题目'}</h2>
    <label class="field">
      <span class="field__label">题型</span>
      <select class="field__input" id="q-type">
        <option value="choice"${type === 'choice' ? ' selected' : ''}>选择题</option>
        <option value="written"${type === 'written' ? ' selected' : ''}>书面题</option>
      </select>
    </label>
    <label class="field">
      <span class="field__label">题干</span>
      <textarea class="field__textarea" id="q-stem" placeholder="题目内容">${escapeHtml(
        question?.stem ?? '',
      )}</textarea>
    </label>
    <label class="field" id="q-options-field"${type === 'choice' ? '' : ' hidden'}>
      <span class="field__label">选项（每行一个，自动编号 A/B/C）</span>
      <textarea class="field__textarea" id="q-options" placeholder="选项一\n选项二\n选项三">${escapeHtml(
        (question?.options ?? []).join('\n'),
      )}</textarea>
    </label>
    <label class="field">
      <span class="field__label">答案 / 参考答案</span>
      <textarea class="field__textarea field__textarea--short" id="q-answer" placeholder="选择题填字母（如 A 或 AC），书面题可直接写参考答案">${escapeHtml(
        question?.answer ?? '',
      )}</textarea>
    </label>
    <label class="field">
      <span class="field__label">解析（可选）</span>
      <textarea class="field__textarea field__textarea--short" id="q-explanation">${escapeHtml(
        question?.explanation ?? '',
      )}</textarea>
    </label>
    <div class="dialog__actions">
      ${question ? '<button type="button" class="btn btn--danger" data-action="delete">删除</button>' : ''}
      <button type="button" class="btn" data-action="cancel">取消</button>
      <button type="button" class="btn btn--accent" data-action="save">保存</button>
    </div>`);

  // 切题型时显示 / 隐藏选项框
  const typeSelect = dialog.content.querySelector('#q-type');
  const optionsField = dialog.content.querySelector('#q-options-field');
  typeSelect?.addEventListener('change', () => {
    optionsField.hidden = typeSelect.value !== 'choice';
  });

  dialog.content.querySelector('#q-stem')?.focus();
}

function saveQuestion() {
  const read = (id) => dialog.content.querySelector(id)?.value.trim() ?? '';
  const type = dialog.content.querySelector('#q-type')?.value ?? 'choice';
  const stem = read('#q-stem');
  const answer = read('#q-answer');
  const explanation = read('#q-explanation');
  const options =
    type === 'choice'
      ? (dialog.content.querySelector('#q-options')?.value ?? '')
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      : [];

  if (!stem) {
    dialog.content.querySelector('#q-stem')?.focus();
    return;
  }

  if (currentId) {
    update((s) => {
      const question = s.questions.find((item) => item.id === currentId);
      if (!question) return;
      Object.assign(question, { type, stem, options, answer, explanation, updatedAt: Date.now() });
    }, 'questions:update');
  } else {
    const now = Date.now();
    update(
      (s) =>
        s.questions.push({
          id: uid('q'),
          type,
          stem,
          options,
          answer,
          explanation,
          createdAt: now,
          updatedAt: now,
        }),
      'questions:add',
    );
  }

  dialog.close();
  render();
}

function removeQuestion(id) {
  const question = state.questions.find((item) => item.id === id);
  if (!question) return;
  if (!confirm(`确定删除这道题？\n\n${question.stem.slice(0, 40)}`)) return;

  update((s) => {
    const index = s.questions.findIndex((item) => item.id === id);
    if (index >= 0) s.questions.splice(index, 1);
  }, 'questions:delete');

  dialog.close();
  render();
}

/* ---------------- 导入导出 ---------------- */

function openImport() {
  currentId = null;
  dialog.open(`
    <h2 class="dialog__title">粘贴导入</h2>
    <p class="dialog__meta">用「数字. 题干」分隔每道题，选项用 A./B./C. 开头，答案用「答案：」。</p>
    <label class="field">
      <span class="field__label">粘贴内容</span>
      <textarea class="field__textarea" id="q-import" placeholder="1. HTTP 默认端口是？
A. 80
B. 443
答案：A

2. 简述三次握手
答案：SYN、SYN+ACK、ACK"></textarea>
    </label>
    <div class="dialog__actions">
      <button type="button" class="btn" data-action="cancel">取消</button>
      <button type="button" class="btn btn--accent" data-action="import">导入</button>
    </div>`);

  dialog.content.querySelector('#q-import')?.focus();
}

function runImport() {
  const raw = dialog.content.querySelector('#q-import')?.value ?? '';
  const parsed = parseQuestions(raw);

  if (!parsed.length) {
    dialog.content.querySelector('#q-import')?.focus();
    return;
  }

  update((s) => {
    const now = Date.now();
    for (const item of parsed) {
      s.questions.push({ id: uid('q'), ...item, createdAt: now, updatedAt: now });
    }
  }, 'questions:import');

  dialog.close();
  render();
}

function exportJson() {
  const blob = new Blob([JSON.stringify(state.questions, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `questions-${Date.now()}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

/* ---------------- 小工具 ---------------- */

function letterOf(index) {
  return String.fromCharCode(65 + index);
}
