# L3 隔离代码参考

L3 物料的规格与 L2 共用，只是把 `template` 换成 `isolated`，并额外提交 `source`。作者代码是模块文本，只在沙箱 iframe 里运行；宿主 realm 不执行任何作者代码。

## 输出形状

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

- `spec.isolated` 必须存在；`source` 必须是非空字符串，≤ 200 KB。
- `isolated.libraries` 只能是宿主预置库的名字；不需要库写空数组。
- 可在顶层附加 `suggestTemplate` / `suggestReason`，表示「L2 也能做」，但仍要交完整 L3 方案。
- 不要输出 `authoringSource` / `authoringDigest` / `compiledComponent`。

## 源码骨架

```js
export function create(env) {
  return {
    update(next) {},
    frame(now) { return true; },
    click(x, y) {},
    dispose() {},
    surface() { return env.canvas; },
  };
}
```

- 只导出 `create(env)`；不要写 `import`，不要依赖 npm 包。
- `create(env)` 在挂载时调用一次，必须返回对象；`frame(now)` 必需，其余可选。
- 模块顶层代码在挂载前执行；保持轻量，主要逻辑放进 `create`。
- 源码里不要出现网络、存储、动态执行、动态加载、跨窗口消息或凭证。

## env 契约

| 字段 / 方法 | 说明 |
| --- | --- |
| `env.canvas` | `OffscreenCanvas`；像素尺寸 = `size × dpr`，由运行时维护 |
| `env.size` | `{ width, height }`，CSS 像素 |
| `env.dpr` | 像素比；画字号、线宽时乘它 |
| `env.props` | `format` / `structure` / `motion` 字段的当前值 |
| `env.style` | `text` / `surface` / `semantic` 字段的当前值 |
| `env.mode` | `'design'` 编辑中 / `'preview'` 预览 / `'viewer'` 查看 |
| `env.value` | 单值读数；`data.kind === 'scalar'` 时有值 |
| `env.rows` | 多行数据；键为 `data.roles` 的 id |
| `env.interactive` | 当前是否允许交互 |
| `env.formatNumber(v)` | 按 `numberFormat` 格式化读数 |
| `env.emit(name, payload)` | 派发 `spec.events` 里声明过的事件 |
| `env.libraries` | 冻结对象；键为 `isolated.libraries` 里的名字 |
| `env.createContainer()` | 沙箱内的离屏 `div`，给需要 DOM 的库用 |

### 生命周期

| 方法 | 调用时机 | 说明 |
| --- | --- | --- |
| `create(env)` | 挂载一次 | 返回实现对象；必须含 `frame` |
| `update(next)` | 可调项、尺寸、dpr、数据、模式变化 | `next` 与 `env` 的只读字段同形；没有 `canvas` / `libraries` / 函数 |
| `frame(now)` | 每个宿主 tick | 画了返回 `true`；没变化返回 `false` 省流 |
| `click(x, y)` | 预览 / 查看时被点击 | 坐标为组件内坐标；设计态不调用 |
| `dispose()` | 组件移除时 | 清理图表、监听、缓存 |
| `surface()` | 每次交付画面 | 返回要显示的画布 / 元素；默认 `env.canvas` |

### 画布与 dpr

```js
export function create(env) {
  const context = env.canvas.getContext('2d');
  return {
    frame() {
      const { width, height } = env.canvas;
      context.fillStyle = env.style.backgroundColor;
      context.fillRect(0, 0, width, height);
      context.font = `700 ${Math.round(env.style.fontSize * env.dpr)}px system-ui, sans-serif`;
      return true;
    },
  };
}
```

- 运行时会在 `size` / `dpr` 变化时先调整 `env.canvas.width/height`，再调用 `update`。
- 画字号、线宽、圆角等尺寸量都乘 `env.dpr`。
- `env.mode === 'design'` 时不要用 `now` 推进动画；保持静止。
- 第一帧必须在 2 秒内画出来；`create` 抛错、`surface()` 返回空画布或绘制逻辑卡死，都会让试运行报错或拿不到第一帧。

### 预置库与 echarts

- 规格里声明 `isolated.libraries: ["echarts"]`，代码里用 `env.libraries.echarts`。
- 需要用 DOM 的库用 `env.createContainer()` 拿容器；容器尺寸会跟随组件尺寸。
- 库自己管理画布时，用 `surface()` 把它的画布交给宿主。
- `dispose()` 里调用库的清理方法。

```js
export function create(env) {
  const echarts = env.libraries.echarts;
  const container = env.createContainer();
  const chart = echarts.init(container, null, {
    renderer: 'canvas',
    width: env.size.width,
    height: env.size.height,
    devicePixelRatio: env.dpr,
  });
  const option = () => ({
    backgroundColor: env.style.backgroundColor,
    xAxis: { type: 'category', data: env.rows.map((row) => row.name) },
    yAxis: { type: 'value' },
    series: [{ type: 'bar', data: env.rows.map((row) => row.value) }],
  });
  chart.setOption(option());
  return {
    update(next) {
      chart.resize({ width: next.size.width, height: next.size.height, devicePixelRatio: next.dpr });
      chart.setOption(option(), true);
    },
    frame() { return false; },
    surface() { return container.querySelector('canvas'); },
    dispose() { chart.dispose(); },
  };
}
```

注意：上面的 `option` 读取的是创建时的 `env`；真实代码里应把最新状态保存在可变变量里，在 `update(next)` 中更新后再 `chart.setOption`。不要依赖 `env` 被就地修改。

### 事件

```js
return {
  frame() { return true; },
  click() {
    env.emit('valueClick', { value: env.value });
  },
};
```

- `name` 必须在 `spec.events` 里声明。
- `payload` 必须是可结构化克隆的 JSON-safe 对象；不要传函数、DOM、类实例。
- 单条消息 ≤ 64 KB；每实例每秒最多 20 条事件。
- 事件名和负载形状由你在 `spec.events` 里声明，运行时不替你补。

## 禁止清单

静态检查会警告，沙箱会拦截并报错：

- 网络：`fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`sendBeacon`。
- 动态执行：`eval`、`new Function`、`Function(...)`。
- 动态加载：`import(...)`；静态 `import` 也不支持。
- 浏览器存储：`localStorage`、`sessionStorage`、`indexedDB`、`document.cookie`。
- 跨窗口：`window.postMessage`、`window.parent`、`window.top`。
- 凭证：`sk-...`、`AKIA...`、`Bearer ...` 等。
- 超长编码字符串（200 字符以上的 base64 样字符串）。
- 直接访问宿主页面 DOM 或全局对象；需要 DOM 时只用 `env.createContainer()`。

## 试运行判定

宿主会用示例数据在默认尺寸与 2 倍尺寸各跑一次：

- 2 秒内必须画出第一帧（每个尺寸各一帧）。
- 持续运行约 1.2 秒，捕获逐帧错误。
- 任何运行时异常、CSP 违规、沙箱熔断都是 error。
- 只有 warning 时允许提交草稿，但应尽量消除。

## 完整示例：Canvas 动画仪表

```json
{
  "spec": {
    "type": "host.online.draft",
    "name": "动画仪表",
    "category": "指标",
    "keywords": ["仪表盘", "环形", "动画"],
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
      { "key": "warningColor", "label": "告警色", "section": "semantic", "kind": "color", "default": "#f97316" }
    ],
    "statePresetKeys": ["fillColor"],
    "data": { "kind": "scalar", "valueType": "number", "sample": 72 },
    "events": [
      { "name": "valueClick", "label": "点击读数", "payload": { "value": { "type": "number", "value": "value" } } }
    ],
    "isolated": { "libraries": [] }
  },
  "source": "export function create(env) {\n  const canvas = env.canvas;\n  const context = canvas.getContext('2d');\n  let s = env;\n  let shown = typeof env.value === 'number' ? env.value : 0;\n  return {\n    update(next) { s = next; },\n    frame(now) {\n      const target = typeof s.value === 'number' ? s.value : 0;\n      shown += (target - shown) * 0.12;\n      const { width, height } = canvas;\n      const k = s.dpr;\n      const radius = Math.min(width, height) / 2 - 16 * k;\n      const cx = width / 2;\n      const cy = height / 2;\n      context.setTransform(1, 0, 0, 1, 0, 0);\n      context.fillStyle = s.style.backgroundColor;\n      context.fillRect(0, 0, width, height);\n      context.lineCap = 'round';\n      context.lineWidth = 14 * k;\n      context.strokeStyle = s.style.trackColor;\n      context.beginPath();\n      context.arc(cx, cy, radius, 0.75 * Math.PI, 2.25 * Math.PI);\n      context.stroke();\n      const span = s.props.max - s.props.min || 1;\n      const ratio = Math.max(0, Math.min(1, (shown - s.props.min) / span));\n      context.strokeStyle = shown >= s.props.warnAt ? s.style.warningColor : s.style.fillColor;\n      context.beginPath();\n      context.arc(cx, cy, radius, 0.75 * Math.PI, (0.75 + 1.5 * ratio) * Math.PI);\n      context.stroke();\n      context.fillStyle = s.style.color;\n      context.font = `700 ${Math.round(s.style.fontSize * k)}px system-ui, sans-serif`;\n      context.textAlign = 'center';\n      context.textBaseline = 'middle';\n      context.fillText(env.formatNumber(Math.round(shown)), cx, cy);\n      return true;\n    },\n    click() { env.emit('valueClick', { value: s.value }); },\n  };\n}"
}
```

## 完整示例：ECharts 柱状图

```json
{
  "spec": {
    "type": "host.online.draft",
    "name": "柱状图",
    "category": "图表",
    "keywords": ["柱状图", "图表", "echarts"],
    "defaultSize": { "width": 360, "height": 220 },
    "numberFormat": { "decimals": 0, "thousandsSeparator": true },
    "fields": [
      { "key": "color", "label": "文字色", "section": "text", "kind": "color", "default": "#94a3b8" },
      { "key": "fontSize", "label": "字号", "section": "text", "kind": "number", "default": 16, "min": 16, "max": 24, "unit": "px" },
      { "key": "backgroundColor", "label": "背景色", "section": "surface", "kind": "color", "default": "#0b1220" },
      { "key": "trackColor", "label": "网格色", "section": "surface", "kind": "color", "default": "#1e293b" },
      { "key": "fillColor", "label": "柱色", "section": "surface", "kind": "color", "default": "#38bdf8" }
    ],
    "data": {
      "kind": "rows",
      "roles": [
        { "id": "name", "label": "名称", "valueType": "string" },
        { "id": "value", "label": "数值", "valueType": "number" }
      ],
      "sample": [
        { "name": "华东", "value": 4820 },
        { "name": "华南", "value": 3960 },
        { "name": "华北", "value": 3410 }
      ]
    },
    "events": [
      { "name": "barClick", "label": "点击柱子", "payload": { "name": { "type": "string", "value": "name" }, "value": { "type": "number", "value": "value" } } }
    ],
    "isolated": { "libraries": ["echarts"] }
  },
  "source": "export function create(env) {\n  const echarts = env.libraries.echarts;\n  const container = env.createContainer();\n  let s = env;\n  const chart = echarts.init(container, null, {\n    renderer: 'canvas',\n    width: s.size.width,\n    height: s.size.height,\n    devicePixelRatio: s.dpr,\n  });\n  let dirty = true;\n  chart.getZr().on('rendered', () => { dirty = true; });\n  const option = () => ({\n    animation: s.mode !== 'design',\n    backgroundColor: s.style.backgroundColor,\n    grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },\n    xAxis: { type: 'category', data: s.rows.map((row) => row.name), axisLabel: { color: s.style.color, fontSize: s.style.fontSize } },\n    yAxis: { type: 'value', axisLabel: { color: s.style.color, fontSize: s.style.fontSize, formatter: (v) => env.formatNumber(v) } },\n    series: [{ type: 'bar', data: s.rows.map((row) => row.value), itemStyle: { color: s.style.fillColor }, barMaxWidth: 28 }],\n  });\n  chart.setOption(option());\n  return {\n    update(next) {\n      const resized = next.size.width !== s.size.width || next.size.height !== s.size.height || next.dpr !== s.dpr;\n      s = next;\n      if (resized) chart.resize({ width: s.size.width, height: s.size.height, devicePixelRatio: s.dpr });\n      chart.setOption(option(), true);\n    },\n    frame() { const painted = dirty; dirty = false; return painted; },\n    surface() { return container.querySelector('canvas'); },\n    click(x, y) {\n      const point = chart.convertFromPixel({ seriesIndex: 0 }, [x, y]);\n      const index = Math.round(Array.isArray(point) ? point[0] : Number.NaN);\n      const row = s.rows[index];\n      if (row !== undefined) env.emit('barClick', { name: String(row.name), value: Number(row.value) });\n    },\n    dispose() { chart.dispose(); },\n  };\n}"
}
```
