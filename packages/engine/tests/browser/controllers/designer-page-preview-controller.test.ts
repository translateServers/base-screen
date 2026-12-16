import type { ScreenDocument, ScreenParseResult } from '@base-screen/contracts';
import type { ScreenBlueprintCanvasEffect } from '@base-screen/core';
import type { BaseScreenCanvasChange } from '@base-screen/renderer';
import { describe, expect, it, vi } from 'vitest';
import { DesignerPagePreviewController } from '../../../src/browser/controllers/designer-page-preview-controller.js';

function document(): ScreenDocument {
  return {
    canvas: { width: 960, height: 540, backgroundColor: '#000000' },
    components: [],
    variables: [],
    blueprint: { nodes: [], edges: [] },
    subCanvases: [
      { id: 'root-page', name: 'Root', display: 'page' },
      { id: 'local-current', name: 'Local current', display: 'page', scopeId: 'scope-a' },
      { id: 'local-next', name: 'Local next', display: 'page', scopeId: 'scope-a' },
    ],
  };
}

describe('DesignerPagePreviewController local scopes', () => {
  it('switches only pages in the active scope and emits scoped lifecycle changes', async () => {
    let artboard: string | null = 'local-current';
    const changes: BaseScreenCanvasChange[] = [];
    const controller = new DesignerPagePreviewController({
      getDocument: document,
      getArtboard: () => artboard,
      setArtboard: (next): ScreenParseResult<null> => {
        artboard = next;
        return { ok: true, value: null, diagnostics: [] };
      },
      getPreviewPage: () => null,
      setPreviewPage: () => {},
      isEnabled: () => true,
      onChange: (change) => changes.push(change),
    });

    const effect: ScreenBlueprintCanvasEffect = {
      type: 'canvas-visibility',
      canvasId: 'local-next',
      operation: 'open',
    };
    controller.apply([effect], 'scope-a');
    await vi.waitFor(() => expect(artboard).toBe('local-next'));

    expect(changes).toEqual([
      {
        type: 'canvas',
        canvasId: 'local-current',
        scopeId: 'scope-a',
        display: 'page',
        open: false,
        reason: 'blueprint',
      },
      {
        type: 'canvas',
        canvasId: 'local-next',
        scopeId: 'scope-a',
        display: 'page',
        open: true,
        reason: 'blueprint',
      },
      {
        type: 'page-changed',
        from: 'local-current',
        to: 'local-next',
        scopeId: 'scope-a',
        reason: 'blueprint',
      },
    ]);

    controller.apply(
      [{ type: 'canvas-visibility', canvasId: 'root-page', operation: 'open' }],
      'scope-a',
    );
    await Promise.resolve();
    expect(artboard).toBe('local-next');
    expect(changes).toHaveLength(3);
  });
});
