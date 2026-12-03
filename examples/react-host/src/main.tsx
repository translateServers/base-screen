import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import { App } from './App';
import { configureMaterialPackageCase } from './lib/api';
import {
  registerFrameworkPublishCompiler,
  registerSupportedFrameworkKind,
} from './screen/component-library';
import { registerFrameworkPreviewCompiler } from './screen/component-preview';
import {
  configureIsolatedMaterials,
  createApiMaterialSandboxHost,
} from './screen/component-workshop';
import {
  compileReactFrameworkAuthoringSource,
  compileReactFrameworkCoverPreview,
  loadReactFrameworkMaterialEntry,
  validateReactFrameworkComponentAbi,
} from './screen/framework-materials';
import { registerFrameworkMaterialLoader } from './screen/online-materials';
import { registerHostMaterials } from './screen/register';
// 公共令牌层（--bs-host-*）：必须先于宿主样式加载，asset-library.css 只做别名。
import 'base-screen/host-tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/asset-library.css';
import './styles/online-materials.css';
import './styles/component-library.css';

// 线上组件查询按案例隔离（ADR-0119）：React 案例只取 react-tsx 包。
configureMaterialPackageCase('react');
// 1) 注册设计器/查看器/物料（公开入口，幂等）。
registerHostMaterials();
// L3 沙箱路由（ADR-0118）：配置了就用网络导航加载沙箱文档，不再继承宿主页面的 CSP。
configureIsolatedMaterials({ sandbox: createApiMaterialSandboxHost() });
// F 级运行时加载（ADR-0119 §3.4a）：React 宿主只注册 react-tsx 来源；vue-sfc 与未注册来源
// 在共享加载入口失败关闭。host-runtime 保持三端逐字一致。
registerFrameworkMaterialLoader('react-tsx', loadReactFrameworkMaterialEntry);
// 组件库卡片封面与编辑器预览共用同一条 compilePreview() 路径（ADR-0119 §3.5）。
registerFrameworkPreviewCompiler('react-tsx', compileReactFrameworkCoverPreview);
registerSupportedFrameworkKind('react-tsx');
// 发布链路（ADR-0119 §3.5）：重新双编译 + ABI 校验，失败即终止，不读预览缓存。
registerFrameworkPublishCompiler('react-tsx', {
  compile: (authoringSource, id) =>
    compileReactFrameworkAuthoringSource(authoringSource, { id }, { cache: false }),
  validateAbi: validateReactFrameworkComponentAbi,
});

// 2) 挂载应用。不用 StrictMode：设计器是命令式 DOM 集成，
//    双调用 effect 会重复挂载同一自定义元素（生产无此问题）。
const mount = document.querySelector<HTMLElement>('#app');
if (mount === null) throw new Error('#app mount target is missing.');
createRoot(mount).render(
  <HashRouter>
    <App />
  </HashRouter>,
);
