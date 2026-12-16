import { parseScreenDocument } from '@base-screen/contracts';
import { describe, expect, it } from 'vitest';
import {
  applyScreenDocumentCommand,
  applyScreenDocumentTransaction,
} from '../../src/commands/apply.js';
import type { ScreenCanvasPatch } from '../../src/commands/types.js';
import { makeComponent, makeDocument, makeVariable } from '../__fixtures__/document.js';

function documentWithComponents() {
  return makeDocument({
    components: [
      makeComponent({ id: 'group' }),
      makeComponent({ id: 'child', parentId: 'group' }),
      makeComponent({ id: 'other', position: { x: 400, y: 0 } }),
    ],
  });
}

describe('applyScreenDocumentCommand', () => {
  it('updates multiple components atomically in document order', () => {
    const document = documentWithComponents();
    const result = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['other', 'group', 'other'],
      patch: { position: { x: 20, y: 30 } },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.changedComponentIds).toEqual(['group', 'other']);
      expect(result.document.components[0]?.position).toEqual({ x: 20, y: 30 });
      expect(result.document.components[2]?.position).toEqual({ x: 20, y: 30 });
      expect(document.components[0]?.position).toEqual({ x: 0, y: 0 });
    }
  });

  it('replaces a scoped blueprint without changing the screen blueprint', () => {
    const document = makeDocument({
      components: [
        makeComponent({ id: 'host' }),
        makeComponent({ id: 'local', canvasId: 'local-page', scopeId: 'scope-a' }),
      ],
      subCanvases: [{ id: 'local-page', name: 'Local', display: 'page', scopeId: 'scope-a' }],
      canvasScopes: [
        {
          id: 'scope-a',
          ownerComponentId: 'host',
          canvas: { width: 300, height: 180, backgroundColor: 'transparent' },
          startCanvasId: 'local-page',
          blueprint: { nodes: [], edges: [] },
        },
      ],
    });
    const blueprint = {
      nodes: [{ kind: 'component' as const, id: 'local-node', componentId: 'local' }],
      edges: [],
    };
    const result = applyScreenDocumentCommand(document, {
      type: 'replace-canvas-scope-blueprint',
      scopeId: 'scope-a',
      blueprint,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.blueprint).toEqual(document.blueprint);
    expect(result.document.canvasScopes?.[0]?.blueprint).toEqual(blueprint);
  });

  it('replaces a target blueprint without changing the main blueprint or target geometry', () => {
    const document = makeDocument({
      subCanvases: [
        {
          id: 'details',
          name: 'Details',
          display: 'popup',
          width: 640,
          height: 400,
          backgroundColor: '#111111',
          borderRadius: 8,
          maskColor: 'rgba(0, 0, 0, 0.5)',
          closeOnMaskClick: true,
          closeOnEscape: true,
          placement: { anchor: 'top-right', offsetX: -12, offsetY: 24 },
        },
      ],
    });
    const blueprint = {
      nodes: [{ kind: 'lifecycle' as const, id: 'target-ready' }],
      edges: [],
    };
    const result = applyScreenDocumentCommand(document, {
      type: 'replace-sub-canvas-blueprint',
      canvasId: 'details',
      blueprint,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.blueprint).toEqual(document.blueprint);
    expect(result.document.subCanvases?.[0]).toMatchObject({
      blueprint,
      width: 640,
      height: 400,
      placement: { anchor: 'top-right', offsetX: -12, offsetY: 24 },
    });
  });

  it('moves root components between canvas scopes with their target scope identity', () => {
    const document = makeDocument({
      components: [
        makeComponent({ id: 'host-a' }),
        makeComponent({ id: 'host-b' }),
        makeComponent({ id: 'moving', canvasId: 'page-a', scopeId: 'scope-a' }),
      ],
      subCanvases: [
        { id: 'page-a', name: 'A', display: 'page', scopeId: 'scope-a' },
        { id: 'page-b', name: 'B', display: 'page', scopeId: 'scope-b' },
      ],
      canvasScopes: [
        {
          id: 'scope-a',
          ownerComponentId: 'host-a',
          canvas: { width: 300, height: 180, backgroundColor: 'transparent' },
          startCanvasId: 'page-a',
        },
        {
          id: 'scope-b',
          ownerComponentId: 'host-b',
          canvas: { width: 300, height: 180, backgroundColor: 'transparent' },
          startCanvasId: 'page-b',
        },
      ],
    });
    const moved = applyScreenDocumentCommand(document, {
      type: 'move-components',
      componentIds: ['moving'],
      canvasId: 'page-b',
    });
    expect(moved.ok).toBe(true);
    if (moved.ok)
      expect(moved.document.components.find((item) => item.id === 'moving')).toMatchObject({
        canvasId: 'page-b',
        scopeId: 'scope-b',
      });
  });

  it('returns the original document when one target is missing', () => {
    const document = documentWithComponents();
    const result = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['group', 'missing'],
      patch: { name: 'Changed' },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.document).toBe(document);
      expect(result.diagnostics[0]?.code).toBe('CORE_COMMAND_TARGET_MISSING');
    }
  });

  it('inherits locked state and blocks descendant mutation or removal', () => {
    const document = makeDocument({
      components: [
        makeComponent({ id: 'group', status: { locked: true, hidden: false } }),
        makeComponent({ id: 'child', parentId: 'group' }),
      ],
    });
    const update = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['child'],
      patch: { name: 'Changed' },
    });
    const remove = applyScreenDocumentCommand(document, {
      type: 'remove-components',
      componentIds: ['group'],
    });

    expect(update.ok).toBe(false);
    expect(remove.ok).toBe(false);
    if (!remove.ok) {
      expect(remove.diagnostics[0]?.code).toBe('CORE_COMMAND_TARGET_LOCKED');
    }
  });

  it('permits status-only patches on effectively locked targets', () => {
    const document = makeDocument({
      components: [
        makeComponent({ id: 'group', status: { locked: true, hidden: false } }),
        makeComponent({ id: 'child', parentId: 'group' }),
      ],
    });
    const unlock = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['group'],
      patch: { status: { locked: false, hidden: false } },
    });
    const hide = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['child'],
      patch: { status: { locked: false, hidden: true } },
    });

    expect(unlock.ok).toBe(true);
    if (unlock.ok) {
      expect(unlock.document.components[0]?.status.locked).toBe(false);
      expect(unlock.changedComponentIds).toEqual(['group']);
    }
    expect(hide.ok).toBe(true);
    if (hide.ok) {
      expect(hide.document.components[1]?.status.hidden).toBe(true);
    }
  });

  it('still blocks geometry or name patches on effectively locked targets', () => {
    const document = makeDocument({
      components: [
        makeComponent({ id: 'group', status: { locked: true, hidden: false } }),
        makeComponent({ id: 'child', parentId: 'group' }),
      ],
    });
    const move = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['child'],
      patch: { position: { x: 10, y: 10 } },
    });
    const rename = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['group'],
      patch: { name: 'Changed' },
    });

    expect(move.ok).toBe(false);
    if (!move.ok) expect(move.diagnostics[0]?.code).toBe('CORE_COMMAND_TARGET_LOCKED');
    expect(rename.ok).toBe(false);
    if (!rename.ok) expect(rename.diagnostics[0]?.code).toBe('CORE_COMMAND_TARGET_LOCKED');
  });

  it('removes descendants and reports them in source order', () => {
    const document = documentWithComponents();
    const result = applyScreenDocumentCommand(document, {
      type: 'remove-components',
      componentIds: ['group'],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.changedComponentIds).toEqual(['group', 'child']);
      expect(result.document.components.map(({ id }) => id)).toEqual(['other']);
    }
  });

  it('reparents only outer targets without changing canvas coordinates', () => {
    const document = documentWithComponents();
    const result = applyScreenDocumentCommand(document, {
      type: 'reparent-components',
      componentIds: ['group', 'child'],
      parentId: 'other',
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.changedComponentIds).toEqual(['group']);
      expect(result.document.components[0]?.parentId).toBe('other');
      expect(result.document.components[1]?.parentId).toBe('group');
      expect(result.document.components[0]?.position).toEqual(document.components[0]?.position);
    }
  });

  it('strips canvas and scope ownership when reparenting into a container', () => {
    const document = makeDocument({
      components: [
        makeComponent({ id: 'host' }),
        makeComponent({ id: 'moved', canvasId: 'local-page', scopeId: 'scope-a' }),
      ],
      subCanvases: [{ id: 'local-page', name: 'Local', display: 'page', scopeId: 'scope-a' }],
      canvasScopes: [
        {
          id: 'scope-a',
          ownerComponentId: 'host',
          canvas: { width: 300, height: 180, backgroundColor: 'transparent' },
          startCanvasId: 'local-page',
        },
      ],
    });

    const result = applyScreenDocumentCommand(document, {
      type: 'reparent-components',
      componentIds: ['moved'],
      parentId: 'host',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.components.find((item) => item.id === 'moved')).toMatchObject({
      parentId: 'host',
    });
    const moved = result.document.components.find((item) => item.id === 'moved');
    expect(moved?.canvasId).toBeUndefined();
    expect(moved?.scopeId).toBeUndefined();
  });

  it('permits reparenting hidden components without changing canvas coordinates', () => {
    const document = makeDocument({
      components: [
        makeComponent({ id: 'visible' }),
        makeComponent({ id: 'hidden-parent', status: { locked: false, hidden: true } }),
        makeComponent({ id: 'hidden-child', parentId: 'hidden-parent' }),
      ],
    });
    const target = applyScreenDocumentCommand(document, {
      type: 'reparent-components',
      componentIds: ['hidden-child'],
      parentId: null,
    });
    const parent = applyScreenDocumentCommand(document, {
      type: 'reparent-components',
      componentIds: ['visible'],
      parentId: 'hidden-parent',
    });

    expect(target.ok).toBe(true);
    expect(parent.ok).toBe(true);
    if (target.ok && parent.ok) {
      expect(target.document.components[2]?.parentId).toBeNull();
      expect(parent.document.components[0]?.parentId).toBe('hidden-parent');
    }
  });

  it('treats identical patches as a no-op', () => {
    const document = documentWithComponents();
    const result = applyScreenDocumentCommand(document, {
      type: 'update-canvas',
      patch: { width: 1920 },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.document).toBe(document);
      expect(result.changedComponentIds).toEqual([]);
    }
  });

  it('uses Contracts validation for replacement values', () => {
    const document = documentWithComponents();
    const result = applyScreenDocumentCommand(document, {
      type: 'replace-variables',
      variables: [makeVariable({ name: 'invalid-name' })],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.document).toBe(document);
      expect(result.diagnostics[0]?.code).toBe('VARIABLE_NAME_INVALID');
    }
  });

  it('AE-CR-C02 replaces a canonical blueprint as one command', () => {
    const document = documentWithComponents();
    const result = applyScreenDocumentCommand(document, {
      type: 'replace-blueprint',
      blueprint: {
        nodes: [
          { kind: 'component', id: 'component:group', componentId: 'group' },
          { kind: 'component', id: 'component:other', componentId: 'other' },
        ],
        edges: [
          {
            kind: 'flow',
            id: 'edge-1',
            from: { node: 'component:group', port: 'event:valueClick' },
            to: { node: 'component:other', port: 'request-data' },
          },
        ],
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.document.blueprint.edges[0]?.id).toBe('edge-1');
  });

  it('does not retain mutable command JSON references', () => {
    const document = documentWithComponents();
    const props = { value: 1 };
    const result = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['other'],
      patch: { props },
    });
    props.value = 2;

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.document.components[2]?.props).toEqual({ value: 1 });
    }
  });

  it('shares unchanged component references with the input document', () => {
    const document = documentWithComponents();
    const result = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['other'],
      patch: { name: 'Renamed' },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.document).not.toBe(document);
      expect(result.document.components[0]).toBe(document.components[0]);
      expect(result.document.components[1]).toBe(document.components[1]);
      expect(result.document.components[2]).not.toBe(document.components[2]);
      expect(result.document.canvas).toBe(document.canvas);
      expect(result.document.blueprint).toBe(document.blueprint);
    }
  });
});

describe('applyScreenDocumentTransaction', () => {
  it('rolls back the full transaction at the first failed command', () => {
    const document = documentWithComponents();
    const result = applyScreenDocumentTransaction(document, {
      commands: [
        { type: 'update-components', componentIds: ['group'], patch: { name: 'First' } },
        { type: 'update-components', componentIds: ['missing'], patch: { name: 'Second' } },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.document).toBe(document);
      expect(result.failedCommandIndex).toBe(1);
      expect(result.diagnostics[0]?.path).toEqual(['commands', 1, 'componentIds']);
    }
  });

  it('reports only final net component changes', () => {
    const document = makeDocument();
    const component = makeComponent({ id: 'temporary' });
    const result = applyScreenDocumentTransaction(document, {
      commands: [
        { type: 'add-component', component },
        { type: 'remove-components', componentIds: ['temporary'] },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.document.components).toEqual([]);
      expect(result.changedComponentIds).toEqual([]);
      expect(parseScreenDocument(result.document).ok).toBe(true);
    }
  });

  it('omits components restored to their original value from net changes', () => {
    const document = documentWithComponents();
    const result = applyScreenDocumentTransaction(document, {
      commands: [
        { type: 'update-components', componentIds: ['group'], patch: { name: 'Changed' } },
        { type: 'update-components', componentIds: ['group'], patch: { name: 'Component group' } },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.document).not.toBe(document);
      expect(result.changedComponentIds).toEqual([]);
    }
  });

  it('rejects transaction command count over the limit', () => {
    const result = applyScreenDocumentTransaction(makeDocument(), {
      commands: Array.from({ length: 1001 }, () => ({ type: 'update-canvas' as const, patch: {} })),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.diagnostics[0]?.code).toBe('CORE_COMMAND_LIMIT_EXCEEDED');
    }
  });
});

describe('applyScreenDocumentCommand update-canvas background image', () => {
  const canvas = { width: 1920, height: 1080, backgroundColor: '#000000' };

  it('sets the background image and fit via an exact patch', () => {
    const document = makeDocument({ canvas: { ...canvas } });
    const result = applyScreenDocumentCommand(document, {
      type: 'update-canvas',
      patch: { backgroundImage: 'https://cdn.x/screens/bg.png', backgroundImageFit: 'contain' },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.document.canvas.backgroundImage).toBe('https://cdn.x/screens/bg.png');
      expect(result.document.canvas.backgroundImageFit).toBe('contain');
      expect(document.canvas.backgroundImage).toBeUndefined();
    }
  });

  it('sets and clears structured canvas backgrounds through the same patch', () => {
    const document = makeDocument({ canvas: { ...canvas } });
    const set = applyScreenDocumentCommand(document, {
      type: 'update-canvas',
      patch: {
        background: {
          type: 'linear-gradient',
          angle: 90,
          stops: [
            { color: '#000000', position: 0 },
            { color: '#ffffff', position: 100 },
          ],
        },
      },
    });
    expect(set.ok).toBe(true);
    if (!set.ok) return;
    expect(set.document.canvas.background?.type).toBe('linear-gradient');

    const clear = applyScreenDocumentCommand(set.document, {
      type: 'update-canvas',
      patch: { background: null },
    });
    expect(clear.ok).toBe(true);
    if (clear.ok) {
      expect(clear.document.canvas.background).toBeUndefined();
      expect(clear.document.canvas.backgroundColor).toBe('#000000');
    }
  });

  it('rejects malformed structured backgrounds without changing the document', () => {
    const document = makeDocument({ canvas: { ...canvas } });
    const result = applyScreenDocumentCommand(document, {
      type: 'update-canvas',
      patch: {
        background: {
          type: 'radial-gradient',
          position: { x: 50, y: 50 },
          stops: [{ color: '#000000', position: 0 }],
        },
      } as unknown as ScreenCanvasPatch,
    });
    expect(result.ok).toBe(false);
    expect(result.document).toBe(document);
  });

  it('removes the background image when the patch value is null', () => {
    const document = makeDocument({
      canvas: { ...canvas, backgroundImage: 'https://cdn.x/bg.png', backgroundImageFit: 'cover' },
    });
    const result = applyScreenDocumentCommand(document, {
      type: 'update-canvas',
      patch: { backgroundImage: null, backgroundImageFit: null },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.document.canvas.backgroundImage).toBeUndefined();
      expect(result.document.canvas.backgroundImageFit).toBeUndefined();
      expect(parseScreenDocument(result.document).ok).toBe(true);
    }
  });

  it('fails atomically on an invalid background image or fit', () => {
    const patches: ScreenCanvasPatch[] = [
      { backgroundImage: 'javascript:alert(1)' },
      { backgroundImage: 'a.png' },
      { backgroundImage: `https://x/${'a'.repeat(2049)}` },
      { backgroundImageFit: 'fill' } as unknown as ScreenCanvasPatch,
    ];
    for (const patch of patches) {
      const document = makeDocument({ canvas: { ...canvas } });
      const result = applyScreenDocumentCommand(document, {
        type: 'update-canvas',
        patch,
      });
      expect(result.ok).toBe(false);
      expect(result.document).toBe(document);
      if (!result.ok) {
        expect(result.diagnostics[0]?.code).toBe('DOCUMENT_FIELD_INVALID');
      }
    }
  });

  it('treats empty and equal patches as no-op successes', () => {
    const document = makeDocument({
      canvas: { ...canvas, backgroundImage: 'https://cdn.x/bg.png' },
    });
    const empty = applyScreenDocumentCommand(document, { type: 'update-canvas', patch: {} });
    const equal = applyScreenDocumentCommand(document, {
      type: 'update-canvas',
      patch: { backgroundImage: 'https://cdn.x/bg.png' },
    });
    // 文档本就未声明背景时，删除 patch 也是 no-op。
    const plain = makeDocument({ canvas: { ...canvas } });
    const removeAbsent = applyScreenDocumentCommand(plain, {
      type: 'update-canvas',
      patch: { backgroundImage: null, backgroundImageFit: null },
    });

    expect(empty.ok).toBe(true);
    expect(equal.ok).toBe(true);
    expect(removeAbsent.ok).toBe(true);
    if (empty.ok) expect(empty.document).toBe(document);
    if (equal.ok) expect(equal.document).toBe(document);
    if (removeAbsent.ok) expect(removeAbsent.document).toBe(plain);
  });

  it('rejects unknown canvas patch fields', () => {
    const document = makeDocument({ canvas: { ...canvas } });
    const result = applyScreenDocumentCommand(document, {
      type: 'update-canvas',
      patch: { backgroundUrl: 'https://x/bg.png' } as unknown as ScreenCanvasPatch,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.document).toBe(document);
      expect(result.diagnostics[0]?.code).toBe('CORE_COMMAND_INVALID');
    }
  });
});

describe('applyScreenDocumentCommand states patch', () => {
  const states = {
    items: [{ id: 'warn', name: '警告', style: { color: '#ff0000' } }],
    judge: {
      input: { kind: 'component-data', path: [] },
      cases: [{ operator: 'gt', value: 100, stateId: 'warn' }],
    },
  } as const;

  it('R2 replaces states wholesale and removes them with null', () => {
    const document = makeDocument({ components: [makeComponent({ id: 'metric' })] });
    const applied = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['metric'],
      patch: { states },
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.document.components[0]?.states).toEqual(states);
    expect(applied.changedComponentIds).toEqual(['metric']);
    expect(document.components[0]?.states).toBeUndefined();

    const cleared = applyScreenDocumentCommand(applied.document, {
      type: 'update-components',
      componentIds: ['metric'],
      patch: { states: null },
    });
    expect(cleared.ok).toBe(true);
    if (cleared.ok) {
      expect('states' in cleared.document.components[0]!).toBe(false);
      expect(cleared.changedComponentIds).toEqual(['metric']);
    }
  });

  it('R2 keeps no-op semantics for equal states', () => {
    const document = makeDocument({ components: [makeComponent({ id: 'metric', states })] });
    const result = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['metric'],
      patch: { states: JSON.parse(JSON.stringify(states)) },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.document).toBe(document);
      expect(result.changedComponentIds).toEqual([]);
    }
  });

  it('R2 fails closed on contract-invalid states and leaves the document unchanged', () => {
    const document = makeDocument({ components: [makeComponent({ id: 'metric' })] });
    const result = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['metric'],
      patch: { states: { items: [states.items[0], states.items[0]] } },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.document).toBe(document);
    }
  });

  it('R2 rejects states patches on effectively locked targets', () => {
    const document = makeDocument({
      components: [
        makeComponent({ id: 'group', status: { locked: true, hidden: false } }),
        makeComponent({ id: 'child', parentId: 'group' }),
      ],
    });
    const result = applyScreenDocumentCommand(document, {
      type: 'update-components',
      componentIds: ['child'],
      patch: { states },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.document).toBe(document);
      expect(result.diagnostics[0]?.code).toBe('CORE_COMMAND_TARGET_LOCKED');
    }
  });
});
