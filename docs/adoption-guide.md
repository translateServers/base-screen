# 把 Base Screen 集成进你的 Web 应用

Base Screen 是一个可嵌入的可视化编辑与渲染基座：你可以只用 Viewer 展示一份 Screen Document，也可以在自己的应用中嵌入 Designer，并用自有物料扩展。它面向已有 Web 产品，不是开箱即用的数据平台、图表 SaaS 或后端项目管理系统。

**如果你只想先确认它能否解决问题：**从下方能力地图选路径，或直接运行 [三端宿主示例](../examples/README.md)。

## 先看它适不适合你的项目

| 你的目标 | Base Screen 提供什么 | 仍由你的应用提供什么 |
| --- | --- | --- |
| 在现有产品展示可视化页面 | Viewer、自定义元素、文档解析、物料渲染 | 页面路由、鉴权、文档来源、业务数据与发布地址 |
| 在现有产品里编辑可视化文档 | Designer、画布与检查器、编辑命令/事务/历史 | 项目列表、保存策略、权限、并发控制与业务流程 |
| 建立自己的可视化物料 | 物料 Manifest、注册/catalog、React/Vue 桥接和插件 SDK | 物料业务实现、数据服务、信任与发布策略 |
| 搭建完整的 BI/低代码 SaaS | 可复用的前端编辑和渲染核心 | SaaS 后端、账号/租户、数据连接、报表服务、发布运维等完整产品能力 |

Base Screen 的核心边界是**当前浏览器实例中的文档编辑、物料渲染和有限宿主端口**。项目持久化、查询/聚合、凭证、资产服务、用户权限、发布和长期任务都由宿主掌控；这让它能嵌入不同业务系统，也意味着接入时需要实现相应宿主能力。

## 能力地图

| 能力域 | 可直接使用的能力 | 集成时需要知道 |
| --- | --- | --- |
| **Screen Document** | JSON Schema、严格解析与诊断、序列化、迁移；命令/事务、撤销重做和编辑历史 | 文档是可移植状态，不要把数据库凭证或宿主服务对象塞进文档 |
| **Viewer** | 独立只读渲染入口，可按需提供物料目录 | Viewer 入口不引入 Designer 实现；只注册当前文档需要的物料 |
| **Designer** | 画布编辑、属性检查器、图层/选择、变换与当前编辑会话 | 一个完整 runtime 同时承载一个 Designer 编辑会话；并行编辑使用独立 runtime |
| **官方基础物料** | 文本、形状、图片、容器、表格、图表等官方定义与 Manifest | `createBaseScreenRuntime()` 默认注册官方物料；轻量 Viewer 组合层则由你显式传入所需物料 |
| **数据与变量** | 数据集/资源端口契约、结果校验、取消与迟到结果保护；支持声明绑定能力的物料 | SQL、API 查询、聚合、缓存、权限和凭证由宿主实现；通用 REST 辅助在 `base-screen/host-kit` |
| **条件样式与 Blueprint** | 文档模型、运行时、语义编辑/投影和能力授权接口 | 蓝图能力需显式授权；中央图形画布、布局算法与复杂手势由宿主接入 |
| **扩展** | Manifest、catalog、插件生命周期与能力授权；原生 Web Component、React、Vue 物料接入 | 插件贡献的能力必须由宿主按需授权；第三方代码加载与信任由宿主负责 |

### 内置、可选与宿主自建

- **核心包 `base-screen`**：Viewer、Designer、Screen Document、基础物料、插件/物料 API 和宿主接入辅助，以单个 npm 包发布并按子路径导入。
- **可选框架桥接**：`@base-screen/react` 和 `@base-screen/vue` 是独立的薄封装。若不需要框架组件，直接使用 Custom Element 或命令式 SDK，无需安装桥接包。
- **重型图表与业务物料**：按需选择兼容的扩展，或使用公开物料 API 自行实现。仓库中的 `plugins/plugin-materials` 当前是私有工作区包，**不能当作已发布的 npm 依赖安装**；不要把它与核心包内的基础物料混为一谈。
- **非目标**：Base Screen 不替你搭建项目目录后台、账号/租户系统、通用数据源管理、ETL/查询服务、素材存储或生产发布平台。仓库示例里的这些后端能力仅用于演示宿主接法。

## 按目标选择接入路径

### 只读展示

安装 `base-screen`，从 `base-screen/viewer` 使用轻量 Viewer 组合层。它不会把 Designer 实现带进 Viewer 的浏览器 bundle；运行时依赖仍由包管理器正常安装。

```bash
npm install base-screen
```

```ts
import { parseScreenDocument } from 'base-screen/contracts';
import { defineBaseScreenTextMaterial } from 'base-screen/material';
import { createBaseScreenViewerRuntime } from 'base-screen/viewer';

const parsed = parseScreenDocument(await loadDocumentJson());
if (!parsed.ok) throw new Error(parsed.diagnostics[0]?.message ?? '文档无效');

const text = defineBaseScreenTextMaterial();
if (!text.ok) throw new Error(text.diagnostics[0]?.message ?? '文本物料初始化失败');

const result = await createBaseScreenViewerRuntime({
  instanceId: 'my-viewer',
  materials: [text.value],
});
if (!result.ok) throw new Error(result.diagnostics[0]?.message ?? 'Viewer 初始化失败');

const mounted = await result.value.mountViewer(container, { document: parsed.value });
if (!mounted.ok) throw new Error(mounted.diagnostics[0]?.message ?? 'Viewer 挂载失败');

// 路由离开或组件销毁时释放本次挂载；应用关闭时释放共享 runtime。
await mounted.value.dispose();
await result.value.dispose();
```

示例假设 `container` 是页面上已存在的 HTMLElement，`loadDocumentJson()` 由宿主实现并返回 Screen Document JSON。以上只注册了文本物料；生产文档还引用其他类型时，应从 `base-screen/material` 注册对应物料并加入 `materials`，或传入你自己的物料定义；缺少物料时不要假设能正常渲染。

### 嵌入可视化编辑器

需要 Designer 和官方物料时，从 `base-screen` 创建组合 runtime；将宿主自己的项目适配器、资源端口和数据集端口传给挂载选项。数据与存储仍归宿主。

```ts
import { parseScreenDocument } from 'base-screen/contracts';
import { createBaseScreenRuntime } from 'base-screen';

const parsed = parseScreenDocument(await loadDocumentJson());
if (!parsed.ok) throw new Error(parsed.diagnostics[0]?.message ?? '文档无效');

const result = await createBaseScreenRuntime({ instanceId: 'my-editor' });
if (!result.ok) throw new Error(result.diagnostics[0]?.message ?? 'Designer 初始化失败');

const mounted = await result.value.mountDesigner(container, {
  document: parsed.value, // 直接文档模式；不要同时传 projectId
});
if (!mounted.ok) throw new Error(mounted.diagnostics[0]?.message ?? 'Designer 挂载失败');

// 卸载页面时：await mounted.value.dispose();
// 结束这份编辑会话/应用时：await result.value.dispose();
```

如果通过服务端项目读写文档，改用 `projectAdapter` + `projectId` 的项目会话模式，不传 `document`。需要业务数据或资源时，再把宿主实现的 `datasetPort` / `resourcePort` 传给挂载选项。需要完整接线和 React/Vue 页面示例时，查看[根 README 的组合层与框架集成说明](../README.md#组合层快速接入)及[示例总览](../examples/README.md)。

### 平级页面、弹窗与目标级 Blueprint

Designer 将主画布、每个页面和弹窗作为平级的设计目标；设计时先选择目标，再编辑该目标上的组件与布局。Blueprint 工作台跟随当前目标，页面切换、弹窗打开与关闭由 Blueprint 中的组件事件、画布事件和导航/显隐动作关联，不由设计页替组件决定业务流程。弹窗的位置、锚点偏移与宽高仍由设计页配置，运行时按保存的几何信息呈现。

每个 `ScreenSubCanvas` 可拥有自己的 `blueprint`，主画布继续使用 `ScreenDocument.blueprint`。因此，一个目标的 Blueprint 可以继续打开另一个弹窗或切换页面，形成页面 → 弹窗 → 弹窗 → 页面等循环嵌套；每次打开或切换后，目标自身的 `opened` 事件可以继续触发下一段 Blueprint。

蓝图路由兼容规则：

- 目标已有自己的 Blueprint 时，该目标来源的组件事件及其画布开合事件交给目标 Blueprint；不会再把同一事件同时交给根 Blueprint，以免重复执行。
- 目标尚未定义自己的 Blueprint 时，仍回退到根 Blueprint，保留旧文档原有的全局规则。
- 给已有目标新增 Blueprint 前，若根 Blueprint 中有希望继续保留的该目标规则，应先把这些规则迁入目标 Blueprint；目标明确拥有 Blueprint 后，根 Blueprint 不再兜底处理它的目标来源事件。
- 变量仍是文档级共享状态；变量更新事件会分发给根及已定义的目标 Blueprint。

已有 `canvasScopes` 文档仍按原局部作用域模型兼容运行，但新建页面/弹窗不再创建组件局部 Scope，也不会自动把旧 Scope 转换为目标级 Blueprint。宿主的 `openCanvas()`、`currentPage` 等 API 保持原有整屏语义；目标自身的开合变化仍通过 `base-screen-canvas-change` 通知宿主。

详细入口与三端宿主启动方式见[示例总览](../examples/README.md)。

### React 或 Vue 页面

```bash
# 二选一，按宿主框架安装；桥接包与 base-screen 同时使用
npm install base-screen @base-screen/react react@^19.1.0 react-dom@^19.1.0
npm install base-screen @base-screen/vue vue@^3.5.0
```

```tsx
import { BaseScreenDesigner } from '@base-screen/react';

<BaseScreenDesigner runtime={runtime} mountOptions={mountOptions} />
```

React/Vue 组件封装的是 runtime 挂载生命周期；runtime 仍由宿主创建和拥有。组件卸载只释放当前挂载句柄，不会销毁共享 runtime。React 桥接包要求 React/React DOM 19；Vue 桥接包要求 Vue 3.5。也可以不安装桥接包，直接在框架页面中控制 Web Component。

### 自定义物料或插件

- 原生物料：从 `base-screen/material` 与 `base-screen/plugin-sdk` 使用公开定义、Manifest 和注册 API。
- React/Vue 物料：安装对应桥接包，使用 `createReactMaterialDefinition()` 或 `createVueMaterialDefinition()`。
- 组合插件：从 `base-screen/plugin-core`、`base-screen/plugin-manager` 与 `base-screen/plugin-sdk` 选择需要的公开 API。
- Blueprint 能力：通过 `createBaseScreenRuntime({ blueprintCapabilities: [...] })` 显式声明授权；省略时不开放任何能力。

建议从[React、Vue 与 Vanilla 宿主示例](../examples/README.md)复制完整目录与数据端口接法，不要把示例后端当成 Base Screen 自带服务。

## 包与导入入口

消费者只需安装 `base-screen`，然后从公开子路径导入；只有使用框架封装时才额外安装 React/Vue 桥接包。

| 导入路径 | 用途 | 是否通常需要 |
| --- | --- | --- |
| `base-screen` | `createBaseScreenRuntime()`：Designer/Viewer 组合层、官方物料与插件编排 | Designer 推荐；多页完整集成常用 |
| `base-screen/viewer` | 轻量只读 Viewer 组合层 | 仅展示时推荐 |
| `base-screen/contracts` | 文档类型、解析、诊断、序列化和契约 | 读写文档时常用 |
| `base-screen/material` | 官方物料定义 | 按文档类型选择 |
| `base-screen/host-kit` | REST 项目适配器与数据集端口辅助 | 宿主 REST 接口适配时可选 |
| `base-screen/plugin-core`、`base-screen/plugin-manager`、`base-screen/plugin-sdk` | 自定义目录、插件和物料扩展 | 只有扩展时需要 |
| `@base-screen/react`、`@base-screen/vue` | 对应框架的挂载组件与物料桥 | React/Vue 集成可选安装 |

`@base-screen/contracts`、`@base-screen/engine` 等是仓库内部工作区包名，不是供消费者逐个安装的发布依赖；使用对应 `base-screen/<子路径>` 公共入口。`@base-screen/react` 与 `@base-screen/vue` 是例外，它们是独立发布的框架桥接包。

## 常见集成误区

1. **直接照抄 monorepo 内的 `@base-screen/*` 导入。**那通常是工作区内部包名。应用中应使用 `base-screen/contracts`、`base-screen/material` 等公开子路径；框架桥接包除外。
2. **以为安装 SDK 就获得后端。**`host-kit` 是适配辅助，不提供项目数据库、鉴权、数据查询或持久化服务。
3. **把 `document` 和 `projectId` 混用。**前者是宿主传入文档；后者经 `projectAdapter` 加载/保存，两种模式分别使用。
4. **在每个 React/Vue 页面卸载时销毁共享 runtime。**组件只释放自己的 mount handle；runtime 应由更上层宿主统一管理。
5. **默认所有物料都已在 Viewer 目录中。**轻量 Viewer 默认空 catalog，应按文档所需注册物料；不要依赖隐式自动加载。
6. **假设支持 SSR 或 CJS。**当前包面向 ESM 浏览器，Web Components 需要真实 DOM；React/Vue 集成也要在客户端挂载。

## 运行示例并继续了解

仓库提供 Vanilla、React、Vue 三种对等宿主前端与一个共享演示后端：

```bash
pnpm install --frozen-lockfile
pnpm dev:shared-backend
# 另一个终端任选一个：pnpm dev:vanilla-host / pnpm dev:react-host / pnpm dev:vue-host
```

先看[示例能力矩阵与启动说明](../examples/README.md)，再回到根 [README](../README.md) 查看完整 API 示例，或进入[包结构与贡献指南](../CONTRIBUTING.md)了解仓库开发。
