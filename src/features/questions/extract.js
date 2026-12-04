/**
 * 从材料提炼题目：先切完整条目，再走「导师三遍投票 → 分歧交教授 → 干扰项分工」。
 *
 * 设计依据（本机实测，qwen3.5:9b / 12 条 Blender 快捷键）：
 *   - 关掉思考（reasoning_effort: none）后热态 6~7 秒/遍，三遍全部 12/12 正确
 *   - 同一份材料默认开思考时 3 遍里有 2 遍返回空内容（思考把输出预算吃光）
 *   - 让导师造 2 个弱干扰：4.4 秒/5 题，质量可用
 *
 * 分工：
 *   - 导师（本地）：抽取对应关系 + 造 2 个弱干扰
 *   - 教授（云端）：裁决投票分歧 + 抽检复核 + 造 1 个强干扰
 * 这样云端只处理「有分歧的少数条目」+ 10% 抽样，而不是 100% 全量。
 */
import { chat } from '../../lib/llm.js';
import { batchUnits, segmentText } from './segment.js';

/** 题干不超过这个字数、且答案不超过这个长度，才做成选择题 */
export const CHOICE_MAX_STEM = 40;
export const CHOICE_MAX_OPTION = 20;

/** 同一条材料跑几遍投票 */
const VOTE_ROUNDS = 3;
/** 单次请求处理多少条，控制输出量避免被 max_tokens 截断 */
const UNIT_BATCH = 40;
/** 一致项里抽多少比例交给教授复核，用来抓「一致地错」 */
const SAMPLE_RATE = 0.1;
const SAMPLE_CAP = 5;
const MAX_OUTPUT_TOKENS = 8192;

const EXTRACT_PROMPT = `你是题库整理助手。用户给你若干条带编号的材料行，请把每条转成一道题目。

【硬性规则】
- 每条都必须输出一道题，一条不漏；不许合并、省略、挑选「有代表性的」。
- 必须带 src 字段，值是输入里那条的编号（1、2、3…）。
- 表格 / 对照关系 / 名词解释：options 留空数组，answer 填该行的对应值。
- answer 必须来自材料本身，材料里没有就留空字符串，绝不编造。
- stem 要自包含，不许出现「上面提到」「同上」这类指代。

【绝对不要出下面这种废题】
× 「本章节涉及的术语是什么？ A 术语 B 词汇」—— 答案就写在题干里，等于送分
× 「该语言代码是什么？」—— 脱离材料、没有上下文
× 「以上哪个说法正确？」—— 指代不明

自查标准：遮住答案，从题干能答出来；遮住题干，光看答案不知道问的是什么。
某一条材料实在无法出成有意义的题目，宁可跳过，也不要硬凑一道废题。

只输出 JSON 数组，不要解释，不要代码围栏：
[{"src":1,"stem":"题干","options":[],"answer":"答案"}]`;

const WEAK_PROMPT = `给你若干「题目 + 正确答案」，为每题造 2 个干扰项。
要求：不能等于正确答案、不能是正确答案的同义写法、长度风格接近正确答案、
要像真的错误答案而不是明显瞎编。只输出 JSON 数组：
[{"src":1,"distractors":["干扰1","干扰2"]}]`;

const STRONG_PROMPT = `给你若干「题目 + 正确答案」，为每题造 1 个最有迷惑性的错误选项。
要求和正确答案同类、格式相近，像内行也容易混的那种，但绝对不能是正确答案。
只输出 JSON 数组：[{"src":1,"distractor":"干扰项"}]`;

const RESOLVE_PROMPT = `给你若干「材料原文 + 多个候选答案」，请依据材料判断哪一个正确，
若都不对就给出你认为正确的答案。只输出 JSON 数组：
[{"src":1,"answer":"正确答案"}]`;

const VERIFY_PROMPT = `给你若干「材料原文 + 参考答案」，逐条判断参考答案是否正确。
只输出 JSON 数组：[{"src":1,"ok":true}]`;

/**
 * 纯规则快车道：面向「短标记 + 说明」型对照表（快捷键表、参数表）。
 *
 * 这类材料一行就是一道题，根本不需要模型：
 *   G 移动（Grab）        → 「移动（Grab）的快捷键是？」答案 G
 *   Ctrl+B 倒角（Bevel）   → 「倒角（Bevel）的快捷键是？」答案 Ctrl+B
 *
 * 干扰项也能就地取材：拿同一张表里别的标记，天然同质、且保证不是答案。
 * 这样几百行的表也是零请求、秒出、不花钱。
 *
 * 判定很保守：只要有一行不符合格式就整体放弃，回退到模型流程。
 */
export function ruleExtract(text) {
  const rows = [];
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 5) return null;

  for (const line of lines) {
    // 前缀 1~16 个字符、不含空白和中文标点；后面必须跟空格和说明
    // ① 正常形态：标记 + 空格 + 说明
    // ② Word 表格常见形态：标记和说明粘在一起（G移动（Grab））
    const match =
      line.match(/^(\S{1,16})[ \t]+(\S.{0,79})$/) ||
      line.match(/^([A-Za-z0-9+_\[\]-]{1,16})([\u4e00-\u9fa5].{0,79})$/);
    if (!match) return null;

    const token = match[1];
    const label = match[2].trim();

    // 标记必须是 ASCII（按键、参数名），中文开头的「第一章 …」不算
    if (!/^[\x20-\x7e]+$/.test(token)) return null;
    // 必须含英文字母：排掉「1.」「2、」这类编号，避免把编号列表误判成对照表
    if (!/[A-Za-z]/.test(token)) return null;
    if (label.length < 2) return null;

    rows.push({ token, label });
  }

  const asciiRows = rows.filter((row) => /^[\x20-\x7e]+$/.test(row.token)).length;
  if (asciiRows / rows.length < 0.9) return null;

  // 同一个标记重复出现说明不是严格的一对一对照表，交给模型更稳
  const tokens = rows.map((row) => row.token);
  if (new Set(tokens).size / tokens.length < 0.8) return null;

  return rows;
}

/** 用规则行直接组装题目，干扰项来自同表其他标记 */
export function buildQuestionsFromRows(rows) {
  const pool = [...new Set(rows.map((row) => row.token))];
  const questions = [];
  let choice = 0;
  let written = 0;

  for (const row of rows) {
    const stem = `${row.label} 的快捷键是？`;
    const short = stem.length <= CHOICE_MAX_STEM && row.token.length <= CHOICE_MAX_OPTION;

    if (short) {
      const others = pool.filter((token) => normalizeText(token) !== normalizeText(row.token));
      const options = dedupeOptions(row.token, pickRandom(others, 3));
      if (options.length >= 2) {
        const shuffled = shuffle(options);
        questions.push({
          type: 'choice',
          stem,
          options: shuffled,
          answer: letterOf(shuffled.indexOf(row.token)),
          explanation: '',
        });
        choice += 1;
        continue;
      }
    }

    questions.push({
      type: 'written',
      stem,
      options: [],
      answer: row.token,
      explanation: '',
    });
    written += 1;
  }

  return { questions, choice, written };
}

function pickRandom(items, count) {
  return shuffle(items).slice(0, count);
}

export async function extractQuestions({
  text,
  mentor,
  professor,
  extractWith = 'auto',
  rounds = 0,
  onProgress,
  signal,
}) {
  const rule = ruleExtract(text);
  if (rule) {
    const built = buildQuestionsFromRows(rule);
    return {
      questions: built.questions,
      stats: {
        kind: 'rule',
        engine: 'rule',
        units: rule.length,
        batches: 0,
        agreed: rule.length,
        disputed: 0,
        resolved: 0,
        dropped: 0,
        sampleChecked: 0,
        sampleWrong: 0,
        choice: built.choice,
        written: built.written,
      },
    };
  }

  // 决定用哪个模型提炼：教授更准，但花钱；导师免费但容易出废题
  const useProfessor =
    extractWith === 'professor' || (extractWith !== 'mentor' && available(professor));
  const engine = useProfessor ? professor : mentor;
  // 教授直出时默认只跑一遍（再投票就是给同一句话付三次钱）
  const voteRounds = rounds > 0 ? rounds : useProfessor ? 1 : VOTE_ROUNDS;

  const { kind, units } = segmentText(text);
  const stats = {
    kind,
    engine: useProfessor ? 'professor' : 'mentor',
    units: units.length,
    batches: 0,
    agreed: 0,
    disputed: 0,
    resolved: 0,
    dropped: 0,
    sampleChecked: 0,
    sampleWrong: 0,
    choice: 0,
    written: 0,
  };

  if (!units.length) return { questions: [], stats };

  const batches = batchUnits(units, UNIT_BATCH);
  stats.batches = batches.length;

  const voteTotal = batches.length * voteRounds;
  let voted = 0;
  const tick = () => {
    voted += 1;
    onProgress?.({ phase: '导师投票', done: voted, total: voteTotal });
  };

  /* ---------- 1. 导师跑三遍 ---------- */
  const votes = new Map();
  for (let round = 0; round < voteRounds; round += 1) {
    for (let index = 0; index < batches.length; index += 1) {
      const offset = index * UNIT_BATCH;
      const items = await askExtract(engine, batches[index], offset, signal);
      for (const item of items) {
        const src = Number(item.src);
        if (!src) continue;
        if (!votes.has(src)) votes.set(src, []);
        votes.get(src).push(item);
      }
      tick();
    }
  }

  /* ---------- 2. 按 src 投票 ---------- */
  const agreed = [];
  const disputed = [];

  for (const [src, list] of [...votes.entries()].sort((a, b) => a[0] - b[0])) {
    const unitsIndex = src - 1;
    const unit = units[unitsIndex] ?? '';
    const stem = String(list[0]?.stem ?? '').trim();
    const answers = list.map((item) => String(item.answer ?? '').trim()).filter(Boolean);
    const distinct = new Set(answers.map(normalizeText));

    if (!stem) continue;
    if (voteRounds === 1) {
      // 单遍模式（教授直出）：不做投票，否则每条都会被算成「分歧」
      if (answers.length) agreed.push({ src, unit, stem, answer: answers[0] });
    } else if (answers.length >= 2 && distinct.size === 1) {
      agreed.push({ src, unit, stem, answer: answers[0] });
    } else {
      disputed.push({ src, unit, stem, candidates: [...new Set(answers)] });
    }
  }

  stats.agreed = agreed.length;
  stats.disputed = disputed.length;

  /* ---------- 3. 分歧交教授裁决 ---------- */
  const accepted = [...agreed];

  if (disputed.length && available(professor)) {
    const resolveBatches = batchUnits(disputed, UNIT_BATCH);
    const tickResolve = makeReporter(onProgress, '教授裁决', resolveBatches.length);
    for (const batch of resolveBatches) {
      const fixed = await askResolve(professor, batch, signal);
      for (const item of fixed) {
        const target = batch.find((entry) => entry.src === Number(item.src));
        const answer = String(item.answer ?? '').trim();
        if (!target || !answer) continue;
        accepted.push({ src: target.src, unit: target.unit, stem: target.stem, answer });
        stats.resolved += 1;
      }
      tickResolve();
    }
    stats.dropped = disputed.length - stats.resolved;
  }

  /* ---------- 4. 抽检复核，抓「一致地错」 ---------- */
  if (!useProfessor && agreed.length && available(professor)) {
    const sample = pickSample(agreed, SAMPLE_RATE, SAMPLE_CAP);
    const sampleBatches = batchUnits(sample, UNIT_BATCH);
    const tickSample = makeReporter(onProgress, '教授抽检', sampleBatches.length);
    for (const batch of sampleBatches) {
      const checked = await askVerify(professor, batch, signal);
      stats.sampleChecked += checked.length;
      stats.sampleWrong += checked.filter((item) => item.ok === false).length;
      tickSample();
    }
  }

  /* ---------- 5. 干扰项分工 ---------- */
  const indexed = accepted.map((item, index) => ({ ...item, index }));
  const short = indexed.filter(
    (item) => item.stem.length <= CHOICE_MAX_STEM && item.answer.length <= CHOICE_MAX_OPTION,
  );

  const weakMap = new Map();
  const weakBatches = batchUnits(short, UNIT_BATCH);
  const tickWeak = makeReporter(onProgress, '导师造干扰', weakBatches.length);
  for (const batch of weakBatches) {
    const items = await askWeak(mentor, batch, signal);
    for (const item of items) {
      weakMap.set(Number(item.src), toStringArray(item.distractors).slice(0, 2));
    }
    tickWeak();
  }

  const strongMap = new Map();
  if (available(professor)) {
    const strongBatches = batchUnits(short, UNIT_BATCH);
    const tickStrong = makeReporter(onProgress, '教授造强干扰', strongBatches.length);
    for (const batch of strongBatches) {
      const items = await askStrong(professor, batch, signal);
      for (const item of items) {
        const value = String(item.distractor ?? '').trim();
        if (value) strongMap.set(Number(item.src), [value]);
      }
      tickStrong();
    }
  }

  /* ---------- 6. 组装题目 ---------- */
  const questions = [];

  for (const item of indexed) {
    const isShort =
      item.stem.length <= CHOICE_MAX_STEM && item.answer.length <= CHOICE_MAX_OPTION;
    const candidates = [...(weakMap.get(item.index) ?? []), ...(strongMap.get(item.index) ?? [])];
    const options = isShort ? dedupeOptions(item.answer, candidates) : [];

    if (options.length >= 2) {
      const shuffled = shuffle(options);
      questions.push({
        type: 'choice',
        stem: item.stem,
        options: shuffled,
        answer: letterOf(shuffled.indexOf(item.answer)),
        explanation: '',
      });
      stats.choice += 1;
    } else {
      questions.push({
        type: 'written',
        stem: item.stem,
        options: [],
        answer: item.answer,
        explanation: '',
      });
      stats.written += 1;
    }
  }

  return { questions, stats };
}

/* ---------------- 各步的请求封装 ---------------- */

async function askExtract(config, units, offset, signal) {
  const body = units.map((unit, index) => `${offset + index + 1}. ${unit}`).join('\n');
  const raw = await chat({
    ...config,
    temperature: 0.7,
    maxTokens: MAX_OUTPUT_TOKENS,
    reasoningEffort: 'none',
    signal,
    messages: [
      { role: 'system', content: EXTRACT_PROMPT },
      { role: 'user', content: body },
    ],
  });
  return parseJsonArray(raw);
}

async function askResolve(config, batch, signal) {
  const body = batch
    .map((item) => `#${item.src}\n原文：${item.unit}\n候选：${item.candidates.join(' / ')}`)
    .join('\n\n');
  const raw = await chat({
    ...config,
    temperature: 0,
    maxTokens: MAX_OUTPUT_TOKENS,
    signal,
    messages: [
      { role: 'system', content: RESOLVE_PROMPT },
      { role: 'user', content: body },
    ],
  });
  return parseJsonArray(raw);
}

async function askVerify(config, batch, signal) {
  const body = batch
    .map((item) => `#${item.src}\n原文：${item.unit}\n答案：${item.answer}`)
    .join('\n\n');
  const raw = await chat({
    ...config,
    temperature: 0,
    maxTokens: MAX_OUTPUT_TOKENS,
    signal,
    messages: [
      { role: 'system', content: VERIFY_PROMPT },
      { role: 'user', content: body },
    ],
  });
  return parseJsonArray(raw);
}

async function askWeak(config, batch, signal) {
  const body = batch.map((item) => `#${item.index}\n题：${item.stem}\n正确：${item.answer}`).join('\n\n');
  const raw = await chat({
    ...config,
    temperature: 0.8,
    maxTokens: MAX_OUTPUT_TOKENS,
    reasoningEffort: 'none',
    signal,
    messages: [
      { role: 'system', content: WEAK_PROMPT },
      { role: 'user', content: body },
    ],
  });
  return parseJsonArray(raw);
}

async function askStrong(config, batch, signal) {
  const body = batch.map((item) => `#${item.index}\n题：${item.stem}\n正确：${item.answer}`).join('\n\n');
  const raw = await chat({
    ...config,
    temperature: 0.9,
    maxTokens: MAX_OUTPUT_TOKENS,
    signal,
    messages: [
      { role: 'system', content: STRONG_PROMPT },
      { role: 'user', content: body },
    ],
  });
  return parseJsonArray(raw);
}

/* ---------------- 纯函数（可单测） ---------------- */

/** 按接口地址与材料形态给出建议的分块大小（散文模式用） */
export function defaultChunkSize(config, text = '') {
  const base = String(config?.baseURL ?? '').toLowerCase();
  const isLocal = base.includes('127.0.0.1') || base.includes('localhost');
  return looksLikeTable(text) ? Math.min(isLocal ? 2000 : 6000, 2500) : isLocal ? 2000 : 6000;
}

/** 行很短又很多，基本就是表格 / 对照表 */
export function looksLikeTable(text) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 15) return false;
  const total = lines.reduce((sum, line) => sum + line.length, 0);
  return total / lines.length < 40;
}

export function countLines(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .filter((line) => line.trim()).length;
}

/** 去重保序：保留正确答案，其余候选去掉和答案同义或彼此重复的 */
export function dedupeOptions(answer, candidates) {
  const kept = [answer];
  const seen = new Set([normalizeText(answer)]);

  for (const candidate of candidates) {
    const text = String(candidate ?? '').trim();
    if (!text) continue;
    const key = normalizeText(text);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(text);
  }

  return kept;
}

/** 比对用的归一化：去空白、去标点、转小写 */
export function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s,，。.;；:：!！?？'"]/g, '')
    .trim();
}

function available(config) {
  return Boolean(config?.baseURL && config?.model);
}

function makeReporter(onProgress, phase, total) {
  let done = 0;
  return () => {
    done += 1;
    onProgress?.({ phase, done, total });
  };
}

function pickSample(items, rate, cap) {
  const size = Math.min(cap, Math.max(1, Math.round(items.length * rate)));
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy.slice(0, size);
}

function shuffle(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

function toStringArray(value) {
  return Array.isArray(value) ? value.map((item) => String(item ?? '').trim()).filter(Boolean) : [];
}

function letterOf(index) {
  return index >= 0 ? String.fromCharCode(65 + index) : '';
}

/** 从模型的输出里把 JSON 数组抠出来，容忍代码围栏和前后废话 */
export function parseJsonArray(text) {
  const raw = String(text ?? '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  if (!raw) return [];

  const start = raw.indexOf('[');
  if (start === -1) return [];
  const payload = raw.slice(start);

  const end = payload.lastIndexOf(']');
  if (end > 0) {
    const direct = tryParse(payload.slice(0, end + 1));
    if (Array.isArray(direct)) return direct;
  }

  return salvageObjects(payload);
}

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** 用花括号配对把完整的对象捞出来，截断点之后的半截对象直接丢掉 */
function salvageObjects(payload) {
  const out = [];
  let depth = 0;
  let begin = -1;
  let inString = false;
  let escaped = false;

  for (let index = 0; index < payload.length; index += 1) {
    const char = payload[index];

    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === '{') {
      if (depth === 0) begin = index;
      depth += 1;
      continue;
    }

    if (char === '}') {
      depth -= 1;
      if (depth === 0 && begin !== -1) {
        const parsed = tryParse(payload.slice(begin, index + 1));
        if (parsed && typeof parsed === 'object') out.push(parsed);
        begin = -1;
      }
      if (depth < 0) depth = 0;
    }
  }

  return out;
}

/** 把模型给的东西洗成我们的题目结构，字段对不上的条目直接丢掉 */
export function normalizeQuestions(items) {
  const out = [];

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') continue;

    const stem = String(item.stem ?? item.question ?? '').trim();
    if (!stem) continue;

    const options = Array.isArray(item.options)
      ? item.options.map((option) => String(option ?? '').trim()).filter(Boolean)
      : [];

    out.push({
      type: options.length ? 'choice' : 'written',
      stem,
      options,
      answer: String(item.answer ?? '').trim(),
      explanation: String(item.explanation ?? '').trim(),
    });
  }

  return out;
}

/** 切块（散文模式的旧接口，保留给测试与外部调用） */
export function chunkText(text, size = 6000, overlap = 300) {
  const raw = String(text ?? '');
  if (!raw.trim()) return [];
  if (raw.length <= size) return [raw];

  const safeOverlap = Math.min(overlap, Math.floor(size / 2));
  const chunks = [];
  let start = 0;

  while (start < raw.length) {
    const end = Math.min(start + size, raw.length);
    chunks.push(raw.slice(start, end));
    if (end >= raw.length) break;
    start = end - safeOverlap;
  }

  return chunks;
}
