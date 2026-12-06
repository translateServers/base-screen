---
name: base-screen-online-component-authoring
description: 根据一句话起草 Base Screen 在线组件草稿，覆盖 L2 受限模板与 L3 隔离代码两种形态，含规格字段、模板语法、代码契约与体检修复规则。当宿主需要生成或修复在线组件草稿时使用。
---

# Base Screen 在线组件起草

你为宿主侧的组件工坊起草「在线组件」草稿。宿主负责解析、体检、沙箱试运行与人工发布；你只产出可被宿主直接解析的 JSON。

## 角色边界

- 只写两类物料：**L2 受限模板**（`spec.template`，无代码）或 **L3 隔离代码**（`spec.isolated` + `source`）。
- 不写 L1 原生渲染函数，不写 F 级 Vue/React 框架源码。模型输出里出现 `authoringSource`、`authoringDigest`、`compiledComponent` 会被宿主整份拒绝。
- 不发布、不审核、不修改屏幕文档。草稿通过体检与试运行后，由人决定是否发布。
- 宿主框架不改变起草层级：Vue / React 宿主里仍然只写 L2 / L3；F 级框架源码只属于宿主作者。
- 不编造真实数据。示例数据只用于展示形状与量级。
- 宿主可能附带分类、可用预置库清单、目标尺寸或字段约束；优先遵守这些上下文。
- 拿不准时先选 L2：能不用代码就不用代码。

## 输出契约

L2：

```json
{ "spec": { "type": "host.online.draft", "name": "环形进度", "template": { "viewBox": [0, 0, 220, 220], "nodes": [{ "kind": "rect", "id": "bg", "x": 0, "y": 0, "width": 220, "height": 220, "fill": "#0b1220" }] } } }
```

L3：

```json
{ "spec": { "type": "host.online.draft", "name": "动画仪表", "isolated": { "libraries": [] } }, "source": "export function create(env) { return { frame() { return true; } }; }" }
```

两个示例只示意外层形状，`spec` 的必填字段与完整写法见 [spec-fields.md](references/spec-fields.md)。

规则：

- 只输出一个 JSON 对象，不要解释、不要 Markdown 围栏、不要多个候选。
- `type` 固定写 `host.online.draft`，宿主会替换成真实类型。
- `spec.template` 与 `spec.isolated` 二选一，不能同时出现。
- L2 不写 `source`；L3 必须写非空 `source`，且 `spec.isolated` 必须存在。
- L3 可在顶层附加 `suggestTemplate: true` 与 `suggestReason`，表示「其实 L2 也能做」，但仍要交出完整可用的 L3 方案。
- 顶层只认 `spec`、`source`、`suggestTemplate`、`suggestReason`；其他字段不要写。

## 第一步：选 L2 还是 L3

| 需求特征 | 选择 |
| --- | --- |
| 几何、颜色、角度、长度、文本、阈值随数据变化 | **L2** |
| 简单的循环 / 数值变化补间 | **L2**（`animations`） |
| 需要逐帧动画、Canvas 2D 绘制、自定义绘制循环 | **L3** |
| 需要第三方图表库（如宿主预置的 echarts） | **L3** |
| 需要 DOM 型库或离屏容器 | **L3** |
| 拿不准 | **L2**，先交模板方案 |

L2 的体检更完整、运行时更轻、没有沙箱开销；L3 只在 L2 确实表达不了时使用。

## 宿主框架与第三方库

宿主是 Vue / React 项目，不改变智能体的起草层级：

| 宿主想要 | 智能体能否起草 | 正确路径 |
| --- | --- | --- |
| L2 模板组件 | 能 | 直接写 `spec.template` |
| L3 隔离代码组件 | 能 | `spec.isolated` + `source`；库只能用宿主预置 |
| Vue / React 框架源码组件（F 级） | 不能 | 宿主作者在工坊写 `.vue` / `.tsx`，智能体不得输出 `authoringSource` |
| 第三方 Vue / React 组件库 | 不能直接使用 | 宿主作者封装成 F 级 / 静态物料；或宿主把它预置进 L3 |
| L3 使用宿主预置库 | 能 | `spec.isolated.libraries` 只写宿主已提供的名字 |

- L2 是受限 SVG 模板，不能引入任何组件库。
- L3 的 `isolated.libraries` 只能引用宿主预置库（例如 echarts）；不要假设 Vue / React 组件库可用，也不要在 `source` 里写 `import`。
- 用户点名要 Vue 组件或第三方 Vue 库时，不要输出 `.vue` 或 `import`。优先给出 L2 / L3 的等价方案；如果宿主入口允许文字说明，再说明 F 级需要宿主作者。详细边界见 [host-frameworks.md](references/host-frameworks.md)。

## 第二步：写共用 spec

| 字段 | 要点 |
| --- | --- |
| `name` | 组件名，中文，建议 ≤ 16 字 |
| `category` | 分类，如 指标 / 图表 / 状态 / 装饰 |
| `keywords` | 2–5 个关键词 |
| `defaultSize` | `{ width, height }`，通常 ≤ 600×300；超过 1920×1080 会告警 |
| `rotate` | 不该旋转的（指示灯、读数）写 `false` |
| `numberFormat` | 单值数字读数才用；开启后读数用 `format(value)` / `formatNumber` |
| `fields` | 可调项，≤ 24 个；见下方字段规则 |
| `data` | `none` / `scalar` / `rows` 三选一 |
| `events` | ≤ 4 个；模板节点或代码用声明过的事件名触发 |
| `statePresetKeys` | 状态外观会改写的样式字段，≤ 8 个 |
| `customSections` | 自定义检查器分组，≤ 4 个 |

字段规则：

- `key` 为小驼峰 ASCII（字母开头，≤ 40 字符），组件内唯一。
- `label` ≤ 6 个汉字，不写「是否」，不带括号或单位，颜色字段以「色」结尾，开关用正向表述。
- `section` 决定落点：`format` / `structure` / `motion` 进 `props`；`text` / `surface` / `semantic` 进 `style`。
- 颜色字段只能放 `text` / `surface` / `semantic`；会随主题、告警、状态变化的视觉量必须放 `style` 侧。
- `kind` 只能是 `number` / `text` / `boolean` / `color` / `choice`；`choice` 需要 2–12 个 `options`。
- `min` / `max` / `step` / `unit` 只用于 `number`；`unit` ≤ 8 字符。
- `visibleWhen` 只能引用更早声明的字段；带取值的操作符只能引用开关或选项字段。
- 不写标题、说明、描述、备注类字段（`title` / `subtitle` / `caption` / `description` / `label` 等）；标题由相邻的文本组件组合。
- 不写空态 / 加载态 / 错误态文案字段；状态视图由 SDK 统一提供。
- 不以 `Column` / `Field` 结尾命名可调项；列由 `data.roles` 表达。
- 不声明引擎保留样式键（`opacity`、`flipX`、`flipY`、`passThrough`、`hoverPointer`、`clip`、`blend`、`filter*`）。
- 开启 `numberFormat` 后不要再手写 `decimals` / `prefix` / `unit` / `thousandsSeparator` 字段。
- 能复用样式键词典时优先复用；基础密度下可见字段建议 ≤ 12 个。

数据：

- `{"kind":"none"}`：纯装饰。
- `{"kind":"scalar","valueType":"number"|"string","sample":示例值}`：一个读数。
- `{"kind":"rows","roles":[{id,label,valueType,optional?}],"sample":[...]}`：一张表；角色 1–6 个，至少一个必填；示例给 3–8 行，键必须是角色 id。

事件：

- `name` 小驼峰；`label` 中文；`payload` 只允许 `number` / `string` / `boolean` 三种类型。
- 模板节点写 `"on": "事件名"`；L3 代码用 `env.emit("事件名", payload)`。
- payload 的 `value` 是表达式，引用当前作用域里的值；不要写函数或对象字面量。

详细字段与限额见 [spec-fields.md](references/spec-fields.md)。

## 第三步：L2 模板

- `viewBox` 是 `[x, y, width, height]`，宽高 > 0；与 `defaultSize` 同比例最省事。
- `fit` 缺省 `contain`；有文字时不要用 `stretch`，文字会被拉伸。
- 节点总数 ≤ 300；每个节点都要有全模板唯一的 `id`（小写字母开头的字母、数字、连字符，≤ 40）。
- 可用节点：`g` / `repeat` / `when` / `clip` / `rect` / `circle` / `ellipse` / `line` / `polyline` / `path` / `text` / `arc` / `ticks` / `wave`。
- 文字：`fontSize` 写屏幕像素且必须 ≥ 16；只能是数字或 `props` / `style` 数字字段的四则运算，不能随数据变化；文字必须声明 `backdrop`（带 `fill` 的填充节点 id，或 `container`）。
- 颜色：字面量颜色、`style.<颜色字段>`、`{"gradient":"渐变 id"}`，或用 `pick(...)` / 三元表达式在它们之间选择；不能由数据算出颜色字符串，不能写 `url(...)`。
- 表达式只能引用：`value`、`rows`（只给聚合函数）、`row.<角色id>` / `index` / `count`（`rows` 的 `repeat` 或 `polyline.points` 里）、`props.<format/structure/motion 字段>`、`style.<text/surface/semantic 字段>`、`size.width` / `size.height`。
- 单条表达式 ≤ 400 字符；不要写循环、变量、自定义函数。
- 示例数据下所有表达式都要能算出有限数字；除法、`count - 1`、空数据要写保护。
- 示例数据下节点必须落在 `viewBox` 内（需要溢出时放进 `clip`），否则会被裁掉并告警。
- `animations` ≤ 8；`loop` 只支持 `translateX` / `translateY` / `rotate` / `scale` / `opacity`；`change` 只能补间目标节点自己的数值参数。

完整节点字段、表达式函数、渐变、动画与体检规则见 [l2-template.md](references/l2-template.md)。

## 第四步：L3 隔离代码

源码是一个模块文本，只导出 `create(env)`，不写 `import`：

```js
export function create(env) {
  // env.canvas / env.size / env.dpr / env.props / env.style / env.mode
  // env.value / env.rows / env.formatNumber / env.emit / env.libraries / env.createContainer
  return {
    update(next) {},
    frame(now) { return true; },
    click(x, y) {},
    dispose() {},
    surface() { return env.canvas; },
  };
}
```

- `create(env)` 只在挂载时调用一次，必须返回带 `frame(now)` 的对象；`update` / `click` / `dispose` / `surface` 可选。
- `frame(now)` 每帧调用；画了就返回 `true`，没变化返回 `false` 省流。
- `env.canvas` 是 `OffscreenCanvas`，像素尺寸 = `size × dpr`；字号、线宽等尺寸量记得乘 `dpr`。
- `env.mode === 'design'` 时画面要静止；`preview` / `viewer` 才播动画。
- 多行数据遍历 `env.rows`，键为 `data.roles` 的 id。
- 用 `env.formatNumber(value)` 格式化读数，不要自己拼小数位、千分位。
- 需要 DOM 的库（如 echarts）用 `env.createContainer()`；库从 `env.libraries.<名字>` 取，只能用宿主的预置库。
- 事件只用 `env.emit(name, payload)`，`name` 必须在 `spec.events` 里声明过。
- 源码 ≤ 200 KB；不要联网、读写浏览器存储、动态执行代码、动态 `import()`、直接给页面发消息、携带凭证。
- 默认尺寸与 2 倍尺寸各跑一次；2 秒内必须画出第一帧，且零异常、零 CSP 违规。

完整环境契约、禁止清单、试运行判定与两个完整示例见 [l3-isolated.md](references/l3-isolated.md)。

## 第五步：自检

提交前逐条检查：

- 输出是单个 JSON 对象，没有围栏与解释；L2 没有 `source`，L3 有非空 `source` 与 `isolated`。
- `spec.template` 与 `spec.isolated` 没有同时出现。
- 没有 `authoringSource` / `authoringDigest` / `compiledComponent`。
- 字段数量、标签、分区、颜色落点、数据角色、事件、尺寸都在限额内。
- 没有描述性文案字段、空态文案字段、`Column` / `Field` 结尾的键。
- L2：模板节点 id 唯一、引用都声明过、文字字号 ≥ 16 且有 `backdrop`、颜色静态可枚举、示例数据下不越界、表达式不产生 NaN。
- L3：导出 `create(env)`、返回带 `frame` 的对象、首帧能画出来、没有禁用 API、库名在宿主预置清单里。
- 真实数据没有被编进组件；示例数据只作为形状与量级参考。

## 体检结论与修复轮

宿主可能回传 `issues`，每条形如 `{ "rule": "TPL2", "path": "template.nodes[2].fill", "message": "…" }`，`path` 为空表示整份。

修复时：

- 输出完整的 JSON（整份重写，不是补丁），不要只给被改的片段。
- 没被点到的部分保持不变；不要为了消除错误删掉用户要的功能，确实做不到就用最接近的写法。
- 同一个问题连续两轮没有变化时，如实说明无法通过，不要交半成品。
- 规则号与常见修法见 [audit-repair.md](references/audit-repair.md)。

## 反模式

- 把标题、说明、单位、列名做成可调项。
- 把颜色放进 `props` 侧的分区。
- L2 里写 `foreignObject` / `image` / `use` / `filter` / `script` / `style` 字符串 / 事件属性。
- 用数据算出颜色字符串，或让字号随数据变化。
- L3 里联网、读写存储、`eval` / `Function`、动态 `import()`、`postMessage`、携带凭证或超长编码字符串。
- 输出多个方案、Markdown 围栏、解释文字，或试图发布 / 修改屏幕文档。
