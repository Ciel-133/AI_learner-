/**
 * 把用户选中的文件读成纯文本。
 *
 * 目前只支持不需要额外依赖的格式：txt / md / html。
 * docx 要走 mammoth、pdf 要走 pdf.js，属于下一轮的事。
 */

const TEXT_EXT = new Set(['txt', 'md', 'markdown', 'text']);
const HTML_EXT = new Set(['html', 'htm']);

const SUPPORTED = 'txt / md / html';

export async function readFileAsText(file) {
  const name = file?.name ?? '未命名文件';
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';

  if (TEXT_EXT.has(ext)) {
    return { name, size: file.size, text: await file.text() };
  }

  if (HTML_EXT.has(ext)) {
    const html = await file.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    // 脚本和样式不是正文，先摘掉再取文本
    doc.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
    return { name, size: file.size, text: normalize(doc.body?.textContent ?? '') };
  }

  throw new Error(`暂不支持 .${ext || '?'} 文件，目前只能读 ${SUPPORTED}。docx 和 pdf 下一轮加。`);
}

/** 压掉多余空白，保证下游按行处理时不会满屏空行 */
function normalize(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}
