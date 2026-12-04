/**
 * 冒烟测试运行器
 *
 * 用本机 Edge / Chrome 的无头模式加载 tests/ 下的测试页，抓取页面里的 PASS/FAIL 结果。
 * 测试页约定：把结果写进 <pre id="out">，一行一条，以 PASS / FAIL 开头。
 *
 * 前置：dev server 已跑着（npm run dev）
 * 用法：npm run smoke                       # 默认跑 tests/smoke-memory-cards.html
 *       npm run smoke -- tests/其他页.html
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

const page = process.argv[2] ?? 'tests/smoke-memory-cards.html';
const base = process.env.SMOKE_BASE ?? 'http://localhost:5180';
const url = `${base}/${page.replace(/^\/+/, '')}`;

const browser = BROWSERS.find((path) => existsSync(path));
if (!browser) {
  console.error('找不到 Edge / Chrome，无法跑冒烟测试。请手动打开', url);
  process.exit(1);
}

const profile = join(tmpdir(), `ai-learn-smoke-${process.pid}`);
const args = [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--virtual-time-budget=5000',
  `--user-data-dir=${profile}`,
  '--dump-dom',
  url,
];

const child = spawn(browser, args, { stdio: ['ignore', 'pipe', 'pipe'] });
let html = '';
let stderr = '';
child.stdout.on('data', (chunk) => (html += chunk));
child.stderr.on('data', (chunk) => (stderr += chunk));

child.on('close', (code) => {
  if (!html.trim()) {
    console.error('浏览器没有返回页面内容（dev server 没启动？）');
    if (stderr.trim()) console.error(stderr.trim().split('\n').slice(-8).join('\n'));
    process.exit(1);
  }

  const match = html.match(/<pre id="out"[^>]*>([\s\S]*?)<\/pre>/);
  if (!match) {
    console.error('页面里没找到 <pre id="out">，测试页可能报错了');
    process.exit(1);
  }

  const report = decode(match[1]).trim();
  console.log(report);

  const failed = (report.match(/^FAIL/gm) ?? []).length;
  const passed = (report.match(/^PASS/gm) ?? []).length;
  console.log(`\n通过 ${passed} 项，失败 ${failed} 项`);
  process.exit(failed > 0 || code !== 0 ? 1 : 0);
});

function decode(text) {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}
