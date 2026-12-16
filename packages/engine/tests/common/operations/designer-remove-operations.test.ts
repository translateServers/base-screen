import type { ScreenComponentNode, ScreenDocument } from '@base-screen/contracts';
import { applyScreenDocumentTransaction } from '@base-screen/core';
import { describe, expect, it } from 'vitest';
import { removeComponentCommands } from '../../../src/common/operations/selection/designer-remove-operations.js';

function component(id: string, extra: Partial<ScreenComponentNode> = {}): ScreenComponentNode {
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
    ...extra,
  };
}

function scopedDocument(): ScreenDocument {
  return {
    canvas: { width: 960, height: 540, backgroundColor: '#000000' },
    components: [
      component('host'),
      component('local-content', { scopeId: 'scope-a', canvasId: 'page-a' }),
      component('inner-content', { scopeId: 'scope-b', canvasId: 'page-b' }),
    ],
    subCanvases: [
      { id: 'page-a', name: 'Page A', display: 'page', scopeId: 'scope-a' },
      { id: 'page-b', name: 'Page B', display: 'page', scopeId: 'scope-b' },
    ],
    canvasScopes: [
      {
        id: 'scope-a',
        ownerComponentId: 'host',
        canvas: { width: 300, height: 180, backgroundColor: 'transparent' },
        startCanvasId: 'page-a',
        blueprint: {
          nodes: [
            { kind: 'component', id: 'local-node', componentId: 'local-content' },
            { kind: 'sub-canvas', id: 'page-node', canvasId: 'page-a' },
          ],
          edges: [],
        },
      },
      {
        id: 'scope-b',
        ownerComponentId: 'local-content',
        canvas: { width: 100, height: 60, backgroundColor: 'transparent' },
        startCanvasId: 'page-b',
        blueprint: {
          nodes: [
            { kind: 'component', id: 'inner-node', componentId: 'inner-content' },
            { kind: 'sub-canvas', id: 'inner-page-node', canvasId: 'page-b' },
          ],
          edges: [],
        },
      },
    ],
    variables: [],
    blueprint: { nodes: [], edges: [] },
  };
}

describe('removeComponentCommands with local canvas scopes', () => {
  it('removes the component-owned scope, its contents, canvases and local blueprint references', () => {
    const document = scopedDocument();
    const commands = removeComponentCommands(document, ['host']);
    const result = applyScreenDocumentTransaction(document, { commands });
    if (!result.ok) console.log(result.diagnostics);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.components).toEqual([]);
    expect(result.document.subCanvases).toBeUndefined();
    expect(result.document.canvasScopes).toBeUndefined();
  });

  it('removes a nested scope owner without restoring stale parent blueprint references', () => {
    const document = scopedDocument();
    const commands = removeComponentCommands(document, ['local-content']);
    const result = applyScreenDocumentTransaction(document, { commands });

    if (!result.ok) console.log(result.diagnostics);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.components.map((item) => item.id)).toEqual(['host']);
    expect(result.document.subCanvases?.map((canvas) => canvas.id)).toEqual(['page-a']);
    expect(result.document.canvasScopes).toHaveLength(1);
    expect(result.document.canvasScopes?.[0]?.id).toBe('scope-a');
    expect(result.document.canvasScopes?.[0]?.blueprint?.nodes).toEqual([
      { kind: 'sub-canvas', id: 'page-node', canvasId: 'page-a' },
    ]);
  });
});
