# AI 学习台

一个基于 AI 的 2.5D 交互式 HTML 学习软件，核心能力是**导入任意知识库和题目库**。

## 功能规划

| # | 功能 | 状态 |
| --- | --- | --- |
| 1 | 2.5D 主界面，本地保存状态 | 待实现 |
| 2 | 双模型路由（导师处理基础任务 / 教授处理复杂任务与验证）+ 搜索 API | 待实现 |
| 3 | 答题：选择题 + 书面题批改，错题记录与复习 | 待实现 |
| 4 | 题库：卡片式浏览编辑、粘贴导入、题型筛选、导出 JSON（填色分割视图在阶段 8） | ✅ 主体完成 |
| 5 | 问老师：对话后经教授审核，可加入题库 | 待实现 |
| 6 | 记忆卡片 | ✅ 已完成 |
| 7 | 待办 / 计划 | ✅ 已完成 |

## 开发

```bash
npm install
npm run dev      # 开发服务器 http://localhost:5180
npm run build    # 产出 dist/
npm run preview  # 预览构建结果
```

## 测试

`tests/` 下的页面是可直接在浏览器跑的冒烟测试：页面把每条断言写进 `<pre id="out">`，
一行一条 `PASS` / `FAIL`。

```bash
npm run dev            # 先起服务
npm run smoke          # 另一个终端：无头浏览器自动跑并汇总结果
```

冒烟测试靠本机已装的 Edge / Chrome 驱动，不需要额外装 Playwright。

## 技术栈

- **Vite** + **原生 JavaScript（无框架）**，ES Module 直接组织代码
- 数据全部存在浏览器 `localStorage`，不依赖后端
- 样式为手写 CSS，使用自定义属性（CSS 变量）做主题

## 目录结构

```
index.html              单页入口 + 主界面外壳
src/
  main.js               导航与视图切换
  store.js              全局状态 + localStorage 持久化层
  lib/
    utils.js            与业务无关的小工具（clamp / escapeHtml / 时间与体积格式化）
    dialog.js           通用弹窗外壳 + data-action 事件分发
    stage-layer.js      舞台浮层：工具条、拖拽摆位、越界回收、空位查找
  features/
    memory-cards/       记忆卡片：新建 / 编辑 / 放大 / 拖拽摆位
    todos/              待办计划：新建 / 勾选完成 / 编辑 / 拖拽摆位
    questions/          题库：录入 / 粘贴导入 / 题型筛选 / 导出 JSON
  styles/
    base.css            设计变量与基础重置
    layout.css          顶栏、视图容器、主界面舞台
    cards.css           记忆卡片与弹窗
    todos.css           待办卡片
    questions.css       题库视图与题目卡片
scripts/
  smoke.mjs             无头浏览器冒烟测试运行器
tests/
  smoke-memory-cards.html  记忆卡片：20 项断言
  smoke-todos.html         待办计划：26 项断言
  smoke-questions.html     题库与粘贴解析：22 项断言
```

## 路线

由易到难逐功能实现：骨架 → 记忆卡片 → 待办 → 题库 → 答题 → 问老师 → 模型接入 → 填色分割 → 2.5D 主界面。

## 许可

MIT
