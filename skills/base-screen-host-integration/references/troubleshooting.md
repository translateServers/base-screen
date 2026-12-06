# 宿主接入排查

先读取宿主当前安装版本的公开类型与诊断，再决定改代码。不要通过修改 `node_modules/base-screen/dist/_internal/*` 或 Designer Shadow DOM 绕过契约。

## 安装与模块解析

### 找不到 `base-screen/contracts` 或其他子路径

检查：

1. `package.json` 是否声明了 `base-screen` 依赖，而不是仅依赖某个桥接包。
2. 锁文件与 `node_modules` 是否同步；重新执行宿主包管理器的安装命令。
3. 当前版本的 `node_modules/base-screen/package.json` 是否导出该子路径。
4. 是否错误导入 `@base-screen/contracts`、`@base-screen/sdk` 等内部包。公开消费者只导入 `base-screen/*`。
5. TypeScript 是否使用 `NodeNext`、`Bundler` 等能读取包 `exports` 的模块解析；不要用旧版 `node` 解析去推断 ESM 子路径。

### `require` 失败或在服务端渲染时报错

Base Screen 是浏览器 ESM 包，不支持 CJS `require` 和 SSR。把文档解析、存储与 API 调用放在服务端可以，但 Designer/Viewer 必须在浏览器客户端组件中动态导入或挂载。

## 挂载与生命周期

### 元素存在但一直显示骨架

按顺序检查：

1. `mountDesigner` / `mountViewer` 的 Result 是否为 `ok`。
2. catalog 是否已提交；Designer 骨架闭合依赖 catalog。
3. 文档是否已经解析成功并传入本次挂载。
4. 容器是否在调用挂载前已连接到 DOM，是否具有可解析高度。
5. 是否在 React `StrictMode` 或 Vue 热更新中重复创建、卸载共享 runtime。
6. `onDiagnostics` 是否收到 `mountPhase`、`instanceAvailable` 和 `recovery`；按恢复建议处理，不要只吞掉 diagnostics。

### 页面切换后旧元素或监听仍存在

页面组件应释放挂载句柄，不要释放共享 runtime。检查路由离开、组件卸载和应用退出三个生命周期：

```ts
const cleanup = handle.on('base-screen-change', onChange);
const cleanupResource = handle.onDispose(() => resource.dispose());

// 页面卸载
await handle.dispose();

// 应用退出
await runtime.dispose();
```

不要只调用 `element.remove()`；这会绕过句柄清理。也不要每次页面切换都 `runtime.dispose()`，否则下一个页面无法复用 manager、catalog 与在线物料。

### 第二个 Designer 无法挂载

一个完整 runtime 只支持一个 Designer 会话。并行编辑使用独立 runtime；多个 Viewer 可以共享同一个 runtime。若复用已有 runtime，先释放当前 Designer 句柄，再绑定新实例。

### React/Vue 修改 `mountOptions` 后没有生效

只有 catalog 新引用会热刷新。端口、项目适配器、children 和其他初始化选项需要改变 `remountKey` 或框架 `key` 重新挂载。不要把重新赋值端口当成热更新。

## 文档与保存

### 文档解析失败

先输出完整诊断路径与错误码，不要只展示第一条消息。常见原因：

- 旧版本文档未迁移。
- 组件 `type` 不在当前 catalog。
- `dataValue`、`dataBinding`、变量或数据源实例形状不匹配。
- Blueprint 引用了不存在的组件、变量或状态锚点。
- 画布尺寸、组件数量、文档体积超过契约上限。
- 写入了函数、`undefined`、DOM、凭证或非 JSON-safe 值。

修复应回到生成文档的代码或迁移逻辑。不要通过删除未知字段、关闭严格校验或直接改内部 Store 来绕过。

### 保存一直冲突

冲突表示服务端 revision 已变化。正确流程是重新加载最新项目、审查差异、由用户决定保留或合并，然后基于新 revision 再次保存。不要自动覆盖服务端文档，也不要把 revision 重置为 1。

### 离开页面后改动丢失

Base Screen 不自动保存。宿主需要显式保存入口，或自行实现自动保存、冲突处理和卸载异步任务管理。仅监听变更事件而没有保存按钮，不代表改动已持久化。

### 直接文档模式与项目模式行为不一致

绑定 `projectAdapter` 后，加载、保存、revision 和冲突由项目控制器负责；此时不要同时直接设置 `document`。直接文档模式适合宿主完全自管文档，不提供项目会话的完整生命周期语义。

## 数据与变量

### 组件显示离线但页面没有报错

检查物料是否声明了数据能力、绑定角色是否完整、资源类型是否在 runtime contributions 中声明、宿主端口是否返回合法结果。渲染失败可能被 Viewer 的 `skip` 策略隔离；宿主应消费 `base-screen-diagnostic` 或挂载诊断浮层，避免静默空白。

### 同一数据集被重复查询

确认多个组件是否错误地各自创建了组件级数据源实例。需要共享查询时，在文档级 `dataSources` 声明一个实例，让组件通过 `dataValue` 引用同一实例。请求身份是数据源实例，不是组件。

### 数据集目录为空或分页异常

检查 `list` 是否错误返回了 `groups`、是否缺少 `nextCursor`、是否把全部数据一次性返回。目录分页每页 50 条；游标必须原样回传。搜索、分组和翻页不要各自维护平行状态机。

### 取消请求后结果仍更新页面

宿主业务函数必须把 `AbortSignal` 传给底层请求。即使业务层不支持真正中断，`base-screen/host-kit` 也会丢弃取消后的迟到响应；不要在 helper 外再自行把结果写进 UI。

### 推送断线或数据过期

检查订阅首个事件是否为 snapshot、游标是否单调、重连是否复用原订阅、最后一个订阅者离开后是否延迟关闭。推送 Transport 与鉴权由宿主负责；不要用轮询结果覆盖更新推送状态。

## 物料与插件

### 自定义物料没有出现在物料库

检查：

1. 物料是否注册成功，Result 是否为 `ok`。
2. catalog 是否包含该条目。
3. `libraryVisible` 是否被设为 `false`。
4. 物料类型是否与已有类型冲突。
5. 是否把内部 catalog 对象传给 runtime，而不是公开 catalog 条目。
6. 目录刷新是否失败并保留旧目录；查看 `onDiagnostics`。

### 物料渲染尺寸不正确

物料只能绘制内部内容，不能写宿主元素的 `width`、`height`、`opacity` 或 `transform`。检查桥接层是否给根元素设置了固定尺寸，或把文档几何又写回 model。几何由渲染器统一应用。

### React/Vue 物料样式缺失

框架桥接不会自动把宿主全局样式传播进所有 Shadow DOM。使用内联样式、scoped 样式注入、宿主公共令牌或桥接层样式传播。不要依赖 Designer 内部 `--designer-*` 令牌；宿主公共样式面是 `base-screen/host-tokens.css`。

### 插件命令或面板不可用

命令和面板必须同时满足：Manifest 已声明、插件已激活、宿主授予所需能力、运行时提供了对应端口。未授权时设计器可能显示禁用或诊断，这是失败关闭行为，不是渲染 bug。

### Blueprint 动作执行失败

检查能力 id 是否来自 `SCREEN_BLUEPRINT_CAPABILITY_IDS`、是否传入 `blueprintCapabilities`、插件是否声明对应 action、宿主是否实现动作端口。作者面允许编辑未授权节点，但运行时会拒绝执行。

## 性能与 bundle

### 只读页面体积过大

只读页面使用 `base-screen/viewer`，不要从根入口导入 Designer。按需注册物料，避免静态导入全部官方物料或无关插件。安装依赖体积与浏览器 bundle 体积是两个维度，应分别检查构建产物。

### 大目录卡顿

目录使用游标分页，每页 50 条；不要一次渲染数千条 DOM。宿主列表页使用服务端筛选与分页，设计器目录使用引擎分页协议。图表等重型依赖按需加载，不要进入首屏闭包。

## 提交问题前的证据

向 Base Screen 维护者报告问题时，提供：

- `base-screen` 版本、包管理器版本、浏览器版本。
- 宿主框架与构建工具版本。
- 最小复现代码，只使用公开入口。
- 完整诊断对象与 `mountPhase` / `recovery` 上下文。
- 脱敏后的 Screen Document JSON 和 catalog 条目。
- 预期行为、实际行为、稳定复现步骤。
- 不包含凭证、真实业务数据或内部服务地址。
