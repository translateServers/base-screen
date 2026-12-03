// 公共令牌层（--bs-host-*）：必须先于宿主样式加载，asset-library.css 只做别名。
import 'base-screen/host-tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/asset-library.css';
import './styles/online-materials.css';
import './styles/component-library.css';
import { configureMaterialPackageCase } from './lib/api';
import { startRouter } from './router';
import {
  configureIsolatedMaterials,
  createApiMaterialSandboxHost,
} from './screen/component-workshop';
import { registerHostMaterials } from './screen/register';

// 线上组件查询按案例隔离（ADR-0119）：vanilla 只取框架中立的 L1/L2/L3 包。
configureMaterialPackageCase('vanilla');
// 1) 注册设计器/查看器/物料（公开入口，幂等）。
registerHostMaterials();
// L3 沙箱路由（ADR-0118）：配置了就用网络导航加载沙箱文档，不再继承宿主页面的 CSP。
configureIsolatedMaterials({ sandbox: createApiMaterialSandboxHost() });

// 2) 启动 hash 路由。容器只负责占位：宿主外壳属于宿主自有页面（见 views/screen-list.ts），
//    嵌入基座的编辑/查看页把整个视口交给基座，不叠第二层布局。
const mount = document.querySelector<HTMLElement>('#app');
if (mount === null) throw new Error('#app mount target is missing.');
const container = document.createElement('div');
container.className = 'app-root';
mount.append(container);
startRouter(container);
