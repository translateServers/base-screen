# Examples

Base Screen 的示例群：**一个共享后端 + 三个对等前端**，外加两个基础设施载体（基座回归与工具链）。

示例以数据大屏和监控驾驶舱为主要形态，用来演示可推广到更广泛可视化应用的宿主接入方式。

准备在自己的应用中采用 Base Screen？先看 [消费者集成指南与能力地图](../docs/adoption-guide.md)，再按你的技术栈运行下方示例。

```text
examples/
├── shared-backend/     NestJS + Prisma/SQLite 共享后端（唯一后端，三端共用）
├── react-host/         Vite + React 19 SPA
├── vue-host/           Vite + Vue 3 SPA（同时是 verify:tarball 的外部消费者载体）
└── vanilla-host/       Vite + 原生 TypeScript SPA

../tooling/verification/browser-harness/   基座自身特性矩阵 + Playwright 断言（pnpm verify:browser）
```

三个前端是"宿主应用"的三种写法：都是纯静态 SPA，经 HTTP 联调同一个后端，
功能完全对等（见下方矩阵），但框架装配方式可以不同：React / Vue 编辑页已改用 SDK 组合层与
各自桥接包的 `<BaseScreenDesigner>`，Vanilla 使用同一 SDK 的 Designer 挂载控制器。
它们演示的是**宿主侧**要做什么——文档 CRUD、把 `<base-screen-designer>` /
`<base-screen-viewer>` 嵌进自己的页面、实现项目适配器与数据通道、以及宿主自有物料。

## 三个前端的技术对照

| 关注点 | React | Vue | Vanilla |
| --- | --- | --- | --- |
| 构建 | Vite 8 + `@vitejs/plugin-react` | Vite 8 + `@vitejs/plugin-vue` | Vite 8 |
| 路由 | `react-router-dom`（HashRouter） | `vue-router`（hash history） | 自实现 hash 路由（约 60 行） |
| 视图组织 | 函数组件 + hooks | SFC + composables | DOM 构建助手 + 视图模块 |
| 基座嵌入 | `@base-screen/react` 的 `<BaseScreenDesigner>` | `@base-screen/vue` 的 `<BaseScreenDesigner>` | SDK Designer 挂载控制器 |
| 状态管理 | zustand `create` + selector hook | zustand `vanilla` store + composable 桥接 | zustand `vanilla` store + `subscribe` |
| 自有物料 | `createReactMaterialDefinition`（样式内联） | `createVueMaterialDefinition`（SFC + 应用样式表） | 自定义元素 + manifest |
| 类型检查 | `tsc --noEmit` | `vue-tsc --noEmit` | `tsc --noEmit` |
| dev 端口 | 5174 | 5175 | 5173 |

三端的状态机**统一由 zustand 承载**，因此同一用例在三端的行为与文案由同一套迁移规则保证：

| store | 状态机 | 迁移 |
| --- | --- | --- |
| `store/screens-store.ts` | 列表 | `idle → loading → ready` / `loading → error`（可重试）；动作 `load` / `create` / `remove` |
| `store/screen-session-store.ts` | 查看页加载状态 | `idle → loading → ready` / `loading → error`；编辑页直接消费基座项目状态，不再维护平行状态机 |

绑定方式按各栈习惯选择，store 语义完全相同：React 用 `zustand` 的 `create` + selector（只在选中切片变化时重渲染）；
Vue / Vanilla 用框架无关的 `zustand/vanilla`，分别经 composable 的 `shallowRef` 快照与 `subscribe` 消费。
查看页的加载文案由 store 生成；编辑页的项目名与保存状态由基座顶栏呈现，`onProjectState` 直接接收同一权威快照并把冲突转换为提示，无需再次读取整屏数据。

Toast 不进 store：它是带定时器的瞬时 DOM 副作用，不是应用状态。

### 共享层的「必须逐字一致」与允许差异

三端逐字复制、**改动必须同批落地**的宿主侧逻辑（否则同一用例在不同端结果不同）：

```text
lib/api-base.ts  lib/api.ts  lib/asset-model.ts  lib/datasource-model.ts  lib/format.ts  lib/logger.ts
lib/render-diagnostics.ts
screen/host-alarm-controller.ts
screen/host-catalog-port.ts  screen/host-data-channel.ts  screen/host-dataset-port.ts
screen/asset-library.ts  screen/asset-return.ts
screen/datasource-return.ts
screen/host-intent.ts  screen/host-intent-reference.ts  screen/host-refresh-controller.ts
screen/host-resource-plugin.ts
screen/host-runtime.ts
screen/metric-value.ts  screen/online-materials.ts  screen/project-adapter.ts
screen/component-library.ts  screen/component-preview.ts  screen/code-editor.ts
store/screen-session-store.ts  store/screens-store.ts  types.ts
styles/asset-library.css  styles/online-materials.css  styles/component-library.css
```

允许的差异目前有五类：

- **框架绑定**：React 用 `zustand` 的 `create` + selector，Vue / Vanilla 用 `zustand/vanilla`；
- **实例标识**：`host-runtime.ts` 的 `INSTANCE_ID`（`vanilla-host` / `react-host` / `vue-host`），供观测区分来源；
- **框架专有文件**：`lib/dom.ts` 与 `lib/navigation.ts`（Vanilla 自实现路由/助手）、
  `screen/register.*`、`screen/metric-value-element.ts`（Vanilla 自定义元素）、
  `metric-value-material.tsx` / `.ts`（React / Vue 物料定义）与
  `screen/composition-runtime.ts`（React / Vue 的 runtime 适配）；
- **组件库界面**：模型、预览与代码面板逐字共享（见上表），
  列表页与两个全页编辑器各端用自己框架实现——Vanilla `views/component-*.ts`、
  React `components/component-*.tsx`、Vue `components/Component*.vue`；
  三端共用同一套 `component-library.css` 与 `data-component-*` / `data-fragment-*` 钩子；
- **组合层装配**：三端 `host-runtime.ts` 都通过标准 `createBaseScreenRuntime()` 完成官方/自有物料、插件、Blueprint 授权和默认命令端口装配；在线物料业务只负责加载条目并通过 `setCatalog()` 提交。React/Vue 的 `composition-runtime.ts` 直接返回同一单例，不再 adopt 或二次 activate。项目与数据集端口通过独立的 `@base-screen/host-kit` 复用已有 API，宿主只保留业务映射与告警快照。

渲染层（`components/` `views/`）按各栈习惯编写，但**对外行为与 DOM 契约必须一致**：组合层组件内部
仍创建并挂载 `<base-screen-designer>`，三端 `scripts/smoke.mjs` 是同一份断言集合
（逐行同构，只有名称/端口/数据库文件不同），哪一端的 DOM 契约发生漂移，都会在冒烟里当场失败。

## 页面与流程（三端一致）

| 路由 | 页面 | 关键行为 |
| --- | --- | --- |
| `#/` | 大屏列表 | 卡片列表、新建（POST 后跳编辑）、删除（二次确认）、空态 / 错误态 / 骨架屏 |
| `#/components` | 组件库 | 原子组件与组合混排，按类型 / 状态筛选；模板 / 智能体起草新建；上架 / 下架 / 复制 / 删除（被引用时后端阻断）；卡片可切列表 |
| `#/components/atomic/:type` | 原子组件编辑器 | 全页三栏（结构 / 预览 / 检查器）+ 代码面板；自动存草稿，发布前体检（L3 另有沙箱试运行与审核视图） |
| `#/components/fragment/:id` | 组合编辑器 | 内嵌独立 `<base-screen-designer>` 作组合画布；保存时提取根组件回写分片并体检 |
| `#/screens/:id/edit` | 设计器编辑 | React / Vue 嵌入 `<BaseScreenDesigner>`、Vanilla 嵌入 `<base-screen-designer>`；宿主 project adapter 载入与显式保存；保存规格见下 |
| `#/screens/:id/view` | 只读查看 | 嵌入 `<base-screen-viewer>` 播放 canonical 文档 |
| `#/assets` | 素材后台管理 | 公共素材列表/搜索/上传/删除；临时素材筛选、绑定大屏与删除保护 |

编辑页的三条行为约束：

1. **先挂载，再 `configure` / `load`**：画布与渲染器在自定义元素 *connected* 时才建立；
   三端均由 SDK 挂载句柄保证顺序；Vanilla 显式调用控制器 `attach(stage)`。
2. **自定义元素不由框架虚拟树拥有**：React / Vue 的组合层组件持有并释放挂载句柄，组件卸载时只释放该句柄；
   Vanilla 持有并释放 SDK 挂载控制器。三端最终都产出同一个
   `<base-screen-designer>` DOM 契约，且组件卸载不会释放共享的宿主 runtime。
3. **未就绪交给组件，不靠条件渲染**：端口与项目适配器必须一次提交，宿主装配又是异步的（插件激活、告警首快照）；
   React / Vue 把未就绪表达为 `runtime` / `mountOptions` 传 `null`，组件不挂载，宿主不写占位节点。

### 编辑页保存规格（三端逐条一致）

编辑只改本地文档，**不做自动保存**：顶栏「保存」（`Ctrl+S`）或「文件 → 保存」经宿主
`projectAdapter.save` 落盘；加载仍走 `projectAdapter.load`。三端共用同一套宿主侧规则：

- **显式保存**：宿主不订阅 `base-screen-change` / `base-screen-dirty-change`，也没有空闲定时器、
  重试或离开前 flush；未保存的改动随页面卸载丢弃。保存状态（未保存/保存中/已保存）由引擎顶栏显示。
- **冲突**：引擎渲染冲突面板（继续编辑 / 重新加载），宿主通过 `onProjectState` 的 `conflict` 阶段转成 toast；revision 已过期时再次保存仍会冲突，需要走「重新加载」。挂载诊断携带失败阶段、实例可用性和恢复方式，运行中目录刷新失败保留设计器，不进入加载失败终态。
- **导航**：顶栏返回只做路由跳转，不隐式落盘；数据源与素材从应用顶栏进入，组件库从左栏「组件库」分组进入。

## REST 契约（由 shared-backend 实现，三端共用）

| 方法与路径 | 请求 | 成功响应 | 失败响应 |
| --- | --- | --- | --- |
| `GET /api/health` | — | `{ status: 'ok' }` | — |
| `GET /api/screens` | — | `{ screens: [{ id, name, revision, updatedAt }] }` | — |
| `POST /api/screens` | `{ name }` | `{ screen: Screen }` | `400 INVALID_REQUEST` |
| `GET /api/screens/:id` | — | `{ screen: Screen }` | `404 NOT_FOUND` |
| `PUT /api/screens/:id` | `{ document, revision }` | `{ screen: Screen }`（revision+1） | `404` / `409 REVISION_CONFLICT` / `400 DOCUMENT_INVALID` |
| `DELETE /api/screens/:id` | — | `{ ok: true }` | `404 NOT_FOUND` |
| `GET /api/screens/:id/bundle?case=vue` | — | `.bsasset.zip`（`application/zip`：`bundle.json` + `document.json` + `materials/` + `assets/`） | `404 SCREEN_NOT_FOUND` / `413 BUNDLE_TOO_LARGE` |
| `POST /api/screens/import-bundle?case=vue&assetBaseUrl=/api` | multipart `file` | `{ screen, warnings, installedMaterials, reusedMaterials, importedAssets, requiredHostMaterials }` | `400 BUNDLE_INVALID` / `BUNDLE_VERSION_UNSUPPORTED` / `BUNDLE_DOCUMENT_INVALID` / `ASSET_IMPORT_FAILED` / `413 BUNDLE_TOO_LARGE` |
| `GET /api/assets` | 可选 `?scope=temporary` 或 `?screenId=` | `{ assets: [Asset] }`（无参数仅公共素材；`screenId` 返回公共 + 该屏临时；`scope=temporary` 返回全部临时） | `400 ASSET_SCOPE_INVALID` / `404 SCREEN_NOT_FOUND` |
| `POST /api/assets` | multipart `file`；可选 `?scope=temporary&screenId=` | `201 { asset }`（带临时参数时写入当前大屏的临时素材） | `400 ASSET_TYPE_UNSUPPORTED` / `ASSET_CONTENT_INVALID` / `ASSET_SCOPE_INVALID`；超过 5 MB 为 `413` |
| `GET /api/assets/:id/content` | — | 图片二进制（公共长缓存；临时素材 `no-store`） | `404 ASSET_NOT_FOUND` |
| `DELETE /api/assets/:id` | — | `{ deleted: true, id }` | `404` / `409 ASSET_IN_USE` + `refScreens` |
| `GET /api/material-packages` | — | `{ packages: [{ id, type, name, code, manifest, revision, ... }] }` | — |
| `POST /api/material-packages` | `{ type, name, manifest, code }` | `201 { package }` | `400` / `409 MATERIAL_TYPE_EXISTS` |
| `PUT /api/material-packages/:id` | `{ type, name, manifest, code, revision }` | `{ package }`（revision+1） | `400` / `409 REVISION_CONFLICT` |
| `PATCH /api/material-packages/:id/visibility` | `{ visible }` | `{ package }`（只改 `libraryVisible`） | `404` |
| `DELETE /api/material-packages/:id` | — | `{ deleted: true, id }` | `404` / `409 MATERIAL_IN_USE` + `refScreens` |
| `GET /api/metrics/series?metric=&points=` | — | `{ metric, unit, points: [{ t, value }] }` | `400 UNKNOWN_METRIC` / `400 INVALID_POINTS` |
| `GET /api/metrics/stream?metric=&points=` | — | SSE（ 推送演示）：订阅先发 `event: snapshot`（`{ metric, unit, points }`，最近 `points` 个采样点），之后每 2 秒 `event: point`（`{ metric, point: { t, value } }`），每 15 秒 `event: heartbeat`；数据事件带 `id: <epoch>:<revision>`，序号来自服务端统一时钟、重连不回退，进程重启换 epoch；落后超过一个窗口时改发新 `snapshot` | `400 UNKNOWN_METRIC` / `400 INVALID_POINTS`（建立流之前返回） |
| `GET /api/metrics/ranking?dimension=&limit=` | — | `{ dimension, unit, items: [{ name, value }] }` | `400 UNKNOWN_DIMENSION` / `400 INVALID_LIMIT` |
| `GET /api/demo/alarms` | — | `{ revision, alarms: [{ id, key, level, message, raisedAt, acknowledged, suppressed }] }` | — |
| `GET /api/demo/alarms/stream` | — | SSE：订阅先发 snapshot，随后 raise / clear / ack / suppress / heartbeat | — |
| `POST /api/demo/alarms/raise` | `{ key, level?, message? }` | `{ alarm }` | `400` |
| `POST /api/demo/alarms/clear` | `{ key }` | `{ changed }` | `400` |
| `POST /api/demo/alarms/ack` | `{ key }` | `{ changed }` | `400` |
| `POST /api/demo/alarms/suppress` | `{ key, suppressed }` | `{ changed }` | `400` |
| `POST /api/demo/alarms/reset` | — | `{ revision, alarms }` | — |

`Screen = { id, name, caseName, revision, document, createdAt, updatedAt }`；错误体统一
`{ error, message }`。`document` 是 canonical Screen Document JSON——后端只存取，
其 schema 归 `@base-screen/contracts` 所有。

### 大屏资产包（`.bsasset.zip`）

- 导出时按大屏实际引用收集依赖：在线物料包（`materials/<type>.json`）与图片素材
  （`assets/<assetId><ext>`）写入 zip；`bundle.json` 记录格式版本、来源宿主、依赖清单，
  `document.json` 仍是 canonical 文档。
- 导入创建**一张新大屏**：安装/复用在线物料、导入素材并生成新 id、重写文档里的
  `host_image` 引用与画布背景 URL，再按目标 `case` 落库。
- 物料同 type 但代码不同时保留目标版本并返回 `MATERIAL_CONFLICT`；框架包跨 case
  返回 `MATERIAL_CASE_INCOMPATIBLE`；数据集只检查存在性并返回 `DATASET_MISSING`，
  不导出连接配置或密钥。
- 列表页顶部「导入资产」与卡片「更多 → 导出资产」；设计器文件菜单的「导入资产包 /
  导出资产包」由 Vue 宿主的 `host-app.asset-bundle` 插件通过 `menu.file` 命令贡献
  （导出要求当前文档已保存，未保存时点击只提示、不发起导出）。

`Asset = { id, name, mimeType, byteSize, contentPath, referenceCount, temporary, screenId,
screenName, expiresAt, createdAt }`。`temporary=true` 是设计器临时上传：绑定 `screenId`，
默认 7 天有效；大屏保存时对仍被文档引用的临时素材续期，删除大屏与过期清理会移除不再被引用的
素材。公共素材的 `screenId/screenName/expiresAt` 为 `null`。示例没有登录/权限系统；
`screenId` 过滤只是应用层可见性，生产宿主必须自行鉴权。

导出字段（`resourceId: 'cpu_usage'` 的演示指标）由 `GET /api/metrics/series` 提供，
三端通过宿主数据通道（resourcePort）消费，见下方"数据绑定"。

## 让 Agent 读取当前大屏（可选）

`tooling/screen-mcp-server` 以只读快照方式把一张大屏暴露给 Agent，不连接宿主端口、不落盘命令：

```bash
# 终端 1：后端已启动
pnpm dev:shared-backend

# 终端 2：按名称或 id 导出任一张屏 → .base-screen/local/screen-snapshot.json
pnpm export:example-screen -- --screen "默认销售大屏"

# 启动 MCP（stdio）；工具：get_screen / validate_screen / apply_screen_commands /
# diff_screens / propose_layout / audit_screen / export_screen / import_screen
node tooling/screen-mcp-server/server.mjs --screen .base-screen/local/screen-snapshot.json
```

`apply_screen_commands` 与 `propose_layout` 只返回候选文档，保存仍由宿主按 revision 乐观锁决定；`audit_screen` 只做快照可判定项（契约诊断、几何越界、目标分辨率等比投影与最小像素、复杂度计数），文本对比度需要真实渲染，不在此列。

真实渲染的性能与文本可读性用同一个宿主页面测（需前端 dev server）：

```bash
pnpm probe:example-screen -- --url "http://127.0.0.1:5173/#/screens/<id>/view" --out .base-screen/local/screen-probe/report.json
```

报告包含首屏到组件挂载的耗时、长任务、DOM 规模，以及基于截图像素采样的文本对比度与字号（渐变/图片背景也能覆盖）；存在对比度或字号违规时退出码为 1。

## 运行

```bash
pnpm install                 # 仓库根（首次）
pnpm build                   # 包只发布 dist，起 dev server 前必须先构建

# 终端 1：共享后端（必须先起，三端都连它）
pnpm dev:shared-backend     # http://127.0.0.1:3000 ，接口文档 /api/docs

# 终端 2：任选一个前端
pnpm dev:vanilla-host       # http://127.0.0.1:5173
pnpm dev:react-host         # http://127.0.0.1:5174
pnpm dev:vue-host           # http://127.0.0.1:5175
```

前端 dev server 通过 Vite `proxy` 把 `/api` 转发到 `3000`，因此**前后端可以分开启停**；
构建产物是纯静态站点，同样支持独立部署（API 地址运行时解析，见各前端 `src/lib/api-base.ts`）。

### 依赖声明：核心只有一个包

基座走单包分发：核心能力全部由 `base-screen` 提供，内部实现按子路径引入，宿主不再逐个安装
`@base-screen/*`。三个前端就是这么引的：

| 依赖 | 性质 | 说明 |
| --- | --- | --- |
| `base-screen` | 必需 | 核心单包：`/viewer`、`/designer`、`/contracts`、`/engine`、`/host-kit`、`/react`、`/vue` 等子路径 |
| `vue` / `react` | 必需 | 框架本身，是 `base-screen` 对应桥接入口的 peer |
| `@base-screen/plugin-materials` | 可选 | 统一物料包：看板物料 + ECharts 图表族，`echarts` 由宿主提供（外围插件仍为仓库内私有包，不随核心发布） |

示例里的插件依赖是仓库内的 `workspace:^` 引用，用来演示外围插件如何合并进 catalog；外部宿主只需要
`npm install base-screen`，再用 `import { ... } from 'base-screen/viewer'` 按需引入。框架组件由独立
薄封装包提供，需要时与 `base-screen` 一起安装：`@base-screen/react` 或 `@base-screen/vue`，二者
不要在同一工程里混用。

## 冒烟验证

冒烟脚本会自己拉起"已构建的后端"与"前端 preview"，因此**必须先构建**：

```bash
pnpm --filter @base-screen-example/shared-backend build
pnpm --filter @base-screen-example/vanilla-host build   # React / Vue 同理

pnpm verify:examples        # 依次跑三端冒烟
```

三端断言集合一致：种子列表渲染、设计器注册并挂载、指标读数经 host-resource
数据通道渲染出后端数值、查看器播放种子文档、指标接口确定性、**生产监控大屏的数据层六条**
（首屏灯阵/工序链/告警流水、URL 播种、变量联动、空结果、失败保留上一帧、后台暂停）、
**实时告警演示大屏**（流水 14 行 / critical 2 条 / 等级色块与流水等级语义色同色 / 4 个 KPI
出数），以及**实时告警样式**（在该屏上 `poll=0` 打开：SSE snapshot → warning；raise critical →
变色；clear → 恢复；期间 dataset query 数与 canonical 文档不变），最后是无未捕获页面错误。
数据层断言的详细口径见下文「数据层接入」。

G–L 段是本轮新增的**数据源后台管理**闭环（三端逐字同构）：台账列表与筛选、REST 新建→
测试→保存→设计器目录可见、SQLite 表模式与 SQL 模式（固定值 / 变量两种参数绑定）、
失败态与预览截断、删除被引用时的 409 保护、header 掩码与字段变化二次确认。
冒烟**不点设计器内的深层数据源面板**：那几层用 API 克隆「生产监控大屏」的文档并改绑数据源，
再在查看页断言真的出数（选中模板屏是因为手工拼的最小文档会被 canonical 解析器拒掉）。

N 段是**素材后台与临时上传**闭环：`#/assets` 导航高亮与公共种子列表、公共素材上传/删除、
临时素材空态与筛选、设计器左栏临时上传并插入后进入保存文档、后台临时行显示绑定大屏、
被引用时删除被 409 拦截、删除大屏后临时素材被清理。

O 段是**组件库**闭环：列表初始统计与预置组合、模板新建原子组件、自动存草稿、发布后物料库热刷新、
编辑页左栏「组件库」分组与「管理组件」跳转、新建组合并在画布展开两个根组件后保存。
（旧 M / M2 段的宿主资源作者面与编辑页右下角出口已随入口退役删除，不再有对应断言。）

## 成品屏种子

五张 1920×1080 的成品文档，打开即可播放（默认销售 / 系统监控 / 生产监控 / 实时告警演示 /
空气质量）：

**「默认销售大屏」**——成品大屏版式，顶栏 + 4 张 KPI 翻牌卡 + 渠道环形图 + 24h 面积趋势 +
目标水位 + 区域订单柱图 + 轮播排行 + 3 条胶囊进度 + 底部滚动字幕，共 50+ 个原子组件。
它演示三件事：

1. **外围插件就是物料来源**：大屏四件套（`board.border-box` / `digital-flop` /
   `scroll-board` / `water-level`）与其余看板物料（`board.capsule-progress` /
   `board.marquee` 等）以及图表（line / bar / area / pie）都来自同一个
   `@base-screen/plugin-materials`。宿主只做两件事：注册元素、把 manager 的
   snapshot 合进 catalog。
2. **插件贡献必须被授权**：三个 `dataResourceType`（`demo_metric` / `demo_series` /
   `demo_ranking`）由宿主自有插件声明，`runtimeContributions` 同时交给设计器与
   查看器；漏掉声明时 host-resource 组件会被渲染器直接丢弃（画布空白）。
3. **查看态等比缩放**：查看器按文档 `canvas` 尺寸计算 `min(vw/cw, vh/ch)`，用
   `translate + scale` 居中；工具栏与舞台平级，不随大屏放大。

**「生产监控大屏」**——数据层成品，**四种 dataSource 全覆盖**：

| dataSource | 组件 | 数据来自 |
| --- | --- | --- |
| `dataset` | 设备状态灯阵 + 状态图例 / 告警流水 / 产线工序链 | `monitor.devices`（文档级共享实例 `devices`）/ `monitor.alarms` / `monitor.pipeline`（`/api/datasets`） |
| `variable` | 当前产线 / 时间窗 / 数据源状态 / 告警播报 / 时钟 / 更新时间 | 3 个 `static` 变量（可交互）+ 3 个 `production.*` 宿主只读变量 |
| `host-resource` | 5 张 KPI（OEE / 在线率 / 产量 / 目标达成 / 未处理告警）+ 产量趋势 + 产线负载排行 | `demo_metric` / `demo_series` / `demo_ranking`（`/api/metrics`） |
| `static` | 标题、标签、班组绩效表、三个选择器 | 文档内字面量 |

它同时是「物料形状 × 数据形状」的对照样本：`board.status-grid` 承载多实体灯阵（48 台设备
一眼扫完），`board.pipeline` 承载保序工序链（哪道卡住），`board.scroll-board` 承载带等级色条
的告警流水（逐条读），三者消费的是同一个后端的三张表。

灯阵与下方的状态图例读的是同一份设备数据，因此引用同一个文档级数据源实例（`dataSources.devices`，
参数 `line` 走变量槽位）：两个组件经各自的 `dataBinding` 取不同的列，切产线只发一次设备查询
（ F4；三端冒烟在首屏断言设备数据集恰好查询 1 次）。告警流水与工序链仍用组件自带的
`dataSource`——两种写法在同一张屏上并存。

**「实时告警演示大屏」**——告警链路的专用屏，三块共用同一套等级语义：

| 区块 | 组件 | 数据来自 |
| --- | --- | --- |
| 告警流水 | 1 个 `board.scroll-board`（13 行可见、等级色列） | `monitor.alarms`（`line` / `window` / `level` 三个参数走变量槽位） |
| KPI 读数 | `kpi-alarm-value` 翻牌 ← `alarm_open` | `demo_metric`（`/api/metrics`） |
| 等级色块 | 3 组「矩形色块 + 色条 + 翻牌」 | `alarm_critical` / `alarm_warning` / `alarm_info` |

这张屏演示**宿主只给分级、大屏决定样式**：数据源 `alarm_open` 是宿主的
推送资源（`alarm` / `alarm.open`，值 `{ level, count }`），`kpi-alarm-value` 与 `top-notice` 带
严重 / 一般 / 提示三个组件状态，按 `alarm_open.level` 判定，颜色引用文档状态色位。
阈值与告警生命周期留在宿主，文档里只有告警资源身份与「等级 → 状态」。
等级色块的三条实色条与流水的等级语义色（`criticalColor` / `warningColor` / `infoColor`）同源
（`#f5222d` / `#fa8c16` / `#1677ff`），
根测试按 `BOARD_ALARM_LEVEL_COLORS` 逐色比对，避免"同一等级两种红"。

页面内配置路径（不依赖 JSON 导入或改代码）：

1. 新建或打开大屏，从物料库放置文本、翻牌读数、滚动表格等原子物料；
2. 在数据源面板绑定 `monitor.alarms` 与 `host-resource` 指标，在变量面板配置轮询/筛选变量；
3. 在蓝图工作台配置行点击 → 变量的联动；
4. 在画布选中组件，检查器「业务条件样式」段选条件源、条件与样式字段后添加绑定；保存即重算，
   查看页加载同一份按屏配置。种子屏只是这套配置的开箱模板。
冒烟的实时告警断言就从这张屏做（`?poll=0` 打开，断言样式变化期间不重新取数）。

**「空气质量监测大屏」**——真实数据案例，**三个自建 SQLite 数据源**：

| 数据源 | 组件 | 数据来自 |
| --- | --- | --- |
| `custom.air-live` | 当前城市主视觉、六项污染物、健康提示 | 所选城市最新快照（1 行） |
| `custom.air-trend` | AQI 面积图 + 颗粒物折线图 | 所选城市最近 24/48 小时（24/48 行） |
| `custom.air-rank` | 左栏城市榜（排名兼城市选择器） | 8 城按 AQI 降序（8 行） |

这 14 个 live 组件引用**同一个** `dataSources.live` 实例；两张趋势图共享 `trend`，榜单共用
`rank`。共享实例由文档级 `dataSources` 声明，组件用 `dataValue` 引用。

数据是 8 个重点城市 × 最近 48 个完整小时的**真实快照**（Open-Meteo Air Quality /
CAMS，CC BY 4.0），AQI 按 HJ 633-2012 分指数计算；来源 URL、抓取时间与派生口径写在
`src/datasets/air-quality-snapshot.ts` 文件头。启动时 `DatasourceSeedService` 幂等生成
`data/datasources/city-air.db` 并播种三条只读数据源，因此管理页的测试连接 / 预览 /
被引用、设计器目录与查看页走的是与用户自建数据源**完全相同**的链路。

交互只有两条：点城市榜任意行 → 蓝图 `rowClick` 关系写 `city`；点 24/48 小时按钮 →
`valueClick` 写 `hours`，两张趋势图同步切换。城市榜同时承担排名与城市选择，时间窗显式
可见；默认城市为上海（AQI 36，优），北京仍固定排在榜单第 1 行，风险不被隐藏。
等级/超标着色走组件状态，不注入宿主 CSS。

**案例复盘：真实数据链路暴露的边界（本轮已修诊断可见性与共享实例，其余记录如下）**

- **同一 dataset 多组件绑定（已修复）**：请求身份是数据源实例；逐组件写 `dataSource` 时
  14 个 live 组件各合成一个实例，切城市会发 14 次相同查询。已改为文档级 `dataSources`
  的三个共享实例：首屏 3 次查询，切城市 1 次 live + 1 次 trend，榜单不重发。
- **自建数据源的日期推断比契约宽**：`YYYY-MM-DD HH:MM` 被
  `inferValueTypeFromValue` 判为 `date`，但契约 `validDate` 只接受严格 ISO
  （`T` + 秒 + 时区），整份数据集会在宿主编排层被判 `HOST_DATASET_INVALID`。本案例在
  SQL 里补 ` CST` 让该列落为 string；根治需要统一两侧的日期口径。
- **表格类物料的列 id 必须是 ASCII**：`scroll-board`/`base.table` 的列 id 走
  `PLUGIN_CORE_DATA_CONTRACT_INVALID` 的标识符校验；中文列别名能用于标量与图表，
  但不能直接做表格列。本案例用 ASCII 排名列 + 文档层表头解释列义。
- **scroll-board 不能逐行着色，也没有选中行样式**：等级语义色只认 critical / warning / info，
  中文等级值只能落到未知等级色（`unknownColor`）；榜单的行内等级色因此是统一的青色。当前城市由主视觉
  与榜单标题表达；主视觉的等级/标准比/达标状态/优良率用组件状态着色。
- **ECharts 物料不暴露轴范围**：固定的量程（AQI 0–160 / 颗粒物 0–120）无法在
  文档层设置，双趋势图使用自适应量程；固定刻度需要给图表物料增加轴 props。
- **时间窗按钮没有选中态**：`base.text` 没有 selected/active 样式；文档层用「当前
  24/48 小时」数值指示当前窗口，按钮本身只承担触发。
- **成品种子按名字补种**：启动时 `ScreensService.ensureSeed()` 只插入库里缺的那几张，
  已有行（哪怕是用户改过的同名屏）不会被覆盖，所以新增种子在旧开发库重启后即可见；
  想彻底重置成出厂状态才需要删 `data/screens.db`。代价是被手动删掉的种子会随下次重启回来。

「系统监控大屏」保留原来的轻量卡片文档，用来覆盖宿主自有物料
`host-app.metric-value` 这条最小路径，也证明旧文档没有被新种子破坏。

## 数据层接入

两个端口在 `configure` 时提交（渲染器创建时捕获，**之后再赋值会被拒绝**）：

| 端口 | 实现文件（三端同名） | 职责 |
| --- | --- | --- |
| `datasetPort` | `src/screen/host-dataset-port.ts` | `list` / `describe` / `query` → `/api/datasets*`；声明 `queryScope: 'dataset'` 开启同参数并发合并 |
| `hostCatalogPort` | `src/screen/host-catalog-port.ts` | 来源目录与取值：`list` / `describe` 供设计器变量面板列出宿主来源（`previewable: true`），`resolve` 求值 `data-source` 变量（`production.clock` / `notice` / `status`，`readOnly: true`） |

轮询由 `src/screen/host-refresh-controller.ts` 驱动（**只有查看页装，设计态不轮询**）。

> 同一 dataset 被多个组件读取时，**用文档级 `dataSources` 共享一个实例**，组件用
> `dataValue` 引用它；逐组件写 `dataSource` 会各合成一个实例（请求身份=实例），
> `queryScope` 不会跨实例合并。

### 查看器诊断与坏组件隔离（本轮新增）

- 查看器以 `componentFailurePolicy: 'skip'` 创建 renderer：单个组件的 props/style/binding
  不合法时只跳过该组件，其余组件继续渲染；设计器仍保持失败关闭。
- 诊断经 `base-screen-diagnostic` 事件交给宿主；三端新增 `lib/render-diagnostics.ts`，
  在未缩放的 viewer-stage 左上角显示 code / path / message，并把顶栏 chip 改为「渲染异常」。
- 实测：把 `city-board.style.rowHeight` 改成 10（低于物料 20 的下限）→ 榜单消失，主视觉与
  两张趋势照常渲染，面板显示 `PLUGIN_CORE_MANIFEST_FIELD_INVALID @ components/16/style`；
  恢复文档后 chip 回到「数据源在线」。

### datasetPort 的四条硬规矩

1. **`list` 必须剥掉 `groups`**：`ScreenDatasetEntries` 是 strictObject，多一个键 contracts
   解析就失败；分组由 `groups()` 单独取，且复用 `list({limit:1})` 的 `groups` 字段缓存 60s。
2. **`query` 的 abort signal 在第二个参数**（`ScreenDatasetQueryRequest` 里没有 signal）；
   被取消时返回 `{ ok: false, diagnostics: [] }`——空诊断表示"取消"，不是失败。
3. **不下发 `componentId`**：后端 `forbidNonWhitelisted` 会 400；`params` 已由基座按
   `describe().parameters` 校验求值，端口只负责拼 query string。
4. **错误映射**：404 / `UNKNOWN_DATASET` → `HOST_DATASET_UNAVAILABLE`；400 / 422 →
   `HOST_DATASET_PARAMETER_INVALID`；网络失败 / 5xx → `HOST_DATASET_UNAVAILABLE`；
   响应形状不对 → `HOST_DATASET_INVALID`。

> 注意：渲染器在物料边界会把非冻结码归一成 `HOST_RESOURCE_FAILED`（冻结集只有 8 个码）。
> 因此屏上角标对「参数非法」与「数据集 404」都显示「数据更新失败」——**精确原因由宿主的
> `production.status` 变量承载**，物料角标只表达"这块数据不新鲜了"。

### 变量分层

- `static`（`line` / `window` / `severity`）：文档内可变，URL 播种与蓝图 `set-variable`
  写的都是它。查看页的 `?line=` 播种**改写文档副本里的 `initialValue` 与内联取值**而不是调
  `getVariable().set()`——后者依赖首次成功渲染后才会写入的变量表，首帧前必然失败且静默。
- `data-source`（`production.clock` / `notice` / `status`）：宿主只读，由
  `hostCatalogPort.resolve` 求值。端口不向运行时抛异常：来源失败时返回失败诊断，
  渲染器把实例记为 error，变量沿用 `initialValue`——单个来源失败不会让**整屏不渲染**。

### 轮询与降级

节拍按**数据源身份**而不是物料 type 决定（同一份数据画成灯阵还是表格，刷新频率一致）：

| 数据源 | 间隔 |
| --- | --- |
| `monitor.alarms` | 3s |
| `monitor.devices`、`demo_metric` 的 oee / online_rate / output_count / alarm_open | 5s |
| `monitor.pipeline`、`demo_metric` 的 line_load | 15s（负载变化慢，取 15s；与需求文档的 5s 不同属有意取舍） |
| `demo_metric` 的 energy_ratio、`demo_series`、`demo_ranking` | 60s |
| 其它（含 `variable` 数据源组件） | 30s |

> `variable` 数据源组件**不产生网络请求**（值来自宿主的 `hostCatalogPort.resolve`），但它仍参与 30s 节拍：
> 到点会重新求值一次，用来刷新 `production.clock` / `production.status` 这类宿主状态文案。

- **一个 250ms 心跳扫到期表**，不是每组件一个定时器；在飞行中的组件跳过（不叠加）。
- **后台标签页不累积欠账**：`hidden` 时停心跳且不记 `nextDue`；恢复 `visible` 立刻全量补
  一次并把节拍整体推后。
- **失败降级**：已经画过一帧的组件在 `error` 时**保留上次画面**，只在右上角加 12px 角标
  （无动画、不改变几何）；从未成功过才显示 SDK 占位。`loading` 从不清楚屏（否则轮询会闪）。
- **状态 chip**：查看页顶栏 `[data-viewer-status]`，在线=绿、离线=橙，文本与屏内
  `production.status` 同一套语义。

> 角标计数请用 **`[data-board-degraded-badge]`**。角标节点同时带 `data-board-degraded`，
> 宿主元素也同步该属性（样式钩子），因此 `[data-board-degraded]` 会命中两个节点。

### 实时告警（宿主推送）

外部告警系统拥有告警判定与分级，并通过 SSE 推送当前告警。宿主把它整理成一个推送数据源，
大屏按等级切换组件状态：

```text
告警系统 --SSE--> 宿主 host-alarm-controller（快照、revision、重连重同步、乱序丢弃）
                     └─ 按告警 key 汇总 { level, count }
                          └─ resourcePort.subscribe（资源类型 alarm）→ 推送数据源 → 组件状态
```

- **宿主只给分级**：资源类型 `alarm` 在 `host-resource-plugin.ts` 声明 `delivery.push` 与
  `levelScales`（critical / warning / info → 危险 / 警告 / 提示色调）；设计器据此给出等级下拉与
  「按分级生成状态」。样式不由宿主保存，也不注入大屏。
- **合并与优先级**：同一 key 有多条告警时取 `critical > warning > info`，`acknowledged` /
  `suppressed` 不计入。多个组件共用一条 SSE，最后一个读者离开 2 秒后断开。
- **快照语义**：事件 revision 重复/倒序丢弃，缺口触发重连并以 snapshot 全量替换。
- **验证**：查看页顶栏有 `[data-alarm-status]` chip 与「模拟告警 / 解除告警」按钮。冒烟以
  `poll=0` 打开**「实时告警演示大屏」**，先 `POST reset` 等待 warning，再 `POST raise` 断言
  critical，`POST clear` 断言恢复；同时断言 dataset query 数与 canonical 文档未变化。

### URL 参数

三端都是 HashRouter，**查询串写在 hash 里**：`#/screens/<id>/view?line=LINE-B`。

| 参数 | 语义 |
| --- | --- |
| `?line=LINE-A\|LINE-B\|LINE-C` | 播种 `line`（非法值忽略并 warn） |
| `?window=60\|240\|1440` | 播种 `window`（分钟） |
| `?severity=all\|critical\|warning\|info` | 播种 `severity` |
| `?poll=0` | 关闭轮询（`tickNow` 也随之不可用） |
| `?poll=<ms>` | 所有组件用同一天花板间隔（测试用） |
| `?fail=500` | 每次 dataset query 追加 `fail=500`（**仅在设置 `DATASET_FAIL_INJECTION=1` 的环境生效**；未开启时该参数按未声明参数拒成 400。首帧即失败时只有占位 + 离线 chip，没有角标——没有上一帧可保留） |
| `?smoke=1` | 挂 `window.__baseScreenHost`：只有 `tickNow()` / `refreshNow()` / `status()` 三个入口 |


## 在页面上配置一张数据大屏

以「空气质量监测大屏」为验收样本：新建数据源 → 打开种子屏编辑 → 绑定共享数据实例 →
建变量 → 配事件 → 配条件样式 → 保存/查看，全程不手写 JSON。

### 数据面板与共享实例

- 右侧「数据源」只读投影组件当前绑定：旧 `component.dataSource` 与新的
  `dataValue + document.dataSources` 都会显示成同一套来源/参数/字段映射面板。
- 首次修改旧组件会把它转换成文档级共享实例（`data-source-<componentId>`），并清掉旧
  `dataSource`，绝不会同时写两种形态；之后可在「更换来源」里选中同 `datasetId` 的现有实例，
  让多个组件共享一次查询。
- 参数位支持固定值与变量两种取值；切换不会丢另一形态。字段映射、参数与来源的修改在
  300ms 防抖后整体提交，面板用「已同步/未应用草稿」表达状态。
- 数据源资产仍归 `#/datasources` 管理页：从应用顶栏「数据源」进入（保存大屏仍需用户先点顶栏
  「保存」）；带来源线索时数据源页顶部出现「返回大屏」，返回后设计器重新拉取数据集目录。

### Blueprint 关系

- 编辑页的蓝图中央画布直接用引擎自带的那一份（`data-blueprint-default-canvas`）：主题、下拉与
  手势跟设计器共用同一套令牌与控件，宿主零额外代码。`BASE_SCREEN_DESIGNER_BLUEPRINT_CANVAS_SLOT`
  仍是公开的覆盖位（自定义图形/手势时可以接），但示例刻意不覆盖——覆盖是可选能力，不是接入前提。
  语义图、派生规则、canonical 编辑与历史本来就归引擎，文档只持久化 `blueprint.relations`
  （behavior / semantic），运行时规则由关系派生，不写回文档。
- 旧数据兼容：三端 `project-adapter.ts`（编辑）与查看页在读取时都调用 `migrateScreenDocument`，
  仍以 `blueprint.rules` 存储的大屏会按关系模型加载（幂等，保存后落新形态）。
- 蓝图能力由宿主的 authoring 插件贡献（`host-runtime.ts` 的 `createHostAuthoringRuntime`），
  没有这份授权时物料事件会显示为不可用。
- 典型操作：从组件的事件端口拖到另一组件、变量或业务系统节点；从组件底部「语义关联」端口
  拖到另一组件表达详情/分组/下钻。检查器可改效果类型、条件与变量；事件字段可直接填写
  `row.city`：声明过的 payload 字段只是建议，物料没声明 `payloadSchema` 也能用。

### 组件状态

- 检查器顶部「外观状态」：默认 + 自建状态；选中某个状态后，外观区的改动只写进该状态的覆盖。
- 「判定」：取值可选组件数据 / 变量 / 数据源（可按行查找，匹配值可引用变量）；条件按顺序判定，
  第一条命中即生效，都不命中为默认。蓝图「设置状态 / 恢复自动」优先于判定。
- 空气质量种子里的 `hero-level`（6 个等级状态）、`hero-ratio` / `hero-good`（阈值状态）都能在
  这里直接改；查看页切城市时状态随数据值变化。

## 数据绑定演示

起始文档里那张卡片**不是一个物料**，而是四个原子物料按 zIndex 叠出来的：`stage-card-bg`
（`base.rectangle` 底座与边框）、`stage-card-title`（`base.text`）、`stage-card-rule`
（`base.rule`）与 `stage-card-value`。四个节点都是根节点，整体搬动靠编辑期的成组。配置了
`groupMaterialType` 之后 `base.container` 是组壳：贴着子项的边跟随子项，留有内边距的边保持不动、
只在子项越出时外扩，因此把底座当父节点也不会再被压平（组合分片的卡片就是这么做的）。其中
`stage-card-value` 的 `dataSource` 是 `host-resource`
（`resourceType: 'demo_metric'`、`resourceId: 'cpu_usage'`）。三端各自的
`src/screen/host-data-channel.ts` 把它解析成一次 `/api/metrics/series` 查询，
经物料的 tabular 适配器投影为组件视图模型——这正是宿主接入真实数据源的形态。

物料 `host-app.metric-value`（只画「数值 + 单位」的原子读数）在三个前端里各写一遍（React 组件 /
Vue SFC / 原生自定义元素），但 `type`、`tagName` 与 schema 完全一致，因此**同一份 canonical
文档能在三端渲染**。三端的 `configure` 都带 `groupMaterialType: 'base.container'`，所以多选原子
物料即可成组整体移动/缩放/旋转；要成套插入同一份组合，用 `insertComponentFragment`，预设 JSON
由宿主自己存。

三端编辑页还给设计器配了一份宿主分片「指标卡」（`src/screen/metric-value.ts` 的 `METRIC_CARD_FRAGMENT`，
经 `element.materialLibraryFragments` 注入）：容器底座 + 标题文本 + 指标读数。它在物料库「业务指标」分类里带
「组合」角标，点击或拖入画布即展开为三个普通组件（父子成组、一次撤销），文档里不留分片引用。
编辑页同时开启了 `fragmentSaveAction`：选中组件后右键「存为组合」，设计器派发 `base-screen-fragment-save-request`，
由宿主入口接管命名、归类、体检与保存。

### 组件库与组件工坊

组件工坊是案例项目的**一级页面**「组件库」（`#/components`，三端一致）：列表按类型 / 状态筛选，
删除被引用的原子组件由后端阻断并列出引用大屏；原子组件编辑器（左「结构」/ 中「预览」/ 右「检查器」+ 底部代码面板）
与组合编辑器（内嵌独立设计器画布）都是全页编辑器。编辑页只消费：左栏「组件库」分组 + 「管理组件」，
右键「存为组合」由宿主命名后存到后端（`src/screen/component-entry.*`； 的右下角悬浮工坊已退役）。

模型、预览与代码面板三端逐字共享（`screen/component-library.ts`、`component-preview.ts`、`code-editor.ts`
与 `styles/component-library.css`）；列表页与两个编辑器各端用自己框架实现，共用同一套
`data-component-*` / `data-fragment-*` 钩子与冒烟断言。在线制作两类组件，都先体检再发布，无需刷新页面：

- **原子组件**：写规格（可调项按分区声明、数据形状选无 / 单值 / 多行）与渲染函数体，右侧实时预览四态、预览检查器表单、
  显示体检结论（ 原子判定与门禁、 表单范式、渲染代码静态检查）。发布即存为在线物料包
  （后端 `MaterialPackage`，代码是导出 `spec` + `render` 的 ES 模块），经 `host-runtime` 热刷新进物料库；
  可上架 / 下架、复制为新组件、删除（被大屏引用时后端拒绝）。旧模板生成的在线物料包仍按原方式加载。
- **组合组件**：在画布上摆好（容器做外壳、标题用文本），选中后「从选区新建组合」或右键「存为组合」，
  起名归类、看体检（ F 规则）后保存；可用当前选区更新、插入、删除。示例把组合存在 localStorage，
  真实宿主应写入自己的后端。预置「指标卡」只读。

工坊是宿主研发 / 管理员工具：在线代码与宿主页面同源执行，终端租户自助仍需独立的威胁模型。

三端的数据通道都支持四种宿主资源类型，投影形状与绑定角色一一对应：

| resourceType | resourceId | 返回 | 消费物料与绑定角色 |
| --- | --- | --- | --- |
| `demo_metric` | 指标名 | `value`（最新点，表格） | 翻牌器 / 水位图 / 胶囊进度：`value` |
| `demo_series` | 指标名 | `t` + `value`（全量序列，表格） | ECharts 折线/面积/柱状：`dimension` + `measures` |
| `demo_ranking` | `region` / `channel` | `name` + `value`（表格） | 环形图 / 柱状图：`dimension` + `measures`；轮播列表：`columns` |
| `host_image` | 素材 id | 稳定内容 URL（标量字符串） | `base.image`：`static` 标量 |

四种类型同时由宿主自有插件声明为 `dataResourceType` 贡献——这不是可选装饰：一旦
`runtimeContributions` 传给渲染器，未声明的类型会被拒绝，表现为「文档有组件、画布空白」。

### 宿主素材库与图片选择

**后台素材页**：顶栏「素材」或 `#/assets`（三端一致）。公共素材在这里上传、搜索、删除；
「临时素材」筛选展示设计器临时上传的图片、绑定大屏与过期时间。上传按钮只产生公共素材；
临时素材只能从设计器产生。删除仍由后端引用扫描强制，被引用时返回 409 与 `refScreens`。
从应用顶栏「素材」进入；带来源线索时素材页的「返回大屏」回到原编辑页。

**设计器左栏**由三端逐字共享的 `src/screen/asset-library.ts` 渲染：列表只返回公共素材 +
当前大屏临时素材，支持搜索、素材网格、插入/替换/设为背景；管理动作（上传公共素材、删除）
留在后台页。图片 Tab 的「临时上传」把文件写到当前大屏名下，卡片带「临时」标记；临时素材
不进入公共目录，其他大屏的设计器看不到。选择器的临时上传与左栏一致。

左栏宿主内容只填充引擎提供的面板容器：`.host-left-panel-view` 已给到 12px 内边距和
「分组名 / HOST」列头，宿主不要再渲染重复标题或额外外层留白。`asset-library.css` 顶部维护
一份与设计器深色主题一致的本地令牌副本（表面、文本、边框、强调、圆角、间距），左栏与选择器
共用；选择器开在 light DOM 顶层，因此不引用 Engine 私有 Shadow DOM 样式。

组件图片只写入 `host-resource` 身份（`resourceType: 'host_image'` + 素材 id），文档不保存 URL；
`host-data-channel.ts` 按当前 API Base 把它解析成稳定内容 URL，查看页复用同一条解析。临时素材
设为背景时仍走画布背景的 URL 例外；引用扫描同时覆盖组件身份与背景 URL。

检查器的「选择素材」与画布背景的「选择图片」共用统一选择桥：Engine 派发
`base-screen-host-resource-selection-request`，宿主打开同一个素材选择器后调用
`commitHostResourceSelection`；画布背景提交 `url` 变体并把 fit 落到 `cover`，组件提交
`host-resource` 身份。组件目标要求没有 `dataValue` 键（契约禁止两种取值写法并存）。
组件入口只对同时声明 `host-resource` 能力与 `hostResourceSelection: true` 的物料显示
（当前只有 `base.image`）；读数、图表等只消费宿主资源的物料不显示「选择素材」。

**临时素材生命周期**：默认 7 天有效；大屏保存时对仍被文档引用的临时素材续期；删除大屏时
删除该屏绑定且不再被任何屏引用的临时素材；`AssetCleanupService` 每小时回收过期且无引用的
临时素材（仍被引用的会续期）。执行间隔可用 `ASSET_CLEANUP_INTERVAL_MS` 覆盖，`0` 关闭
（测试用）。示例不做鉴权，`screenId` 过滤只是应用层可见性；生产宿主必须把屏幕访问权限与
素材权限一起校验。

素材后端在 `examples/shared-backend/src/assets/`：空表时生成六张演示 PNG；上传只接受
PNG / JPEG / WebP / GIF 并校验文件头；`GET /api/assets` 默认只返回公共素材，`?screenId=`
返回公共 + 该屏临时，`?scope=temporary` 供后台筛选。删除前扫描已保存文档中的 `host_image`
引用与画布背景的内容 URL，被引用时返回 `409 ASSET_IN_USE` 与 `refScreens`。

### 在线物料与自定义组件

组件库的原子组件编辑器是宿主自有的管理员入口（示例不做鉴权，生产必须由宿主接管权限）。
表单生成 ESM 与 Manifest，宿主在发布前 `import()` 校验、发布后 `import()` + `define()` 新
Custom Element，重建 catalog 并调用 `refreshCatalog`——**不刷新页面**：

- **发布代码**：同 `type`、新 build token / tagName / constructor，现有同型组件重挂载；
- **仅更新清单**：保留 constructor 与已挂载节点，只更新名称等 Manifest 字段（演示 manifest-only 分支）；
- **下架/上架**：只改 `libraryVisible`，物料库隐藏但现有组件继续渲染；
- **删除**：被大屏引用时后端返回 `409 MATERIAL_IN_USE` 与 `refScreens`；
- **代码预览**：生成的 ESM 与 Manifest 可在面板里展开查看；后端只持久化，不执行代码。

物料 `type` 使用 `host.online.*` 命名空间（稳定文档身份），`tagName` 是构建产物（每次发布代码
生成新值）。示例的组件模板是宿主生成的最小 KPI 卡；同一套 `refreshCatalog` 也适用于宿主自己
构建的 React / Vue / 原生 ESM 包。发布后包会持久化在 `MaterialPackage` 表，刷新页面或三个前端
之间切换都会重新加载。React / Vue 组合层编辑页继续复用 `HostRuntime.applyOnlineMaterialPackage` /
`removeOnlineMaterialPackage`，经 `bindDesigner` 对当前设计器调用 `refreshCatalog`；热更新后的
catalog 不塞进 `mountOptions.catalog`，避免触发组件重挂载。

## 数据源后台管理

入口：顶栏「数据源」tab 或直接访问 `#/datasources`（三端一致）。列表的**名称列**下方是
datasetId，**点一下即复制**（`navigator.clipboard`；剪贴板不可用时退化为选中文本）。
数据源是**资产**：
类型 → 连接配置 → 测试连通性 → 预览数据 → 被引用情况，最后在设计器的数据源面板里被绑定。

### 四类数据源

| 类型 | 用户填什么 | 取数方式 |
| --- | --- | --- |
| `sqlite` | 受管目录里的 `.db` 文件名 + 表模式（表/列/等值过滤）或 SQL 模式（单条 `SELECT`/`WITH`） | 只读连接 + 命名参数绑定 |
| `rest` | 完整 URL + 0..10 个 header + 0..10 个查询参数声明 | 服务端 `GET`，响应必须是对象数组或 `{rows:[...]}` |
| `static` | 列定义 + 行数据（≤200 行 / 64 KiB，单元格只允许标量） | 直接返回 |
| `builtin` | —— | 6 个内置数据集的代码常量（只读，不可增删改） |

### 状态语义

| 状态 | 含义 | 进设计器目录？ | `describe` / `query` |
| --- | --- | --- | --- |
| `ready` | 最近一次测试成功且字段非空 | ✅ | 200 |
| `draft` | 创建后从未测试成功（含保存时必填参数没有值） | ❌ | 404 `DATASET_NOT_READY` |
| `error`（列表徽标「异常」） | 最近一次测试失败（`lastTest.code` 给分类） | ❌ | 404 `DATASET_NOT_READY` |
| `builtin` | 内置（`ready` 的只读特例，合成状态，不入库） | ✅ | 200 |

> **为什么未就绪是 404 而不是 200 + 空字段**：空字段列表会被渲染器当成「0 列/无数据」，
> 值班员看到的是「这张屏没数据」——这是误导。404 走的是已经建好的降级路径（保留上一帧 +
> 角标 + 状态转离线），这是诚实。目录本来就过滤未就绪的数据源，正常流程绑不到 `draft`；
> 只有手改文档才会撞上，这种时候报错比空表有用。
>
> `ready` 之后**运行时**失败（库被删、SQL 报错、上游 500）**不会**被改写成 `NOT_READY`：
> 它按原错误码返回，由宿主映射 `HOST_DATASET_UNAVAILABLE` 并保留上一帧——否则会把人误导去
> 管理页重测。

### 安全边界（SQLite）

| 边界 | 行为 |
| --- | --- |
| 只读 | 首 token 必须是 `SELECT`/`WITH`；`INSERT/UPDATE/DELETE/REPLACE/CREATE/DROP/ALTER/VACUUM/REINDEX/ATTACH/DETACH/PRAGMA` 整词拒绝 → 400 `READONLY_VIOLATION`。连接本身也是 `readOnly:true`，写操作被驱动二次拒绝（执行后文件 SHA-256 与 mtime 不变） |
| 单语句 | 只有词法 `normal` 态的分号才是分隔符：`SELECT ';'`、`SELECT 1 -- ; DROP` 都合法；第二条语句 → 400 `MULTI_STATEMENT` |
| 行数与体积 | 未写 `LIMIT` 也最多 500 行；结果 ≤1 MiB；超限只标 `truncated`，不报错 |
| 超时 | 单次 3 s，超时 `SIGKILL` 执行子进程 → 422 `QUERY_TIMEOUT`；主进程与其它查询不受影响 |
| 路径 | 只能选受管目录内的 `.db` 文件名：`^[\w.-]+\.db$` + `realpath` 父目录比较（挡符号链接）+ 宿主库 basename 黑名单（`screens.db`/`test.db`/`smoke-*.db`）。错误与响应里不含任何绝对路径 |
| 受管目录 | `examples/shared-backend/data/datasources/`。**必须是独立子目录**：`data/` 里放着宿主自己的库，把 `data/` 当受管目录等于把 `Screen` 表（含全部大屏文档）暴露成可选数据源；启动时会断言「受管目录 ≠ `data/`」 |
| 语法 | 注释未闭合、引号未闭合、空语句 → **400 `INVALID_SQL`**（责任在提交表单的人，与"这次查不出"分开）；`?`/`$x`/`@x` 占位符 → 400 `UNDECLARED_PARAMETER`（只支持 `:name`） |
| 二进制列 | `BLOB` 列在表结构接口里标 `supported:false`、UI 不可勾选；SQL 模式结果里出现二进制列 → `INVALID_SHAPE`（预览/测试是 200 + `ok:false`，保存则落 `error`） |

REST 侧：只允许 `http:`/`https:`（含重定向目标）、8 s 预算、最多 3 跳重定向、响应体 1 MiB，
错误五分类 `UNREACHABLE` / `UNAUTHORIZED` / `UPSTREAM_ERROR` / `INVALID_SHAPE` / `INVALID_REQUEST`。

header 的校验（在**发请求之前**，失败一律 400 `INVALID_REQUEST`，不会落到 fetch 层被误判成
`UNREACHABLE`）：名字必须匹配 RFC 7230 token（≤128 字符）；**值里不允许出现 `\r` / `\n`**
（CRLF 注入）；值长度 ≤4096 字符。

### 放一个自己的库进去

```bash
cp my-data.db examples/shared-backend/data/datasources/
# 回到管理页 → 新建 → SQLite → 点「刷新」→ 下拉里出现 my-data.db
```

`workshop.db` 是**启动时幂等生成**的演示库（`devices` 24 行 / `work_logs` 600 行 /
`device_photos` 含 BLOB / 视图 `v_fault_devices`），随服务启动出现在下拉里；
它不进 Git（`*.db` 被忽略），文件已存在则跳过生成，所以你在里面加的表不会被覆盖。

### 接口

| # | 方法与路径 | 说明 |
| --- | --- | --- |
| 1 | `GET /api/datasources?type=&query=&limit=&offset=` | `{items,total,catalogVisibleCount}`；内置 + 自建，自建在前（`updatedAt` desc）、内置置底 |
| 2 | `GET /api/datasources/:datasetId` | 详情；header 只给 `{name, valueMasked:'••••••••', hasValue}`，SQLite 只给文件名 |
| 3 | `POST /api/datasources` | 201；**保存即取数一次**，成功且字段非空 → `ready`，失败 → `error`（不阻塞保存） |
| 4 | `PUT /api/datasources/:datasetId` | 同上；`type` 不可改；header 传空串/掩码 = 保留原值 |
| 5 | `DELETE /api/datasources/:datasetId` | 被引用 → 409 `DATASOURCE_IN_USE` + `refScreens`（不级联、不改别人的文档） |
| 6 | `POST /api/datasources/test` | 草稿配置，不落库；**配置/安全类错误 4xx**、**连通性错误 200 + `ok:false`**（见下方分界说明） |
| 7 | `POST /api/datasources/:datasetId/test` | 用库里的配置（含真实 header 原值）测试并落状态 |
| 8 | `POST /api/datasources/preview` | 草稿预览：`rows` ≤20、`rowCount` ≤500（真实行数）；错误分界同 #6 |
| 9 | `GET /api/datasources/database-files` | 受管目录内的 `.db`（排除宿主库） |
| 10 | `GET /api/datasources/database-files/:name/tables` | 表/视图 + 列（`supported:false` = BLOB） |

`/test` 与 `/preview` 的**失败分两类**（前端据此决定"改表单"还是"再试一次"）：

| 类别 | HTTP | 错误码 |
| --- | --- | --- |
| 配置 / 安全类 | **4xx**（`{error,message}`） | `PATH_NOT_ALLOWED`、`READONLY_VIOLATION`、`MULTI_STATEMENT`、`UNDECLARED_PARAMETER`、`MISSING_PARAMETER`、`TABLE_NOT_FOUND`、`UNKNOWN_COLUMN`、`DUPLICATE_COLUMN`、`INVALID_REQUEST`、`TOO_LARGE`、`INVALID_SQL` |
| 连通性 / 上游类 | **200 + `ok:false`** | `UNREACHABLE`、`UNAUTHORIZED`、`UPSTREAM_ERROR`、`INVALID_SHAPE`、`QUERY_TIMEOUT` |
| 契约路由 `/api/datasets/:id/query`（对照组） | 运行时失败按 **5xx**，**`QUERY_TIMEOUT` 为 500** | 宿主把 400/422 映射成 `HOST_DATASET_PARAMETER_INVALID`、5xx 映射成 `HOST_DATASET_UNAVAILABLE`；超时给 422 会让屏上显示「参数错误」，把人引去改参数 |

> 早先两类都是 200，前端只能靠 `code` 猜"是表单错了还是接口没通"；而且越权路径
> 给 400。现在「你提交了不允许的配置」是 4xx，「这一次没测通」仍是 200。
> `POST /api/datasources/:datasetId/test`（用**已存配置**测试）与 `/test` **同一套口径**：
> 它只是配置来源不同（库内 vs 请求体），语义都是"执行一次探测"。

绑定侧（设计器/查看器走这条）：

- `GET /api/datasets` 的目录 = 6 个内置 + 全部 `ready` 的自建（`groupId: 'custom'`，分组名
  「自定义数据源」）；按游标分页，`limit`（≤50）只是单页上限，响应携带 `nextCursor`，
  把 `cursor` 原样带回即可取下一页——上千条目录也不会一次塞给设计器。
- `catalogVisibleCount` = 实际进目录的自建条数（`ready` 且字段非空）。目录已不再截断，
  管理页只展示总数。
- `GET /api/datasets/:id` 与 `/:id/query`：未就绪 404 `DATASET_NOT_READY`；`query` 接受该数据源
  **声明的参数名**，响应键集严格为 `{fields, rows, totalRowCount}`。

### 已知限制

- 页面上**不提供上传** `.db`（要手工放进 `data/datasources/` 再点刷新）；P1。
- 只接 SQLite：MySQL/Postgres/ClickHouse 等外部驱动需要连接串、凭据与连接池，本轮不做。
- REST 源在「表单未改动 + header 是掩码」时，**预览**拿不到明文 header（`/preview` 只吃草稿
  配置）——这类源请用「测试连接」（`#7` 用库内原值）。抽屉里对未改动的表单会自动选这条路径。
- 编辑被引用的数据源时若字段集合变化，会先弹二次确认；保存**不阻止**，运行时按
  `HOST_DATASET_BINDING_INVALID` 降级（保留上次值 + 角标），需要到大屏里重新绑定。

## 验收项追溯

只列**实际有断言**的覆盖点。「三端 smoke」指三个 `scripts/smoke.mjs` 里同构的段落；
「根测试」指 `tests/examples/*.test.ts` 与后端 jest。

| 项 | 覆盖位置 | 断言要点 |
| --- | --- | --- |
| 1 | 后端 `datasets.service.spec` + e2e | `?query=告警` 只命中 `monitor.alarms`，`groups` 长度 1 |
| 2 | 后端 `datasets.service.spec` + e2e | `describe` 5 字段 / 2 参数 / 3 个 allowedValues |
| 3 | 后端 `datasets.service.spec` + 根测试 | `describe.fields` 与 `query.fields` 逐字段相同；绑定字段是数据集字段的子序列 |
| 4 | 三端 smoke（B 段） | dataset query 串含 `line=LINE-B`，无 `[object Object]` |
| 5 | 三端 smoke（A 段） | 三个 `dataset` 组件各 1 次 query；`production.*` 变量不产生网络请求 |
| 6 | 三端 smoke（C 段） | 点选择器 → 该数据集出现新的 `line=LINE-B` query |
| 7 | 三端 smoke（A 段） | `demo_*` 请求数在首屏稳定（不被新链路挤掉） |
| 8 | 三端 smoke（A/B 段） | 告警 query 串同时含 `line`/`window`/`level` 三个参数 |
| 9 | 三端 smoke（`tickNow`） | `tickNow()` 后请求数增加（读数变化由 `clock` 变量承载） |
| 10 | 三端 smoke（F 段） | hidden 期间 `tickNow()` 不发请求；恢复 visible 后补一次 |
| 11 | 未覆盖 | 需要 Playwright 挂起请求 + 并发去重，属人眼/后续专项 |
| 12 | 三端 smoke（C/E 段）+ 根测试 | 屏上联动走蓝图；HTTP 层 400 由后端 e2e 断言 |
| 13 | 三端 smoke（E 段） | 成功后注入 500：保留上一帧 + 角标 + 离线 chip（连续两次采样） |
| 14 | 三端 smoke（D 段） | LINE-C：0 格 + 空文案 + 无角标 + 仍在线 |
| 15 | `plugins/plugin-materials/tests/board/values.test.ts` | 越界读数不改数：`clampPercent(120)=100`（液面）但对 `formatWaterLevelLabel(120,1)` 断言文本 `120.0%`。原写 `gauge`，本轮 `gauge` 未实现，由 `water-level` 承载同一条规则 |
| 16 | `tests/examples/host-catalog-port.test.ts` | 来源求值抛错时端口返回失败诊断而非 reject；渲染器把实例记为 error、变量沿用 `initialValue`，整屏照常渲染 |
| 17 | `plugins/plugin-materials/tests/board/{status-grid,pipeline}.test.ts` + `tests/best-practices/dataset-material-best-practice.test.ts` | 字段不存在、角色不存在、字段数越界 → `HOST_DATASET_BINDING_INVALID`；根测试只做**正向**校验，负例在物料测试与 best-practices 里 |
| 18 | `tests/best-practices/dataset-material-best-practice.test.ts`（`dataset binding value type gate`） | 角色 `valueTypes` 不含字段实际类型 → 拒绝：把 `stages` 的 `throughput`(number) 换成 date 字段必须失败，换回 number 必须通过（对照组排除"因别的原因失败"） |
| 19 | 根测试 `tests/examples/board-monitor-document.test.ts` + 后端 `screens.service.spec` | 四种 dataSource 各 ≥1（含 6 个 `variable` 组件）、6 个变量、3 条种子 |
| 20 | `pnpm verify:examples` | 三端各自跑同一组断言，且 tile/节点/行数/请求串完全一致 |
| 蓝图规则静态校验（数据源选择的下游） | `tests/examples/board-monitor-document.test.ts` | 每条规则的 `componentId` / `variableId` / `eventName` 都存在，`eventName` ∈ 该物料 manifest 的 events |

### 数据源后台管理

| 项 | 覆盖位置 | 断言要点 |
| --- | --- | --- |
| 21 | 三端 smoke（G 段） | 顶栏「数据源」→ `#/datasources`、tab `aria-current=page`、点「大屏」回 `#/`、直接访问可达 |
| 22 | 三端 smoke（G 段） | 11 行（6 内置 + 2 基础示例 + 3 空气质量）、表头 7 列、播种 REST 徽标「草稿」/ 播种静态「就绪」、内置 6 行在末尾且无编辑/删除、`scrollWidth <= clientWidth` |
| 23 | 三端 smoke（G 段） | 搜索「示例」=2、筛选「内置」=4、SQLite + 不存在的关键词 → 空态 + 「清空筛选」→ 回 6 行 |
| 24 | 三端 smoke（H 段） | 新建 REST（地址用脚本的 `API_BASE`，不硬编码 3000）→ 测试 `rowCount=12`、字段恰 `t/device/value` 且 `value` 为 number → 保存「就绪」→ 目录命中；**编辑器绑定**用 API 克隆监控屏文档改绑后，查看页出 12 格 |
| 25 | 三端 smoke（I 段） | 表模式 `workshop.db`/`devices`/勾 `id,name,status` → 预览 20 行 → 保存「就绪」+ `configSummary='workshop.db · devices'` → 目录 `groupId=custom` → 改绑后查看页 24 格、契约查询首行 `id` 非空 |
| 26 | 三端 smoke（I 段） | SQL 模式 + `:status`（默认 `fault`）→ 预览全 `fault`；保存后固定值 `running` 的屏 12 格、变量（`dsStatus` 初值 `fault`）的屏 6 格，且 `?status=running` 查询结果全 `running` |
| 27 | 三端 smoke（J 段） | 地址 `http://127.0.0.1:9/none` → 测试文案含「地址不可达」+「检查 URL」→ 保存仍成功、列表徽标为「异常」 |
| 28 | 三端 smoke（J 段） | 静态 30 行 → 预览表 20 行 + 「共 30 行」；`work_logs` 600 行 → 「已截断至 500 行」 |
| 29 | 三端 smoke（K 段） | 删除被引用 → 「无法删除」+ 引用屏名 → 「去解绑」→ `#/screens/<id>/edit` 且编辑器加载 → 返回列表该行仍在 → 「知道了」关闭 |
| 30 | 三端 smoke（G 段） | 内置行点「测试连接」→ 「内置数据集，无需连接」 |
| 31 | 三端 smoke（L 段） | 带 `X-API-Key` 新建后页面文本不含明文；编辑抽屉值留空且占位 `••••••••`；SQLite 摘要不含 `data/` 或盘符 |
| 32 | 三端 smoke（L 段）+ 根测试 | 取消勾选 `status` 保存 → 「字段变化会影响 N 张大屏」+ 屏名 → 「仍然保存」→ 查看页标题仍在（不白屏）、灯阵 0 格 + `Host dataset binding is invalid.`；根测试用物料真实 role 断言 `HOST_DATASET_BINDING_INVALID` 的正反例 |
| 33 | 根测试 `tests/examples/datasource-contract.test.ts` | 内置条目取自 `DATASET_DEFINITIONS`、自建参数取自 `parametersToDefinitions` → 过 Entries/Definition/Tabular 三个解析器；`description:null` 合法、空串非法、tabular 多一个键非法 |
| 34 | 根测试 `tests/examples/vanilla-datasource-route.test.ts` | `#/datasources` 与 `?type=sqlite` 命中；`#/datasources/x` not-found；`#/screens/:id/edit`、`?line=` 行为不变 |
| 35 | 根测试 `tests/examples/datasource-binding.test.ts` | `custom.*` 文档通过 `parseScreenDocument`；绑定字段都在 `fields` 内 → 通过，缺字段/角色不足 → `HOST_DATASET_BINDING_INVALID`（角色取自 `PLUGIN_BOARD_STATUS_GRID_MANIFEST`，不手抄） |

### 素材后台与临时上传

| 项 | 覆盖位置 | 断言要点 |
| --- | --- | --- |
| 36 | 三端 smoke（N 段） | `#/assets` 导航高亮、6 条公共种子、公共素材上传/删除、临时素材空态 |
| 37 | 三端 smoke（N 段） | 设计器临时上传后卡片带「临时」标记；插入并保存后文档只含 `host_image` 身份；后台临时筛选显示绑定大屏 |
| 38 | 三端 smoke（N 段）+ `assets.e2e-spec` | 被引用的临时素材删除返回 409 + `refScreens`；保存大屏后续期 |
| 39 | 三端 smoke（N 段）+ `assets.e2e-spec` | 删除大屏后该屏未再引用的临时素材被清理；过期 sweep 不删除仍被引用的素材；公共素材不受影响 |
| 40 | 根测试 `host-asset-library.test` | 三端共享文件逐字一致；上传校验、来源标签、409 引用屏解析 |

### 组件库

| 项 | 覆盖位置 | 断言要点 |
| --- | --- | --- |
| 41 | 三端 smoke（O 段） | `#/components` 导航高亮；初始统计「原子组件 0 · 组合 1」，预置「指标卡」在列表 |
| 42 | 三端 smoke（O 段） | 从模板新建 → 自动存草稿 → 发布 → 回到列表能看到该原子组件（物料包已热刷新） |
| 43 | 三端 smoke（O 段） | 编辑页左栏有「组件库」分组与「管理组件」；点击进入 `#/components` 且带「返回大屏」 |
| 44 | 三端 smoke（O 段） | 新建组合 → 组合画布展开 2 个根组件 → 保存 → 回到列表能看到该组合 |

> 未列出的子项（配色对比度、字号、动画节奏等纯视觉项）由人眼验收，不进自动化。

## 分层与职责

- **后端**负责存储、检索、并发控制（revision 乐观锁）与数据查询；不理解文档内部结构。
- **前端**负责页面、路由、状态与宿主侧适配器（项目存取、数据通道、宿主物料）。
- **Base Screen**负责当前实例内的 canonical 文档编辑与渲染——它不碰网络、不实现存储。

## 相关入口

- [基座特性矩阵](../tooling/verification/browser-harness/cases.html)：人眼逐项验证入口（`pnpm dev:browser-harness`）
- [仓库分层与检查门禁](../AGENTS.md)：包边界、依赖规则与验证命令

## 示例智能体：一句话生成大屏

共享后端内置一个最小智能体（`src/agent/`）：模型只输出**意图层 IR**（标题、指标带、栅格与主区 + 侧栏的区域、
每块用什么组件与数据），组件树由**宿主前端**用 `host-kit` 的意图层（`parseScreenIntent` →
`compileScreenIntent`，含布局求解与「外壳 + 原子物料」组合）按**宿主设计器的实时目录**确定性编译，
非法结构进不来。设计器路径（`/agent/act`、`/agent/act/stream`、`/agent/candidate`）后端只做
「模型 ⇄ IR」，把模型原文原样交给宿主；`POST /agent/generate`（首页「用智能体新建」，生成后直接落库）仍由后端
编译（`agent-compose.ts`，CJS 工程引不了 ESM 的 host-kit），与 host-kit 的编译器靠根级等价测试
`tests/examples/agent-compose-equivalence.test.ts` 防漂移，待创建流程也改成前端编译后一并删除。

```bash
curl -X POST http://127.0.0.1:3000/api/agent/generate \
  -H 'content-type: application/json' \
  -d '{"topic":"华东渠道库存与周转的经营会大屏"}'
```

### 组件与素材从哪来（目录驱动）

- 编辑页每次提交意图时，宿主把**当前设计器目录**压成摘要随请求带上（`src/screen/agent-catalog.ts`，
  三端逐字一致）：物料 `type` / 名称 / 数据形态 / 参数（含枚举）/ 绑定角色 / 默认值，外加
  `/api/assets?screenId=` 返回的可用素材。目录读的是 `runtime.catalog`——官方物料、宿主自有物料、
  **在线物料包** 与插件贡献合并后的那一份，所以刚发布的在线组件、刚上传的素材，
  下一句话就能用上，不需要导出快照或重启后端。
- 模型只负责「用哪个组件、放几列、给什么数据」：`blocks[]` 里的 `type` 必须来自目录，
  `span` 是四列栅格里占几列；数据型组件给 `table`（列 + 行），值型组件给 `text` 或 `assetId`。
- 编译器（`host-kit` 的 `compileScreenIntent`，`agent-compose.ts` 是它在后端的等价副本）不认识任何具体 `type`：它按物料 manifest 声明的
  `staticData.kind` 决定要不要数据、按 `dataBinding.roles` 把列分到绑定角色、按 `defaultStyle`
  起样式，只叠加一层设计令牌（字号 / 字重 / 文字色）。目录里没有的 `type` 直接判整份失败
  （`failure: AGENT_SPEC_INVALID`），不猜、不替换成别的组件。
- 素材走 `host-resource` 身份：文档里只写 `dataSources` + `data-source-field` 引用，
  不写任何 URL；素材 id 不在宿主清单里同样整份拒绝。响应里的 `materials` 列出实际用到的
  物料类型，`catalogSource` 说明这次用的是宿主目录（`client`）还是兜底目录（`fallback`）。
- 不做目录/素材的静态快照：目录只存在于浏览器运行时，落盘快照必然滞后于在线物料的发布与下架。

### 交互与失败

- 三个编辑页的右栏「意图书写面」都已接线（`src/screen/host-intent.ts`，三端逐字一致）：
  一句话 → 整屏走 `POST /agent/act/stream`（修复时走 `/agent/candidate`）、选中组件走 `POST /agent/edit` → 后端回模型原文，
  宿主本地解析、编译、审计后编成提案（组件补丁走原有路径），进右栏「智能体」页签逐条采纳才写入；
  解析丢掉的项、版面放不下、审计不过、引擎拒绝都由宿主带着「上一轮原文 + 按模型路径整理的诊断」回去要修复，最多 2 轮；提案理由会写明走的是模型还是确定性兜底，兜底时
  给出原因（未配置模型、模型输出未通过校验等）；组件作用域只接受选区内组件的 `props` / `style`
  与文本补丁，越界或重复的补丁整份丢弃，已绑数据的文本不会被换成内联值。
- 整屏候选带来的数据源实例会随提案一起替换（id 冲突时重新编号并回写引用），只保留被保留组件
  仍引用的旧实例；否则组件里的 `data-value` 引用会指向不存在的实例，被引擎整批拒绝。
- 配置：`examples/shared-backend/.env.local`（已被 `.gitignore` 忽略），变量
  `AGENT_LLM_BASE_URL` / `AGENT_LLM_API_KEY` / `AGENT_LLM_MODEL`。
- 未配置模型时退回确定性结构（同样按目录挑组件，没有素材就不画图片块，数值位只画占位），
  响应里的 `mode` 会如实标 `deterministic`，并带 `failure: AGENT_NOT_CONFIGURED`。
- 模型调用失败（空闲超时、上游 HTTP 错误、断连、空响应）不再退回确定性结构：客户端对超时 / 429 / 5xx
  重试一次后仍失败，就返回错误（超时 504，其余 502，`error` 为失败码），不交候选、不落库
  。意图书写面把 `message` 原样显示给用户。
- 整屏生成走 `POST /agent/act/stream`（SSE）：事件为 `status`（`thinking` / `writing`）、`skeleton`（标题、副标题、
  风格与版面骨架）、`item`（位置路径 + 值）、`result`（模型原文）。骨架先挂成「生成中」草案，指标与块逐个原位填入
  （帧在宿主前端本地编译），完成后照常采纳；「取消生成」会中止请求并经 signal 中止上游模型调用。
