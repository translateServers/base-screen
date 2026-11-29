import type { BaseScreenDesignerElement } from 'base-screen';
import { baseScreenDesignerLeftPanelSlotName } from 'base-screen/designer';
import { createApp } from 'vue';
import ComponentEntry from '../components/ComponentEntry.vue';

/**
 * 大屏编辑页的组件库入口（ADR-0106 §2.2）：面板是设计器 light DOM 的 slot，
 * 由独立的 Vue 应用渲染（设计器是自定义元素，不归主应用虚拟树所有）。
 */
export const HOST_COMPONENT_LIBRARY_GROUP_ID = 'components';

export interface HostComponentEntryOptions {
  readonly designer: BaseScreenDesignerElement;
  readonly screenId: string;
}

export interface HostComponentEntryHandle {
  readonly element: HTMLElement;
  dispose(): void;
}

export function attachHostComponentEntry(
  options: HostComponentEntryOptions,
): HostComponentEntryHandle {
  const host = document.createElement('div');
  host.className = 'host-component-entry bs-host';
  host.slot = baseScreenDesignerLeftPanelSlotName(HOST_COMPONENT_LIBRARY_GROUP_ID);
  host.dataset.hostComponentEntry = '';
  const app = createApp(ComponentEntry, {
    designer: options.designer,
    screenId: options.screenId,
  });
  app.mount(host);
  options.designer.append(host);
  return {
    element: host,
    dispose() {
      app.unmount();
      host.remove();
    },
  };
}
