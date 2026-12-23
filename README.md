<p align="center">
  <img src="./docs/screenshots/icon.svg" width="96" height="96" alt="Base Screen" />
</p>

# Base Screen

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![npm](https://img.shields.io/npm/v/base-screen?logo=npm&color=cb3837)](https://www.npmjs.com/package/base-screen)
[![GitHub stars](https://img.shields.io/github/stars/translateServers/base-screen?logo=github)](https://github.com/translateServers/base-screen/stargazers)
[![Demo](https://img.shields.io/badge/demo-online-39c5bb)](https://translateServers.github.io/base-screen/)
![Node](https://img.shields.io/badge/node-%E2%89%A522.20-339933?logo=nodedotjs&logoColor=white)
![pnpm](https://img.shields.io/badge/pnpm-11.18.0-F69220?logo=pnpm&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white)
![Code style](https://img.shields.io/badge/code_style-Biome-60A5FA)

> Lightweight, embeddable, cross-framework visualization application designer and runtime foundation for the web.

**把可视化设计器嵌进你的 Web 应用。** Base Screen 是一个轻量、可嵌入、跨框架的可视化应用设计器与
运行时基座：以 **Screen Document** 为统一文档、**Web Components** 为集成边界，把 Viewer（只读展示）、
Designer（可视化编辑）、物料与插件体系装进一个 `base-screen` 包。适用于数据大屏、监控驾驶舱、
运营看板、信息展示页与嵌入式可视化面板；大屏是成熟预设场景，不是产品边界。

[**▶ 在线体验设计器**](https://translateServers.github.io/base-screen/designer.html?designer) ·
[范式组件展墙](https://translateServers.github.io/base-screen/designer.html?designer&gallery) ·
[智能体逐帧预览](https://translateServers.github.io/base-screen/agent-stream-preview.html) ·
[全部演示入口](https://translateServers.github.io/base-screen/)

全部演示页面由 [browser-harness](./tooling/verification/browser-harness) 静态构建并发布到
[GitHub Pages](https://translateServers.github.io/base-screen/)，无需安装、无需后端。

![Base Screen 设计器实操：选中组件、拖动改位置并切换到蓝图工作台](./docs/screenshots/designer-demo.gif)

| 我要… | 入口 |
| --- | --- |
| 在线玩一下，不装任何东西 | [在线演示站](https://translateServers.github.io/base-screen/) |
| 只读展示一份可视化文档 | `npm install base-screen` + [`base-screen/viewer`](./docs/adoption-guide.md#只读展示) |
| 在现有应用里嵌入可视化编辑器 | [`base-screen` 组合层](./docs/adoption-guide.md#嵌入可视化编辑器) |
| 接入 React 或 Vue | [框架桥接包与生命周期说明](./docs/adoption-guide.md#react-或-vue-页面) |
| 自己写物料、插件或宿主端口 | [扩展路径与宿主职责](./docs/adoption-guide.md#按目标选择接入路径) |
| 看真实产品截图与逐帧预览 | [界面实拍](#界面实拍) · [示例总览](./examples/README.md) |

## 从这里开始

Base Screen 是面向现有 Web 产品的开源前端基座。想采用它时，先按目标选入口，不必先研究 monorepo 内部包：

| 你要做什么 | 推荐入口 |
| --- | --- |
| 了解 Base Screen 是否适合我的产品 | [集成指南与能力地图](./docs/adoption-guide.md) |
| 只读展示一份可视化文档 | [`base-screen/viewer`](./docs/adoption-guide.md#只读展示) |
| 嵌入可视化编辑器 | [`base-screen` 组合层](./docs/adoption-guide.md#嵌入可视化编辑器) |
| 接入 React 或 Vue | [框架桥接包与生命周期说明](./docs/adoption-guide.md#react-或-vue-页面) |
| 实现自己的物料、数据或项目接入 | [扩展路径与宿主职责](./docs/adoption-guide.md#按目标选择接入路径) |
| 先看完整产品体验 | [Vanilla / React / Vue 宿主示例](./examples/README.md) |

首次接入读上表即可，README 后半部分保留底层 API 示例与设计边界。

## 适用场景

- 在已有业务系统中嵌入可视化应用编辑页，复用宿主的账号、权限、路由、项目存储和发布流程。
- 根据同一份可视化文档提供编辑预览和只读展示，并通过宿主端口接入业务数据与变量。
- 建立自己的可视化物料库，将原生 Web Components、React 或 Vue 组件接入统一的设计与渲染流程。

Base Screen 的交付重点是可组合的前端基座。示例中的项目目录、资源列表和模拟数据用于说明接入方式，
生产环境中的业务规则与服务仍由宿主实现。

## 核心能力

- **统一文档与编辑历史**：严格的文档解析、诊断、序列化和 JSON Schema；编辑通过命令与事务提交，
  支持撤销、重做和当前项目会话的脏状态管理。
- **画布设计与属性编辑**：单选与多选、移动、缩放、旋转、编组、图层排序、吸附和参考线，
  配合属性检查器、批量样式编辑、调色板及静态文本的画布内直接编辑；支持组件局部页面、弹窗和可嵌套画布。
- **独立 Viewer**：消费文档与物料目录进行展示，不包含设计器编辑逻辑；宿主可单独使用
  `base-screen-viewer` 构建预览页或发布页。
- **官方物料与分类浏览**：核心库提供文本、矩形、椭圆、图片、容器、图表和表格物料（ECharts 等重型
  图表能力由 `plugins/` 外围插件承载）；
  物料库支持搜索、收藏、最近使用、宿主多级分组、条目封面和窄面板分类浮层。
- **数据与视觉联动**：支持静态数据、宿主资源与变量；声明数据绑定能力的物料可使用数据集参数、字段映射
  和预览。条件样式与 Blueprint 运行时用于表达组件状态变化、事件联动与组件关联，实际数据处理由宿主完成。
- **Canvas / Blueprint 工作台**：画布与蓝图共用文档、事务和历史；蓝图以一等组件关系表达交互、数据、业务出口与语义关联；Base Screen 提供工作台外壳、
  语义面板和图投影，中央图形渲染、布局算法及画布手势由宿主接入。
- **物料与宿主扩展**：通过 Manifest 声明属性、样式、事件和编辑控件，支持 React/Vue 物料桥接、
  插件能力授权、主题 Token、公开命名 slot，以及宿主资源插入、拖放和替换。

平级页面/弹窗、目标级 Blueprint、几何配置与旧文档兼容规则见[集成指南](./docs/adoption-guide.md#平级页面弹窗与目标级-blueprint)。

## 快速体验

本仓库开发环境要求 Node.js `22`（精确 patch 以 CI 矩阵为准）、pnpm `11.18.0`。

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm dev:browser-harness  # 浏览器验证矩阵（tooling/verification/browser-harness）
```

打开终端输出的本地地址：根地址 `/` 是公开落地页，`/?designer`（或 `/designer.html?designer`）
是 1920 × 1080 的循环嵌套示例，`/?designer&gallery` 是范式组件展墙，`/?designer&verify`
是 Playwright 验收用的全屏设计器，`/cases.html` 是专项案例导航页。示例自带演示文档与模拟宿主能力。

本地生成与 GitHub Pages 相同的静态演示站：

```bash
pnpm build:demo   # 输出到 dist-pages/，基路径 /base-screen/
```

## 界面实拍

| 设计器 | 范式组件展墙 |
| --- | --- |
| ![设计器](./docs/screenshots/designer.jpg) | ![范式展墙](./docs/screenshots/showcase.jpg) |

| 智能体逐帧预览 | 在线演示站 |
| --- | --- |
| ![逐帧预览](./docs/screenshots/agent-stream.jpg) | [打开落地页](https://translateServers.github.io/base-screen/) |

截图均来自本仓库的真实页面（`docs/screenshots/`），由 `browser-harness` 单页构建并用于本站与 README。

## 在你的应用中使用

底层 API 接入通常分为四步：注册元素与物料 → 组装物料目录 → 解析文档 → 配置并装载。下面的最小 Viewer 工程展示完整控制面；如需减少每个页面重复的装配代码，可使用后面的[组合层](#组合层快速接入)。

```html
<body>
  <base-screen-viewer></base-screen-viewer>
</body>
```

```ts
import { parseScreenDocument } from 'base-screen/contracts';
import {
  defineBaseScreenRectangleMaterial,
  defineBaseScreenTextMaterial,
} from 'base-screen/material';
import { createBaseScreenMaterialCatalog } from 'base-screen/plugin-core';
import { defineBaseScreenViewer } from 'base-screen/viewer';

// 1. 注册 <base-screen-viewer> 与官方物料
const viewerDefinition = defineBaseScreenViewer();
const text = defineBaseScreenTextMaterial();
const rectangle = defineBaseScreenRectangleMaterial();
if (!viewerDefinition.ok || !text.ok || !rectangle.ok) {
  throw new Error('Base Screen Custom Element registration failed.');
}

// 2. 组装当前实例可用的物料目录
const catalog = createBaseScreenMaterialCatalog([text.value, rectangle.value]);

// 3. 解析文档；入参为 Screen Document JSON，解析是 fail-closed 的，请处理返回的诊断
const parsed = parseScreenDocument(screenDocumentJson);
if (!parsed.ok) {
  throw new Error(parsed.diagnostics[0]?.message ?? '文档解析失败');
}

// 4. 配置成功后再装载文档
const viewer = document.querySelector('base-screen-viewer')!;
const configured = viewer.configure({ catalog, instanceId: 'my-viewer', mode: 'viewer' });
if (!configured.ok) {
  throw new Error(configured.diagnostics[0]?.message ?? 'Viewer 配置失败');
}
viewer.document = parsed.value;
```

### 组合层快速接入

`base-screen` 提供可选的 `createBaseScreenRuntime()`：一次完成 Designer/Viewer 与官方物料注册、插件激活及授权检查、catalog 合并，以及元素挂载和销毁编排。它只组合现有公共 API，`defineBaseScreen*()`、`configure()`、端口、slot 和元素命令 API 均保持不变。

```ts
import { createBaseScreenRuntime } from 'base-screen';

const runtimeResult = await createBaseScreenRuntime({
  instanceId: 'my-app',
  // 可选：宿主插件、授权与自有物料；省略时仅注册官方物料。
  plugins: [],
  grantedCapabilities: {},
});
if (!runtimeResult.ok) {
  throw new Error(runtimeResult.diagnostics[0]?.message ?? 'Base Screen 初始化失败');
}
const runtime = runtimeResult.value;

const mounted = await runtime.mountDesigner(stage, {
  projectId: 'screen-1',
  projectAdapter,
  resourcePort,
  datasetPort,
  backButton: true,
});
if (!mounted.ok) {
  throw new Error(mounted.diagnostics[0]?.message ?? '设计器挂载失败');
}

const designer = mounted.value;
// 事件与宿主资源清理可登记到句柄，dispose 时逆序释放。
designer.on('base-screen-project-conflict', onProjectConflict);
designer.onDispose(() => assetLibrary.dispose());

// 高级能力仍走完整底层元素 API。
designer.element.refreshCatalog(nextCatalog);

// 页面卸载时只需释放句柄；应用退出时释放共享 runtime。
await designer.dispose();
await runtime.dispose();
```

`mountViewer()` 同样自动注入 catalog 与插件贡献，宿主只需提交已解析或迁移后的 `document`；`projectId` 与 `document` 两种 Designer 模式不能混用。Designer 挂载会按目录中存在的官方物料补齐文本、矩形、椭圆、图片工具与成组角色，宿主可用 `toolMaterialTypes`、`groupMaterialType` 覆盖；空的工具映射可关闭工具。一个 runtime 对应一个 Designer 编辑会话，重复挂载第二个 Designer 会返回诊断；并行编辑应使用独立 runtime，多个 Viewer 可共享。

外部智能体也可以向 Viewer 流式提供内容。宿主先把每个结构化增量累积并编译成完整、有效的 Screen Document，再调用 `handle.element.updateDocumentFrame(frame)`。每个帧独立校验，文档校验失败时保留上一帧；目录不支持或属性不兼容的组件沿用 Viewer 的 `skip` 策略并报告诊断，其他组件仍可显示。物料类型未变的组件、兼容的数据请求与仍存在的运行状态尽量原位复用。传输与智能体协议仍由宿主负责，Viewer 不接受未闭合的 JSON 片段。

`runtime.setCatalog(nextCatalog)` 默认热刷新仍使用运行时默认目录的 SDK 挂载，保留编辑文档、选区和历史；独立指定目录的挂载不受影响。任一刷新失败时保留运行时默认值，并回滚此前成功刷新的实例，回滚失败也会返回诊断。显式传入 `{ target: 'future-mounts' }` 则只改变后续挂载。宿主手动绑定的元素仍通过 `element.refreshCatalog()` 更新。端口和其他初始化配置需要在显式重挂载时生效。`runtime.dispose()` 会卸载全部挂载句柄并释放插件管理器，且可重复调用。

蓝图能力可以通过 `createBaseScreenRuntime({ blueprintCapabilities: [...] })` 一次显式声明并授权；省略时不开放任何能力。已有 manager 的宿主使用 `createBaseScreenBlueprintCapabilityPlugin({ id, capabilities })`（根入口或 `sdk/plugins`），把返回的 `plugin` 与 `grantedCapabilities` 放入 manager 配置；贡献、授权列表及空生命周期由组合层统一生成。能力词汇仍以 contracts 的 `SCREEN_BLUEPRINT_CAPABILITY_IDS` 为准。

如果宿主已经拥有自己的 `HostRuntime`（manager、catalog、在线物料与插件贡献），用 `adoptBaseScreenRuntime(host)` 把它适配成 `BaseScreenRuntime`，不要再调用 `createBaseScreenRuntime()`：

```ts
import { adoptBaseScreenRuntime } from 'base-screen';

const host = await loadHostRuntime();
const runtime = adoptBaseScreenRuntime(host);
```

适配器复用同一份 manager/catalog，只补挂载句柄、catalog 替换和销毁编排。它用于已有外部 runtime 的宿主；三端完整示例直接使用标准 `createBaseScreenRuntime()`，不再自建 manager 后再适配。`materials` 可直接接收 React/Vue 桥产出的 catalog 条目并保留表格数据适配器，宿主无需手写注册和构造器静态属性。`base-screen/contracts`、`base-screen/material`、`base-screen/plugin-core`、`base-screen/plugin-manager` 与 `base-screen/plugin-sdk` 是消费者应使用的公开子路径。不要把仓库内部的 `@base-screen/*` 工作区包名当作独立发布依赖。

### 轻量 Viewer 组合层

只读页面可从 `base-screen/viewer` 导入 `createBaseScreenViewerRuntime()`，复用挂载、目录热刷新与销毁编排：

```ts
import { parseScreenDocument } from 'base-screen/contracts';
import { defineBaseScreenTextMaterial } from 'base-screen/material';
import { createBaseScreenViewerRuntime } from 'base-screen/viewer';

const text = defineBaseScreenTextMaterial();
if (!text.ok) throw new Error(text.diagnostics[0]?.message);
const parsed = parseScreenDocument(screenDocumentJson);
if (!parsed.ok) throw new Error(parsed.diagnostics[0]?.message);

const result = await createBaseScreenViewerRuntime({
  instanceId: 'my-viewer',
  materials: [text.value],
});
if (!result.ok) throw new Error(result.diagnostics[0]?.message);
const runtime = result.value;
const mounted = await runtime.mountViewer(container, { document: parsed.value });
if (!mounted.ok) throw new Error(mounted.diagnostics[0]?.message);

await mounted.value.dispose();
await runtime.dispose();
```

参数默认 `{}`，默认目录为空；没有 `officialMaterials` 选项，也不会静态导入全部官方物料。`materials` 显式接收注册成功的 catalog 条目（如 `text.value`），也可接收 `createMaterialDefinition()` 创建的定义。返回的 `BaseScreenViewerRuntime` 提供 `mountViewer()`、`setCatalog()`、`manager` 与 `dispose()`，可共享给多个 Viewer，不提供 Designer 挂载。React/Vue 的 `BaseScreenViewer` 接受该只读接口，也兼容完整 `createBaseScreenRuntime()` 返回的 runtime；完整入口默认注册 Designer 与官方物料。

轻量入口隔离浏览器 bundle 中的 Designer 代码；SDK 同包的依赖仍会安装，包括 `engine`，不代表减少 npm 安装依赖。

### React / Vue 薄封装

`@base-screen/react` 与 `@base-screen/vue` 各提供 `BaseScreenDesigner` / `BaseScreenViewer`。它们把 SDK 挂载控制器接到框架生命周期：组件卸载时释放当前句柄，不释放共享 `runtime`。`runtime`、`remountKey`、框架 `key`、文档/项目身份或预创建的 `element` 改变时重挂载；Viewer 的 `documentRevision` 也属于身份。仅 `catalog` 新引用走 `refreshCatalog()` 热更新，失败保留当前实例并通过 `onDiagnostics` 报告，可重新提交配置重试。其他 `mountOptions` 只更新后续挂载的初始化快照；需要立即重新配置时改变 `remountKey`。热更新在框架提交后的生命周期中执行。`runtime` 或 `mountOptions` 传 `null` 表示尚未就绪：组件不挂载、诊断保持为空，两者都就绪后自动挂载，任一退回 `null` 则释放句柄（不释放共享 `runtime`）。

```tsx
import { BaseScreenDesigner } from '@base-screen/react';

<BaseScreenDesigner
  runtime={runtime}
  remountKey={screenId}
  mountOptions={{
    projectId: screenId,
    projectAdapter,
    children: [blueprintCanvas],
    backButton: true,
  }}
  onMounted={(handle) => {
    handle.on('base-screen-project-conflict', onConflict);
    return () => assetLibrary.dispose();
  }}
  onDiagnostics={setDiagnostics}
/>;
```

```vue
<BaseScreenDesigner
  :runtime="runtime"
  :remount-key="screenId"
  :mount-options="mountOptions"
  :on-mounted="onMounted"
  :on-diagnostics="onDiagnostics"
>
  <template #fallback="{ diagnostics }">
    <!-- 宿主自定义失败态；省略时组件渲染诊断消息。 -->
  </template>
</BaseScreenDesigner>
```

`mountOptions.children` 接收真实 DOM `Node`，会在自定义元素连接前进入 light DOM，不是 React/Vue 虚拟子节点；需要框架渲染的 light DOM 时，在 `onMounted` 里用 `handle.element` 挂载子应用，并用 `handle.onDispose()` 登记清理。`onDiagnostics` 与 React 的 `renderFallback` / Vue 的 `#fallback` 用于投影挂载失败诊断；组件不会调用 `runtime.dispose()`。

端口必须在**这一次**挂载的 `mountOptions` 里一次提交（挂载后再赋会被引擎拒绝），而宿主的装配通常是异步的：插件 manager 激活、告警首快照、项目适配器与业务端口都可能晚到。这类「还没就绪」用 `null` 表达，不要用条件渲染把组件藏起来——`runtime={null}` / `:runtime="null"` 时组件不挂载、诊断保持为空、`renderFallback` / `#fallback` 可投影等待态；两者都就绪时自动挂载。宿主因此只写一份装配结果，不再各自发明「早返回 + 占位节点」或 `v-if` 的写法。

Designer 的 `onProjectState(state)` 在成功挂载后立即投影权威快照，并通知后续保存、dirty、冲突及重载状态；命令式入口可用 `element.getProjectState()` 与 `BASE_SCREEN_PROJECT_STATE_CHANGE_EVENT`。快照只含阶段、dirty 及项目身份/名称/revision，不含完整文档，无需宿主二次读取项目或维护平行状态机。`onDiagnostics(diagnostics, context)` 和 fallback 另外提供失败阶段、实例是否仍可用及恢复方式，目录刷新失败与初始化失败可分别处理；原单参数回调仍有效。

`pnpm verify:tarball` 的 React/Vue 外部消费者会在真实浏览器里同时挂载并卸载这两个组件，断言自定义元素存在、卸载后移除、挂载诊断为空，且组件卸载不会释放共享 runtime。React/Vue 编辑页使用 `BaseScreenDesigner`，Vanilla 使用同一 SDK 的 Designer 挂载控制器；三端共享各自应用内的标准 runtime。

自定义物料使用独立 React root / Vue app；宿主通过 React `createReactMaterialDefinition({ wrapRoot(node, model) { ... } })` 重新包裹 Provider，或 Vue `createVueMaterialDefinition({ configureApp(app) { ... } })` 在 mount 前调用 `app.use()` / `app.provide()`。React 包装随模型更新重新计算；Vue 每次真正创建新 app 时执行配置。Vue 组件公开声明保留 `runtime`、`mountOptions`、回调句柄与 `fallback` 插槽的类型。

可选 `base-screen/host-kit` 的 `createHostProjectAdapter()` / `createHostDatasetPort()` 接受宿主现有业务请求函数和响应映射，统一处理迁移、canonical 解析、取消、冲突与数据集错误归一化。校验后的结果观察回调用于宿主业务快照，不改变端口返回值。`createHttpProjectAdapter()` / `createRestDatasetPort()` 复用同一核心并保留示例 REST 默认协议，支持按操作映射路径、方法、JSON body 和响应。自定义项目映射保留 opaque revision，数据集保留合法标量参数与分页 cursor。

按接入方式区分三种集成模式：

| 模式 | 公共元素 | 文档与保存方式 |
| --- | --- | --- |
| 只读展示 | `base-screen-viewer` | 宿主加载并校验文档后赋给 `document` |
| 宿主控制的编辑 | `base-screen-designer` | 宿主设置 `document`，监听 `base-screen-change` 保存草稿 |
| 项目会话编辑 | `base-screen-designer` | 配置 `projectAdapter`，通过 `load(projectId)`、`save()` 对接项目服务 |

直接文档模式与项目模式应分别使用；绑定项目适配器后，通过项目 API 加载，不再直接赋值 `document`。

**获取包**：核心能力以单包 `base-screen` 分发，内部实现按公开子路径引入；外围插件的发布状态需按具体包确认。以下是标准安装方式：
```bash
# 核心：一个包，按子路径引入（/viewer、/designer、/contracts、/engine、/host-kit…）
npm install base-screen

# 以框架组件方式使用时，另装对应桥接包与框架本身
npm install base-screen @base-screen/react react@^19.1.0 react-dom@^19.1.0
npm install base-screen @base-screen/vue vue@^3.5.0
```

宿主不再需要逐个安装 `@base-screen/*`：contracts、core、engine、renderer、material、plugin-* 与 host-kit 都已内联进 `base-screen` 的产物，`zod` 作为唯一运行时依赖随包解析。框架组件由 `@base-screen/react` / `@base-screen/vue` 提供，需与 `base-screen` 一起安装；`base-screen` 本身不含框架绑定，也不提供 `base-screen/react` 这类入口。

```ts
import { createBaseScreenViewerRuntime } from 'base-screen/viewer';
import { createHttpProjectAdapter } from 'base-screen/host-kit';
import { BaseScreenDesigner } from '@base-screen/react';
```

可直接运行的宿主工程见[示例总览](./examples/README.md)，三个前端已经全部按这种方式引入。接入真实业务时替换示例中的宿主适配器和端口实现，并只使用包的公开导出。

### 离线验证与预发布接入（原始 tarball）

tarball 用于离线验证或发布前试用，使用 `pnpm pack` 生成的**原始 tgz**，不解包改写依赖再重打包。单包分发之后只需要一个文件，也不再需要 `overrides`：内部实现已经内联，运行时依赖只有 `zod`，由包管理器正常解析。

```json
{
  "dependencies": {
    "base-screen": "file:vendor/base-screen/base-screen-<version>.tgz"
  }
}
```

`pnpm install` 后按[在你的应用中使用](#在你的应用中使用)装配；升级时替换该 tarball 并重装即可。框架桥接包需按需安装；私有工作区扩展不是可直接安装的 npm 包。

**环境门槛**：

- 仅 ESM，浏览器运行；集成边界是 Web Components，需要真实 DOM，**不支持 CJS `require` 与 SSR**。
- `base-screen` 对 React/Vue 的 peer 均为可选；只安装核心包时不强制安装框架。若安装 `@base-screen/react`，需提供 `react` / `react-dom` `^19.1.0`；若安装 `@base-screen/vue`，需提供 `vue` `^3.5.0`。当前不承诺 React 18 兼容。
- 宿主面板设计令牌统一引入 `import 'base-screen/host-tokens.css'`（唯一公共样式面）。
- `plugins/plugin-materials` 是当前仓库的私有工作区包，尚不是可安装的公开 npm 包。若在本仓库内构建该扩展，`echarts`（`^6.1.0`）作为 peer 依赖，由宿主自行安装并与插件
  共用同一份实例；宿主应显式安装 `echarts`，并使用 `^6.1.0` 范围内的版本。宿主未安装时 pnpm/npm 默认会
  自动安装一份；宿主安装了范围外版本时包管理器只警告或静默放行，因此不能依赖包管理器保证版本一致。

**只读展示的最小路径**：从 `base-screen/viewer` 使用 `defineBaseScreenViewer()` 或上述轻量组合层，显式选择所需物料；该入口不引入 Designer 实现。按需使用子入口和插件控制浏览器 bundle，安装依赖与 bundle 隔离是两个层面。

## 核心模型

**文档**保存画布、组件、变量和蓝图关系等可序列化状态；**物料**是可放入画布的可视组件，Manifest 描述
它的能力，catalog 汇集当前实例可用的物料。**宿主**是嵌入 Base Screen 的应用，通过公开属性、方法、
端口和事件连接业务服务。

```mermaid
flowchart LR
  Host["宿主应用"] <-->|"公开 API、端口与事件"| Designer["Designer · 可视化编辑"]
  Host <-->|"配置、资源与事件"| Viewer["Viewer · 只读展示"]
  Designer -->|"命令与事务"| Document["Screen Document · 统一文档"]
  Document -->|"加载与渲染"| Viewer
  Catalog["物料目录 · 官方与自定义物料"] --> Designer
  Catalog --> Viewer
```

宿主不需要更换 React、Vue 或其他应用框架。跨框架物料通过桥接包接入，Viewer 与 Designer 的公共集成面
仍是 Custom Element；宿主扩展使用公开 API，不依赖设计器内部 Shadow DOM 或 Store。

## 与宿主的职责划分

| 领域 | Base Screen 负责 | 宿主负责 |
| --- | --- | --- |
| 文档与项目 | 严格契约、编辑事务、历史和当前项目会话 | 项目目录、存储、业务元数据及服务端并发控制 |
| 数据与变量 | 资源意图、结果校验与投影、请求取消、超时和迟到结果保护 | 查询、聚合、缓存、ETL、凭证与数据权限 |
| 物料与资产 | 物料 ABI、目录消费、卡片展示与资源插入协议 | 物料模块加载与信任、资产上传、存储和转码 |
| 预览与发布 | 本地预览、保存与发布请求、宿主预览接管入口 | 路由、鉴权、部署、公开 URL、截图、视频及批量导出 |
| 作者扩展 | 内建编辑控件、Blueprint 语义编辑、公开方法与 slot 协议 | 中央图形画布、代码编辑器和复杂领域配置编辑器 |

文档只保存可移植的数据，不承载访问凭证、数据库连接或宿主服务对象。需要后台队列、持久缓存、跨实例共享
或长期运行的任务，应通过宿主能力完成（轻量设计器基座不承载这类处理）。

## 示例

全栈示例是「一个共享后端 + 三个对等前端」：三个前端经 `base-screen` 及 React/Vue 桥接包的公开入口接入，
经 HTTP 联调同一个后端，演示宿主侧要做的全部事情（文档 CRUD、设计器与查看器嵌入、
项目适配器与数据通道、宿主自有物料）。总览与对等矩阵见 [示例总览](./examples/README.md)。

```bash
pnpm dev:shared-backend     # 终端 1：共享后端 http://127.0.0.1:3000
pnpm dev:react-host         # 终端 2：任选一个前端（vanilla 5173 / react 5174 / vue 5175）
```

基座自身的特性矩阵与人眼验收入口仍是 `pnpm dev:browser-harness`。

| 示例 | 主要用途 | 运行或验证入口 |
| --- | --- | --- |
| [shared-backend](./examples/shared-backend) | 三端共用的全栈后端：NestJS + Prisma/SQLite，文档 CRUD、revision 乐观锁、演示指标接口 | `pnpm dev:shared-backend`；`pnpm --filter @base-screen-example/shared-backend test` |
| [vanilla-host](./examples/vanilla-host) | 原生 TypeScript 宿主前端：hash 路由、DOM 助手、模块 store | `pnpm dev:vanilla-host`；`pnpm verify:examples` |
| [react-host](./examples/react-host) | React 宿主前端：react-router、hooks、React 物料桥（样式自包含） | `pnpm dev:react-host`；`pnpm verify:examples` |
| [vue-host](./examples/vue-host) | Vue 宿主前端：vue-router、SFC 物料桥；同时是 tarball 外部消费者载体 | `pnpm dev:vue-host`；`pnpm verify:tarball` |
| [browser-harness](./tooling/verification/browser-harness) | 基座特性矩阵：Viewer、Designer、官方物料、项目适配器与插件管理器组合；导航页 `/` | `pnpm dev:browser-harness` |

## 包结构（维护者视角）

仓库使用 pnpm / Turbo 管理 `packages/` 下的 12 个包。除 `base-screen` 与独立发布的框架桥接包 `@base-screen/react` / `@base-screen/vue` 外，底层 `@base-screen/*` 均是私有工作区包。消费者只需安装 `base-screen`，从它的公开子路径导入；无需也不能逐个安装私有内部包。

| 包 | 职责 |
| --- | --- |
| `contracts` | Screen Document、宿主契约、严格解析、诊断、序列化与 JSON Schema |
| `core` | 文档命令、事务、历史与 Blueprint 运行时 |
| `renderer` | 物料模型与 DOM 渲染，保持纯展示职责 |
| `engine` | Designer 会话、画布交互、检查器和工作台编排 |
| `material` | 官方物料实现、Manifest 和注册辅助 |
| `plugin-core` | 物料与插件契约、Manifest 校验和 catalog |
| `plugin-manager` | 插件预检、加载管理、生命周期和能力授权 |
| `plugin-sdk` | 面向插件与物料作者的定义、注册和物料包辅助 |
| `host-kit` | 宿主接入辅助：项目适配器与数据集端口的 REST 实现（可选） |
| `react` / `vue` | 将对应框架的组件桥接为物料（也作为薄封装单独发布） |
| `sdk` | Viewer、Designer、物料与插件的产品级组合入口（内联进 `base-screen`） |

跨包调用只使用声明的公共导出。物料契约由 `plugin-core` 拥有，`renderer` 不依赖具体官方物料，
`sdk` 负责组合而不实现各包的领域逻辑。发布物里的类型声明按目录内置到 `base-screen/dist/_internal/`，
入口之间共享同一类型 identity。仓库分层与依赖规则见 [AGENTS.md](./AGENTS.md)。

## 延伸阅读

| 想了解的内容 | 入口 |
| --- | --- |
| 环境搭建、分层边界与检查门禁 | [AGENTS.md](./AGENTS.md) |
| 领域词汇与唯一实现落点 | [CONTEXT.md](./CONTEXT.md) |
| 可直接运行的宿主工程 | [示例总览](./examples/README.md) |
| 基座特性矩阵与专项案例 | [browser-harness 导航页](tooling/verification/browser-harness/cases.html) |

## 参与贡献

欢迎 issue 与 PR。环境搭建、验证命令、代码组织约定与提交流程见 [CONTRIBUTING.md](./CONTRIBUTING.md)；
提交信息遵循 Conventional Commits。

## 可选：在 Codex 中使用

仓库维护三类可选 Skill：宿主集成、Screen Document 创作、L2/L3 在线物料起草。源码位于 `skills/`，
Codex 项目发现副本位于 `.agents/skills/`。修改 Skill 源后运行 `pnpm sync:codex-skills`；
`pnpm check:codex-skills` 校验两处内容一致。宿主集成 Skill 指导运行时接入，屏幕创作 Skill 指导
按宿主当前目录生成文档候选，在线物料 Skill 指导模板与隔离代码起草。

从仓库内开发时，Codex 会发现 `.agents/skills/` 下的项目 Skill。消费者项目需要项目级 Skills 时，把相应
Skill 文件夹复制到消费者的 `.agents/skills/`。也可以在 Codex 中调用预装的 `skill-installer`，仓库选
`translateServers/base-screen`，路径选 `skills/base-screen-host-integration`、
`skills/base-screen-screen-authoring` 或 `skills/base-screen-online-component-authoring`。该安装器写入
Codex 用户级 Skills；项目级副本仍放在消费者仓库的 `.agents/skills/`。

Screen MCP 是可选的本地快照工具。它校验、分析并返回屏幕文档候选，也能通过 `audit_material_spec`
对 L2/L3 在线物料规格执行 Base Screen SDK 同源的静态体检。在线目录、宿主模板、L3 沙箱试运行、
草稿保存、审核和发布仍由宿主 MCP 与宿主流程提供。见 [`@base-screen/mcp-server` 配置说明](./tooling/screen-mcp-server/README.md)。

## 许可证

本项目采用 [MIT License](./LICENSE)。
