---
name: base-screen-host-integration
description: 指导智能体在 React、Vue 或原生 Web 项目中接入 npm 依赖 base-screen，并选择可选的 Screen Document MCP 工具。当用户要集成、排查或通过智能体操作屏幕文档时使用；不用于 Base Screen 仓库内部开发。
---

# Base Screen 宿主接入

把 `base-screen` 接入用户当前项目。用户的项目是宿主，负责页面、路由、账号、存储、业务数据与发布；Base Screen 负责文档契约、可视化编辑、渲染、物料 ABI 与插件生命周期。

## 先确认消费者环境

在写代码前检查用户项目，不要假设仓库源码结构存在。

1. 读取宿主项目的 `package.json` 与锁文件，确认框架、包管理器、TypeScript 配置和已安装的 `base-screen` 版本。
2. 检查 `node_modules/base-screen/package.json` 的 `exports`，以当前安装版本为准。不要导入 `@base-screen/contracts`、`@base-screen/sdk` 等内部包；公开能力都从 `base-screen` 或其子路径引入。
3. 确认目标运行在浏览器。Base Screen 仅支持 ESM 与真实 DOM，不支持 CJS `require` 和 SSR；服务端只能存储或转发文档 JSON。
4. 读取当前安装包内的类型声明与 README。公开类型位于 `base-screen/dist/*.d.ts`，内部实现路径 `base-screen/dist/_internal/*` 不是宿主 API。
5. 明确用户需要只读展示、宿主控制编辑，还是项目会话编辑。三者不要混用。

## 选择接入模式

| 需求 | 推荐入口 | 文档来源 | 保存责任 |
| --- | --- | --- | --- |
| 只读大屏、看板、预览页、发布页 | `base-screen/viewer` | 宿主加载并解析后传给 `mountViewer` | 宿主自行存储 |
| 快速嵌入完整编辑与查看能力 | `base-screen` | `projectAdapter` 或直接文档 | 显式保存 |
| 已有宿主 runtime、manager 与 catalog | `adoptBaseScreenRuntime` | 沿用已有 runtime | 沿用宿主实现 |
| React 组件封装 | `@base-screen/react` | `runtime` + `mountOptions` | 宿主实现 |
| Vue 组件封装 | `@base-screen/vue` | `runtime` + `mountOptions` | 宿主实现 |

只读页面优先 `createBaseScreenViewerRuntime()`，避免把 Designer 打进浏览器 bundle。需要 Designer 时使用 `createBaseScreenRuntime()`。一个完整 runtime 同时只支持一个 Designer 会话；多个 Viewer 可以共享。

## 安装

核心只需要一个包：

```bash
npm install base-screen
```

按宿主包管理器安装对应版本。React 19 宿主使用薄封装时：

```bash
npm install base-screen @base-screen/react react@^19.1.0 react-dom@^19.1.0
```

Vue 3 宿主使用薄封装时：

```bash
npm install base-screen @base-screen/vue vue@^3.5.0
```

不要在同一工程混用 React 与 Vue 桥接包。`base-screen` 本身不提供 `base-screen/react` 或 `base-screen/vue` 入口。需要宿主样式令牌时引入唯一公共样式面：

```ts
import 'base-screen/host-tokens.css';
```

## 不可违反的接入约束

- Screen Document 是唯一真源。编辑结果通过公开命令、事务或项目适配器提交；不要直接改 Designer 的 Shadow DOM、Store 或内部对象。
- 文档、props、style、dataState 都是 JSON-safe 值。不要写入函数、DOM、凭证、数据库连接或宿主服务实例。
- 解析与迁移失败必须关闭。检查每个 Result 的 `ok`，失败时展示 `diagnostics`，不要继续使用 `value`。
- 物料不拥有宿主元素几何。不要在自定义物料里写外层 `width`、`height`、`opacity` 或 `transform`；这些由渲染器负责。
- 端口在初始化时一次提交。Designer/Viewer 初始化后不要给实例重新赋值端口；需要变更时释放句柄并重新挂载。
- 宿主装配未完成时，React/Vue 传 `runtime={null}` 或 `mountOptions={null}`；两者就绪后组件自动挂载。不要用第二套占位节点模拟 Base Screen 生命周期。
- 页面卸载释放挂载句柄，应用退出释放共享 runtime。不要每次页面切换都 `runtime.dispose()`。
- 蓝图能力、插件能力与数据资源类型必须显式声明并授权。省略授权表示不开放，不要依赖隐式默认值。
- 文档只保存资源身份与参数，不保存解析后的 URL、token 或样例凭证。

## 标准接入流程

### 1. 创建 runtime

完整入口：

```ts
import { createBaseScreenRuntime } from 'base-screen';

const result = await createBaseScreenRuntime({
  instanceId: 'my-host',
  plugins: [],
  grantedCapabilities: {},
});

if (!result.ok) {
  throw new Error(result.diagnostics[0]?.message ?? 'Base Screen 初始化失败');
}

const runtime = result.value;
```

只读入口：

```ts
import { createBaseScreenViewerRuntime } from 'base-screen/viewer';

const result = await createBaseScreenViewerRuntime({
  instanceId: 'my-viewer',
  materials: [],
});

if (!result.ok) {
  throw new Error(result.diagnostics[0]?.message ?? 'Viewer 初始化失败');
}

const runtime = result.value;
```

只读 runtime 默认目录为空。显式传入注册成功的物料目录条目；需要哪些物料就注册哪些，避免无谓扩大 bundle。

### 2. 解析文档

```ts
import { parseScreenDocument } from 'base-screen/contracts';

const parsed = parseScreenDocument(documentJson);
if (!parsed.ok) {
  throw new Error(parsed.diagnostics[0]?.message ?? '文档解析失败');
}

const document = parsed.value;
```

旧文档先走 `migrateScreenDocument()`，再严格解析。迁移结果与解析结果都必须检查；不要手动补字段或剥离未知键来“修复”文档。

### 3. 挂载 Viewer

```ts
const mounted = await runtime.mountViewer(container, {
  document,
  instanceId: 'screen-preview',
});

if (!mounted.ok) {
  throw new Error(mounted.diagnostics[0]?.message ?? 'Viewer 挂载失败');
}

const handle = mounted.value;
```

查看器需要等比缩放时，由宿主保持文档 canonical 尺寸，仅用 `transform: scale()` 适配视口；工具栏、状态浮层与容器不要随画布一起缩放。

### 4. 挂载 Designer

项目会话模式：

```ts
import { createHttpProjectAdapter } from 'base-screen/host-kit';

const projectAdapter = createHttpProjectAdapter({
  baseUrl: 'https://api.example.com',
});

const mounted = await runtime.mountDesigner(stage, {
  projectId: 'screen-1',
  projectAdapter,
  backButton: true,
});
```

直接文档模式：

```ts
const mounted = await runtime.mountDesigner(stage, {
  document,
  backButton: true,
});
```

绑定 `projectAdapter` 后，通过项目 API 加载、保存和发布，不要同时直接赋值 `document`。保存由用户显式触发；不要在路由离开或空闲时自动落盘，除非宿主产品明确要求并实现完整冲突处理。

### 5. 释放

```ts
await handle.dispose();
await runtime.dispose();
```

句柄释放会卸载当前元素并清理该次挂载监听；runtime 释放会销毁其管理的全部挂载与插件管理器。两者都是幂等操作。

## React 与 Vue 宿主

React：

```tsx
import { BaseScreenDesigner } from '@base-screen/react';

<BaseScreenDesigner
  runtime={runtime}
  remountKey={screenId}
  mountOptions={{
    projectId: screenId,
    projectAdapter,
    backButton: true,
  }}
  onMounted={(handle) => {
    handle.on('base-screen-project-conflict', onProjectConflict);
    return () => assetLibrary.dispose();
  }}
  onDiagnostics={setDiagnostics}
/>;
```

Vue：

```vue
<script setup lang="ts">
import { BaseScreenDesigner } from '@base-screen/vue';
</script>

<template>
  <BaseScreenDesigner
    :runtime="runtime"
    :remount-key="screenId"
    :mount-options="mountOptions"
    :on-mounted="onMounted"
    :on-diagnostics="setDiagnostics"
  />
</template>
```

`mountOptions.children` 接收真实 DOM `Node`，不是框架虚拟节点。需要框架渲染 light DOM 时，在 `onMounted` 中通过 `handle.element` 挂载子应用，并用 `handle.onDispose()` 登记清理。

## 宿主数据与项目服务

优先复用 `base-screen/host-kit`，不要让每个页面各写一套协议样板。

- `createHttpProjectAdapter()` 对接示例 REST 项目协议。
- `createHostProjectAdapter()` 复用宿主已有业务函数，并统一迁移、信封校验、取消与冲突映射。
- `createRestDatasetPort()` 对接示例数据集 REST 协议。
- `createHostDatasetPort()` 复用宿主已有数据函数，统一目录、描述、查询、分组与错误归一。
- `createSseSubscribe()` 与 `createSubscriptionHub()` 用于宿主资源推送；Transport、鉴权、重连策略和业务降级仍由宿主决定。

数据集端口必须遵守：`list` 结果剥掉 `groups`；`query` 的 `AbortSignal` 位于第二参；请求不下发 `componentId`；错误码按宿主契约映射。目录使用游标分页，每页 50 条，不要一次返回全部数据。

数据源实例是请求、缓存和订阅的身份。多个组件引用同一文档级实例时应共享查询；不要在组件内自行 fetch 同一份数据。

## 通过 MCP 操作 Screen Document

当任务需要智能体读取、校验、分析或生成 Screen Document 候选时，可在消费者项目安装 `@base-screen/mcp-server`。用 Screen Document 创作 Skill 规定文档工作流，用 MCP 包 README 查工具清单与详细行为。服务器只处理文档级操作，宿主仍负责业务目录、数据样本、权限与候选保存。

MCP 工具返回的候选不会自动写入宿主项目。通过宿主现有的项目适配器或保存流程审查并持久化。运行时装配、认证、业务数据查询和应用 UI 接线仍按本 Skill 的宿主集成流程处理。

## 物料与插件

- 官方物料从 `base-screen/material` 引入并显式注册。
- 原生自定义元素使用 `base-screen/plugin-core` 的 Manifest 与 catalog 契约，或使用 `base-screen/plugin-sdk` 的定义与注册辅助。
- React/Vue 自定义物料使用对应桥接包提供的定义构造器；Provider、样式与第三方组件库留在宿主桥接层。
- 插件通过 `createBaseScreenRuntime({ plugins, grantedCapabilities })` 接入。命令、面板、数据资源类型、Blueprint 动作和数据处理器都必须先在 Manifest 中声明，再由宿主授予所需能力。
- 需要 Blueprint 能力时使用 `blueprintCapabilities` 显式授权；能力词汇以 `base-screen/contracts` 的 `SCREEN_BLUEPRINT_CAPABILITY_IDS` 为准。
- 宿主已有 manager、catalog 和在线物料时使用 `adoptBaseScreenRuntime(host)`，不要重复创建 manager 或重复注册元素。

## 目录热刷新

- 默认 runtime 目录更新：`runtime.setCatalog(nextCatalog)`，保留已挂载实例的文档、选区和历史。
- 只影响后续挂载：`runtime.setCatalog(nextCatalog, { target: 'future-mounts' })`。
- 手动绑定的元素：`element.refreshCatalog(nextCatalog)`。
- React/Vue 仅 `catalog` 新引用触发热刷新；其他 `mountOptions` 变更需要修改 `remountKey` 重新挂载。

目录刷新是全有或全无。失败时保留当前目录与实例，按 `onDiagnostics` 提供的恢复方式重试，不要吞掉错误后继续渲染不完整目录。

## 验证清单

接入完成后至少验证：

1. 包版本与 `exports` 匹配，代码只使用公开子路径。
2. Viewer 能渲染解析后的文档，Designer 能加载、编辑、撤销和重做。
3. 保存成功会更新 revision；revision 冲突会进入冲突处理，不覆盖他人修改。
4. 页面卸载后元素、监听、定时器和子应用被释放；共享 runtime 仍可复用。
5. 数据源失败、取消、空结果和推送断线有可观察状态，不让整屏静默空白。
6. 自定义物料不写宿主几何，样式自包含，事件名在 Manifest 中声明。
7. 插件贡献未被授权时失败关闭，不产生隐式执行。
8. 只读页面没有把 Designer 代码打入生产 bundle。

更完整的代码配方见 [integration-recipes.md](references/integration-recipes.md)。遇到具体症状时按 [troubleshooting.md](references/troubleshooting.md) 排查。

## 交付边界

- 只修改宿主项目与必要的配置，不修改 Base Screen 仓库源码。
- 不发布、不提交、不推送，除非用户明确要求。
- 不伪造验证结果；运行与改动直接相关的类型检查、构建或最小浏览器场景。
- 不把内部路径、示例后端地址、演示数据或仓库开发脚本当成公开 API。
