/**
 * 把非结构化的材料交给教授模型，提炼成题目。
 *
 * 材料往往比一次上下文能装下的多，所以先按字数切块、带重叠，避免题目被切断。
 * 模型被要求只输出 JSON 数组，解析失败时容错返回空数组（宁可少入题，不抛异常）。
 */
import { chat } from '../../lib/llm.js';

/** 云端模型的默认分块大小（字符） */
const CHUNK_REMOTE = 6000;
/** 本地小模型的上下文与注意力都有限，块要切得小得多 */
const CHUNK_LOCAL = 2000;
const OVERLAP = 300;

/** 按接口地址判断是不是本地模型，给出建议的分块大小 */
export function defaultChunkSize(config) {
  const base = String(config?.baseURL ?? '').toLowerCase();
  const isLocal = base.includes('127.0.0.1') || base.includes('localhost');
  return isLocal ? CHUNK_LOCAL : CHUNK_REMOTE;
}

const SYSTEM_PROMPT = `你是一个题库整理助手。用户会给你一段学习材料（可能是教材、讲义或混合的题目）。
请从中提炼出可以用于练习的题目。

严格只输出一个 JSON 数组，不要写任何解释、不要用 Markdown 代码围栏。每个元素格式：
{"stem":"题干","options":["选项一","选项二"],"answer":"答案","explanation":"解析"}

规则：
- 选择题把选项放进 options 数组（不带 A/B/C 字母），没有选项就留空数组表示书面题
- 材料里没有明确答案时，answer 字段留空字符串，不要编造
- 材料里确实没有可出题的内容时，输出 []
- 题干要自包含，别出现「上文提到」这类指代`;

export async function extractQuestions({ text, config, chunkSize, onProgress, signal }) {
  const size = chunkSize ?? defaultChunkSize(config);
  const chunks = chunkText(text, size, OVERLAP);
  const collected = [];

  for (let index = 0; index < chunks.length; index += 1) {
    const raw = await chat({
      ...config,
      temperature: 0.1,
      signal,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: chunks[index] },
      ],
    });
    collected.push(...parseJsonArray(raw));
    onProgress?.(index + 1, chunks.length);
  }

  return normalizeQuestions(collected);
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
  const end = raw.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) return [];

  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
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
