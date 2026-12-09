# 体检结论与修复参考

宿主在解析后运行体检；L3 还会跑代码词法检查与沙箱试运行。只有 `severity: "error"` 会阻断草稿；`warning` 允许通过，但应尽量消除。

## 结论形状

```json
{ "rule": "TPL2", "severity": "error", "message": "…", "path": ["template", "nodes", 2, "fill"] }
```

修复请求里的路径会被压平成字符串，例如：

- `template.nodes[2].fill`
- `fields[3].key`
- `data.roles[0].id`
- 空字符串表示整份 / 代码整体。

## spec 规则

| 规则 | 级别 | 含义 | 修法 |
| --- | --- | --- | --- |
| `SPEC` | error | 规格形状错误：字段类型、限额、保留键、配置组键冲突等 | 按 message 与 path 修正；不要发明新字段 |
| `T4` | error | 描述性文案键或标签（标题 / 说明 / 描述 / 备注等） | 删除该字段；标题用相邻文本组件组合 |
| `R4` | warning | style 字段 key 不在样式键词典与已登记键里 | 能复用 `color` / `fillColor` / `trackColor` 等时优先复用 |
| `R7` | error | key 以 `Column` / `Field` 结尾 | 改成多行数据的一个角色，由数据面板绑定列 |
| `R8` | error | key 是空态 / 加载态 / 错误态文案 | 删除；状态视图由 SDK 提供 |
| `P2` | error | 颜色字段落在 props 侧的分区 | 移到 `text` / `surface` / `semantic` |
| `D1` | warning | 多行组件没有示例行 | 补 3–8 行示例数据 |
| `S1` | warning | 默认尺寸超过 1920×1080 | 缩小到通常 ≤ 600×300 |
| `R9` | warning | 基础密度下可见字段超过 12 个 | 合并字段，或把整段移到 `motion` / 自定义 `advanced` 分组 |
| `R11` | error | 控件与字段语义不一致 | 规格不写控件，交给编译期推导；检查字段类型是否用错 |
| `R12` | error | 仍声明扁平面板 | 规格不写 `propertyPanel` / `stylePanel` |
| `R13` | error | 标签超过 6 个汉字、含「是否」、带括号或单位、颜色不以「色」结尾、开关用否定句 | 按规则改 label |
| `R14` | error | `numberFormat` 配置组字段缺失或标签不一致 | 开启 `numberFormat`，不要手写同名字段 |
| `R15` | error | 动效分区未标 advanced，或内置分区错误标 advanced | 由规格编译自动处理；不要自定义内置分区 |

## L2 规则（TPL）

| 规则 | 级别 | 含义 | 修法 |
| --- | --- | --- | --- |
| `TPL1` | error | 未知字段 / 不支持的节点 / `url(...)` 等白名单外写法 | 只用文档列出的节点与字段；渐变用 `{ "gradient": "id" }` |
| `TPL2` | error | 引用未声明的字段、角色或事件；非多行数据遍历 `rows` | 先在 `fields` / `data.roles` / `events` 声明；检查 `props` / `style` 根是否用错 |
| `TPL3` | error | 超过节点、渐变、动画、`repeat` 等上限 | 精简结构或拆成多个节点组 |
| `TPL4` | error | 节点字段缺失、id 非法或重复、几何 / 枚举值不合法 | 对照节点表补齐必填参数；id 唯一且合法 |
| `TPL5` | error | 颜色表达式不能静态枚举；字号不是静态数字或字段运算 | 颜色改成字面量或 `style.<颜色字段>`；字号改成数字或 `props` / `style` 数字字段运算 |
| `TPL6` | error | 文字缺少 `backdrop`，或 `backdrop` 不是带 `fill` 的填充节点 | 给文字加 `backdrop`，指向底板节点 id 或 `"container"` |
| `TPL7` | error | 文字字号低于 16 屏幕像素 | 调大字号；副文字单独声明 `labelFontSize` 字段，`min ≥ 16` |
| `TPL8` | warning | 文字与底板对比度不足 | 加深 / 提亮文字或底板；检查 `backdrop` 指向的填充色 |
| `TPL9` | error | 示例数据下表达式求值失败或得到 NaN / 无穷 | 检查除零、空数据、引号、函数参数；给 `count - 1` 加 `max(..., 1)` |
| `TPL10` | warning | 示例数据下节点超出 `viewBox` | 调整坐标 / 尺寸，或把会溢出的子树放进 `clip` |

## L3 规则

| 规则 | 级别 | 含义 | 修法 |
| --- | --- | --- | --- |
| `SOURCE` | error | 没有导出 `create(env)`，或 `source` 为空 | 写成 `export function create(env) { … }`，返回带 `frame` 的对象 |
| `L3SCAN` | warning | 出现网络、存储、`eval`、动态 `import`、`postMessage`、凭证或超长编码串 | 删除这些写法；数据与事件只走 `env` |
| `SANDBOX` | error | 沙箱试运行异常、CSP 违规、熔断，或 2 秒内没有画出第一帧 | 检查首帧绘制、库初始化、尺寸 / dpr、禁用 API |
| `SANDBOX` | warning | 限流、协议等非致命问题 | 降低事件频率、减少无效帧、检查 `env.emit` 参数 |

## 修复轮

宿主回传的修复请求包含上一轮原文与 `issues`。收到后：

1. 输出完整的 JSON 对象（整份重写），不要只给补丁或解释。
2. 没被点到的部分保持不变。
3. 不要为了消除错误删掉用户要的功能；确实做不到时用最接近的合法写法。
4. 同一个问题连续两轮没有变化时，说明无法通过，不要交半成品。
5. L3 修复时同时检查 spec 与 source；规格错误先修规格，再修代码。

修复请求示例：

```json
{
  "repair": {
    "output": "{\"spec\":{…}}",
    "issues": [
      { "rule": "TPL2", "path": "template.nodes[2].fill", "message": "未声明的字段。" },
      { "rule": "TPL7", "path": "template.nodes[3].fontSize", "message": "字号低于下限 16px。" }
    ]
  }
}
```

对应的修复响应仍然只输出：

```text
{ "spec": { … } }
```

或 L3 的：

```text
{ "spec": { … }, "source": "…" }
```
