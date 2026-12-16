// @vitest-environment jsdom
import type {
  ScreenComponentNode,
  ScreenDocument,
  ScreenParseResult,
} from '@base-screen/contracts';
import { describe, expect, it, vi } from 'vitest';
import { DesignerArtboardController } from '../../../src/browser/controllers/designer-artboard-controller.js';
import { readDesignerArtboardPath } from '../../../src/common/session/designer-artboard.js';
import { DesignerSession } from '../../../src/common/session/designer-session.js';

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
      component('page-content', { scopeId: 'scope', canvasId: 'page-current' }),
      component('next-page-content', { scopeId: 'scope', canvasId: 'page-next' }),
      component('popup-content', { scopeId: 'scope', canvasId: 'popup' }),
    ],
    subCanvases: [
      { id: 'page-current', name: 'Current', display: 'page', scopeId: 'scope' },
      { id: 'page-next', name: 'Next', display: 'page', scopeId: 'scope' },
      {
        id: 'popup',
        name: 'Popup',
        display: 'popup',
        scopeId: 'scope',
        width: 200,
        height: 120,
        backgroundColor: '#111111',
        borderRadius: 4,
        maskColor: 'rgba(0, 0, 0, 0.5)',
        closeOnMaskClick: true,
        closeOnEscape: true,
      },
    ],
    canvasScopes: [
      {
        id: 'scope',
        ownerComponentId: 'host',
        canvas: { width: 300, height: 180, backgroundColor: 'transparent' },
        startCanvasId: 'page-current',
        blueprint: {
          nodes: [
            { kind: 'component', id: 'current-node', componentId: 'page-content' },
            { kind: 'sub-canvas', id: 'current-page-node', canvasId: 'page-current' },
            { kind: 'sub-canvas', id: 'next-page-node', canvasId: 'page-next' },
            { kind: 'component', id: 'popup-node', componentId: 'popup-content' },
            { kind: 'sub-canvas', id: 'popup-canvas-node', canvasId: 'popup' },
          ],
          edges: [],
        },
      },
    ],
    variables: [],
    blueprint: { nodes: [], edges: [] },
  };
}

describe('DesignerArtboardController local canvas operations', () => {
  it('deletes a scoped page and prunes its local blueprint while retaining a valid start page', () => {
    const session = new DesignerSession({
      renderDocument: (_document): ScreenParseResult<void> => ({
        ok: true,
        value: undefined,
        diagnostics: [],
      }),
      renderInteraction: () => undefined,
      emitChange: () => undefined,
      emitSelectionChange: () => undefined,
      onProjectChange: () => undefined,
      onDirtyChange: () => undefined,
      onConflict: () => undefined,
      onReady: () => undefined,
    });
    expect(session.replaceDocument(scopedDocument()).ok).toBe(true);
    expect(session.setArtboard('page-current').ok).toBe(true);
    const diagnostics: unknown[] = [];
    const controller = new DesignerArtboardController();
    controller.setContext({
      getDocument: () => session.fullDocument,
      getArtboard: () => session.artboard,
      setArtboard: (artboard) => session.setArtboard(artboard),
      execute: (transaction) => session.executeFullTransaction(transaction),
      reportDiagnostics: (items) => diagnostics.push(...items),
      notify: () => undefined,
      fit: () => undefined,
    });

    expect(controller.deleteCurrentSubCanvas()).toBe(true);
    expect(diagnostics).toEqual([]);
    expect(session.fullDocument?.subCanvases?.map((canvas) => canvas.id)).toEqual([
      'page-next',
      'popup',
    ]);
    expect(session.fullDocument?.components.map((item) => item.id)).toEqual([
      'host',
      'next-page-content',
      'popup-content',
    ]);
    expect(session.fullDocument?.canvasScopes?.[0]).toMatchObject({
      startCanvasId: 'page-next',
      blueprint: {
        nodes: [
          { kind: 'sub-canvas', id: 'next-page-node', canvasId: 'page-next' },
          { kind: 'component', id: 'popup-node', componentId: 'popup-content' },
          { kind: 'sub-canvas', id: 'popup-canvas-node', canvasId: 'popup' },
        ],
      },
    });
  });

  it('moves components across local canvas scopes after pruning only the source blueprint references', () => {
    const session = new DesignerSession({
      renderDocument: (_document): ScreenParseResult<void> => ({
        ok: true,
        value: undefined,
        diagnostics: [],
      }),
      renderInteraction: () => undefined,
      emitChange: () => undefined,
      emitSelectionChange: () => undefined,
      onProjectChange: () => undefined,
      onDirtyChange: () => undefined,
      onConflict: () => undefined,
      onReady: () => undefined,
    });
    expect(session.replaceDocument(scopedDocument()).ok).toBe(true);
    expect(session.setArtboard('page-current').ok).toBe(true);
    const diagnostics: unknown[] = [];
    const controller = new DesignerArtboardController();
    controller.setContext({
      getDocument: () => session.fullDocument,
      getArtboard: () => session.artboard,
      setArtboard: (artboard) => session.setArtboard(artboard),
      execute: (transaction) => session.executeFullTransaction(transaction),
      reportDiagnostics: (items) => diagnostics.push(...items),
      notify: () => undefined,
      fit: () => undefined,
    });

    expect(controller.moveComponents(['page-content'], null)).toBe(true);
    expect(diagnostics).toEqual([]);
    expect(
      session.fullDocument?.components.find((item) => item.id === 'page-content'),
    ).not.toHaveProperty('scopeId');
    expect(session.fullDocument?.canvasScopes?.[0]?.blueprint?.nodes).toEqual([
      { kind: 'sub-canvas', id: 'current-page-node', canvasId: 'page-current' },
      { kind: 'sub-canvas', id: 'next-page-node', canvasId: 'page-next' },
      { kind: 'component', id: 'popup-node', componentId: 'popup-content' },
      { kind: 'sub-canvas', id: 'popup-canvas-node', canvasId: 'popup' },
    ]);
  });

  it('creates canvas and popup targets as flat peers with target-owned blueprints', () => {
    const session = new DesignerSession({
      renderDocument: (_document): ScreenParseResult<void> => ({
        ok: true,
        value: undefined,
        diagnostics: [],
      }),
      renderInteraction: () => undefined,
      emitChange: () => undefined,
      emitSelectionChange: () => undefined,
      onProjectChange: () => undefined,
      onDirtyChange: () => undefined,
      onConflict: () => undefined,
      onReady: () => undefined,
    });
    expect(
      session.replaceDocument({
        canvas: { width: 960, height: 540, backgroundColor: '#000000' },
        components: [component('host')],
        subCanvases: [
          { id: 'overview', name: '概览', display: 'page' },
          {
            id: 'details',
            name: '详情弹窗',
            display: 'popup',
            width: 420,
            height: 280,
            backgroundColor: '#111111',
            borderRadius: 8,
            maskColor: 'rgba(0, 0, 0, 0.5)',
            closeOnMaskClick: true,
            closeOnEscape: true,
            placement: { anchor: 'top-right', offsetX: -24, offsetY: 24 },
          },
        ],
        variables: [],
        blueprint: { nodes: [], edges: [] },
      }).ok,
    ).toBe(true);
    const diagnostics: unknown[] = [];
    const controller = new DesignerArtboardController();
    controller.setContext({
      getDocument: () => session.fullDocument,
      getArtboard: () => session.artboard,
      setArtboard: (artboard) => session.setArtboard(artboard),
      execute: (transaction) => session.executeFullTransaction(transaction),
      reportDiagnostics: (items) => diagnostics.push(...items),
      notify: () => undefined,
      fit: () => undefined,
    });

    expect(session.setArtboard('overview').ok).toBe(true);
    expect(controller.createSubCanvas('popup')).toBe(true);
    const createdId = session.artboard!;
    expect(
      session.fullDocument?.subCanvases?.find((canvas) => canvas.id === createdId),
    ).toMatchObject({
      display: 'popup',
      blueprint: { nodes: [], edges: [] },
    });
    expect(
      session.fullDocument?.subCanvases?.find((canvas) => canvas.id === createdId),
    ).not.toHaveProperty('scopeId');
    expect(readDesignerArtboardPath(session.fullDocument!, createdId)).toMatchObject([
      { kind: 'canvas', id: createdId, name: '弹框 1', display: 'popup' },
    ]);
    expect(controller.contextMenuSection(['host'])).not.toContain(
      'data-open-component-canvas-scope',
    );

    vi.stubGlobal('CSS', { escape: (value: string) => value });
    const strip = document.createElement('nav');
    strip.setAttribute('data-canvas-tabs', '');
    const menu = document.createElement('div');
    const host = document.createElement('div');
    controller.connect(strip, menu, host);
    expect(
      [...strip.querySelectorAll<HTMLElement>('[data-artboard-select]')].map(
        (tab) => tab.dataset.artboardSelect,
      ),
    ).toEqual(['', 'overview', 'details', createdId]);
    const navigatorToggle = strip.querySelector('[data-artboard-navigator-toggle]');
    expect(controller.onClick(navigatorToggle!)).toBe(true);
    expect(menu.querySelectorAll('[data-artboard-navigate]')).toHaveLength(4);
    expect(menu.querySelector('[data-artboard-navigate="overview"]')).not.toBeNull();
    expect(menu.querySelector('[data-artboard-navigate="details"]')).not.toBeNull();
    expect(menu.querySelector('[data-artboard-navigate="' + createdId + '"]')).not.toBeNull();
    expect(strip.querySelector('[data-artboard-navigator-toggle]')?.textContent).not.toContain('/');
    expect(diagnostics).toEqual([]);
  });
});
