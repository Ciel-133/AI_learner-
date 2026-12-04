/**
 * 把材料切成「完整条目」。
 *
 * 这一步纯规则、零 token，目的是避免把同一段文字反复送给模型（重叠部分等于白花钱），
 * 同时保证：一行 / 一条编号就是一个完整单元，不会把一道题从中间切开。
 */
import { looksLikeTable } from './extract.js';

/** 散文退化成按长度打包时，每块的字数 */
const PROSE_CHUNK = 2500;

/**
 * 返回 { kind, units }：
 *   kind = 'table'    表格材料，units 是每一行
 *   kind = 'numbered' 编号材料，units 是每个编号下的内容
 *   kind = 'prose'    普通散文，units 是按长度切开的块
 */
export function segmentText(text) {
  const raw = String(text ?? '');
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) return { kind: 'prose', units: [] };

  if (looksLikeTable(raw)) {
    return { kind: 'table', units: lines };
  }

  const numbered = splitNumbered(lines);
  if (numbered.length >= 3) {
    return { kind: 'numbered', units: numbered };
  }

  return { kind: 'prose', units: groupByLength(lines, PROSE_CHUNK) };
}

/** 按「1.」「2、」这类编号切分，编号行连同它后面的续行算一个单元 */
function splitNumbered(lines) {
  const units = [];
  let current = [];

  for (const line of lines) {
    if (/^\s*\d+\s*[.、)）]\s*/.test(line)) {
      if (current.length) units.push(current.join('\n'));
      current = [line];
    } else if (current.length) {
      current.push(line);
    }
  }
  if (current.length) units.push(current.join('\n'));

  return units.filter(Boolean);
}

/** 散文没有天然边界，只能按长度打包 */
function groupByLength(lines, maxChars) {
  const units = [];
  let buffer = '';

  for (const line of lines) {
    if (buffer && buffer.length + line.length + 1 > maxChars) {
      units.push(buffer);
      buffer = line;
    } else {
      buffer = buffer ? `${buffer}\n${line}` : line;
    }
  }
  if (buffer) units.push(buffer);

  return units;
}

/** 把单元打包成每批 N 个，控制单次请求的输出量 */
export function batchUnits(units, size = 25) {
  const batches = [];
  for (let index = 0; index < units.length; index += size) {
    batches.push(units.slice(index, index + size));
  }
  return batches;
}
