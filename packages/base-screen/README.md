<p align="center">
  <img src="https://raw.githubusercontent.com/translateServers/base-screen/master/docs/screenshots/icon.png" width="96" height="96" alt="Base Screen" />
</p>

# base-screen

可视化应用设计器与运行时基座：把 **Viewer（只读展示）**、**Designer（可视化编辑）**、物料体系与插件体系
装进一个包，按子路径引入，浏览器内以 Web Components 对外。适用于数据大屏、监控驾驶舱、运营看板、
信息展示页与嵌入式可视化面板。

[**▶ 在线体验设计器**](https://translateServers.github.io/base-screen/designer.html?designer) ·
[范式组件展墙](https://translateServers.github.io/base-screen/designer.html?designer&gallery) ·
[智能体逐帧预览](https://translateServers.github.io/base-screen/agent-stream-preview.html) ·
[全部演示](https://translateServers.github.io/base-screen/)

![Base Screen 设计器实操：选中组件、拖动改位置并切换到蓝图工作台](https://raw.githubusercontent.com/translateServers/base-screen/master/docs/screenshots/designer-demo.gif)

> 截图来自仓库内 `browser-harness` 的真实页面；点击上方链接可免安装在线体验。

## 30 秒看它是什么

- 一个包：`npm install base-screen`，内部 12 个包全部内联，按 `base-screen/viewer`、
  `base-screen/designer`、`base-screen/contracts` 等子路径导入。
- 一份文档：Designer 编辑与 Viewer 展示围绕同一份 Screen Document，严格解析、诊断、命令/事务、
  JSON Schema 全部内置。
- 一个集成边界：浏览器内是 `<base-screen-viewer>` / `<base-screen-designer>` 自定义元素；
  React / Vue 项目可另装薄封装桥接包。
- 宿主掌控一切：账号、权限、项目存储、数据查询、发布与资产由宿主负责，Base Screen 只提供当前
  实例内的编辑、渲染与有界宿主端口。

想按目标选入口，看 [消费者集成指南与能力地图](https://github.com/translateServers/base-screen/blob/master/docs/adoption-guide.md)
或 [根 README](https://github.com/translateServers/base-screen)。

单包分发：内部实现全部内联，宿主不需要安装 `@base-screen/*` 之类的内部包。
npm 包只包含运行时 `dist`；Codex Skills 与 Screen MCP 是独立的可选开发工具，需要在消费者项目单独安装和配置。

## 安装

```bash
npm install base-screen
```

以框架组件方式使用时，另装对应桥接包与框架本身，见[框架组件](#框架组件)。

## 子路径

| 子路径 | 用途 |
| --- | --- |
| `base-screen` | `createBaseScreenRuntime()` 组合层：同时注册 Designer、Viewer 与官方物料 |
| `base-screen/viewer` | 只读组合层与 `<base-screen-viewer>`（不引入 Designer） |
| `base-screen/designer` | 注册 `<base-screen-designer>` |
| `base-screen/contracts` | Screen Document、宿主契约、严格解析、诊断与 JSON Schema |
| `base-screen/core` | 文档命令、事务、历史与 Blueprint 运行时 |
| `base-screen/renderer` | 物料模型与 DOM 渲染 |
| `base-screen/engine` | Designer 会话、画布交互与检查器编排 |
| `base-screen/material` | 官方物料实现与注册辅助 |
| `base-screen/plugin-core` / `plugin-manager` / `plugin-sdk` | 插件与物料作者使用的契约与管理层 |
| `base-screen/plugins` | 插件相关导出的合集入口 |
| `base-screen/host-kit` | 宿主接入辅助：REST 项目适配器与数据集端口 |
| `base-screen/host-tokens.css` | 宿主面板设计令牌（唯一公共样式面） |
| `base-screen/screen-document.schema.json` | Screen Document 的 JSON Schema 文件 |
| `*/auto-register` | 副作用入口：导入即注册元素（`auto-register`、`viewer/auto-register`、`designer/auto-register`、`material/auto-register`） |

## 最小示例

```ts
import { parseScreenDocument } from 'base-screen/contracts';
import { defineBaseScreenTextMaterial } from 'base-screen/material';
import { createBaseScreenViewerRuntime } from 'base-screen/viewer';

const parsed = parseScreenDocument(screenDocumentJson);
if (!parsed.ok) throw new Error(parsed.diagnostics[0]?.message);

const text = defineBaseScreenTextMaterial();
if (!text.ok) throw new Error(text.diagnostics[0]?.message);

const result = await createBaseScreenViewerRuntime({
  instanceId: 'my-app',
  materials: [text.value],
});
if (!result.ok) throw new Error(result.diagnostics[0]?.message);

const mounted = await result.value.mountViewer(container, { document: parsed.value });
if (!mounted.ok) throw new Error(mounted.diagnostics[0]?.message);

// 页面卸载释放句柄，应用退出释放 runtime
await mounted.value.dispose();
await result.value.dispose();
```

宿主侧的项目读取与数据集端口可以直接复用 `base-screen/host-kit`：

```ts
import { createHttpProjectAdapter, createRestDatasetPort } from 'base-screen/host-kit';

const projectAdapter = createHttpProjectAdapter({ baseUrl: 'https://api.example.com' });
const datasetPort = createRestDatasetPort({ baseUrl: 'https://api.example.com' });
```

## 框架组件

框架组件由独立薄封装包提供，与 `base-screen` 一起安装：

```bash
npm install base-screen @base-screen/react react@^19.1.0 react-dom@^19.1.0
npm install base-screen @base-screen/vue vue@^3.5.0
```

```tsx
import { BaseScreenViewer, BaseScreenDesigner } from '@base-screen/react';
```

```vue
<script setup lang="ts">
import { BaseScreenViewer, BaseScreenDesigner } from '@base-screen/vue';
</script>
```

`base-screen` 本身不含框架绑定，也不提供 `base-screen/react` 这类入口；框架组件只在
`@base-screen/react` / `@base-screen/vue` 中提供，不要在同一工程里混用两种桥接包。

## 运行环境

- 仅 ESM，面向浏览器；集成边界是 Web Components，需要真实 DOM，**不支持 CJS `require` 与 SSR**。
- 运行时依赖只有 `zod`；`react` / `react-dom` / `vue` 是可选 peer，仅在安装框架桥接包时才需要。
- 设计令牌是唯一的非 JS 公共导出，用 `import 'base-screen/host-tokens.css'` 引入。
- 需要现代浏览器（`target: baseline-widely-available`）。

## 文档

- 仓库主页与接入指南：[github.com/translateServers/base-screen](https://github.com/translateServers/base-screen)
- 示例宿主（React / Vue / 原生）：[examples](https://github.com/translateServers/base-screen/tree/master/examples)
- Codex 使用说明与宿主 Skills：[README 的 Codex 章节](https://github.com/translateServers/base-screen#在-codex-中使用)
- 可选 Screen Document MCP：[`@base-screen/mcp-server`](https://github.com/translateServers/base-screen/tree/master/tooling/screen-mcp-server)

## License

MIT
