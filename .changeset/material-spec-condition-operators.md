---
'base-screen': patch
'@base-screen/plugin-sdk': patch
'@base-screen/sdk': patch
---

组件规格的显示条件扩到与编辑器描述符同一套操作符：`visibleWhen` 除了既有的 `equals`，
还可以写 `neq` / `in` / `not-in` / `exists` / `not-exists`。
