/** 通用小工具，与业务无关 */

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/** 拼 HTML 前必须过一道，防止内容里的尖括号把结构撑破 */
export function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatTime(timestamp) {
  if (!timestamp) return '未知时间';
  return new Date(timestamp).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** 便签贴上的短时间：`12-04 18:23`。序号和它一起构成便签的身份信息。 */
export function formatShortTime(timestamp) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

/** 便签序号固定三位：`#001` */
export function formatSeq(seq) {
  return `#${String(seq ?? 0).padStart(3, '0')}`;
}

/** 字节数转人看的大小，顶栏和设置页共用 */
export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
