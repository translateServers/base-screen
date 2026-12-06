---
'base-screen': patch
'@base-screen/plugin-sdk': patch
'@base-screen/sdk': patch
---

插件命令新增 `menu.file` 贡献位置与可选 `icon` 菜单图标；Vue 示例的资产包导入/导出入口
改由宿主 `host-app.asset-bundle` 插件命令提供，移除引擎专用的 `assetBundleActions` 配置。
