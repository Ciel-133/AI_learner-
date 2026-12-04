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
import { analyzeText } from './analyze.js';
import { readFileAsText } from './ingest.js';
import { extractQuestions, ruleExtract } from './extract.js';
import { buildQuestionFromRoles, renderBuilderHtml } from './builder.js';
import { segmentText } from './segment.js';

const TYPE_LABEL = { choice: '选择题', written: '问答' };
/** 待分析材料原文的留存上限，避免把整个 localStorage 撑爆 */
const TEXT_LIMIT = 200_000;

let rootEl = null;
let dialog = null;
let currentId = null;
let currentSourceId = null;
let fileInput = null;
/** 拖进文件时用它把视图切到题库，由 main.js 注入 */
let activate = null;
/** 长任务运行中：屏蔽误触关闭弹窗 */
let busy = false;
/** 当前分析的取消句柄 */
let controller = null;
/** 框选成题状态；不为空时题库区改成展示框选界面 */
let builder = null;
let builderAnchor = -1;
/** 'all' | 'choice' | 'written' */
let filter = 'all';

export function mountQuestions(root, options = {}) {
  if (!root) return;
  rootEl = root;
  activate = options.activate ?? null;

  dialog = createDialog({
    canClose: () => !busy,
    onAction: (action) => {
      switch (action) {
        case 'close':
          if (busy) return;
          dialog.close();
          break;
        case 'cancel-run':
          controller?.abort();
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
        case 'delete-source':
          removeSource(currentSourceId);
          break;
        case 'builder-start': {
          const source = state.sources.find((item) => item.id === currentSourceId);
          if (!source?.text) {
            alert('这条记录没有留存原文，没法框选。重新拖一次文件即可。');
            break;
          }
          startBuilder(source.text, source.name);
          dialog.close();
          break;
        }
        default:
          break;
      }
    },
    onClose: () => {
      currentId = null;
    },
  });

  // 文件输入框只建一次，点按钮时触发它
  fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.txt,.md,.markdown,.html,.htm';
  fileInput.hidden = true;
  document.body.append(fileInput);
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) ingestFile(file);
    fileInput.value = '';
  });

  // 拖放监听整个窗口，不只监听题库那一栏：
  // 否则拖到页面其它位置时，浏览器会拿这个文件直接替掉当前页面，App 根本收不到事件。
  const hasFiles = (event) => Array.from(event.dataTransfer?.types ?? []).includes('Files');

  document.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    document.body.classList.add('is-dropping-file');
  });

  document.addEventListener('dragleave', (event) => {
    // relatedTarget 为空才算真的离开页面，内部挪动不算
    if (event.relatedTarget) return;
    document.body.classList.remove('is-dropping-file');
  });

  document.addEventListener('drop', (event) => {
    const files = event.dataTransfer?.files;
    if (!files?.length) return;
    event.preventDefault();
    document.body.classList.remove('is-dropping-file');
    activate?.(); // 自动切到题库，不然用户看不出发生了什么
    ingestFiles([...files]);
  });

  // 事件委派：列表会整体重绘，不给每张卡绑监听
  rootEl.addEventListener('change', (event) => {
    if (event.target.id !== 'deck-select') return;
    const deckId = event.target.value;
    update((s) => {
      s.activeDeckId = deckId;
    }, 'decks:switch');
    render();
  });

  rootEl.addEventListener('click', (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (actionEl) {
      handleAction(actionEl.dataset.action, actionEl.dataset, event);
      return;
    }
    const source = event.target.closest('[data-source-id]');
    if (source) {
      openSource(source.dataset.sourceId);
      return;
    }
    const card = event.target.closest('[data-question-id]');
    if (card) openEditor(card.dataset.questionId);
  });

  render();
}

/* ---------------- 题库分组 ---------------- */

function currentDeck() {
  return state.decks.find((deck) => deck.id === state.activeDeckId) ?? state.decks[0];
}

function createDeck() {
  const name = prompt('新题库的名字（例如：历史 / 物理 / Blender）')?.trim();
  if (!name) return;

  const deck = { id: uid('deck'), name, createdAt: Date.now() };
  update((s) => {
    s.decks.push(deck);
    s.activeDeckId = deck.id;
  }, 'decks:add');
  render();
}

function renameDeck() {
  const deck = currentDeck();
  if (!deck) return;

  const name = prompt('新的题库名', deck.name)?.trim();
  if (!name) return;

  update((s) => {
    const target = s.decks.find((item) => item.id === deck.id);
    if (target) target.name = name;
  }, 'decks:rename');
  render();
}

function deleteDeck() {
  const deck = currentDeck();
  if (!deck) return;

  if (state.decks.length <= 1) {
    alert('至少要留一个题库。');
    return;
  }

  const count = state.questions.filter((q) => q.deckId === deck.id).length;
  if (!confirm(`删除题库「${deck.name}」？里面的 ${count} 道题会一起删掉，不可恢复。`)) return;

  update((s) => {
    s.decks = s.decks.filter((item) => item.id !== deck.id);
    s.questions = s.questions.filter((q) => q.deckId !== deck.id);
    s.activeDeckId = s.decks[0].id;
  }, 'decks:delete');
  render();
}

/* ---------------- 渲染 ---------------- */

function render() {
  if (builder) {
    rootEl.innerHTML = renderBuilderHtml(builder);
    return;
  }

  const deckId = state.activeDeckId;
  const inDeck = state.questions.filter((q) => q.deckId === deckId);
  const items = inDeck.filter((q) => filter === 'all' || q.type === filter);

  const deckOptions = state.decks
    .map((deck) => {
      const count = state.questions.filter((q) => q.deckId === deck.id).length;
      return `<option value="${deck.id}"${deck.id === deckId ? ' selected' : ''}>${escapeHtml(
        `${deck.name}（${count}）`,
      )}</option>`;
    })
    .join('');

  const sources = state.sources.length
    ? `<div class="sources">
        <h3 class="sources__title">已导入的文件</h3>
        <ul class="sources__list">${state.sources.map(renderSource).join('')}</ul>
      </div>`
    : '';

  rootEl.innerHTML = `
    <div class="library__decks">
      <select class="field__input deck-select" id="deck-select">${deckOptions}</select>
      <button type="button" class="btn btn--sm" data-action="deck-new">＋ 新建题库</button>
      <button type="button" class="btn btn--sm" data-action="deck-rename">重命名</button>
      <button type="button" class="btn btn--sm btn--danger" data-action="deck-delete">删除题库</button>
    </div>
    <div class="library__bar">
      <div class="library__filters">
        ${chip('all', '全部')}
        ${chip('choice', '选择题')}
        ${chip('written', '问答')}
      </div>
      <div class="library__actions">
        <button type="button" class="btn" data-action="import">粘贴文本</button>
        <button type="button" class="btn" data-action="export">导出 JSON</button>
        <button type="button" class="btn" data-action="new">＋ 新建题目</button>
        <button type="button" class="btn btn--accent" data-action="import-file">导入文件</button>
      </div>
    </div>
    ${sources}
    <p class="library__drop">把 txt / md / html 文件拖到窗口任意位置就能导入（docx / pdf 暂不支持，需要时告诉我加）</p>
    <div class="library__list">
      ${
        items.length
          ? items.map(renderCard).join('')
          : `<p class="library__empty">「${escapeHtml(
              currentDeck()?.name ?? '',
            )}」里还没有题目。拖个文件进来，或点「＋ 新建题目」。</p>`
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

function handleAction(action, dataset, event) {
  switch (action) {
    case 'builder-exit':
      builder = null;
      render();
      break;
    case 'pick-line':
      pickLine(Number(dataset.index), event);
      break;
    case 'mark-stem':
      markSelected('stem');
      break;
    case 'mark-option':
      markSelected('option');
      break;
    case 'mark-answer':
      markSelected('answer');
      break;
    case 'mark-clear':
      markSelected('');
      break;
    case 'builder-add':
      addBuiltQuestion();
      break;
    case 'deck-new':
      createDeck();
      break;
    case 'deck-rename':
      renameDeck();
      break;
    case 'deck-delete':
      deleteDeck();
      break;
    case 'new':
      openEditor(null);
      break;
    case 'import-file':
      fileInput?.click();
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
    case 'analyze-source':
      analyzeSource(dataset.id);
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
          deckId: s.activeDeckId,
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
      s.questions.push({
        id: uid('q'),
        deckId: s.activeDeckId,
        ...item,
        createdAt: now,
        updatedAt: now,
      });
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

/* ---------------- 文件导入 ---------------- */

async function ingestFiles(files) {
  for (const file of files) {
    await ingestFile(file);
  }
}

export async function ingestFile(file) {
  try {
    const { name, size, text } = await readFileAsText(file);
    const analysis = analyzeText(text);
    const structured = analysis.verdict === 'structured';
    const parsed = structured ? parseQuestions(text) : [];
    const now = Date.now();

    update((s) => {
      s.sources.push({
        id: uid('src'),
        name,
        size,
        chars: text.length,
        status: structured ? 'parsed' : 'pending',
        questionCount: parsed.length,
        score: analysis.score,
        signals: analysis.signals,
        preview: text.slice(0, 400),
        // 待分析的材料必须留原文，阶段 7 接上模型后才能提炼
        text: structured ? '' : text.slice(0, TEXT_LIMIT),
        createdAt: now,
      });

      if (structured) {
        for (const item of parsed) {
          s.questions.push({
            id: uid('q'),
            deckId: s.activeDeckId,
            ...item,
            createdAt: now,
            updatedAt: now,
          });
        }
      }
    }, 'questions:ingest');

    render();
    showIngestResult(name, analysis, parsed.length);
  } catch (err) {
    alert(err.message);
  }
}

function renderSource(source) {
  const badge =
    source.status === 'parsed'
      ? `<span class="source__badge source__badge--ok">已解析 ${source.questionCount} 题</span>`
      : '<span class="source__badge source__badge--pending">待模型分析</span>';

  const analyze =
    source.status === 'pending'
      ? `<button type="button" class="btn btn--sm" data-action="analyze-source" data-id="${source.id}">开始分析</button>`
      : '';

  return `<li class="source" data-source-id="${source.id}">
    <span class="source__name">${escapeHtml(source.name)}</span>
    ${badge}
    ${analyze}
    <span class="source__meta">${formatChars(source.chars)}</span>
  </li>`;
}

function formatChars(chars) {
  if (chars < 1000) return `${chars} 字`;
  return `${(chars / 1000).toFixed(1)}k 字`;
}

function showIngestResult(name, analysis, parsedCount) {
  const structured = analysis.verdict === 'structured';
  const { signals } = analysis;

  dialog.open(`
    <h2 class="dialog__title">${
      structured ? '判定为成型题库，已直接入库' : '判定为原始材料，已进待分析队列'
    }</h2>
    <p class="dialog__meta">${escapeHtml(name)} · ${formatChars(signals.chars)}</p>
    <ul class="analysis">
      <li><span>题号行</span>${signals.numbered}</li>
      <li><span>选项行</span>${signals.options}</li>
      <li><span>答案标记</span>${signals.answers}</li>
      <li><span>长段落占比</span>${Math.round(signals.proseRatio * 100)}%</li>
      <li><span>结构化得分</span>${analysis.score}</li>
    </ul>
    <p class="dialog__text">${
      structured
        ? `按规则解析出 ${parsedCount} 道题，已经加进题库，整个过程没有调用模型。`
        : '这份材料更像成段的教材而不是成型题目。原文已经存进「待分析」队列，等阶段 7 接上模型后会自动提炼成题。'
    }</p>
    <div class="dialog__actions">
      <button type="button" class="btn btn--accent" data-action="close">知道了</button>
    </div>`);
}

function openSource(id) {
  const source = state.sources.find((item) => item.id === id);
  if (!source) return;
  currentId = null;
  currentSourceId = id;

  dialog.open(`
    <h2 class="dialog__title">${escapeHtml(source.name)}</h2>
    <p class="dialog__meta">${formatChars(source.chars)} · 导入于 ${formatTime(source.createdAt)}</p>
    <div class="dialog__text">${escapeHtml(
      (source.text || source.preview || '（没有留存内容）').slice(0, 1200),
    )}</div>
    <div class="dialog__actions">
      <button type="button" class="btn" data-action="builder-start">框选成题</button>
      <button type="button" class="btn btn--danger" data-action="delete-source">删除这条记录</button>
      <button type="button" class="btn btn--accent" data-action="close">关闭</button>
    </div>`);
}

function removeSource(id) {
  const source = state.sources.find((item) => item.id === id);
  if (!source) return;
  if (!confirm(`确定删除「${source.name}」的导入记录？已经解析出来的题目不会被删。`)) return;

  update((s) => {
    const index = s.sources.findIndex((item) => item.id === id);
    if (index >= 0) s.sources.splice(index, 1);
  }, 'questions:remove-source');

  currentSourceId = null;
  dialog.close();
  render();
}

/* ---------------- 交给模型提炼 ---------------- */

async function analyzeSource(id) {
  const source = state.sources.find((item) => item.id === id);
  if (!source || !source.text) return;

  const mentor = state.settings.mentor;
  const professor = state.settings.professor;
  const ready = (config) => Boolean(config?.baseURL && config?.model);

  if ((state.settings.extract?.with ?? 'off') === 'off') {
    alert(
      'AI 出题已经关闭。\n\n' +
        '结构规整的材料（成型题目、快捷键对照表）会自动解析，本来就不需要 AI。\n' +
        '其它材料建议用「粘贴文本」或「＋ 新建题目」手动整理。\n\n' +
        '确实还要用 AI，去「设置 → 提炼设置」里打开。',
    );
    return;
  }

  if (!ready(mentor)) {
    alert('还没配好导师模型。请先到「设置」里选好服务商和模型，再回来点开始分析。');
    return;
  }

  if (!ruleExtract(source.text)) {
    const units = segmentText(source.text).units.length;
    const batches = Math.max(1, Math.ceil(units / 40));
    const go = confirm(
      `这份材料没被识别成「标记 + 说明」的对照表，只能走模型提炼（${
        (state.settings.extract?.with ?? 'auto') === 'mentor' || !ready(professor)
          ? '导师'
          : '教授'
      }）：\n\n` +
        `· 材料约 ${units} 条，分 ${batches} 批\n` +
        `· 导师要跑 3 遍 ≈ ${batches * 3} 次本地请求\n` +
        `· 之后还要生成干扰项，总共可能要几分钟\n\n` +
        `期间电脑会持续高负载，可以随时点「取消」。\n\n` +
        `要继续吗？（先去文件列表点开看提取到的原文，可以确认是不是格式没对上）`,
    );
    if (!go) return;
  }

  busy = true;
  controller = new AbortController();

  dialog.open(`
    <h2 class="dialog__title">正在分析「${escapeHtml(source.name)}」</h2>
    <p class="dialog__text" id="analyze-progress">正在切分材料…</p>
    <div class="dialog__actions">
      <button type="button" class="btn" data-action="cancel-run">取消</button>
    </div>`);

  const setProgress = (text) => {
    const el = document.getElementById('analyze-progress');
    if (el) el.textContent = text;
  };

  try {
    const { questions, stats } = await extractQuestions({
      text: source.text,
      mentor,
      professor: ready(professor) ? professor : null,
      extractWith: state.settings.extract?.with ?? 'auto',
      rounds: state.settings.extract?.rounds ?? 0,
      signal: controller.signal,
      onProgress: ({ phase, done, total }) => setProgress(`${phase}：${done} / ${total}`),
    });

    const now = Date.now();
    update((s) => {
      const target = s.sources.find((item) => item.id === id);
      if (target) {
        target.status = 'parsed';
        target.questionCount = (target.questionCount ?? 0) + questions.length;
      }
      for (const item of questions) {
        s.questions.push({
          id: uid('q'),
          deckId: s.activeDeckId,
          ...item,
          createdAt: now,
          updatedAt: now,
        });
      }
    }, 'questions:extract');

    render();

    const thin = stats.units > 0 && questions.length < stats.units * 0.5;
    const coverage = stats.units ? Math.round((questions.length / stats.units) * 100) : 0;

    dialog.open(`
      <h2 class="dialog__title">分析完成</h2>
      <p class="dialog__text">从「${escapeHtml(
        source.name,
      )}」提炼出 ${questions.length} 道题：选择题 ${stats.choice} 道、问答 ${
        stats.written
      } 道。</p>
      <ul class="analysis">
        <li><span>生成方式</span>${
          stats.kind === 'rule'
            ? '规则直出 · 0 请求'
            : `模型提炼（${stats.engine === 'professor' ? '教授' : '导师'}）`
        }</li>
        <li><span>材料条目</span>${stats.units}</li>
        <li><span>导师三遍一致</span>${stats.agreed}</li>
        <li><span>分歧交教授</span>${stats.disputed} → 采纳 ${stats.resolved}</li>
        <li><span>覆盖比例</span>${coverage}%</li>
        <li><span>教授抽检</span>${
          stats.sampleChecked ? `${stats.sampleChecked} 条，判错 ${stats.sampleWrong}` : '未启用'
        }</li>
      </ul>
      ${
        thin
          ? `<p class="dialog__text settings__warn">⚠ 材料 ${stats.units} 条，只出了 ${questions.length} 道题，可能没覆盖全。可以再跑一遍补齐，或到设置里换更强的模型。</p>`
          : ''
      }
      <div class="dialog__actions">
        <button type="button" class="btn btn--accent" data-action="close">知道了</button>
      </div>`);
  } catch (err) {
    const aborted = err?.name === 'AbortError';
    dialog.open(`
      <h2 class="dialog__title">${aborted ? '已取消' : '分析失败'}</h2>
      <p class="dialog__text">${
        aborted ? '本次分析已中止，没有写入任何题目。' : escapeHtml(err.message)
      }</p>
      <div class="dialog__actions">
        <button type="button" class="btn btn--accent" data-action="close">知道了</button>
      </div>`);
  } finally {
    busy = false;
    controller = null;
  }
}

/* ---------------- 框选成题 ---------------- */

function startBuilder(text, name) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) {
    alert('这份材料没有可用的文本行。');
    return;
  }

  builder = { name, lines, roles: lines.map(() => ''), selected: new Set() };
  builderAnchor = -1;
  render();
}

function pickLine(index, event) {
  if (!builder) return;

  if (event?.shiftKey && builderAnchor >= 0) {
    const from = Math.min(builderAnchor, index);
    const to = Math.max(builderAnchor, index);
    for (let i = from; i <= to; i += 1) builder.selected.add(i);
  } else {
    if (builder.selected.has(index)) builder.selected.delete(index);
    else builder.selected.add(index);
    builderAnchor = index;
  }

  render();
}

function markSelected(role) {
  if (!builder) return;
  if (!builder.selected.size) {
    alert('先在左边点选要标记的行。');
    return;
  }

  for (const index of builder.selected) builder.roles[index] = role;
  builder.selected.clear();
  builderAnchor = -1;
  render();
}

function addBuiltQuestion() {
  if (!builder) return;

  const result = buildQuestionFromRoles(builder.lines, builder.roles);
  if (result.error) {
    alert(result.error);
    return;
  }

  const now = Date.now();
  update((s) => {
    s.questions.push({
      id: uid('q'),
      deckId: s.activeDeckId,
      ...result.question,
      createdAt: now,
      updatedAt: now,
    });
  }, 'questions:build');

  // 用过的行标成「已用」，接着框下一道，不用从头翻
  for (let index = 0; index < builder.roles.length; index += 1) {
    if (builder.roles[index] && builder.roles[index] !== 'skip') builder.roles[index] = 'skip';
  }
  builder.selected.clear();
  builderAnchor = -1;
  render();
}

/* ---------------- 小工具 ---------------- */

function letterOf(index) {
  return String.fromCharCode(65 + index);
}
