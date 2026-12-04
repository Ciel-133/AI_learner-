/**
 * 把粘贴进来的纯文本解析成题目。
 *
 * 支持的格式：
 *   1. 题干
 *   A. 选项一
 *   B. 选项二
 *   答案：A
 *   解析：可选
 *
 * 规则：
 * - 以「数字. 」开头的行当作一道新题
 * - A./B./C. 行当作选项，没有选项就归为书面题
 * - 「答案：」「解析：」行分别取答案和解析，其余行归到题干
 * - 全部没有编号时，整段当作一道题
 */

export function parseQuestions(text) {
  return splitBlocks(text)
    .map(parseBlock)
    .filter(Boolean);
}

function splitBlocks(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const blocks = [];
  let current = [];

  for (const line of lines) {
    if (/^\s*\d+\s*[.、)）]\s*/.test(line)) {
      if (current.length) blocks.push(current);
      current = [line.replace(/^\s*\d+\s*[.、)）]\s*/, '')];
    } else if (line.trim()) {
      current.push(line.trim());
    }
  }
  if (current.length) blocks.push(current);

  return blocks;
}

function parseBlock(lines) {
  const options = [];
  const stemParts = [];
  let answer = '';
  let explanation = '';

  for (const line of lines) {
    const answerMatch = line.match(/^(?:答案|answer)\s*[:：]\s*(.*)$/i);
    if (answerMatch) {
      answer = answerMatch[1].trim();
      continue;
    }

    const explanationMatch = line.match(/^(?:解析|explanation)\s*[:：]\s*(.*)$/i);
    if (explanationMatch) {
      explanation = explanationMatch[1].trim();
      continue;
    }

    // 选项必须出现在题干之后，避免题干里的「A.」被误认
    const optionMatch = line.match(/^([A-Z])\s*[.、)）]\s*(.+)$/);
    if (optionMatch && stemParts.length) {
      options.push(optionMatch[2].trim());
      continue;
    }

    stemParts.push(line.trim());
  }

  const stem = stemParts.join(' ').trim();
  if (!stem) return null;

  return {
    type: options.length ? 'choice' : 'written',
    stem,
    options,
    answer,
    explanation,
  };
}
