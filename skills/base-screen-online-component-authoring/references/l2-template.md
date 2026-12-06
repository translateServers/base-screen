# L2 受限模板参考

L2 物料只有数据和声明式模板，没有渲染代码。模板是一张 SVG 画面：声明 `viewBox` 与适配方式，节点树里的属性要么是字面量，要么是绑定表达式。解释器只构造白名单内的 SVG 元素与属性，不解析任何 HTML / SVG 字符串。

## 模板对象

```json
{
  "viewBox": [0, 0, 220, 220],
  "fit": "contain",
  "defs": [],
  "nodes": [],
  "animations": []
}
```

| 字段 | 规则 |
| --- | --- |
| `viewBox` | `[x, y, width, height]`，四个有限数字，宽高 > 0 |
| `fit` | `contain` / `cover` / `stretch`，缺省 `contain`；有文字时避免 `stretch` |
| `defs` | 渐变数组，最多 8 个 |
| `nodes` | 非空节点数组，总数 ≤ 300 |
| `animations` | 动画数组，最多 8 个 |

## 节点

每个节点都要有 `kind` 与全模板唯一的 `id`。`id` 规则：小写字母开头，字母、数字、连字符，≤ 40 字符。

| kind | 数值参数 | 额外字段 |
| --- | --- | --- |
| `g` | `x?` `y?` `scale?` `rotate?` `opacity?` | `children` |
| `repeat` | 无 | `source`、`children` |
| `when` | 无 | `test`、`children` |
| `clip` | 无 | `shape`（一个 rect / circle / ellipse / path 节点）、`children` |
| `rect` | `x` `y` `width` `height` `rx?` | 形状属性 |
| `circle` | `cx` `cy` `r` | 形状属性 |
| `ellipse` | `cx` `cy` `rx` `ry` | 形状属性 |
| `line` | `x1` `y1` `x2` `y2` | 形状属性 |
| `polyline` | 无 | `points`、`closed?`、形状属性 |
| `path` | 无 | `d`、形状属性 |
| `text` | `x` `y` `fontSize` | `content`、`fontWeight?`、`anchor?`、`baseline?`、`backdrop`、形状属性 |
| `arc` | `cx` `cy` `r` `thickness` `start` `end` | `linecap?`、形状属性 |
| `ticks` | `cx` `cy` `r` `length` `count` `start` `end` | 形状属性 |
| `wave` | `x` `y` `width` `height` `amplitude` `wavelength` `phase?` | 形状属性 |

### 结构节点

- `g`：组；`x` / `y` 平移、`scale` 缩放、`rotate` 旋转、`opacity` 透明度。
- `repeat`：`source` 为 `"rows"` 或 `{ "range": 次数 }`；`range` ≤ 200。遍历 `rows` 时可用 `row.<角色id>`；任何 `repeat` 内都可用 `index` / `count`。
- `when`：`test` 为表达式；为真时渲染 `children`。
- `clip`：`shape` 是一个形状节点；`children` 被该形状裁剪。

`"rows"` 只能用于 `data.kind === "rows"` 的组件，否则报 `TPL2`。

### 形状属性

适用于所有图形节点（含 `text` / `line` / `arc` / `ticks`）：

| 键 | 规则 |
| --- | --- |
| `fill` | 填充颜色；可被 `backdrop` 引用 |
| `stroke` | 描边颜色 |
| `strokeWidth` | 数字或表达式 |
| `strokeDasharray` | 1–6 个数字或表达式 |
| `strokeLinecap` | `butt` / `round` / `square` |
| `opacity` | 0–1 |
| `on` | 触发 `spec.events` 里声明过的事件名 |

可被 `backdrop` 引用的填充节点：`rect` / `circle` / `ellipse` / `path` / `wave` / `polyline`，且必须声明了 `fill`。

### 特殊图元

- `arc`：圆弧，`start` / `end` 是角度（度），0 在正上方、顺时针；颜色写在 `stroke`。
- `ticks`：一圈刻度，颜色写在 `stroke`。
- `wave`：波浪填充，用于水位、液面。
- `path.d`：路径命令数组，绝对坐标，≤ 64 条：

| 命令 | 参数个数 |
| --- | --- |
| `M` / `L` | 2 |
| `H` / `V` | 1 |
| `C` | 6 |
| `Q` | 4 |
| `A` | 7 |
| `Z` | 0 |

每个参数可以是数字或表达式。示例：

```json
{ "kind": "path", "id": "triangle", "d": [["M", 10, 10], ["L", 100, 10], ["L", 55, 80], ["Z"]] }
```

## 文字

```json
{
  "kind": "text",
  "id": "reading",
  "x": 110,
  "y": 116,
  "fontSize": "style.fontSize",
  "fontWeight": 700,
  "anchor": "middle",
  "baseline": "middle",
  "content": "format(value)",
  "fill": "style.color",
  "backdrop": "bg"
}
```

- `fontSize` 以屏幕像素写，必须 ≥ 16（1920 宽画布的下限）。
- `fontSize` 只能是数字，或 `props` / `style` 数字字段的四则运算；不能随数据变化，否则报 `TPL5`。
- `content` 是表达式；字面文字要加单引号，例如 `"'℃'"`；读数用 `format(value)`。
- `fontWeight` 只能是 `400` / `500` / `600` / `700`。
- `anchor`：`start` / `middle` / `end`；`baseline`：`auto` / `middle` / `hanging`。
- `backdrop` 必填：某个带 `fill` 的填充节点 id，或 `"container"`（组件背景）。
- 文字与底板的颜色候选会做对比度检查（`TPL8`，警告）；每个颜色分支都会被检查。

## 颜色与渐变

颜色写法：

- 字面量：`#rgb` / `#rgba` / `#rrggbb` / `#rrggbbaa`、`rgb(...)` / `rgba(...)` / `hsl(...)` / `hsla(...)`、`transparent` / `none` / `currentColor`。
- `style.<颜色字段>`：字段必须在 `text` / `surface` / `semantic` 分区声明。
- `{ "gradient": "渐变 id" }`：引用 `defs` 里的渐变。
- `pick(...)` 或三元表达式在以上颜色之间选择。
- 不能由数据算出颜色字符串；不能写 `url(...)`。

渐变：

```json
{
  "kind": "linearGradient",
  "id": "fade",
  "x1": 0, "y1": 0, "x2": 0, "y2": 1,
  "stops": [
    { "offset": 0, "color": "#22d3ee" },
    { "offset": 1, "color": "rgba(34,211,238,0.2)" }
  ]
}
```

- `linearGradient` 几何默认 `x1=0, y1=0, x2=0, y2=1`；`radialGradient` 默认 `cx=0.5, cy=0.5, r=0.5`。
- 几何值是相对图形包围盒的比例，范围 -1 到 2。
- `stops` 2–8 个；`offset` 0–1；`opacity` 0–1；色标颜色同样只能用字面量、`style` 颜色字段或 `pick` / 三元，不能再嵌渐变。

## 表达式

数值属性、`content`、`test`、`on.payload` 的 `value`、动画参数都可以写表达式字符串；字面量数字直接写数字。

### 可引用的根

| 根 | 含义 | 可用范围 |
| --- | --- | --- |
| `value` | 单值读数 | `data.kind === "scalar"` |
| `rows` | 全部行 | 只能作为 `maxOf` / `minOf` / `sumOf` 的首参 |
| `row.<角色id>` | 当前行 | `source` 为 `"rows"` 的 `repeat` 或 `polyline.points` 内 |
| `index` / `count` | 当前序号 / 总数 | `repeat`、`polyline.points` 内 |
| `props.<key>` | `format` / `structure` / `motion` 字段 | 全模板 |
| `style.<key>` | `text` / `surface` / `semantic` 字段 | 全模板 |
| `size.width` / `size.height` | 组件尺寸 | 全模板 |

引用未声明的字段、角色或错误的分区根都会报 `TPL2`。

### 运算符

`+` `-` `*` `/` `%`、`==` `!=` `<` `<=` `>` `>=`、`&&` `||` `!`、三元 `a ? b : c`。

- `+` 只做数值加法；拼字符串用 `concat(...)`。
- 字符串字面量用单引号。

### 函数

| 函数 | 参数 | 说明 |
| --- | --- | --- |
| `min` / `max` | 2–8 | 数值取小 / 取大 |
| `clamp(v, lo, hi)` | 3 | 夹取 |
| `abs(v)` | 1 | 绝对值 |
| `round(v, digits?)` | 1–2 | 四舍五入 |
| `floor(v)` / `ceil(v)` | 1 | 向下 / 向上取整 |
| `sqrt(v)` / `sin(v)` / `cos(v)` | 1 | 数学函数 |
| `scale(v, d0, d1, r0, r1)` | 5 | 把 v 从 [d0,d1] 线性映射到 [r0,r1] |
| `pct(v, lo?, hi?)` | 1–3 | 归一到 0–1 |
| `format(v)` | 1 | 按 `numberFormat` 格式化 |
| `fixed(v, digits)` | 2 | 固定小数位 |
| `concat(...)` | 1–8 | 字符串拼接 |
| `pick(key, k1, v1, k2, v2, …, fallback)` | 4–24，偶数 | 按 key 匹配取值，最后一个是缺省 |
| `len(s)` / `charAt(s, i)` | 1 / 2 | 字符串长度 / 取字符 |
| `maxOf(rows, '角色')` / `minOf(...)` / `sumOf(...)` | 2 | 对某角色聚合；第二个参数必须是角色名字面量 |

没有循环、变量、自定义函数。

### 表达式限额

| 项 | 上限 |
| --- | --- |
| 单条表达式长度 | 400 字符 |
| 嵌套深度 | 16 |
| 表达式节点数 | 64 |
| `concat` 结果长度 | 256 |
| 单次渲染求值步数 | 20000 |

### 避免 NaN

体检会用示例数据把所有表达式跑一遍（`TPL9`）。以下写法容易失败：

- 除以 `count - 1`：写成 `max(count - 1, 1)`。
- 空数据：先判断 `count`，或让 `scale` / `pct` 的上下界有保护。
- 字符串颜色参与算术：不要这么做。

## 动画

```json
{ "kind": "loop", "target": "halo", "property": "opacity", "from": 0.4, "to": 1, "duration": 1200, "alternate": true }
```

```json
{ "kind": "change", "target": "fill", "attributes": ["end"], "duration": 700 }
```

- `loop`：`property` 只能是 `translateX` / `translateY` / `rotate` / `scale` / `opacity`；`from` / `to` 是数字；可用 `enabledBy` 表达式控制开关。
- `change`：读数变化时补间；`attributes` 只能列出目标节点自己的数值参数。
- `duration` 100–20000 毫秒，必须是数字字面量。
- `easing`：`linear` / `ease` / `ease-in` / `ease-out` / `ease-in-out`。
- `target` 必须是模板里存在的节点 id。
- 动画只在预览与运行时播放；设计态画面静止。

## 体检规则

| 规则 | 级别 | 含义 |
| --- | --- | --- |
| `TPL1` | error | 未知字段 / 不支持的节点 / `url(...)` 等白名单外写法 |
| `TPL2` | error | 引用未声明的字段、角色、事件；非多行数据遍历 `rows` |
| `TPL3` | error | 超过节点、渐变、动画、`repeat` 等上限 |
| `TPL4` | error | 节点字段缺失、id 非法、几何/枚举值不合法 |
| `TPL5` | error | 颜色表达式不能静态枚举；字号不是静态数字或字段运算 |
| `TPL6` | error | 文字缺少 `backdrop`，或 `backdrop` 不是带 `fill` 的填充节点 |
| `TPL7` | error | 文字字号低于 16 屏幕像素 |
| `TPL8` | warning | 文字与底板对比度不足 |
| `TPL9` | error | 示例数据下表达式求值失败或得到 NaN / 无穷 |
| `TPL10` | warning | 示例数据下节点超出 `viewBox`，会被裁掉 |

## 完整示例：环形仪表

```json
{
  "spec": {
    "type": "host.online.draft",
    "name": "环形仪表",
    "category": "指标",
    "keywords": ["仪表盘", "环形", "进度"],
    "defaultSize": { "width": 220, "height": 220 },
    "numberFormat": { "decimals": 0, "unit": "%" },
    "fields": [
      { "key": "min", "label": "最小值", "section": "structure", "kind": "number", "default": 0 },
      { "key": "max", "label": "最大值", "section": "structure", "kind": "number", "default": 100 },
      { "key": "warnAt", "label": "告警线", "section": "structure", "kind": "number", "default": 80 },
      { "key": "color", "label": "文字色", "section": "text", "kind": "color", "default": "#e2e8f0" },
      { "key": "fontSize", "label": "字号", "section": "text", "kind": "number", "default": 36, "min": 16, "max": 72, "unit": "px" },
      { "key": "backgroundColor", "label": "背景色", "section": "surface", "kind": "color", "default": "#0b1220" },
      { "key": "trackColor", "label": "轨道色", "section": "surface", "kind": "color", "default": "#1e293b" },
      { "key": "fillColor", "label": "主色", "section": "semantic", "kind": "color", "default": "#22d3ee" },
      { "key": "warningColor", "label": "告警色", "section": "semantic", "kind": "color", "default": "#f87171" }
    ],
    "statePresetKeys": ["fillColor"],
    "data": { "kind": "scalar", "valueType": "number", "sample": 72 },
    "events": [
      { "name": "valueClick", "label": "点击读数", "payload": { "value": { "type": "number", "value": "value" } } }
    ],
    "template": {
      "viewBox": [0, 0, 220, 220],
      "nodes": [
        { "kind": "rect", "id": "bg", "x": 0, "y": 0, "width": 220, "height": 220, "fill": "style.backgroundColor" },
        { "kind": "ticks", "id": "scale", "cx": 110, "cy": 116, "r": 70, "length": 7, "count": 11, "start": -135, "end": 135, "stroke": "style.trackColor", "strokeWidth": 2 },
        { "kind": "arc", "id": "track", "cx": 110, "cy": 116, "r": 88, "thickness": 14, "start": -135, "end": 135, "stroke": "style.trackColor" },
        { "kind": "arc", "id": "fill", "cx": 110, "cy": 116, "r": 88, "thickness": 14, "start": -135, "end": "-135 + pct(value, props.min, props.max) * 270", "stroke": "value >= props.warnAt ? style.warningColor : style.fillColor", "on": "valueClick" },
        { "kind": "text", "id": "reading", "x": 110, "y": 116, "fontSize": "style.fontSize", "fontWeight": 700, "anchor": "middle", "baseline": "middle", "content": "format(value)", "fill": "style.color", "backdrop": "bg" }
      ],
      "animations": [{ "kind": "change", "target": "fill", "attributes": ["end"], "duration": 700 }]
    }
  }
}
```

## 完整示例：迷你折线

```json
{
  "spec": {
    "type": "host.online.draft",
    "name": "迷你折线",
    "category": "图表",
    "keywords": ["折线", "趋势"],
    "defaultSize": { "width": 420, "height": 220 },
    "fields": [
      { "key": "showPoints", "label": "显示数据点", "section": "structure", "kind": "boolean", "default": true },
      { "key": "color", "label": "文字色", "section": "text", "kind": "color", "default": "#94a3b8" },
      { "key": "fontSize", "label": "字号", "section": "text", "kind": "number", "default": 16, "min": 16, "max": 32, "unit": "px" },
      { "key": "backgroundColor", "label": "背景色", "section": "surface", "kind": "color", "default": "#0b1220" },
      { "key": "gridColor", "label": "网格色", "section": "surface", "kind": "color", "default": "#1e293b" },
      { "key": "strokeColor", "label": "线条色", "section": "surface", "kind": "color", "default": "#38bdf8" }
    ],
    "data": {
      "kind": "rows",
      "roles": [
        { "id": "category", "label": "类目", "valueType": "string" },
        { "id": "amount", "label": "数值", "valueType": "number" }
      ],
      "sample": [
        { "category": "1月", "amount": 120 },
        { "category": "2月", "amount": 168 },
        { "category": "3月", "amount": 142 },
        { "category": "4月", "amount": 205 }
      ]
    },
    "events": [
      { "name": "pointClick", "label": "点击数据点", "payload": { "category": { "type": "string", "value": "row.category" } } }
    ],
    "template": {
      "viewBox": [0, 0, 420, 220],
      "nodes": [
        { "kind": "rect", "id": "bg", "x": 0, "y": 0, "width": 420, "height": 220, "fill": "style.backgroundColor" },
        { "kind": "repeat", "id": "grid", "source": { "range": 4 }, "children": [
          { "kind": "line", "id": "grid-line", "x1": 40, "y1": "24 + index * 50", "x2": 404, "y2": "24 + index * 50", "stroke": "style.gridColor", "strokeWidth": 1 }
        ] },
        { "kind": "polyline", "id": "line", "points": { "source": "rows", "x": "48 + index * 348 / max(count - 1, 1)", "y": "174 - scale(row.amount, minOf(rows, 'amount'), maxOf(rows, 'amount'), 0, 140)" }, "stroke": "style.strokeColor", "strokeWidth": 3, "strokeLinecap": "round" },
        { "kind": "when", "id": "points-on", "test": "props.showPoints", "children": [
          { "kind": "repeat", "id": "points", "source": "rows", "children": [
            { "kind": "circle", "id": "point", "r": 5, "cx": "48 + index * 348 / max(count - 1, 1)", "cy": "174 - scale(row.amount, minOf(rows, 'amount'), maxOf(rows, 'amount'), 0, 140)", "fill": "style.backgroundColor", "stroke": "style.strokeColor", "strokeWidth": 3, "on": "pointClick" }
          ] }
        ] },
        { "kind": "repeat", "id": "labels", "source": "rows", "children": [
          { "kind": "text", "id": "label", "x": "48 + index * 348 / max(count - 1, 1)", "y": 204, "fontSize": "style.fontSize", "anchor": "middle", "baseline": "middle", "content": "row.category", "fill": "style.color", "backdrop": "bg" }
        ] }
      ]
    }
  }
}
```
