/** Vite 配置：无框架原生 JS，只负责开发服务器与打包 */
import { defineConfig } from 'vite';

export default defineConfig({
  // 固定以配置文件所在目录为根，这样从任何工作目录启动都不会错认项目根
  root: import.meta.dirname,
  // 用相对路径，方便把 dist 直接丢到 GitHub Pages 或任意子目录
  base: './',
  server: {
    port: 5180,
    open: false,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
