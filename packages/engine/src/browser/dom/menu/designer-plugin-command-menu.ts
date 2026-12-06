import type { BaseScreenPluginCommandMenu } from '@base-screen/plugin-core';
import type { DesignerPluginCommandItem } from '../../../common/operations/plugin/designer-plugin-commands.js';
import { designerIcon, isDesignerIconName } from '../../dom/designer-icons.js';
import { escapeHtml } from '../designer-html-escape.js';
import type { DesignerMenuControllerCallbacks } from './designer-menu-model.js';

/** 顶栏菜单 id → 插件命令 chrome。只有这里列出的菜单接受插件命令 section。 */
const PLUGIN_MENU_CHROME: Readonly<Record<string, BaseScreenPluginCommandMenu>> = {
  file: 'menu.file',
  tools: 'menu.tools',
};

/** file 的插件 section 紧跟文档「导出」；tools 的 section 追加在面板末尾。 */
const MENU_ANCHORS: Readonly<Record<string, string>> = {
  'menu.file': '[data-menu-action="export"]',
  'menu.tools': '[data-menu-action="toggle-workbench"], [data-menu-action="show-help"]',
};

export function renderPluginMenu(
  menu: HTMLElement,
  callbacks: DesignerMenuControllerCallbacks,
): void {
  const menuId = menu.dataset.menu;
  const chrome = menuId === undefined ? undefined : PLUGIN_MENU_CHROME[menuId];
  if (chrome === undefined) return;
  const anchor = menu.querySelector<HTMLElement>(MENU_ANCHORS[chrome]!);
  if (anchor === null) return;
  // 工具菜单兼容历史子菜单形态：就近容器；文件菜单始终是顶层面板。
  const host =
    anchor.closest<HTMLElement>('[data-submenu]') ?? anchor.closest<HTMLElement>('[data-menu]');
  if (host === null) return;
  const items = callbacks.getPluginCommandItems?.(chrome) ?? [];
  const existing = host.querySelector<HTMLElement>(`[data-plugin-menu="${chrome}"]`);
  if (items.length === 0) {
    existing?.remove();
    return;
  }
  const section = existing ?? host.ownerDocument.createElement('div');
  if (existing === null) {
    section.dataset.pluginMenu = chrome;
    if (chrome === 'menu.file') anchor.insertAdjacentElement('afterend', section);
    else host.append(section);
  }
  section.innerHTML = pluginCommandMenuSection(items);
}

export function pluginCommandMenuSection(
  items: readonly DesignerPluginCommandItem[],
  options: { readonly label?: string } = {},
): string {
  if (items.length === 0) return '';
  const label =
    options.label === undefined
      ? ''
      : `<div class="designer-menu-section-label" role="presentation">${escapeHtml(options.label)}</div>`;
  return `<div class="designer-menu-separator" data-menu-separator role="separator"></div>${label}${items
    .map((item) => pluginCommandMenuButton(item))
    .join('')}`;
}

/**
 * 插件命令与内建动作同网格：优先用贡献声明的图标，缺省或宿主不认识时退回 sparkle，
 * 标签与快捷键列位置因此始终与内建动作对齐。
 */
export function pluginCommandMenuButton(item: DesignerPluginCommandItem): string {
  const shortcut = item.shortcut === undefined ? '' : `<kbd>${escapeHtml(item.shortcut)}</kbd>`;
  const disabled = item.disabled ? ' disabled' : '';
  const id = escapeHtml(item.id);
  const name = escapeHtml(item.name);
  const icon = item.icon !== undefined && isDesignerIconName(item.icon) ? item.icon : 'sparkle';
  return (
    `<button type="button" class="designer-menu-item"` +
    ` data-plugin-command="${id}" role="menuitem"${disabled}>` +
    `<span class="menu-item-icon" aria-hidden="true"><span class="menu-item-glyph">${designerIcon(
      icon,
    )}</span></span>` +
    `<span class="menu-item-label">${name}</span>${shortcut}</button>`
  );
}
