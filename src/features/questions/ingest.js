/**
 * 把用户选中的文件读成纯文本。
 *
 * 两个必须处理的坑：
 * 1. Word 导出的 .htm 常是 GB2312 / GBK 编码，而 File.text() 只按 UTF-8 解码，
 *    直接读会得到一堆乱码 —— 所以这里自己嗅探编码再解。
 * 2. Word 的 HTML 结构很碎，直接取 textContent 会把所有段落粘成一行，
 *    题号和选项的行结构全毁 —— 所以按块级元素补换行。
 *
 * 目前只支持不需要额外依赖的格式：txt / md / html。
 * docx 要走 mammoth、pdf 要走 pdf.js，属于下一轮的事。
 */

const TEXT_EXT = new Set(['txt', 'md', 'markdown', 'text']);
const HTML_EXT = new Set(['html', 'htm']);
const SUPPORTED = 'txt / md / html';

/** 乱码字符占比超过这个值就认为编码识别失败，宁可报错也不要灌垃圾进题库 */
const MOJIBAKE_LIMIT = 0.02;

const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'BR',
  'HR',
  'TR',
  'LI',
  'UL',
  'OL',
  'TABLE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'SECTION',
  'ARTICLE',
  'BLOCKQUOTE',
  'PRE',
  'FIGURE',
  'FIGCAPTION',
]);

export async function readFileAsText(file) {
  const name = file?.name ?? '未命名文件';
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';

  if (TEXT_EXT.has(ext)) {
    const buffer = await file.arrayBuffer();
    const text = normalize(decodeSmart(buffer, ''));
    assertNotMojibake(text);
    return { name, size: file.size, text };
  }

  if (HTML_EXT.has(ext)) {
    const buffer = await file.arrayBuffer();
    const html = decodeSmart(buffer, sniffCharset(buffer));
    const text = normalize(htmlToText(html));
    assertNotMojibake(text);
    return { name, size: file.size, text };
  }

  throw new Error(`暂不支持 .${ext || '?'} 文件，目前只能读 ${SUPPORTED}。docx 和 pdf 下一轮加。`);
}

/* ---------------- 编码 ---------------- */

/** 从 <meta charset> 里读出文件自称的编码 */
function sniffCharset(buffer) {
  const head = tryDecode(buffer.slice(0, 4096), 'latin1') ?? '';
  const match = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i);
  return match ? match[1] : '';
}

/**
 * 解码顺序：文件自称的编码 → 严格 UTF-8 → GB18030（兼容 GBK / GB2312）。
 * GB18030 基本能覆盖国内常见的中文编码，作为兜底。
 */
function decodeSmart(buffer, declared) {
  const charset = String(declared ?? '').trim().toLowerCase();
  if (charset && charset !== 'utf-8' && charset !== 'utf8') {
    const declaredResult = tryDecode(buffer, charset);
    if (declaredResult !== null) return declaredResult;
  }

  const utf8 = tryDecode(buffer, 'utf-8', { fatal: true });
  if (utf8 !== null) return utf8;

  return tryDecode(buffer, 'gb18030') ?? tryDecode(buffer, 'utf-8') ?? '';
}

function tryDecode(buffer, charset, options) {
  try {
    return new TextDecoder(charset, options).decode(buffer);
  } catch {
    return null;
  }
}

/* ---------------- HTML 取正文 ---------------- */

function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const parts = [];
  collect(doc.body ?? doc.documentElement, parts);
  return parts.join('');
}

function collect(node, parts) {
  if (node.nodeType === 3) {
    parts.push(String(node.nodeValue).replace(/\s+/g, ' '));
    return;
  }
  if (node.nodeType !== 1) return;

  const tag = node.tagName;
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'HEAD') return;
  // Office 命名空间标签（o:p / v:shape / w:xxx）只带版面垃圾，正文不在里面
  if (tag.includes(':')) return;

  const isCell = tag === 'TD' || tag === 'TH';
  const isBlock = BLOCK_TAGS.has(tag);

  if (isBlock) parts.push('\n');
  for (const child of node.childNodes) collect(child, parts);
  if (isBlock) parts.push('\n');
  // 表格单元格之间用空格隔开，否则「G」和「移动」会被粘成一个词
  if (isCell) parts.push(' ');
}

/* ---------------- 清理与校验 ---------------- */

function normalize(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

function assertNotMojibake(text) {
  if (!text) return;
  const broken = (text.match(/\uFFFD/g) ?? []).length;
  if (broken / text.length > MOJIBAKE_LIMIT) {
    throw new Error(
      '这个文件的编码认不出来（解出来大量乱码）。请另存为 UTF-8 的 .txt 或 .md 再导入；' +
        '在 Word 里也可以「另存为 → 网页」时把编码改成 UTF-8。',
    );
  }
}
