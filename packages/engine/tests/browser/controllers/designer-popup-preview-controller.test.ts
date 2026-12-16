import type { ScreenComponentNode, ScreenDocument } from '@base-screen/contracts';
import type {
  BaseScreenCanvasChange,
  BaseScreenMaterialEvent,
  BaseScreenRenderer,
} from '@base-screen/renderer';
import { describe, expect, it } from 'vitest';
import { DesignerPopupPreviewController } from '../../../src/browser/controllers/designer-popup-preview-controller.js';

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
    status: { hidden: false, locked: false },
    props: {},
    style: {},
    dataSource: null,
    ...extra,
  };
}

function scopedDocument(): ScreenDocument {
  const popup = {
    display: 'popup' as const,
    width: 240,
    height: 140,
    backgroundColor: '#101010',
    borderRadius: 8,
    maskColor: 'rgba(0, 0, 0, 0.4)',
    closeOnMaskClick: true,
    closeOnEscape: true,
  };
  return {
    canvas: { width: 960, height: 540, backgroundColor: '#000000' },
    components: [
      component('outer-host'),
      component('outer-popup-content', { canvasId: 'outer-popup' }),
      component('local-popup-content', { canvasId: 'local-popup', scopeId: 'scope-a' }),
      component('other-popup-content', { canvasId: 'other-popup', scopeId: 'scope-b' }),
    ],
    variables: [],
    blueprint: { nodes: [], edges: [] },
    subCanvases: [
      { id: 'outer-popup', name: 'Outer popup', ...popup },
      { id: 'local-page', name: 'Local page', display: 'page', scopeId: 'scope-a' },
      { id: 'local-popup', name: 'Local popup', scopeId: 'scope-a', ...popup },
      { id: 'other-popup', name: 'Other popup', scopeId: 'scope-b', ...popup },
    ],
    canvasScopes: [
      {
        id: 'scope-a',
        ownerComponentId: 'outer-host',
        canvas: { width: 320, height: 200, backgroundColor: 'transparent' },
        startCanvasId: 'local-page',
        blueprint: { nodes: [], edges: [] },
      },
      {
        id: 'scope-b',
        ownerComponentId: 'outer-host',
        canvas: { width: 320, height: 200, backgroundColor: 'transparent' },
        blueprint: { nodes: [], edges: [] },
      },
    ],
  };
}

function fakeElement(): HTMLElement {
  return {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HTMLElement;
}

describe('DesignerPopupPreviewController local scopes', () => {
  it('renders only the active scope popup and preserves scope routing for popup events', () => {
    let rendered: ScreenDocument | undefined;
    let materialListener: ((event: BaseScreenMaterialEvent) => void) | undefined;
    let canvasListener: ((change: BaseScreenCanvasChange) => void) | undefined;
    const popupChanges: BaseScreenCanvasChange[] = [];
    const materialScopes: Array<string | undefined> = [];
    const renderer = {
      setVariables: () => ({ ok: true, value: null, diagnostics: [] }),
      render: (document?: ScreenDocument) => {
        rendered = document;
        return { ok: true, value: null, diagnostics: [] };
      },
      applyBlueprintCanvasEffects: (effects: readonly { canvasId: string }[]) => {
        for (const effect of effects) {
          canvasListener?.({
            type: 'canvas',
            canvasId: effect.canvasId,
            display: 'popup',
            open: true,
            reason: 'blueprint',
          });
        }
      },
      resetBlueprintVisibility: () => {},
      dispose: () => {},
    } as unknown as BaseScreenRenderer;
    const controller = new DesignerPopupPreviewController({
      createRenderer: (_root, onMaterialEvent, onCanvasChange) => {
        materialListener = onMaterialEvent;
        canvasListener = onCanvasChange;
        return renderer;
      },
      getRendererKey: () => 'catalog',
      getDocument: scopedDocument,
      isEnabled: () => true,
      onMaterialEvent: (_event, scopeId) => materialScopes.push(scopeId),
      onPopupChange: (change) => popupChanges.push(change),
    });
    const host = fakeElement();
    controller.connect(host, fakeElement());

    controller.apply(
      [{ type: 'canvas-visibility', canvasId: 'local-popup', operation: 'open' }],
      {},
      'scope-a',
    );

    expect(rendered?.components.map((item) => item.id)).toEqual(['local-popup-content']);
    expect(rendered?.subCanvases?.map((item) => item.id)).toEqual(['local-popup']);
    expect(rendered?.canvasScopes).toEqual([]);
    expect(popupChanges).toEqual([
      expect.objectContaining({ canvasId: 'local-popup', scopeId: 'scope-a', open: true }),
    ]);
    materialListener?.({
      componentId: 'local-popup-content',
      type: 'base.text',
      name: 'click',
      payload: null,
    });
    expect(materialScopes).toEqual(['scope-a']);
    expect((host as unknown as { hidden: boolean }).hidden).toBe(false);
    controller.release();
  });
});
