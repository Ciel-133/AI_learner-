/**
 * 答题：从当前题库抽题练习。
 *
 * 选择题自动判分（答案存字母，按字母取出正确选项文本比对）；
 * 问答（书面题）先看答案再自评，不依赖模型。
 *
 * 每次作答都写进 state.attempts —— 刷新不丢，也是错题本的唯一数据来源。
 * 「错题」的定义：这道题最近一次作答没答对。
 */
import { state, update, uid } from '../../store.js';
import { escapeHtml } from '../../lib/utils.js';

/** 一轮最多出多少题，防止一次甩两百题 */
const SESSION_SIZE = 20;

let rootEl = null;
/** 当前这轮：{ questions, index, answered, revealed, log } */
let session = null;

export function mountQuiz(root) {
  if (!root) return;
  rootEl = root;

  rootEl.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    handleAction(target.dataset);
  });

  render();
}

function handleAction(dataset) {
  switch (dataset.action) {
    case 'start-all':
      startSession('all');
      break;
    case 'start-wrong':
      startSession('wrong');
      break;
    case 'choose':
      choose(Number(dataset.index));
      break;
    case 'reveal':
      session.revealed = true;
      render();
      break;
    case 'mark-ok':
      markWritten(true);
      break;
    case 'mark-bad':
      markWritten(false);
      break;
    case 'next':
      advance();
      break;
    case 'restart':
      session = null;
      render();
      break;
    default:
      break;
  }
}

/* ---------------- 开局 ---------------- */

function startSession(mode) {
  const pool =
    mode === 'wrong'
      ? deckQuestions().filter((question) => isWrong(question.id))
      : deckQuestions();

  const picked = shuffle(pool).slice(0, SESSION_SIZE);
  if (!picked.length) return;

  session = { questions: picked, index: 0, answered: null, revealed: false, log: [] };
  render();
}

/* ---------------- 作答 ---------------- */

function current() {
  return session?.questions[session.index] ?? null;
}

function choose(index) {
  const question = current();
  if (!question || session.answered) return;

  const picked = question.options[index] ?? '';
  const correct = normalize(picked) === normalize(correctOptionText(question));

  session.answered = { picked, correct };
  session.log.push({ questionId: question.id, correct });
  record(question, correct, picked);
  render();
}

function markWritten(correct) {
  const question = current();
  if (!question) return;

  session.log.push({ questionId: question.id, correct });
  record(question, correct, '');
  advance();
}

function advance() {
  session.index += 1;
  session.answered = null;
  session.revealed = false;
  render();
}

function record(question, correct, answer) {
  update((s) => {
    s.attempts.push({
      id: uid('att'),
      questionId: question.id,
      deckId: question.deckId,
      correct,
      answer: String(answer ?? '').slice(0, 200),
      at: Date.now(),
    });
  }, 'quiz:attempt');
}

/* ---------------- 错题判定 ---------------- */

function latestAttempt(questionId) {
  let latest = null;
  for (const attempt of state.attempts) {
    if (attempt.questionId !== questionId) continue;
    if (!latest || attempt.at >= latest.at) latest = attempt;
  }
  return latest;
}

function isWrong(questionId) {
  const latest = latestAttempt(questionId);
  return Boolean(latest) && !latest.correct;
}

function wrongIds() {
  return deckQuestions()
    .filter((question) => isWrong(question.id))
    .map((question) => question.id);
}

/* ---------------- 渲染 ---------------- */

function render() {
  if (!rootEl) return;
  rootEl.innerHTML = session ? renderSession() : renderIdle();
}

function renderIdle() {
  const deck = currentDeck();
  const total = deckQuestions().length;
  const wrong = wrongIds().length;

  return `
    <div class="quiz quiz--idle">
      <h2 class="quiz__title">答题</h2>
      <p class="quiz__meta">
        当前题库：<b>${escapeHtml(deck?.name ?? '未分类')}</b> · 共 ${total} 题 · 错题 ${wrong} 道
      </p>
      <div class="quiz__actions">
        <button type="button" class="btn btn--accent" data-action="start-all"${
          total ? '' : ' disabled'
        }>练全部（最多 ${SESSION_SIZE} 题）</button>
        <button type="button" class="btn" data-action="start-wrong"${
          wrong ? '' : ' disabled'
        }>只练错题（${wrong}）</button>
      </div>
      ${
        total
          ? ''
          : '<p class="quiz__hint">这个题库还没有题目。先去「题库」里建几道，或导入一份材料。</p>'
      }
    </div>`;
}

function renderSession() {
  const total = session.questions.length;
  if (session.index >= total) return renderResult();

  const question = current();
  const body =
    question.type === 'choice' ? renderChoice(question) : renderWritten(question);

  return `
    <div class="quiz">
      <div class="quiz__progress">
        第 ${session.index + 1} / ${total} 题
        <button type="button" class="quiz__quit" data-action="restart">退出</button>
      </div>
      <article class="quiz__card">
        <p class="quiz__stem">${escapeHtml(question.stem)}</p>
        ${body}
      </article>
    </div>`;
}

function renderChoice(question) {
  const answered = session.answered;
  const right = correctOptionText(question);

  const options = question.options
    .map((option, index) => {
      let stateClass = '';
      if (answered) {
        if (normalize(option) === normalize(right)) stateClass = ' is-correct';
        else if (option === answered.picked) stateClass = ' is-wrong';
      }
      return `<li>
        <button type="button" class="quiz__option${stateClass}" data-action="choose" data-index="${index}"
          ${answered ? 'disabled' : ''}>
          <span class="quiz__key">${letterOf(index)}</span>${escapeHtml(option)}
        </button>
      </li>`;
    })
    .join('');

  const feedback = answered
    ? `<p class="quiz__feedback ${answered.correct ? 'is-ok' : 'is-bad'}">
         ${answered.correct ? '✓ 答对了' : `✗ 答错了，正确答案是：${escapeHtml(right)}`}
       </p>
       <div class="quiz__actions">
         <button type="button" class="btn btn--accent" data-action="next">下一题</button>
       </div>`
    : '';

  return `<ul class="quiz__options">${options}</ul>${feedback}`;
}

function renderWritten(question) {
  if (!session.revealed) {
    return `<div class="quiz__actions">
        <button type="button" class="btn btn--accent" data-action="reveal">显示答案</button>
      </div>`;
  }

  return `
    <div class="quiz__answer"><span>答案</span>${escapeHtml(question.answer || '（这道题没有答案）')}</div>
    <p class="quiz__hint">对照一下，刚才你自己答对了吗？</p>
    <div class="quiz__actions">
      <button type="button" class="btn btn--accent" data-action="mark-ok">记对了</button>
      <button type="button" class="btn btn--danger" data-action="mark-bad">没记住</button>
    </div>`;
}

function renderResult() {
  const total = session.log.length;
  const right = session.log.filter((entry) => entry.correct).length;
  const rate = total ? Math.round((right / total) * 100) : 0;

  return `
    <div class="quiz quiz--done">
      <h2 class="quiz__title">本轮结束</h2>
      <p class="quiz__score">${right} / ${total} 正确 · ${rate}%</p>
      <p class="quiz__meta">答错的题已经记入错题本，可以直接「只练错题」。</p>
      <div class="quiz__actions">
        <button type="button" class="btn btn--accent" data-action="restart">回到开始</button>
      </div>
    </div>`;
}

/* ---------------- 小工具 ---------------- */

function deckQuestions() {
  return state.questions.filter((question) => question.deckId === state.activeDeckId);
}

function currentDeck() {
  return state.decks.find((deck) => deck.id === state.activeDeckId) ?? state.decks[0];
}

/** 答案存的是字母时取出对应选项文本，存文本时直接用 */
export function correctOptionText(question) {
  const answer = String(question.answer ?? '').trim();
  if (/^[A-Za-z]$/.test(answer) && question.options.length) {
    const index = answer.toUpperCase().charCodeAt(0) - 65;
    return question.options[index] ?? answer;
  }
  return answer;
}

function normalize(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .trim();
}

function letterOf(index) {
  return String.fromCharCode(65 + index);
}

function shuffle(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}
