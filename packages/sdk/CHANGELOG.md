# @base-screen/sdk

## 0.2.4

### Patch Changes

- a728b6a: 为页面与弹窗提供独立蓝图，并支持通过蓝图在平级画布目标之间切换或打开弹窗；保留旧的组件局部画布文档兼容。
- faf6719: Add validated in-place Viewer document frame updates for host-managed agent streams.
- Updated dependencies [a728b6a]
- Updated dependencies [faf6719]
  - @base-screen/contracts@0.3.1
  - @base-screen/core@0.3.1
  - @base-screen/engine@0.3.1
  - @base-screen/plugin-core@0.2.3
  - @base-screen/renderer@0.2.2
  - @base-screen/material@0.2.2
  - @base-screen/plugin-manager@0.2.2
  - @base-screen/plugin-sdk@0.3.3

## 0.2.4-rc.2

### Patch Changes

- a728b6a: 为页面与弹窗提供独立蓝图，并支持通过蓝图在平级画布目标之间切换或打开弹窗；保留旧的组件局部画布文档兼容。
- Updated dependencies [a728b6a]
  - @base-screen/contracts@0.3.1-rc.2
  - @base-screen/core@0.3.1-rc.2
  - @base-screen/engine@0.3.1-rc.2
  - @base-screen/plugin-core@0.2.3-rc.2
  - @base-screen/renderer@0.2.2-rc.2
  - @base-screen/material@0.2.2-rc.2
  - @base-screen/plugin-manager@0.2.2-rc.2
  - @base-screen/plugin-sdk@0.3.3-rc.2

## 0.2.3

### Patch Changes

- 修正插件物料在自定义 Custom Element 注册表中的注册路径，统一数据处理器的 `data.process` 声明与授权，并校验插件处理器返回的 JSON-safe 结果。
- Updated dependencies
  - @base-screen/plugin-core@0.2.2
  - @base-screen/plugin-sdk@0.3.2

## 0.2.2

### Patch Changes

- 8158217: 意图输入区支持上传参考图：参考图落到宿主临时素材，作为多模态输入随整屏请求发给模型。
  模型按参考图输出绝对定位的自由版面（`items`），宿主按目录物料编译、审计后走既有整屏提案；
  意图引用新增 `image` 类别，数值参数范围随目录上送并在编译时夹取值。
- 78d03ad: 组件工坊：新增框架源码物料（F 级）的事件出口 `emit` / `bsEmit`，规格新增作者自定义分组
  `customSections`。
- 8158217: 组件规格的显示条件扩到与编辑器描述符同一套操作符：`visibleWhen` 除了既有的 `equals`，
  还可以写 `neq` / `in` / `not-in` / `exists` / `not-exists`。
- 8158217: 插件命令新增 `menu.file` 贡献位置与可选 `icon` 菜单图标；Vue 示例的资产包导入/导出入口
  改由宿主 `host-app.asset-bundle` 插件命令提供，移除引擎专用的 `assetBundleActions` 配置。
- Updated dependencies [78d03ad]
- Updated dependencies [8158217]
- Updated dependencies [8158217]
  - @base-screen/plugin-sdk@0.3.1

## 0.2.1

### Patch Changes

- Updated dependencies [5e27baa]
- Updated dependencies [7bfdce9]
- Updated dependencies [6deb116]
- Updated dependencies [d90e53e]
- Updated dependencies [1d6b802]
- Updated dependencies [6024825]
- Updated dependencies [d90e53e]
- Updated dependencies [3d0f236]
- Updated dependencies [cb20d1f]
- Updated dependencies [82cdf39]
- Updated dependencies [2dd17d3]
- Updated dependencies [e0fa844]
- Updated dependencies [f006a00]
  - @base-screen/contracts@0.3.0
  - @base-screen/core@0.3.0
  - @base-screen/engine@0.3.0
  - @base-screen/plugin-sdk@0.3.0
  - @base-screen/material@0.2.1
  - @base-screen/plugin-core@0.2.1
  - @base-screen/plugin-manager@0.2.1
  - @base-screen/renderer@0.2.1

## 0.2.0

### Minor Changes

- aa547bf: 长连接数据源契约。只有契约与校验，运行时订阅在后续切片实现。

  - 文档：`updatePolicy.mode` 新增 `'push'`，可带 `fallbackIntervalSeconds`（断线回退轮询，1..86400 秒）
    与 `retain: { rows?, seconds?, timeField? }`（保留窗口；`seconds` 与 `timeField` 必须成对）。这两个字段只属于 `push`；
    `url-query` 来源禁止 `push`。JSON Schema 同步更新。旧版本解析器会拒绝含 `push` 的文档。
  - 宿主端口：`ScreenHostResourcePort` 与 `ScreenHostCatalogPort` 新增可选 `subscribe(request, sink, { signal, context?, retain? })`，
    同步返回 `ScreenParseResult<null>`；新类型 `ScreenSourcePushEvent`（`snapshot` / `append` / `invalidate` /
    `status` / `heartbeat`）、`ScreenPushCursor`、`ScreenSourceConnectionStatus`、`ScreenSourcePushSink`、
    `ScreenHostSubscribeOptions`、`ScreenHostCatalogSubscribeRequest`。`validateScreenDesignerHostAdapter`
    要求出现的 `subscribe` 必须是函数。
  - 能力声明：资源类型贡献 `dataResourceType.delivery` 与 `ScreenHostCatalogDescriptor.delivery`
    （`{ push?: { append?, inactivityTimeoutSeconds? } }`），新导出 `listScreenSourceDeliveryIssues`、
    `normalizeScreenSourceDelivery`、`supportsScreenSourcePush`。
  - 物料数据状态 `ready` 分支新增可选 `stale?: true`；执行触发器新增 `'push'`；观察事件新增
    `subscribed` / `unsubscribed` / `pushed` / `connection` / `resync` 及可选 `cursor`、`connection` 字段。
  - engine：数据源实例视图的 `updatePolicy` 改用契约类型 `ScreenUpdatePolicy`。

- 15666a6: `refreshCatalog(catalog, { materialLibraryGrouping })`：配置了物料库分组的宿主新增或下架物料时，分组随 catalog 一起交换并按新 catalog 校验，二者同一次全有或全无；新增公共类型 `BaseScreenMaterialCatalogRefreshOptions`（P2）。
- 9831915: 移除设计器的对比度守卫：底栏「对比度」条目与详情弹层、画布文本对比度测量与修复预览一并删除。公开 API 去掉
  `BASE_SCREEN_GUARD_CHANGE_EVENT`（`base-screen-guard-change` 事件不再派发）、`DesignerGuardSnapshot`、
  `DesignerContrastIssue`；度量事件名去掉 `guard_fail`、`fix_preview`、`fix_apply`。core 的对比度计算函数保留
  （大屏截图探针与示例后端仍在使用）。
- 591d730: 移除场景切换。

  **破坏性变更**

  - 设计器元素删除 `setSceneCatalog()`、`setSceneHandler()`、`setActiveScene()`、`activeSceneId`、`sceneAvailable`。
  - 删除 `base-screen-scene-change` 事件与 `BASE_SCREEN_SCENE_CHANGE_EVENT`、`BaseScreenSceneChangeDetail`、
    `DesignerSceneDescriptor`、`DesignerSceneHandler`、`DesignerScenePlan`、`DesignerScenePrepareResult`、
    `DesignerScenePreview`、`DesignerSceneRequest`、`prepareDesignerScenePreview`。
  - 左栏顶部场景区与画布「场景预览 · 未写入」条随之移除；度量事件不再有 `scene_preview` / `scene_apply`。

  同屏内容切换请改用弹框画板或蓝图显隐与变量。

### Patch Changes

- Updated dependencies [4f0656c]
- Updated dependencies [591d730]
- Updated dependencies [fc7c4d1]
- Updated dependencies [18e00e8]
- Updated dependencies [e2d7c76]
- Updated dependencies [329b175]
- Updated dependencies [d161254]
- Updated dependencies [314eda0]
- Updated dependencies [9eec106]
- Updated dependencies [fe97e39]
- Updated dependencies [c27b41a]
- Updated dependencies [8c0cb72]
- Updated dependencies [1b328e6]
- Updated dependencies [7b9d601]
- Updated dependencies [8c0cb72]
- Updated dependencies [8c0cb72]
- Updated dependencies [7b9d601]
- Updated dependencies [f1242c4]
- Updated dependencies [cbb7022]
- Updated dependencies [8b54fd9]
- Updated dependencies [7b9d601]
- Updated dependencies [8c0cb72]
- Updated dependencies [591d730]
- Updated dependencies [7b9d601]
- Updated dependencies [620c2b7]
- Updated dependencies [aa547bf]
- Updated dependencies [15666a6]
- Updated dependencies [d7c48f6]
- Updated dependencies [15666a6]
- Updated dependencies [9831915]
- Updated dependencies [591d730]
- Updated dependencies [c213715]
- Updated dependencies [8c0cb72]
- Updated dependencies [6405a3d]
- Updated dependencies [591d730]
- Updated dependencies [c213715]
  - @base-screen/engine@0.2.0
  - @base-screen/renderer@0.2.0
  - @base-screen/contracts@0.2.0
  - @base-screen/core@0.2.0
  - @base-screen/plugin-core@0.2.0
  - @base-screen/material@0.2.0
  - @base-screen/plugin-sdk@0.2.0
  - @base-screen/plugin-manager@0.2.0

## 0.1.1

### Patch Changes

- 3647b6c: 设计器改为「首帧骨架 + 分帧水合」：新增 `mountBaseScreenDesignerSkeleton`，元素连接后先绘制与最终布局同尺寸的骨架，物料库与画布文档在后续帧补齐（`data-designer-state="loading|ready|error"`、`data-designer-canvas-state="pending|ready"`）。只注入 `catalog` 即会替换骨架并进入 `ready`，不再要求额外调用 `configure()`；catalog 15s 内未到达时停止脉冲并切换到可识别的错误态（`data-designer-skeleton-state="error"`），之后到达仍可恢复。查看器同样在 catalog 或文档到达前显示画布骨架（`data-viewer-state="loading|ready"`），首次渲染落定后自动撤除。

## 0.1.0

### Minor Changes

- 14fc8cd: Consolidated record of six changes to the Designer workbench shell, left panel and inspector.

  ### host-left-panel-groups

  Add bounded host-defined Designer left-panel groups with named slots, keyboard-safe navigation,
  runtime fallback, and public selection/change APIs.

  ### refine-error-console

  Refine the bounded Designer error console with explicit current/history sections, newest-first
  records, stable history clearing, contextual counts, backdrop dismissal, and trapped keyboard focus.

  ### fix-nested-menu-flyout

  Fix the topbar three-level menu so nested flyouts stay usable: hovering into a deeper nested submenu no longer collapses its parent, and a submenu panel that hosts an expanded nested flyout no longer clips that flyout, so it stays visible and clickable.

  ### descriptor-number-defaults

  Create array item numeric defaults within the existing schema bounds, so adding items with required positive or negative numeric fields succeeds without weakening validation or changing saved values.

  ### designer-host-back-button

  Add an optional Designer-owned topbar back button that emits a composed host navigation request.

  ### remove-canvas-thumbnail-authoring

  Remove the incomplete canvas thumbnail capture and upload controls and the output-only
  `thumbnailUrl` presentation field. Screen thumbnail capture, upload, storage, and listing remain
  host-owned; Material Manifest `cover` rendering is unchanged.

- 14fc8cd: Consolidated record of three changes to the host data boundary: the dataset port and parameter authority, global variable authoring, and host resource authoring intents.

  ### independent-dataset-consumption

  Separate tabular datasets from generic host resources. Add `ScreenHostDatasetPort`, opaque dataset
  publication identities, dataset-owned parameter constraints, host-defined catalog groups, and a
  dedicated `dataset` document source. Designer and Viewer now share the same bounded metadata and query
  lifecycle. Host resource types remain available for non-tabular resources.

  ### stable-global-variables

  Expand global variable authoring with strict host catalogs, authoring previews, atomic renames,
  explicit runtime refresh, and structured Blueprint value sources while keeping dynamic data
  ownership with the host.

  ### host-resource-authoring-intents

  Replace the legacy asset catalog adapter with strict host resource authoring intents,
  viewport-centered insertion, validated native drag/drop, and dataSource-only replacement.
  Resource discovery, permissions, previews, signing, and lifecycle remain host-owned.

- e12e6cb: Replace the canvas-specific background image host protocol with the unified host resource selection
  bridge per the resource contract. `requestHostResourceSelection` dispatches a single request event for either the
  canvas background or a legacy image component; `commitHostResourceSelection` validates the pending
  session and writes one Core transaction (no URL, token, or header is stored). The old
  `requestCanvasBackgroundImage` / `commitCanvasBackgroundImage` methods, their event and request types,
  and the `canvasBackgroundImageButton` flag are removed in favor of `hostResourceSelectionButton`.
  The SDK designer entry re-exports the selection event and its contract types for host apps.
- 14fc8cd: Consolidated record of seven changes to material rendering, typography and the loading surface.

  ### material-loading-container

  Provide an opt-in loading container driven by the public material presentation status. Preserve
  content nodes while loading, manage accessibility and cleanup, and expose CSS variables and parts
  for host styling without new document fields, requests, registration, or framework dependencies.
  Allow status updates to override the plain-text loading label without replacing content nodes.

  ### shared-material-loading

  Expose a framework-independent loading element factory for host-authored materials. The opt-in view inherits typography and color, isolates its styles, supports reduced motion and accessible status text, and leaves data state and lifecycle ownership with the material.

  ### text-auto-width

  Add opt-in automatic width for official text, preserving explicit lines and spaces across Designer,
  preview, and Viewer. Keep measured widths in runtime geometry without changing saved fallback sizes,
  dirty state, or history. Explicit width edits and disabling the option commit fixed widths atomically;
  height edits, movement, rotation, cancellation, copying, and inline text editing retain their intended
  document and history semantics.

  ### image-density-size

  Add one-time 1x through 4x natural-image sizing for a singly selected official image while keeping
  the resulting component size fixed and the public material and document contracts unchanged.

  ### rectangle-gradient-border

  Allow rectangle border colors to use linear or radial gradients while preserving rounded corners,
  transparent or gradient fills, shadows, and canonical component bounds.

  ### show-shape-border-color

  Enable a zero-width border when its color is changed in the Designer, including batch edits, and
  keep rendered shape borders inside the canonical component bounds to avoid geometry shifts.

  ### fix-material-render-box-size

  Fix material rendering boxes that did not match their canonical size.

  `plugin-echarts` set `width/height: 100%` on its host element in
  `renderMaterial()`, overwriting the pixel size the renderer had just written from
  `component.size` — a widget declared 480x280 rendered at 960x540, filling the whole
  canvas. It now leaves the host box alone, like the official materials.

  `base.container` drew its border without `box-sizing: border-box`, so `borderWidth`
  added to the declared size (a 1px border made the box 2px larger). It now matches what
  the shape materials already do.

  Both are covered by a new catalog-wide browser assertion
  (`BROWSER_HARNESS_MATERIAL_GEOMETRY_FAILED`) that instantiates every material in the
  catalog — including `libraryVisible: false` ones — and requires each render box to
  equal its declared size. This replaces per-material assertions, which is why the same
  bug was able to reappear in several packages unnoticed.

- bcc37a0: 官方物料集新增分割线 `base.rule`（`base-screen-rule`，另开 `./rule` 子路径）：一条线是这个物料
  的全部职责——不填充、不带标题、不描边框，因此与 `base.rectangle` 不重叠（矩形负责一块面，本物料
  负责一条线）。方向由 `props.axis`（`horizontal` / `vertical`）决定，线沿盒子一边绘制；`color` /
  `thickness` / `dash` / `opacity` 属样式。此前只能用 1px 矩形假冒分割线，而矩形的填充与圆角无法关闭。
  渲染仍遵守渲染盒不变式：物料只写自身内部样式，宽高由渲染器按 canonical `component.size` 写入。
  `@base-screen/sdk` 的自动注册随其生效。不改变 canonical 文档契约与物料 ABI。

- 061fa02: Reduce host integration protocol and lifecycle boilerplate while retaining the full element API.

  Engine exposes an isolated, lightweight authoritative project snapshot and change event. Designer mount controllers and framework components project the accepted initial snapshot and subsequent state through `onProjectState`, without a duplicate project read or host state machine. Failed normalized-document commits retain the previous project revision.

  Mount diagnostics carry the actual failure phase, instance availability and recovery mode through controllers, framework callbacks and fallback rendering. Existing one-argument diagnostics callbacks remain supported. Catalog refresh failures retain the active instance; configuration, project load and teardown failures have distinct contexts.

  Standard runtimes accept framework bridge catalog entries directly, preserving tabular data adapters through the existing registration and authorization plan. Full host examples use one standard runtime and tracked mounts, with online-material changes committed through `setCatalog`.

  Host-kit adds transport-neutral project and dataset adapters over existing host business callbacks. REST adapters reuse the same migration, contract validation, cancellation and error handling. Validated-result observers receive isolated request data, results and errors; observer mutations or failures cannot alter the port result. Host-owned business requests, authorization, persistence, asset management and alarm transports remain outside Engine. Query operations also receive their per-request execution context, preserving host tracing and project revision audit without shared state.

  Restore the ten stable `plugin.chart.*` chart-family identities already consumed by the production host, including their manifests, dataset adapters and ECharts options, so upgrading the host does not silently remove existing charts.

- 061fa02: Add a public host token layer (`--bs-host-*`) for host-owned panels.

  Hosts that render their own content into a named designer slot (for example the left-panel
  `leftPanelGroups` slots) had no consumable design tokens: `designer-tokens.css` is injected into the
  engine shadow root via `?inline`, and no package exported any CSS. Every host therefore copied the
  palette by hand — the three example hosts shipped an identical dark-only copy, so their panel stayed
  dark after the workbench switched to `theme="light"`.

  - `@base-screen/engine/host-tokens.css` and `@base-screen/sdk/host-tokens.css` publish a baked token
    layer with the public prefix `--bs-host-`: 33 theme pairs (surfaces, text, borders, accent, focus
    ring, elevation, semantic colours, primary action, scrollbar, modal scrim) plus 47 shared geometry
    and typography tokens (space, radius, control height, icon size, row height, card geometry, font, tracking,
    motion). Card geometry (`--bs-host-card-min-width` / `-gap` / `-thumb-aspect`) is shared with the material
    library, so a host asset card and a built-in material card have the same width and thumbnail ratio.
  - The file is generated from `designer-tokens.css` by `tooling/build/host-tokens.mjs`; token values are
    never hand-written. Generation unwraps the `--base-screen-designer-*` override hooks to their baked
    fallbacks and remaps internal `var(--designer-*)` references, so no engine-internal name leaks into
    the public layer.
  - Tokens are scoped with zero-specificity `:where(.bs-host)` and
    `:where(.bs-host[theme="light"], base-screen-designer[theme="light"] .bs-host)`, so hosts can override
    a single token from any class selector. The layer only declares custom properties plus `color-scheme`.
  - `pnpm check:host-tokens` guards the layer: regeneration must be byte-identical, every source token
    must exist, no internal name may leak, theme tokens must be declared in both blocks, and the public
    name set must match a compatibility snapshot (removing or renaming a token requires editing it).

  Name stability is the contract; values are visual tuning. The public layer does not add new spacing or
  type steps and does not raise the 30/28px control geometry to a 44px target — doing so would make host
  panels looser than the adjacent built-in panels.

- 061fa02: Prepare the core packages for public npm distribution with explicit public registry metadata and GitHub repository links. Peripheral plugins remain private and outside this release scope.

  Preserve the public host-token stylesheet during tree shaking. Mark Vue component factories as pure so Viewer-only consumers can remove Designer code.

  Add `createBaseScreenViewerRuntime` to the SDK Viewer entry with explicit material selection and no Designer registration. Full and Viewer runtimes share plugin activation, catalog transactions, tracked mounts and disposal. React and Vue Viewer components accept either runtime while Designer components retain their full runtime requirement.

  Verify original packed archives, converted internal semver ranges and isolated consumer imports without rewriting published manifests. Add Viewer-only production-bundle and browser lifecycle coverage and fix the documented result handling.

- 061fa02: Add an optional product composition layer for host integration.

  `createBaseScreenRuntime()` registers the product elements and official materials, activates plugins through one
  authorization plan, and exposes the merged catalog and contribution surfaces. `mountDesigner()` and `mountViewer()`
  append, configure, initialize, and release elements through a tracked handle while preserving the full element API.
  `createBaseScreenDesignerMountController()` and `createBaseScreenViewerMountController()` add a framework-agnostic
  attach/detach lifecycle for thin host bindings, including option snapshots, diagnostics, and async detach races.
  `adoptBaseScreenRuntime()` projects an already-active host manager and catalog into the same runtime shape without
  re-activating plugins, while `@base-screen/sdk/plugin-core` re-exports plugin contracts so hosts do not need a direct
  `@base-screen/plugin-core` dependency.

  Designer mounts infer official tool and group roles from the active catalog and honor explicit overrides. Each runtime
  owns at most one Designer session; a second mount fails without replacing the first session's plugin binding.
  `setCatalog()` refreshes inherited mounted catalogs by default, rolls back earlier updates on failure, and supports an
  explicit `future-mounts` target. Viewer `refreshCatalog()` preserves document and data state. Mount controllers keep
  other options as initialization snapshots and serialize pending attach/detach operations.

  Explicit `blueprintCapabilities` and `createBaseScreenBlueprintCapabilityPlugin()` derive contributions and grants
  from one capability list. SDK entrypoints expose the public configuration and host event types needed by consumers.
  Designer main, ghost, and preview renderers receive the same host data ports, and initialized dataset ports cannot be
  silently replaced. Disposal is idempotent under reentrant cleanup and still releases the host when unbinding fails.

  The existing `defineBaseScreen*()`, `configure()`, port, slot, command, and manual lifecycle APIs remain available.

### Patch Changes

- b9d0b80: Add the agent-fusion change flow to the designer: transaction provenance, ghost-draft proposals with
  unit-level adoption, pointer-based history revert, the right-pane changes tab, the intent composer with
  scope confirmation, review mode, target-display overlays, presentation lock, and host-defined scene
  switching with ghost preview and one-transaction apply.
- e468741: Require an explicit material manifest opt-in (`hostResourceSelection`) before exposing the host
  asset selection bridge; only `base.image` opts in, so host-resource materials such as metrics and
  charts no longer show the "选择素材" button.
- bcc37a0: 把物料非 ready 态的呈现收敛到一处：`@base-screen/plugin-sdk` 新增状态视图
  （`createBaseScreenMaterialStateView` / `createBaseScreenMaterialErrorView` /
  `createBaseScreenMaterialEmptyView`），loading 视图与公共加载容器从 `@base-screen/material`
  迁到 plugin-sdk，`@base-screen/material` 与 `@base-screen/sdk/material` 继续按原名 re-export。
  官方物料与大屏组件插件不再各写一份占位文案：`idle` 占位但不给文案（此前被当成「暂无数据」），
  `error` 直接呈现 contracts 侧已脱敏的 `message` 并把 `code` 落到 `data-*` 属性。
  官方物料基类另收一个受保护的盒面方法，形状与容器共用同一套填充/边框/渐变叠加/圆角/阴影实现。
  不改变 canonical 文档、Manifest 字段或物料 ABI。
- 7b82b87: Remove deprecated Blueprint canvas protocol shims: legacy `condition`/`action`/`trigger` node and
  edge kinds, node/edge `ruleId`/`actionIndex`/`condition`/`action`/`summary`/`unconnected` fields,
  and the `BaseScreenBlueprintCanvasNodeSummary` type. Delete the unused blueprint summary module and
  update the default canvas plus the three example hosts to the relation-only graph contract.
- 14fc8cd: Consolidated record of five changes that gave shared cross-package semantics a single owner. Each entry keeps the statement the per-change file carried; the extended rationale remains in git history.

  ### single-source-diagnostic-order

  Give the diagnostic order a single source of truth. The canonical comparator lived in
  `@base-screen/contracts` but was never exported, so four packages kept their own
  line-for-line copies of the same ordering rules: `@base-screen/core`
  (`internal/diagnostics.ts`), `@base-screen/plugin-core`, `@base-screen/plugin-manager` and
  `@base-screen/plugin-sdk`. `contracts` now exports `compareScreenDiagnostics` and the
  uncapped `sortScreenDiagnostics`, and those four copies are deleted in favour of imports.

  The four copies were logically identical to the canonical comparator, so this changes no
  ordering anywhere. Sorting limits and the `DIAGNOSTIC_LIMIT_REACHED` sentinel stay with
  each caller: Contracts' collector is phase-aware and resolves the sentinel path from the
  phase, while the plugin-side collectors use an empty path, so those are different
  semantics and were deliberately not merged.

  This is the first of a series consolidating shared semantics onto their owner. The two
  remaining divergent copies — `packages/contracts/src/dataset/diagnostics.ts` and the
  renderer's — sort by `path.join('/')` string comparison and therefore order
  `['components',10]` before `['components',2]`. They are not touched here and are addressed
  separately, because aligning them does change observable ordering.

  ### single-source-json-semantics-and-hierarchy-seam

  Give the shared core↔renderer semantics single owners, and widen the hierarchy seam.

  **Structural JSON equality** was implemented four times — `@base-screen/core`'s internal
  `equality.ts`, the renderer's `jsonEquals` (whose own comment admitted it mirrored Core), and
  `@base-screen/plugin-sdk`'s `areEqual`. `contracts` now owns `screenJsonEquals` and those three
  copies are deleted. The three were logically identical, so no comparison result changes.

  `@base-screen/plugin-manager`'s preflight equality is deliberately **not** merged into it: that
  one answers "is the runtime object equal to its canonical parse", so it reads own _data_
  properties only (a getter must not masquerade as a match) and includes non-enumerable keys.
  Different question, different implementation, now documented as such.

  **Data source validation** no longer requires callers to hand-build a document. Two engine call
  sites assembled a whole `ScreenDocument` — canvas, a synthetic component, variables, blueprint —
  just to validate one `dataSource` field. `contracts` now exposes `parseScreenDataSource`, which
  owns that envelope and returns the canonical data source; diagnostics come back relative to the
  data source. The accept/reject decision is unchanged because it still runs the same document
  validation path, and both callers discarded the inner diagnostics anyway. The envelope is
  relocated rather than eliminated: removing it outright would mean re-deriving the fail-closed
  diagnostics that the component-level validator emits, which is a redesign of the most
  safety-critical module, not a consolidation.

  **The hierarchy seam is wider.** `contracts`/`core` already had `getAncestorIds`,
  `getDescendantIds`, `getDescendantSet`, `getAncestorDepth`, `getRootIds` and the `ComponentIndex`
  type, but only `buildComponentIndex` and `getPainterOrder` were public, so six consumers rebuilt
  parent/child maps by hand. Those queries are now exported. Two engine sites were converted where
  the result is provably identical — `selectionSubtree` (same set, document order, and it gains the
  query's cycle guard and the document-keyed index cache) and `groupEditingPath` (same root-first
  name path, with the dangling-ancestor stop preserved). The remaining sites are left alone: the
  renderer's hidden check interleaves session overrides that these queries do not model, and the
  inspector's descendant walk is breadth-first while the shared query is depth-first, so converting
  it would change observable ordering.

  ### single-source-contribution-kind-vocabulary

  Give the contribution-kind vocabulary a single implementation point. Adding one contribution
  kind used to require editing six independent switch/if chains across ten source files (plus
  three regenerated API reports) — the last such addition, `blueprintAction` + `dataProcessor`,
  touched three files in plugin-core, six in plugin-manager and one in plugin-sdk.

  `@base-screen/plugin-core` now owns a `ContributionKindDescriptor` table declaring, once per
  kind: its field allowlist, its identity string form, its id lexeme, its kind-specific
  validation and its runtime handler field. `validateContribution` (205 lines of switch) reads
  that table, and the unknown-kind diagnostic is unchanged. The table itself stays internal;
  the package exposes a narrow behaviour interface instead:
  `BaseScreenPluginContributionKind`, `BaseScreenPluginContributionHandlerField`,
  `contributionHandlerField`, `declaredContributionIds`, `listContributionHandlerKinds`,
  `contributionIdentity`, and `readContributionHandlerRecord` (with its input/result types).

  `@base-screen/plugin-manager` keeps its own `CONTRIBUTION_KIND_PLAN` for manager-only facts
  (index bucket, authorization gate) keyed by the exported kind union, so the table is
  **exhaustive** — a new kind that misses its entry is a compile error rather than a silently
  missing projection. Its three near-identical `collect*` functions collapse into one
  parameterized collector; the duplicated contribution identity is deleted; contribution index
  projection no longer branches per kind.

  `@base-screen/plugin-sdk`'s handler reader is deleted in favour of the shared one, so
  "declarations and handlers correspond one-to-one" exists once instead of twice with different
  array handling.

  `@base-screen/contracts` adds `isScreenComponentId` and `isScreenVariableName`, replacing
  three local regex literals of the same patterns in `contracts`, `core` and `engine` and three
  `new RegExp(pattern)` re-wraps in plugin-core.

  No contribution kind, capability, diagnostic code, message, path or public signature changed.
  The API reports gain only additions.

  Known asymmetry preserved: the "declared capability" check still reports
  `PLUGIN_CORE_CAPABILITY_UNDECLARED` for `command` only; `blueprintAction` carries the same
  `requiredCapability` field but fails closed through the authorization intersection without a
  diagnostic. That was true before this change and is left as-is deliberately, and separately:
  lazy activation still merges command handlers only, so `blueprintAction` and `dataProcessor`
  contributions remain unreachable in `activation: 'lazy'` mode — also pre-existing.

  ### single-source-extension-vocabulary

  Give the plugin extension vocabulary a single source of truth. The ten blueprint
  capability ids now live in `@base-screen/contracts` (`SCREEN_BLUEPRINT_CAPABILITY_IDS`,
  `SCREEN_BLUEPRINT_CAPABILITIES`, and the two single-point constants), and both the
  plugin-manager capability table and the engine's blueprint rule normalization read that
  list instead of keeping private copies that could drift into silent authorization
  failures. `@base-screen/core` re-exports the component-visibility constant from contracts
  so its public API is unchanged. Command chrome menus are now declared once in
  `@base-screen/plugin-core` (`BASE_SCREEN_PLUGIN_COMMAND_MENUS`, with
  `BaseScreenPluginContextMenu` for the context-menu subset) and the manifest validator
  derives its allowlist from it. No contribution kinds, capabilities or behavioral
  semantics were added or changed.

  ### converge-diagnostic-order

  Align the last three divergent diagnostic orderings with the canonical one. These are
  **observable ordering changes**, called out individually:

  1. **`@base-screen/renderer`** — `renderer-diagnostics.ts` sorted by `path.join('/')` string
     comparison, i.e. `['components',10]` came before `['components',2]`. It also had no
     message tiebreak. It now uses the canonical comparator: path segments compare by type
     (numeric segments numerically), then `code`, then `message`.
  2. **`@base-screen/contracts`** (internal, not part of the public report) — the dataset
     module carried its own copy of the same joined-string comparison, so dataset parse
     results ordered `['fields',10]` before `['fields',2]` and disagreed with the rest of the
     platform. It now delegates to the canonical comparator.
  3. **`@base-screen/plugin-manager`** — the preflight reporting order was a third rule that
     compared path _length_ first and ignored segment types. It now uses the canonical
     comparator.

  What a consumer actually sees: the `diagnostics` array inside a `ScreenParseResult` may be
  ordered differently than before when two diagnostics share a path prefix but differ by a
  numeric index of 10 or more, or when they share both path and code and differ only by
  message. No diagnostic is added, removed, or changed in `code`, `path`, `message`, or
  `severity`, and no signature changed.

  `@base-screen/renderer`'s `sortDiagnostics` is internal (it is not part of `renderer.api.md`),
  and `@base-screen/contracts`' dataset sorter is not exported, so no public report changes.
  No test pinned the old orderings: the renderer, dataset and preflight suites assert codes,
  attribution and counts rather than relative order, and all of them pass unchanged.

- e12e6cb: Keep thin components clickable on the canvas. `hitTestScreenComponents` accepts an optional
  `minimumThickness` that widens the hit band of under-thin axes in the component's local frame, so a
  2px `base.rule` divider or a hairline-bordered container still has a target after zooming out. The
  gesture controller uses it only as a fallback when the DOM hit lands on nothing: a 10 screen-pixel
  band is converted back to canvas units, so the feel is the same at any zoom level, while ordinary
  components keep hit-testing strictly inside their own box and blank clicks still start a marquee.
- f72a47b: Add a `componentFailurePolicy` renderer option. The viewer uses `skip` so one invalid
  component no longer blanks the whole screen; render diagnostics are returned with the
  successful render and surface through `base-screen-diagnostic` for host error UI.
- Updated dependencies [253e4c3]
- Updated dependencies [b9d0b80]
- Updated dependencies [f2f4976]
- Updated dependencies [8537e4b]
- Updated dependencies [a36a9fa]
- Updated dependencies [af22711]
- Updated dependencies [14fc8cd]
- Updated dependencies [fec0c41]
- Updated dependencies [f06fc5c]
- Updated dependencies [fec0c41]
- Updated dependencies [c78ecea]
- Updated dependencies [14fc8cd]
- Updated dependencies [ec4582a]
- Updated dependencies [df083f5]
- Updated dependencies [7b82b87]
- Updated dependencies [13a9c3d]
- Updated dependencies [14fc8cd]
- Updated dependencies [e12e6cb]
- Updated dependencies [e12e6cb]
- Updated dependencies [e468741]
- Updated dependencies [5c3b99b]
- Updated dependencies [a36a9fa]
- Updated dependencies [bcc37a0]
- Updated dependencies [14fc8cd]
- Updated dependencies [bcc37a0]
- Updated dependencies [14fc8cd]
- Updated dependencies [81fa908]
- Updated dependencies [14fc8cd]
- Updated dependencies [81fa908]
- Updated dependencies [afc60b0]
- Updated dependencies [79fbf58]
- Updated dependencies [7b82b87]
- Updated dependencies [2dc2b3e]
- Updated dependencies [14fc8cd]
- Updated dependencies [e12e6cb]
- Updated dependencies [748e133]
- Updated dependencies [f72a47b]
- Updated dependencies [81c3cea]
  - @base-screen/contracts@0.1.0
  - @base-screen/core@0.1.0
  - @base-screen/engine@0.1.0
  - @base-screen/plugin-manager@0.1.0
  - @base-screen/renderer@0.1.0
  - @base-screen/material@0.1.0
  - @base-screen/plugin-sdk@0.1.0
