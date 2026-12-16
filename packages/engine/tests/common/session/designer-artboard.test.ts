import {
  parseScreenDocument,
  type ScreenComponentNode,
  type ScreenDocument,
  type ScreenParseResult,
} from '@base-screen/contracts';
import { describe, expect, it } from 'vitest';
import {
  listDesignerArtboardComponentIds,
  projectDesignerArtboard,
  projectDesignerBlueprintDocument,
  readDesignerArtboardOf,
} from '../../../src/common/session/designer-artboard.js';
import { DesignerSession } from '../../../src/common/session/designer-session.js';

const popup = {
  id: 'detail',
  name: '告警详情',
  display: 'popup' as const,
  width: 640,
  height: 400,
  backgroundColor: '#141c2b',
  borderRadius: 8,
  maskColor: 'rgba(0, 0, 0, 0.6)',
  closeOnMaskClick: true,
  closeOnEscape: true,
};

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

function screen(): ScreenDocument {
  return {
    canvas: { width: 1920, height: 1080, backgroundColor: '#000000' },
    subCanvases: [popup, { id: 'security', name: '安防', display: 'page' as const }],
    components: [
      component('main'),
      component('panel', { canvasId: 'detail' }),
      component('camera', { canvasId: 'security' }),
      component('label', { parentId: 'panel' }),
    ],
    variables: [],
    blueprint: { nodes: [], edges: [] },
  };
}

function createSession() {
  const rendered: ScreenDocument[] = [];
  const artboards: (string | null)[] = [];
  const session = new DesignerSession({
    renderDocument: (document): ScreenParseResult<void> => {
      rendered.push(document);
      return { ok: true, value: undefined, diagnostics: [] };
    },
    renderInteraction: () => undefined,
    emitChange: () => undefined,
    emitSelectionChange: () => undefined,
    onProjectChange: () => undefined,
    onDirtyChange: () => undefined,
    onConflict: () => undefined,
    onReady: () => undefined,
    onArtboardChange: (artboard) => artboards.push(artboard),
  });
  return { session, rendered, artboards };
}

describe('designer artboards', () => {
  it('projects a popup as the canvas and hides and locks components of other artboards', () => {
    const view = projectDesignerArtboard(screen(), 'detail');
    expect(view.document.canvas).toEqual({
      width: 640,
      height: 400,
      backgroundColor: '#141c2b',
    });
    expect([...view.outside]).toEqual(['main', 'camera']);
    expect(view.document.components[0]?.status).toEqual({ hidden: true, locked: true });
    expect(readDesignerArtboardOf(view.document)).toBe('detail');
    expect([...listDesignerArtboardComponentIds(view.document)]).toEqual(['panel', 'label']);
    const main = projectDesignerArtboard(screen(), null);
    expect([...main.outside]).toEqual(['panel', 'camera', 'label']);
    expect(readDesignerArtboardOf(main.document)).toBeNull();
  });

  it('reuses the hidden copy of an unchanged outside component across projections', () => {
    const document = screen();
    const popupView = projectDesignerArtboard(document, 'detail');
    const mainView = projectDesignerArtboard(document, null);
    const again = projectDesignerArtboard(document, 'detail');
    // camera 在主画布与弹框画板里都在画板外：三次投影应是同一个副本引用。
    const camera = (view: typeof popupView) =>
      view.document.components.find((item) => item.id === 'camera');
    expect(camera(mainView)).toBe(camera(popupView));
    expect(camera(again)).toBe(camera(popupView));
    // 画板内组件仍是原引用。
    expect(popupView.document.components[1]).toBe(document.components[1]);
  });

  it('edits the current popup through the view and writes back to the full document', () => {
    const { session, rendered, artboards } = createSession();
    expect(session.replaceDocument(screen()).ok).toBe(true);
    expect(session.setArtboard('detail').ok).toBe(true);
    expect(artboards).toEqual(['detail']);
    expect(rendered.at(-1)?.canvas.width).toBe(640);

    const added = session.executeTransaction({
      commands: [{ type: 'add-component', component: component('chart') }],
    });
    expect(added.ok).toBe(true);
    expect(session.fullDocument?.components.find((item) => item.id === 'chart')?.canvasId).toBe(
      'detail',
    );

    const resized = session.executeTransaction({
      commands: [{ type: 'update-canvas', patch: { width: 800 } }],
    });
    expect(resized.ok).toBe(true);
    expect(session.fullDocument?.canvas.width).toBe(1920);
    expect(session.fullDocument?.subCanvases?.[0]).toMatchObject({ width: 800 });
    // 画板外组件的状态保持原样，不会被视图里的隐藏锁定写回。
    expect(session.fullDocument?.components[0]?.status).toEqual({ hidden: false, locked: false });

    // 混合事务只作用于当前画板：画板外组件被摘掉。
    const mixed = session.executeTransaction({
      commands: [
        { type: 'update-components', componentIds: ['main', 'panel'], patch: { name: 'x' } },
      ],
    });
    expect(mixed.ok).toBe(true);
    expect(session.fullDocument?.components.find((item) => item.id === 'main')?.name).toBe('main');
    expect(session.fullDocument?.components.find((item) => item.id === 'panel')?.name).toBe('x');

    // 全部指向画板外的事务（宿主按完整文档编写）作用于完整文档。
    const outside = session.executeTransaction({
      commands: [{ type: 'update-components', componentIds: ['main'], patch: { name: 'm' } }],
    });
    expect(outside.ok).toBe(true);
    expect(session.fullDocument?.components.find((item) => item.id === 'main')?.name).toBe('m');
  });

  it('falls back to the main canvas when the current popup disappears', () => {
    const { session, artboards } = createSession();
    session.replaceDocument(screen());
    session.setArtboard('detail');
    const removed = session.executeFullTransaction({
      commands: [
        { type: 'remove-components', componentIds: ['panel'] },
        {
          type: 'replace-sub-canvases',
          subCanvases: [{ id: 'security', name: '安防', display: 'page' }],
        },
      ],
    });
    expect(removed.ok).toBe(true);
    expect(session.artboard).toBeNull();
    expect(artboards).toEqual(['detail', null]);
    expect(session.undo().ok).toBe(true);
    expect(session.fullDocument?.subCanvases).toHaveLength(2);
    expect(session.setArtboard('missing').ok).toBe(false);
  });

  it('projects a page with the main canvas size and inherits or overrides its background', () => {
    const page = projectDesignerArtboard(screen(), 'security');
    expect(page.document.canvas).toEqual(screen().canvas);
    expect([...listDesignerArtboardComponentIds(page.document)]).toEqual(['camera']);
    const custom = projectDesignerArtboard(
      {
        ...screen(),
        subCanvases: [
          { id: 'security', name: '安防', display: 'page', backgroundColor: '#102030' },
        ],
        components: [component('camera', { canvasId: 'security' })],
      },
      'security',
    );
    expect(custom.document.canvas).toEqual({
      width: 1920,
      height: 1080,
      backgroundColor: '#102030',
    });
  });

  it('keeps the page background inherited unless the author changes it on the page artboard', () => {
    const { session } = createSession();
    session.replaceDocument(screen());
    session.setArtboard('security');
    const added = session.executeTransaction({
      commands: [{ type: 'add-component', component: component('gauge') }],
    });
    expect(added.ok).toBe(true);
    expect(session.fullDocument?.components.find((item) => item.id === 'gauge')?.canvasId).toBe(
      'security',
    );
    const page = () => session.fullDocument?.subCanvases?.find((item) => item.id === 'security');
    expect(page()).not.toHaveProperty('backgroundColor');
    // 页面尺寸恒随主画布：视图里改尺寸不写回。
    session.executeTransaction({ commands: [{ type: 'update-canvas', patch: { width: 800 } }] });
    expect(session.fullDocument?.canvas.width).toBe(1920);
    const recolored = session.executeTransaction({
      commands: [{ type: 'update-canvas', patch: { backgroundColor: '#223344' } }],
    });
    expect(recolored.ok).toBe(true);
    expect(page()).toMatchObject({ backgroundColor: '#223344' });
    expect(session.fullDocument?.canvas.backgroundColor).toBe('#000000');
  });

  it('isolates a scoped canvas and its blueprint while preserving the host and global document', () => {
    const local = {
      ...screen(),
      subCanvases: [
        {
          id: 'detail',
          name: '告警详情',
          display: 'popup' as const,
          width: 640,
          height: 400,
          backgroundColor: '#141c2b',
          borderRadius: 8,
          maskColor: 'rgba(0, 0, 0, 0.6)',
          closeOnMaskClick: true,
          closeOnEscape: true,
        },
        { id: 'local-home', name: '局部主页', display: 'page' as const, scopeId: 'scope-panel' },
        {
          id: 'local-popup',
          name: '局部弹窗',
          display: 'popup' as const,
          scopeId: 'scope-panel',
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
          id: 'scope-panel',
          ownerComponentId: 'main',
          canvas: { width: 300, height: 180, backgroundColor: '#101010' },
          startCanvasId: 'local-home',
          blueprint: { nodes: [{ kind: 'lifecycle' as const, id: 'scope-ready' }], edges: [] },
        },
      ],
      components: [
        component('main'),
        component('global-popup', { canvasId: 'detail' }),
        component('local-panel', { canvasId: 'local-home', scopeId: 'scope-panel' }),
        component('local-child', { parentId: 'local-panel' }),
        component('local-popup-content', { canvasId: 'local-popup', scopeId: 'scope-panel' }),
      ],
    } satisfies ScreenDocument;

    const view = projectDesignerArtboard(local, 'local-home');
    expect(view.document.canvas).toEqual(local.canvasScopes?.[0]?.canvas);
    expect(view.document.blueprint).toEqual(local.blueprint);
    const blueprintDocument = projectDesignerBlueprintDocument(local, 'local-home');
    expect(blueprintDocument.blueprint).toEqual(local.canvasScopes?.[0]?.blueprint);
    expect(blueprintDocument.components.map((item) => item.id)).toEqual([
      'local-panel',
      'local-child',
      'local-popup-content',
    ]);
    expect(blueprintDocument.canvasScopes).toBeUndefined();
    expect([...view.outside]).toEqual(['main', 'global-popup', 'local-popup-content']);
    expect([...listDesignerArtboardComponentIds(view.document)]).toEqual([
      'local-panel',
      'local-child',
    ]);

    const { session } = createSession();
    expect(session.replaceDocument(local).ok).toBe(true);
    expect(session.setArtboard('local-home').ok).toBe(true);
    const added = session.executeTransaction({
      commands: [{ type: 'add-component', component: component('new-local') }],
    });
    expect(added.ok).toBe(true);
    expect(session.fullDocument?.components.find((item) => item.id === 'new-local')).toMatchObject({
      canvasId: 'local-home',
      scopeId: 'scope-panel',
    });

    const nextBlueprint = {
      nodes: [{ kind: 'lifecycle' as const, id: 'edited-ready' }],
      edges: [],
    };
    const updated = session.executeTransaction({
      commands: [{ type: 'replace-blueprint', blueprint: nextBlueprint }],
    });
    expect(updated.ok).toBe(true);
    expect(session.fullDocument?.blueprint).toEqual(local.blueprint);
    expect(session.fullDocument?.canvasScopes?.[0]?.blueprint).toEqual(nextBlueprint);
    expect(session.blueprintDocument?.blueprint).toEqual(nextBlueprint);
  });

  it('writes a target blueprint without changing the main blueprint or another target', () => {
    const { session } = createSession();
    const detailBlueprint = {
      nodes: [{ kind: 'component' as const, id: 'detail-component', componentId: 'panel' }],
      edges: [],
    };
    const documentWithOtherBlueprint: ScreenDocument = {
      ...screen(),
      subCanvases: [
        { ...popup, blueprint: detailBlueprint },
        { id: 'security', name: '安防', display: 'page' },
      ],
    };
    expect(session.replaceDocument(documentWithOtherBlueprint).ok).toBe(true);
    expect(session.setArtboard('security').ok).toBe(true);
    // 局部蓝图投影不包含 detail 的组件，但保留了 detail 自己有效的蓝图引用。
    expect(parseScreenDocument(session.blueprintDocument!).ok).toBe(false);
    const targetBlueprint = {
      nodes: [{ kind: 'lifecycle' as const, id: 'security-ready' }],
      edges: [],
    };
    const updated = session.executeTransaction({
      commands: [{ type: 'replace-blueprint', blueprint: targetBlueprint }],
    });
    expect(updated.ok).toBe(true);
    expect(session.fullDocument?.blueprint).toEqual({ nodes: [], edges: [] });
    expect(
      session.fullDocument?.subCanvases?.find((canvas) => canvas.id === 'security')?.blueprint,
    ).toEqual(targetBlueprint);
    expect(
      session.fullDocument?.subCanvases?.find((canvas) => canvas.id === 'detail')?.blueprint,
    ).toEqual(detailBlueprint);
    expect(session.blueprintDocument?.blueprint).toEqual(targetBlueprint);
    expect(session.blueprintDocument?.components.map((item) => item.id)).toEqual(['camera']);
  });

  it('routes move-components to the full document', () => {
    const { session } = createSession();
    session.replaceDocument(screen());
    session.setArtboard('security');
    const moved = session.executeTransaction({
      commands: [{ type: 'move-components', componentIds: ['camera'], canvasId: null }],
    });
    expect(moved.ok).toBe(true);
    expect(
      session.fullDocument?.components.find((item) => item.id === 'camera'),
    ).not.toHaveProperty('canvasId');
  });
});
