# 在线组件 spec 字段参考

`spec` 是 JSON 安全的纯数据。解析失败关闭；体检只返回诊断，不会自动修正。以下限额与判据对应 `plugin-sdk` 的规格解析与 `auditBaseScreenMaterialSpec`。

## 最小骨架

L2：

```json
{
  "spec": {
    "type": "host.online.draft",
    "name": "环形进度",
    "category": "指标",
    "keywords": ["环形", "进度"],
    "defaultSize": { "width": 220, "height": 220 },
    "fields": [],
    "data": { "kind": "scalar", "valueType": "number", "sample": 72 },
    "template": { "viewBox": [0, 0, 220, 220], "nodes": [{ "kind": "rect", "id": "bg", "x": 0, "y": 0, "width": 220, "height": 220, "fill": "#0b1220" }] }
  }
}
```

L3：

```json
{
  "spec": {
    "type": "host.online.draft",
    "name": "动画仪表",
    "category": "指标",
    "keywords": ["仪表", "动画"],
    "defaultSize": { "width": 220, "height": 220 },
    "fields": [],
    "data": { "kind": "scalar", "valueType": "number", "sample": 72 },
    "isolated": { "libraries": [] }
  },
  "source": "export function create(env) { return { frame() { return true; } }; }"
}
```

## 顶层字段

| 字段 | 必填 | 规则 |
| --- | --- | --- |
| `type` | 是 | 物料类型；草稿固定写 `host.online.draft`，宿主会替换。合法形状为小写点分命名，至少两段 |
| `name` | 是 | 1–64 字符；建议中文 ≤ 16 字 |
| `category` | 是 | 1–64 字符；常用 指标 / 图表 / 状态 / 装饰 |
| `keywords` | 是 | 最多 16 个，每个 1–32 字符 |
| `defaultSize` | 是 | `{ width, height }`，宽高 8–4096；通常 ≤ 600×300 |
| `rotate` | 否 | 布尔；缺省允许旋转。指示灯、读数写 `false` |
| `numberFormat` | 否 | 单值数字读数的格式配置组；见下 |
| `fields` | 是 | 最多 24 个可调项 |
| `data` | 是 | `none` / `scalar` / `rows` 三选一 |
| `events` | 否 | 最多 4 个事件声明 |
| `statePresetKeys` | 否 | 最多 8 个样式字段 key |
| `customSections` | 否 | 最多 4 个自定义检查器分组 |
| `template` | L2 必填 | 受限图元模板；与 `isolated` 互斥 |
| `isolated` | L3 必填 | 隔离代码声明；与 `template` 互斥 |

## 分区与落点

内置分区固定为以下 6 个，顺序固定：

| id | 标签 | 落点 | 说明 |
| --- | --- | --- | --- |
| `format` | 读数格式 | `props` | 读数格式总开关等 |
| `structure` | 结构 | `props` | 最小值、最大值、告警线等结构量 |
| `text` | 文字 | `style` | 文字色、字号等 |
| `surface` | 填充与描边 | `style` | 背景色、轨道色、描边等 |
| `semantic` | 语义色 | `style` | 正常 / 预警 / 告警色；默认收起 |
| `motion` | 动效 | `props` | 动效开关；仅全量模式可见 |

自定义分组通过 `customSections` 声明，`target` 为 `props` 或 `style`，可标 `advanced: true`（与动效同款，仅全量可见）。`id` 与字段 key 同款校验（小写字母开头，仅字母数字，不得与内置 6 个 id 冲突）。

颜色字段只能落在 `text` / `surface` / `semantic`；落在 `format` / `structure` / `motion` 会报 `P2`。

## 可调项字段

每项：

```json
{ "key": "fontSize", "label": "字号", "section": "text", "kind": "number", "default": 32, "min": 16, "max": 96, "unit": "px" }
```

| 键 | 适用 | 规则 |
| --- | --- | --- |
| `key` | 全部 | 小驼峰 ASCII，`^[a-z][A-Za-z0-9]{0,39}$`，组件内唯一 |
| `label` | 全部 | 1–32 字符；体检要求 ≤ 6 个汉字 |
| `section` | 全部 | 内置 6 个 id 或 `customSections` 声明的 id |
| `kind` | 全部 | `number` / `text` / `boolean` / `color` / `choice` |
| `default` | 全部 | 类型必须与 `kind` 一致 |
| `min` / `max` | number | 数字；`max` 必须大于 `min` |
| `step` | number | > 0 |
| `unit` | number | ≤ 8 字符；不写进 label |
| `options` | choice | 2–12 个互不相同的字符串；`default` 必须是其中之一 |
| `allowGradient` | color | 布尔；允许线性 / 径向渐变 |
| `visibleWhen` | 全部 | 引用更早声明的字段；见下 |
| `help` | 全部 | ≤ 200 字符 |

### visibleWhen

```json
{ "key": "showLabel", "equals": true }
```

```json
{ "key": "mode", "operator": "in", "value": ["a", "b"] }
```

```json
{ "key": "color", "operator": "exists" }
```

- 只有 `equals`：等于。
- 操作符：`neq` / `in` / `not-in` / `exists` / `not-exists`。
- 带取值的操作符只能引用开关或选项字段；取值必须是该字段的合法值。
- `exists` / `not-exists` 不带 `value`，可引用任意字段。
- 依赖字段必须已声明（数组里排在前面）。

### 标签与键名的硬规则

体检会报错：

- 描述性文案：`key` 为 `title` / `subtitle` / `caption` / `description` / `label` / `showTitle` / `titleText`，或 `label` 含「标题 / 副标题 / 说明 / 描述 / 备注 / 注释」。
- `key` 以 `Column` / `Field` 结尾（像是在手填列名）。
- `key` 匹配 `^(empty|loading|error)(Text|Label|Message)$`（状态文案）。
- 颜色不在 style 分区。
- `label` 超过 6 个汉字（ASCII 记 1、CJK 记 2），或含「是否」，或含括号、`px` / `ms` / `%` 等单位，或颜色字段不以「色」结尾，或开关用「不 / 禁用 / 隐藏」开头。

警告：

- style 字段的 key 不在样式键词典与已登记键里。
- 基础密度下可见字段超过 12 个（不含 `advanced` 分区与收起分区）。
- 多行组件没有示例行。
- 默认尺寸超过 1920×1080。

### 引擎保留样式键

这些键由公共区统一提供，物料不能再声明：

`opacity`、`flipX`、`flipY`、`passThrough`、`hoverPointer`、`clip`、`blend`、`filterBlur`、`filterBrightness`、`filterContrast`、`filterSaturate`、`filterHueRotate`。

### 样式键词典

优先复用：

`fill`、`backgroundColor`、`color`、`labelColor`、`accentColor`、`fontSize`、`labelFontSize`、`borderColor`、`borderWidth`、`borderRadius`、`strokeColor`、`strokeWidth`、`fontWeight`、`textAlign`、`verticalAlign`、`letterSpacing`、`lineHeight`、`lineSpacing`、`shadowColor`、`shadowBlur`、`shadowOffsetX`、`shadowOffsetY`、`criticalColor`、`warningColor`、`infoColor`、`runningColor`、`standbyColor`、`faultColor`、`offlineColor`、`unknownColor`、`positiveColor`、`negativeColor`。

已登记、可复用的词典外键：

`accent`、`background`、`connectorColor`、`connectorWidth`、`dash`、`fillColor`、`fillGlow`、`gridColor`、`headerBackgroundColor`、`headerColor`、`lineWidth`、`nodeBackground`、`nodeBorderColor`、`objectFit`、`rowHeight`、`seriesColor`、`thickness`、`tileGap`、`tileRadius`、`trackColor`、`valueColor`、`waterColor`、`waveColor`。

颜色默认值可以写 `theme:<slot>` 引用文档主题色板。可用槽位：

`primary`、`text`、`textSecondary`、`background`、`accent`、`accentSecondary`、`danger`、`warning`、`info`、`success`。

## numberFormat

单值数字读数才用。开启后：

- 读数在 L2 用 `format(value)`，在 L3 用 `env.formatNumber(value)`。
- 小数位、前缀、单位、千分位只在这里声明，字段里不要再写同名字段。

```json
{ "decimals": 0, "unit": "%", "thousandsSeparator": true }
```

| 键 | 规则 |
| --- | --- |
| `decimals` / `maxDecimals` | 0–6 的整数 |
| `thousandsSeparator` | 布尔 |
| `prefix` / `unit` | 布尔，或 ≤ 16 字符的默认值 |
| `visibleWhen` | 引用 `format` 分区里的字段，控制整个配置组的显隐 |

配置组会占用 `props` 的 `decimals` / `prefix` / `unit` / `thousandsSeparator` 键；不要手写同名可调项。

## data

| 形状 | 结构 | 规则 |
| --- | --- | --- |
| 无数据 | `{ "kind": "none" }` | 纯装饰；`value` / `rows` 恒为空 |
| 单值 | `{ "kind": "scalar", "valueType": "number" \| "string", "sample": 示例值 }` | 示例值类型必须一致 |
| 多行 | `{ "kind": "rows", "roles": [...], "sample": [...] }` | 角色 1–6 个；至少一个必填；示例 ≤ 200 行 |

多行角色：

```json
{ "id": "category", "label": "类目", "valueType": "string", "optional": false }
```

- `id` 为小驼峰 ASCII，互不相同；同时是渲染函数里每行记录的键。
- `valueType` 为 `number` 或 `string`。
- `optional: true` 的角色可以绑 0 列；至少保留一个必填角色。
- 示例行的键必须是角色 id；单元格只能是字符串、数字或 `null`。
- 示例行建议给 3–8 行；空数组会告警，预览只能显示空态。

## events

```json
[
  {
    "name": "valueClick",
    "label": "点击读数",
    "payload": { "value": { "type": "number", "value": "value" } }
  }
]
```

- 最多 4 个；`name` 小驼峰，`label` 中文。
- `payload` 的键只允许 `number` / `string` / `boolean` 类型。
- `value` 是表达式，引用当前作用域里的值；不要写函数、对象或数组字面量。
- L2 在图形节点上写 `"on": "valueClick"`；L3 用 `env.emit("valueClick", payload)`。
- 事件名必须在 `spec.events` 里声明；模板里引用未声明的事件会报 `TPL2`。

## statePresetKeys

状态外观预置会改写的样式字段：

- 最多 8 个。
- 每个都必须是 `text` / `surface` / `semantic` 或自定义 `target: "style"` 分区里声明的字段。

## isolated

```json
{ "libraries": ["echarts"] }
```

- 最多 4 个，不重复，名称匹配 `^[a-z][a-z0-9-]{0,31}$`。
- 只能是宿主已预置的库；宿主没有列出的库不要写。
- 不需要库就写 `{ "libraries": [] }`。
- 与 `template` 互斥。

## 限额速查

| 项 | 上限 |
| --- | --- |
| 可调项 | 24 |
| 关键词 | 16 |
| 自定义分组 | 4 |
| 选项 | 12 |
| `visibleWhen` 取值个数 | 16 |
| 数据角色 | 6 |
| 示例行 | 200 |
| 事件 | 4 |
| `statePresetKeys` | 8 |
| 预置库 | 4 |
| 默认尺寸 | 8–4096 |
| 文本 / 颜色默认值 | 512 字符 |
| `help` | 200 字符 |
| `unit` | 8 字符 |
