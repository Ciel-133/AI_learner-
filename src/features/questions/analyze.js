/**
 * 判断一份材料是「成型题库」还是「需要模型提炼的原始材料」。
 *
 * 思路：成型题库有很强的形式信号——题号、选项行、答案标记。
 * 教材 / 讲义则相反：长段落占比高，几乎没有选项和答案标记。
 * 把这几项加分减分加起来，过阈值的走规则解析，没过阈值的交给模型。
 */
import { parseQuestions } from './parse.js';

/** 分数达到这个值就认为是可以直接解析的成型题库 */
const STRUCTURED_THRESHOLD = 3;

export function analyzeText(text) {
  const raw = String(text ?? '');
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const numbered = countMatches(raw, /^\s*\d+\s*[.、)）]/gm);
  const options = countMatches(raw, /^\s*[A-D]\s*[.、)）]/gm);
  const answers = countMatches(raw, /^\s*(?:答案|answer)\s*[:：]/gim);
  const parsed = parseQuestions(raw).length;

  // 长行几乎只出现在成段叙述里，题目很少这么长
  const longLines = lines.filter((line) => line.length > 60).length;
  const proseRatio = lines.length ? longLines / lines.length : 0;

  let score = 0;
  if (answers >= 1) score += 3;
  if (options >= 2) score += 2;
  if (numbered >= 3) score += 1;
  if (parsed >= 3) score += 1;
  if (proseRatio > 0.5) score -= 2;

  const verdict = score >= STRUCTURED_THRESHOLD ? 'structured' : 'needs-ai';

  return {
    verdict,
    score,
    questionCount: verdict === 'structured' ? parsed : 0,
    signals: {
      chars: raw.length,
      lines: lines.length,
      numbered,
      options,
      answers,
      parsed,
      proseRatio: Number(proseRatio.toFixed(2)),
    },
  };
}

function countMatches(text, regex) {
  return (text.match(regex) ?? []).length;
}

export { STRUCTURED_THRESHOLD };
