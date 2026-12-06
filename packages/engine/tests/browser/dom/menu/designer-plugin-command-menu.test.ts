// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { designerIcon } from '../../../../src/browser/dom/designer-icons.js';
import type { DesignerMenuControllerCallbacks } from '../../../../src/browser/dom/menu/designer-menu.js';
import {
  pluginCommandMenuButton,
  renderPluginMenu,
} from '../../../../src/browser/dom/menu/designer-plugin-command-menu.js';
import type { DesignerPluginCommandItem } from '../../../../src/common/operations/plugin/designer-plugin-commands.js';

const FILE_COMMANDS: readonly DesignerPluginCommandItem[] = [
  { id: 'host.asset-bundle.load', name: '导入资产包', disabled: false },
  { id: 'host.asset-bundle.save', name: '导出资产包', disabled: false },
];

function setupFileMenu(): HTMLElement {
  document.body.innerHTML = `
    <div data-menu="file">
      <button data-menu-action="project-workspace"></button>
      <button data-menu-action="import"></button>
      <button data-menu-action="export"></button>
      <div data-menu-separator></div>
      <button data-menu-action="project-save"></button>
    </div>`;
  return document.querySelector<HTMLElement>('[data-menu="file"]')!;
}

function callbacks(items: (menu: string) => readonly DesignerPluginCommandItem[]) {
  return {
    getRoot: () => document as unknown as ShadowRoot,
    getContextMenu: () => undefined,
    getSelectedComponentIds: () => [],
    getOperationState: () => undefined,
    getPluginCommandItems: items,
  } satisfies DesignerMenuControllerCallbacks;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('renderPluginMenu', () => {
  it('inserts the file menu section after the document export item', () => {
    const menu = setupFileMenu();
    renderPluginMenu(
      menu,
      callbacks((id) => (id === 'menu.file' ? FILE_COMMANDS : [])),
    );

    const section = menu.querySelector<HTMLElement>('[data-plugin-menu="menu.file"]');
    expect(section).not.toBeNull();
    expect(section?.previousElementSibling).toBe(menu.querySelector('[data-menu-action="export"]'));
    expect(section?.querySelectorAll('[data-plugin-command]')).toHaveLength(2);
  });

  it('updates the same section on repeated renders', () => {
    const menu = setupFileMenu();
    const render = () =>
      renderPluginMenu(
        menu,
        callbacks((id) => (id === 'menu.file' ? FILE_COMMANDS : [])),
      );

    render();
    render();

    expect(menu.querySelectorAll('[data-plugin-menu="menu.file"]')).toHaveLength(1);
    expect(menu.querySelectorAll('[data-plugin-command]')).toHaveLength(2);
  });

  it('removes the section when no plugin command is projected', () => {
    const menu = setupFileMenu();
    renderPluginMenu(
      menu,
      callbacks((id) => (id === 'menu.file' ? FILE_COMMANDS : [])),
    );
    renderPluginMenu(
      menu,
      callbacks(() => []),
    );

    expect(menu.querySelector('[data-plugin-menu="menu.file"]')).toBeNull();
  });

  it('renders the declared menu icon and falls back to sparkle', () => {
    expect(
      pluginCommandMenuButton({ id: 'import', name: 'Import', disabled: false, icon: 'download' }),
    ).toContain(designerIcon('download'));
    expect(
      pluginCommandMenuButton({ id: 'unknown', name: 'Unknown', disabled: false, icon: 'nope' }),
    ).toContain(designerIcon('sparkle'));
    expect(pluginCommandMenuButton({ id: 'plain', name: 'Plain', disabled: false })).toContain(
      designerIcon('sparkle'),
    );
  });
});
