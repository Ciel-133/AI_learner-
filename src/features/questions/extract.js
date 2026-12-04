/**
 * 把非结构化的材料交给教授模型，提炼成题目。
 *
 * 三个直接影响「提不全」的坑，这里都处理了：
 *
 * 1. 不传 max_tokens 时按服务商默认（DeepSeek 是 4096）。一整套快捷键表
 *    能出一两百道题，4096 token 装不下，后面直接被截断 —— 看起来就像模型偷懒。
 *    所以这里显式把输出上限拉到 8192。
 * 2. 表格材料每行都要出题，如果还要求生成 4 个选项，一题的 token 会翻三四倍。
 *    所以规则里写明：表格类材料一律出书面题（答案就是对应关系），不造选项。
 * 3. 块太大时一次响应装不下那么多行，所以表格类材料自动把块切小。
 */
import { chat } from '../../lib/llm.js';

/** 云端模型的默认分块大小（字符） */
const CHUNK_REMOTE = 6000;
/** 本地小模型的上下文与注意力都有限，块要切得小得多 */
const CHUNK_LOCAL = 2000;
/** 表格类材料每行都要出题，块必须更小，否则一次响应装不下 */
const CHUNK_TABLE = 2500;
const OVERLAP = 300;
/** 单次响应的输出上限，别让服务商默认值把结果截断 */
const MAX_OUTPUT_TOKENS = 8192;

const SYSTEM_PROMPT = `你是一个题库整理助手，负责把学习材料转换成可练习的题目。

【第一优先级：覆盖度】
- 材料如果是表格（快捷键表、参数表、对照表），**每一行都必须成为一道题**。
- 不许挑选「有代表性的」；不许合并同类行；不许省略；不许总结成一句话。
- 表格通常带分类列（例如「建模」「编辑」「视图」）。把分类写进题干，例如：
  「【建模】挤出（Extrude）的快捷键是？」
- 输出条数应当接近材料行数。宁可题目简单重复，也不要漏行。

【题型选择】
- 表格 / 对照关系 / 名词解释 → 一律输出**书面题**，options 留空数组，
  answer 就填那一行的对应值。
- 只有材料本身已经给了选项（A. B. C.）时才输出选择题，answer 填正确项的字母。

【输出格式】
只输出一个 JSON 数组，不要任何解释文字，不要 Markdown 代码围栏：
[{"stem":"题干","options":[],"answer":"答案","explanation":"可选解析"}]

【硬性要求】
- stem 必须自包含，不许出现「上面提到」「同上」这类指代。
- 材料里没有答案的字段留空字符串，绝不编造。
- 确实没有可出题内容的块，输出 []。
- 同一行不要重复输出。`;

export function extractQuestions({ text, config, chunkSize, onProgress, signal }) {
  return runExtraction({ text, config, chunkSize, onProgress, signal });
}

async function runExtraction({ text, config, chunkSize, onProgress, signal }) {
  const size = chunkSize ?? defaultChunkSize(config, text);
  const chunks = chunkText(text, size, OVERLAP);
  const collected = [];

  for (let index = 0; index < chunks.length; index += 1) {
    const raw = await chat({
      ...config,
      temperature: 0.1,
      maxTokens: MAX_OUTPUT_TOKENS,
      signal,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: chunks[index] },
      ],
    });
    collected.push(...parseJsonArray(raw));
    onProgress?.(index + 1, chunks.length);
  }

  return {
    questions: normalizeQuestions(collected),
    stats: {
      chunks: chunks.length,
      chunkSize: size,
      lines: countLines(text),
      table: looksLikeTable(text),
    },
  };
}

/** 按接口地址与材料形态给出建议的分块大小 */
export function defaultChunkSize(config, text = '') {
  const base = String(config?.baseURL ?? '').toLowerCase();
  const isLocal = base.includes('127.0.0.1') || base.includes('localhost');
  const size = isLocal ? CHUNK_LOCAL : CHUNK_REMOTE;
  return looksLikeTable(text) ? Math.min(size, CHUNK_TABLE) : size;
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

/** 按字数切块，带重叠，避免题目被从中间切断 */
export function chunkText(text, size = CHUNK_REMOTE, overlap = OVERLAP) {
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

  // 先按完整数组解析
  const end = payload.lastIndexOf(']');
  if (end > 0) {
    const direct = tryParse(payload.slice(0, end + 1));
    if (Array.isArray(direct)) return direct;
  }

  // 走到这里说明数组是坏的（最常见是被 max_tokens 截断，结尾没有 ]）。
  // 这时不能整段丢弃，要把还完整的对象一个个捞出来。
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
