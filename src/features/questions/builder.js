/**
 * 框选成题：把材料按行铺开，由人来指定哪几行是题干 / 选项 / 答案。
 *
 * 这是「AI 猜」的反面 —— 边界由人定，软件只负责拼装与校验。
 * 这里只放纯逻辑与渲染，状态由 questions/index.js 持有。
 */
import { escapeHtml } from '../../lib/utils.js';

export const ROLE_LABEL = {
  stem: '题干',
  option: '选项',
  answer: '答案',
  skip: '已用',
};

/** 去掉选项行前面的 A. / B、 / C) 这类前缀；没有前缀就原样返回 */
export function stripOptionPrefix(line) {
  const text = String(line ?? '').trim();
  const stripped = text.replace(/^[A-Za-z][\s.、)）:：]+(?=\S)/, '').trim();
  return stripped || text;
}

/** 答案行可能是「A」「答案A」「答案：A」或选项原文，统一成字母或原文 */
export function normalizeAnswer(raw, options) {
  let text = String(raw ?? '')
    .replace(/^答案\s*[:：]?\s*/, '')
    .trim();
  if (!text) return '';

  const single = text.match(/^([A-Za-z])$/);
  if (single) {
    const index = single[1].toUpperCase().charCodeAt(0) - 65;
    if (index >= 0 && index < options.length) return String.fromCharCode(65 + index);
  }

  const matched = options.findIndex((option) => option.trim() === text);
  if (matched >= 0) return String.fromCharCode(65 + matched);

  return text;
}

/**
 * 按角色把行拼成一道题。
 * 返回 { question } 或 { error }，错误信息直接给用户看。
 */
export function buildQuestionFromRoles(lines, roles) {
  const pick = (role) => lines.filter((_, index) => roles[index] === role);

  const stem = pick('stem').join(' ').trim();
  const options = pick('option').map((line) => stripOptionPrefix(line)).filter(Boolean);
  const answerRaw = pick('answer').join(' ').trim();

  if (!stem) return { error: '还没指定题干。先点选几行，再按「设为题干」。' };
  if (!answerRaw) return { error: '还没指定答案。先点选答案那几行，再按「设为答案」。' };
  if (options.length === 1) {
    return {
      error: '只标了 1 个选项。选择题至少要 2 个选项；想做成问答就把选项行清掉。',
    };
  }

  const type = options.length >= 2 ? 'choice' : 'written';
  const answer = type === 'choice' ? normalizeAnswer(answerRaw, options) : answerRaw;

  if (!answer) return { error: '答案行是空的，检查一下是不是选错了行。' };

  return {
    question: {
      type,
      stem,
      options,
      answer,
      explanation: '',
    },
  };
}

/** 纯渲染：把当前框选状态画出来 */
export function renderBuilderHtml(builder) {
  const { name, lines, roles, selected } = builder;
  const usedCount = roles.filter((role) => role === 'skip').length;
  const marked = roles.filter((role) => role && role !== 'skip');
  const draft = summarize(lines, roles);

  const rows = lines
    .map((line, index) => {
      const role = roles[index] ?? '';
      const classes = ['builder__line'];
      if (role === 'skip') classes.push('is-used');
      if (selected.has(index)) classes.push('is-selected');
      if (role === 'stem' || role === 'option' || role === 'answer') classes.push(`is-${role}`);

      return `<li class="${classes.join(' ')}" data-action="pick-line" data-index="${index}">
        <span class="builder__n">${index + 1}</span>
        <span class="builder__text">${escapeHtml(line)}</span>
        ${role ? `<span class="builder__tag">${ROLE_LABEL[role] ?? role}</span>` : ''}
      </li>`;
    })
    .join('');

  return `
    <div class="builder">
      <div class="builder__head">
        <div>
          <h2 class="builder__title">框选成题</h2>
          <p class="builder__meta">
            ${escapeHtml(name)} · 共 ${lines.length} 行 · 已用 ${usedCount} 行 · 已标 ${marked.length} 行
          </p>
        </div>
        <button type="button" class="btn btn--sm" data-action="builder-exit">返回题库</button>
      </div>

      <p class="builder__hint">
        点一行选中，按住 Shift 点另一行可以连选。选好后用右边的按钮指定角色。
      </p>

      <div class="builder__body">
        <ul class="builder__lines">${rows}</ul>

        <aside class="builder__side">
          <h3 class="builder__side-title">这道题</h3>
          <dl class="builder__draft">
            <dt>题干</dt><dd>${escapeHtml(draft.stem || '（未指定）')}</dd>
            <dt>选项</dt><dd>${
              draft.options.length
                ? draft.options.map((option, index) => `${letterOf(index)}. ${escapeHtml(option)}`).join('<br />')
                : '（未指定，将做成问答）'
            }</dd>
            <dt>答案</dt><dd>${escapeHtml(draft.answer || '（未指定）')}</dd>
          </dl>

          <div class="builder__actions">
            <button type="button" class="btn btn--sm" data-action="mark-stem">设为题干</button>
            <button type="button" class="btn btn--sm" data-action="mark-option">设为选项</button>
            <button type="button" class="btn btn--sm" data-action="mark-answer">设为答案</button>
            <button type="button" class="btn btn--sm" data-action="mark-clear">清除标记</button>
          </div>

          <button type="button" class="btn btn--accent builder__add" data-action="builder-add">
            加入题库
          </button>
        </aside>
      </div>
    </div>`;
}

function summarize(lines, roles) {
  const pick = (role) => lines.filter((_, index) => roles[index] === role);
  return {
    stem: pick('stem').join(' ').trim(),
    options: pick('option').map((line) => stripOptionPrefix(line)).filter(Boolean),
    answer: pick('answer')
      .join(' ')
      .replace(/^答案\s*[:：]?\s*/, '')
      .trim(),
  };
}

function letterOf(index) {
  return String.fromCharCode(65 + index);
}
