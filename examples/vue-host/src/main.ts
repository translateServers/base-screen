import { createApp } from 'vue';
import App from './App.vue';
import { configureMaterialPackageCase } from './lib/api';
import { router } from './router';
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
  compileVueFrameworkAuthoringSource,
  compileVueFrameworkCoverPreview,
  loadVueFrameworkMaterialEntry,
  validateVueFrameworkComponentAbi,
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

// 线上组件查询按案例隔离（ADR-0119）：Vue 案例只取 vue-sfc 包。
configureMaterialPackageCase('vue');
// 1) 注册设计器/查看器/物料（公开入口，幂等）。
registerHostMaterials();
// L3 沙箱路由（ADR-0118）：配置了就用网络导航加载沙箱文档，不再继承宿主页面的 CSP。
configureIsolatedMaterials({ sandbox: createApiMaterialSandboxHost() });
// F 级（ADR-0119 §3.5）：注册 Vue 框架源码的预览编译器，组件库卡片封面与编辑器预览都走
// component-preview.ts 的 compilePreview() 这一条路径，不是单独一条封面专用逻辑。
registerFrameworkPreviewCompiler('vue-sfc', compileVueFrameworkCoverPreview);
registerSupportedFrameworkKind('vue-sfc');
// F 级运行时加载（ADR-0119 §3.4a）：共享的 online-materials 按包头把 vue-sfc 包交给这个宿主加载器；
// 其他来源（react-tsx）在共享加载入口失败关闭，不再在 host-runtime 里写宿主分叉。
registerFrameworkMaterialLoader('vue-sfc', loadVueFrameworkMaterialEntry);
// 发布链路（ADR-0119 §3.5）：重新双编译 + ABI 校验，失败即终止，不读预览缓存。
registerFrameworkPublishCompiler('vue-sfc', {
  compile: (authoringSource, id) =>
    compileVueFrameworkAuthoringSource(authoringSource, { id }, { cache: false }),
  validateAbi: validateVueFrameworkComponentAbi,
});

// 2) 挂载应用。设计器/查看器是命令式 DOM 集成，见 ScreenEditor.vue / ScreenViewer.vue。
const mount = document.querySelector<HTMLElement>('#app');
if (mount === null) throw new Error('#app mount target is missing.');
createApp(App).use(router).mount(mount);
