import type { ScreenComponentNode, ScreenDocument } from '@base-screen/contracts';
import type { ScreenDocumentTransaction } from '@base-screen/core';
import { describe, expect, it } from 'vitest';
import type { DesignerPanelControllerCallbacks } from '../../../../src/browser/controllers/panel/designer-panel-controller-callbacks.js';
import { DesignerPanelSelectionController } from '../../../../src/browser/controllers/panel/designer-panel-selection-controller.js';
import { groupCatalog } from './designer-panel-controller-fixture.js';

function component(id: string, overrides: Partial<ScreenComponentNode> = {}): ScreenComponentNode {
  return {
    id,
    type: 'base.text',
    name: id,
    parentId: null,
    position: { x: 0, y: 0 },
    size: { width: 100, height: 40 },
    rotation: 0,
    zIndex: 0,
    status: { locked: false, hidden: false },
    props: {},
    style: {},
    dataSource: null,
    ...overrides,
  };
}

function document(
  components: readonly ScreenComponentNode[],
  extra: Partial<ScreenDocument> = {},
): ScreenDocument {
  return {
    canvas: { width: 960, height: 540, backgroundColor: '#000000' },
    components,
    variables: [],
    blueprint: { nodes: [], edges: [] },
    ...extra,
  };
}

function createController(
  current: ScreenDocument,
  selectedComponentIds: readonly string[],
): {
  readonly controller: DesignerPanelSelectionController;
  readonly transaction: () => ScreenDocumentTransaction | undefined;
} {
  let transaction: ScreenDocumentTransaction | undefined;
  const controller = new DesignerPanelSelectionController({
    executeTransaction: (next: ScreenDocumentTransaction) => {
      transaction = next;
      return { ok: true, value: current, diagnostics: [] };
    },
    getCatalog: groupCatalog,
    getDocument: () => current,
    getGeometryDocument: () => current,
    getGroupMaterialType: () => 'base.group',
    getInteraction: () => ({
      selectedComponentIds,
      focusedComponentId: selectedComponentIds.at(-1) ?? null,
    }),
    reduceSelection: () => undefined,
  } as unknown as DesignerPanelControllerCallbacks);
  return { controller, transaction: () => transaction };
}

describe('DesignerPanelSelectionController group ownership', () => {
  it('gives the group shell the shared page canvasId', () => {
    const page = document(
      [component('a', { canvasId: 'page-1' }), component('b', { canvasId: 'page-1' })],
      {
        subCanvases: [{ id: 'page-1', name: 'Page', display: 'page' }],
        startCanvasId: 'page-1',
      },
    );
    const { controller, transaction } = createController(page, ['a', 'b']);

    expect(controller.canGroup).toBe(true);
    expect(controller.group().ok).toBe(true);
    expect(transaction()?.commands[0]).toMatchObject({
      type: 'add-component',
      component: { type: 'base.group', parentId: null, canvasId: 'page-1' },
    });
  });

  it('gives the group shell the shared scopeId', () => {
    const scoped = document(
      [
        component('host'),
        component('a', { scopeId: 'scope-1' }),
        component('b', { scopeId: 'scope-1' }),
      ],
      {
        canvasScopes: [
          {
            id: 'scope-1',
            ownerComponentId: 'host',
            canvas: { width: 400, height: 300, backgroundColor: '#000000' },
          },
        ],
      },
    );
    const { controller, transaction } = createController(scoped, ['a', 'b']);

    expect(controller.canGroup).toBe(true);
    expect(controller.group().ok).toBe(true);
    expect(transaction()?.commands[0]).toMatchObject({
      type: 'add-component',
      component: { parentId: null, scopeId: 'scope-1' },
    });
  });

  it('refuses to group components from different scopes', () => {
    const mixed = document([
      component('a', { scopeId: 'scope-1' }),
      component('b', { scopeId: 'scope-2' }),
    ]);
    const { controller } = createController(mixed, ['a', 'b']);

    expect(controller.canGroup).toBe(false);
    const result = controller.group();
    expect(result.ok).toBe(false);
  });
});
