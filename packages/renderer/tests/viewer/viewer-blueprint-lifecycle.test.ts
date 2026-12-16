import type { ScreenDocument } from '@base-screen/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { graphFromRules } from '../__fixtures__/blueprint-graph.js';
import {
  component,
  createDeferredResourcePort,
  createHostResourceCatalog,
  createImmediateResourcePort,
  createViewerHarness,
  document,
  flush,
} from './__fixtures__/viewer-test-harness.js';

// 蓝图能力由宿主授权；Viewer 未传 runtimeContributions 时会以「能力不可用」编译失败，
// 因此这些用例统一声明全部能力可用，聚焦生命周期与定时器调度本身。
const ALL_CAPABILITIES = {
  getResourceType: () => undefined,
  hasBlueprintCapability: () => true,
};

function readyBlueprint(eventName = 'ready_fired'): ScreenDocument['blueprint'] {
  return graphFromRules([
    {
      id: 'ready',
      trigger: { type: 'lifecycle', eventName: 'ready' },
      requiredCapabilities: ['blueprint.trigger.lifecycle', 'blueprint.action.emit-host-event'],
      actions: [
        {
          type: 'emit-host-event',
          eventName,
          payload: { kind: 'literal', value: null },
        },
      ],
    },
  ]);
}

function timerBlueprint(
  entries: readonly { readonly interval: number; readonly eventName: string }[],
): ScreenDocument['blueprint'] {
  return graphFromRules(
    entries.map((entry) => ({
      id: `timer-${entry.interval}`,
      trigger: {
        type: 'timer' as const,
        eventName: 'tick' as const,
        intervalSeconds: entry.interval,
      },
      requiredCapabilities: ['blueprint.trigger.timer', 'blueprint.action.emit-host-event'],
      actions: [
        {
          type: 'emit-host-event' as const,
          eventName: entry.eventName,
          payload: { kind: 'literal' as const, value: null },
        },
      ],
    })),
  );
}

function screenWith(blueprint: ScreenDocument['blueprint']): ScreenDocument {
  return document([component('one')], [], blueprint);
}

/** Viewer 在无 blueprintRuntimePort 时以 `base-screen-blueprint-event` 派发宿主事件。 */
function hostEventNames(dispatched: readonly unknown[]): readonly string[] {
  return dispatched
    .filter((event) => (event as { type?: string }).type === 'base-screen-blueprint-event')
    .map((event) => (event as { init?: { detail?: { name?: string } } }).init?.detail?.name ?? '')
    .filter((name) => name.length > 0);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('viewer blueprint lifecycle', () => {
  it('requests configured data only on a mapped row event and routes success/failure outputs', async () => {
    const deferred = createDeferredResourcePort();
    const alertTable = component('alerts');
    const screen: ScreenDocument = {
      ...document([alertTable]),
      dataSources: [
        {
          id: 'alert-detail',
          name: 'Alert detail',
          source: {
            kind: 'host-resource',
            resourceType: 'test_resource',
            resourceId: 'alert-detail',
          },
          params: { alertId: { kind: 'inline', value: 'ALT-001' } },
          updatePolicy: { mode: 'manual' },
        },
      ],
      variables: [
        { type: 'static', id: 'detail-result', name: 'detailResult', initialValue: null },
        { type: 'static', id: 'error-message', name: 'errorMessage', initialValue: '' },
      ],
      blueprint: {
        nodes: [
          { kind: 'component', id: 'alerts-node', componentId: 'alerts' },
          {
            kind: 'request-data',
            id: 'request-node',
            dataSourceId: 'alert-detail',
            parameters: { alertId: { kind: 'event-payload', path: ['row', 'alertId'] } },
          },
          { kind: 'variable', id: 'detail-result-node', variableId: 'detail-result' },
          { kind: 'variable', id: 'error-message-node', variableId: 'error-message' },
        ],
        edges: [
          {
            kind: 'flow',
            id: 'row-request',
            from: { node: 'alerts-node', port: 'event:rowClick' },
            to: { node: 'request-node', port: 'execute' },
          },
          {
            kind: 'flow',
            id: 'request-success',
            from: { node: 'request-node', port: 'success' },
            to: { node: 'detail-result-node', port: 'set' },
            value: { kind: 'event-payload', path: [] },
          },
          {
            kind: 'flow',
            id: 'request-failure',
            from: { node: 'request-node', port: 'failure' },
            to: { node: 'error-message-node', port: 'set' },
            value: { kind: 'event-payload', path: ['message'] },
          },
        ],
      },
    };
    const capabilities = {
      ...ALL_CAPABILITIES,
      getResourceType: (resourceType: string) =>
        resourceType === 'test_resource'
          ? {
              kind: 'dataResourceType' as const,
              id: resourceType,
              name: resourceType,
              configSchema: {
                kind: 'object' as const,
                properties: { alertId: { kind: 'string' as const } },
                required: [],
              },
            }
          : undefined,
    };
    const { viewer, mount } = await createViewerHarness({
      catalog: createHostResourceCatalog(['rowClick']),
      document: screen,
      resourcePort: deferred.port,
      runtimeContributions: capabilities,
    });
    await flush();
    expect(deferred.requests).toHaveLength(0);

    type MountedNode = {
      readonly model?: { readonly componentId?: string };
      readonly children?: readonly MountedNode[];
      readonly fire?: (detail: unknown) => void;
    };
    const find = (container: MountedNode, componentId: string): MountedNode | undefined => {
      for (const child of container.children ?? []) {
        if (child.model?.componentId === componentId) return child;
        const nested = find(child, componentId);
        if (nested !== undefined) return nested;
      }
      return undefined;
    };
    const fireRow = async (): Promise<void> => {
      const table = find(mount as unknown as MountedNode, 'alerts');
      expect(table).toBeDefined();
      table?.fire?.({ name: 'rowClick', payload: { row: { alertId: 'ALT-002' } } });
      await flush();
    };

    await fireRow();
    await fireRow();
    expect(deferred.requests).toHaveLength(2);
    expect(deferred.requests.map(({ request }) => request.params)).toEqual([
      { alertId: 'ALT-002' },
      { alertId: 'ALT-002' },
    ]);
    deferred.requests[1]!.resolveRequest({
      ok: false,
      diagnostics: [
        {
          severity: 'error',
          code: 'HOST_RESOURCE_FAILED',
          path: [],
          message: 'secret host diagnostic',
        },
      ],
    });
    deferred.requests[0]!.resolveRequest({
      ok: true,
      value: { title: 'ALT-002 detail' },
      diagnostics: [],
    });
    await flush(20);
    expect(viewer.getVariable('detail-result')?.value).toEqual({ title: 'ALT-002 detail' });
    expect(viewer.getVariable('error-message')?.value).toBe(
      '数据请求失败，请检查数据源配置或宿主服务。',
    );
  });

  it('emits lifecycle ready exactly once per document load', async () => {
    const { viewer, dispatched } = await createViewerHarness({
      catalog: createHostResourceCatalog(),
      document: screenWith(readyBlueprint()),
      resourcePort: createImmediateResourcePort().port,
      runtimeContributions: ALL_CAPABILITIES,
    });
    await flush();
    expect(hostEventNames(dispatched)).toEqual(['ready_fired']);

    // 同一文档的显式数据刷新会重渲染，但不再是「文档装载」，不得重复就绪。
    viewer.refreshData();
    await flush();
    expect(hostEventNames(dispatched)).toEqual(['ready_fired']);
  });

  it('re-arms ready when the document is replaced', async () => {
    const { viewer, dispatched } = await createViewerHarness({
      catalog: createHostResourceCatalog(),
      document: screenWith(readyBlueprint()),
      resourcePort: createImmediateResourcePort().port,
      runtimeContributions: ALL_CAPABILITIES,
    });
    await flush();
    expect(hostEventNames(dispatched)).toHaveLength(1);

    viewer.document = screenWith(readyBlueprint());
    await flush();
    expect(hostEventNames(dispatched)).toHaveLength(2);
  });

  it('preserves legacy root routing until a page owns its own blueprint', async () => {
    const makeOpenBlueprint = (popupId: string) =>
      graphFromRules([
        {
          id: `open-${popupId}`,
          trigger: { type: 'canvas-event', canvasId: 'target-page', eventName: 'opened' },
          requiredCapabilities: [
            'blueprint.trigger.canvas-event',
            'blueprint.action.canvas-visibility',
          ],
          actions: [{ type: 'canvas-visibility', canvasId: popupId, operation: 'open' }],
        },
      ]);
    const popup = (id: string) => ({
      id,
      name: id,
      display: 'popup' as const,
      width: 240,
      height: 140,
      backgroundColor: '#101010',
      borderRadius: 8,
      maskColor: 'rgba(0, 0, 0, 0.5)',
      closeOnMaskClick: true,
      closeOnEscape: true,
      placement: { anchor: 'center' as const, offsetX: 0, offsetY: 0 },
    });
    const makeDocument = (pageBlueprint?: ScreenDocument['blueprint']): ScreenDocument => ({
      ...screenWith(makeOpenBlueprint('legacy-popup')),
      startCanvasId: 'target-page',
      subCanvases: [
        {
          id: 'target-page',
          name: 'Target page',
          display: 'page',
          ...(pageBlueprint === undefined ? {} : { blueprint: pageBlueprint }),
        },
        popup('legacy-popup'),
        popup('target-popup'),
      ],
    });
    const openedCanvasIds = (dispatched: readonly unknown[]): readonly string[] =>
      dispatched
        .filter((event) => (event as { type?: string }).type === 'base-screen-canvas-change')
        .map(
          (event) =>
            (
              event as {
                init?: { detail?: { canvasId?: string; open?: boolean } };
              }
            ).init?.detail,
        )
        .filter((change) => change?.open === true)
        .map((change) => change?.canvasId ?? '');

    const legacy = await createViewerHarness({
      catalog: createHostResourceCatalog(),
      document: makeDocument(),
      resourcePort: createImmediateResourcePort().port,
      runtimeContributions: ALL_CAPABILITIES,
    });
    await flush();
    expect(openedCanvasIds(legacy.dispatched)).toContain('legacy-popup');
    expect(openedCanvasIds(legacy.dispatched)).not.toContain('target-popup');

    const owned = await createViewerHarness({
      catalog: createHostResourceCatalog(),
      document: makeDocument(makeOpenBlueprint('target-popup')),
      resourcePort: createImmediateResourcePort().port,
      runtimeContributions: ALL_CAPABILITIES,
    });
    await flush();
    expect(openedCanvasIds(owned.dispatched)).toContain('target-popup');
    expect(openedCanvasIds(owned.dispatched)).not.toContain('legacy-popup');
  });
  it('routes a switched local page event to its isolated scope blueprint and opens a local popup', async () => {
    const makeScopeBlueprint = (pageId: string, popupId: string) =>
      graphFromRules([
        {
          id: `open-${popupId}`,
          trigger: { type: 'canvas-event', canvasId: pageId, eventName: 'opened' },
          requiredCapabilities: [
            'blueprint.trigger.canvas-event',
            'blueprint.action.canvas-visibility',
          ],
          actions: [{ type: 'canvas-visibility', canvasId: popupId, operation: 'open' }],
        },
      ]);
    const makePopup = (id: string) => ({
      id,
      name: id,
      display: 'popup' as const,
      scopeId: id.replace('popup-', 'scope-'),
      width: 240,
      height: 140,
      backgroundColor: '#101010',
      borderRadius: 8,
      maskColor: 'rgba(0, 0, 0, 0.5)',
      closeOnMaskClick: true,
      closeOnEscape: true,
    });
    const base = document([component('host-a'), component('host-b')]);
    const scopedDocument: ScreenDocument = {
      ...base,
      components: [
        ...base.components,
        component('page-a-content'),
        component('popup-a-content'),
        component('page-b-content'),
        component('popup-b-content'),
      ].map((item) => {
        if (item.id === 'page-a-content')
          return { ...item, scopeId: 'scope-a', canvasId: 'page-a' };
        if (item.id === 'popup-a-content')
          return { ...item, scopeId: 'scope-a', canvasId: 'popup-a' };
        if (item.id === 'page-b-content')
          return { ...item, scopeId: 'scope-b', canvasId: 'page-b' };
        if (item.id === 'popup-b-content')
          return { ...item, scopeId: 'scope-b', canvasId: 'popup-b' };
        return item;
      }),
      subCanvases: [
        { id: 'page-a-home', name: 'Page A home', display: 'page', scopeId: 'scope-a' },
        { id: 'page-a', name: 'Page A', display: 'page', scopeId: 'scope-a' },
        makePopup('popup-a'),
        { id: 'page-b-home', name: 'Page B home', display: 'page', scopeId: 'scope-b' },
        { id: 'page-b', name: 'Page B', display: 'page', scopeId: 'scope-b' },
        makePopup('popup-b'),
      ],
      canvasScopes: [
        {
          id: 'scope-a',
          ownerComponentId: 'host-a',
          canvas: { width: 320, height: 200, backgroundColor: 'transparent' },
          startCanvasId: 'page-a-home',
          blueprint: makeScopeBlueprint('page-a', 'popup-a'),
        },
        {
          id: 'scope-b',
          ownerComponentId: 'host-b',
          canvas: { width: 320, height: 200, backgroundColor: 'transparent' },
          startCanvasId: 'page-b-home',
          blueprint: makeScopeBlueprint('page-b', 'popup-b'),
        },
      ],
    };
    const { viewer, dispatched } = await createViewerHarness({
      catalog: createHostResourceCatalog(),
      document: scopedDocument,
      resourcePort: createImmediateResourcePort().port,
      runtimeContributions: ALL_CAPABILITIES,
    });
    await flush();

    expect(viewer.openCanvas('page-a')).toBe(true);
    await flush();
    const changes = () =>
      dispatched
        .filter((event) => (event as { type?: string }).type === 'base-screen-canvas-change')
        .map(
          (event) =>
            (
              event as {
                init?: { detail?: { canvasId?: string; scopeId?: string; open?: boolean } };
              }
            ).init?.detail,
        );
    expect(changes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ canvasId: 'page-a', scopeId: 'scope-a', open: true }),
        expect.objectContaining({
          canvasId: 'popup-a',
          scopeId: 'scope-a',
          open: true,
          reason: 'blueprint',
        }),
      ]),
    );
    expect(changes()).not.toContainEqual(
      expect.objectContaining({ canvasId: 'popup-b', open: true }),
    );

    expect(viewer.openCanvas('page-b')).toBe(true);
    await flush();
    expect(changes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          canvasId: 'popup-b',
          scopeId: 'scope-b',
          open: true,
          reason: 'blueprint',
        }),
      ]),
    );
  });

  it('routes page and nested popup component events through each target blueprint', async () => {
    const popup = (id: string, triggerId: string, nextTarget: string) => ({
      id,
      name: id,
      display: 'popup' as const,
      width: 320,
      height: 200,
      backgroundColor: '#101010',
      borderRadius: 8,
      maskColor: 'rgba(0, 0, 0, 0.5)',
      closeOnMaskClick: true,
      closeOnEscape: true,
      placement: { anchor: 'center' as const, offsetX: 0, offsetY: 0 },
      blueprint: {
        nodes: [
          { kind: 'component' as const, id: `${id}-trigger-node`, componentId: triggerId },
          { kind: 'sub-canvas' as const, id: `${id}-next-node`, canvasId: nextTarget },
        ],
        edges: [
          {
            kind: 'flow' as const,
            id: `${id}-next-edge`,
            from: { node: `${id}-trigger-node`, port: 'event:click' },
            to: { node: `${id}-next-node`, port: 'open' },
          },
        ],
      },
    });
    const base = document([
      component('trigger-page'),
      component('trigger-popup-a', null),
      component('trigger-popup-b', null),
    ]);
    const screen: ScreenDocument = {
      ...base,
      startCanvasId: 'page-a',
      subCanvases: [
        {
          id: 'page-a',
          name: 'Page A',
          display: 'page',
          blueprint: {
            nodes: [
              { kind: 'component', id: 'page-trigger-node', componentId: 'trigger-page' },
              { kind: 'sub-canvas', id: 'page-popup-node', canvasId: 'popup-a' },
            ],
            edges: [
              {
                kind: 'flow',
                id: 'page-opens-popup',
                from: { node: 'page-trigger-node', port: 'event:click' },
                to: { node: 'page-popup-node', port: 'open' },
              },
            ],
          },
        },
        popup('popup-a', 'trigger-popup-a', 'popup-b'),
        popup('popup-b', 'trigger-popup-b', 'page-b'),
        { id: 'page-b', name: 'Page B', display: 'page' },
      ],
      components: [
        { ...base.components[0]!, canvasId: 'page-a' },
        { ...base.components[1]!, canvasId: 'popup-a' },
        { ...base.components[2]!, canvasId: 'popup-b' },
      ],
    };
    const { viewer, mount, dispatched } = await createViewerHarness({
      catalog: createHostResourceCatalog(['click']),
      document: screen,
      resourcePort: createImmediateResourcePort().port,
      runtimeContributions: ALL_CAPABILITIES,
    });
    await flush();

    type MountedNode = {
      readonly model?: { readonly componentId?: string };
      readonly children?: readonly MountedNode[];
      readonly fire?: (detail: unknown) => void;
    };
    const find = (container: MountedNode, componentId: string): MountedNode | undefined => {
      for (const child of container.children ?? []) {
        if (child.model?.componentId === componentId) return child;
        const nested = find(child, componentId);
        if (nested !== undefined) return nested;
      }
      return undefined;
    };
    const fire = async (componentId: string): Promise<void> => {
      const target = find(mount as unknown as MountedNode, componentId);
      expect(target, `mounted component ${componentId}`).toBeDefined();
      target?.fire?.({ name: 'click', payload: null });
      await flush();
    };
    const changes = () =>
      dispatched
        .filter((event) => (event as { type?: string }).type === 'base-screen-canvas-change')
        .map(
          (event) =>
            (event as { init?: { detail?: { canvasId?: string; open?: boolean } } }).init?.detail,
        );

    await fire('trigger-page');
    expect(changes()).toEqual(
      expect.arrayContaining([expect.objectContaining({ canvasId: 'popup-a', open: true })]),
    );
    await fire('trigger-popup-a');
    expect(changes()).toEqual(
      expect.arrayContaining([expect.objectContaining({ canvasId: 'popup-b', open: true })]),
    );
    await fire('trigger-popup-b');
    expect(viewer.currentPage).toBe('page-b');
    expect(changes()).toEqual(
      expect.arrayContaining([expect.objectContaining({ canvasId: 'popup-b', open: false })]),
    );
  });

  it('does not inherit the root start page when a local scope omits its own start page', async () => {
    const base = document([component('host'), component('local-page-content')]);
    const scopedDocument: ScreenDocument = {
      ...base,
      startCanvasId: 'root-page',
      subCanvases: [
        { id: 'root-page', name: 'Root', display: 'page' },
        { id: 'local-page', name: 'Local', display: 'page', scopeId: 'scope' },
      ],
      components: [
        base.components[0]!,
        { ...base.components[1]!, scopeId: 'scope', canvasId: 'local-page' },
      ],
      canvasScopes: [
        {
          id: 'scope',
          ownerComponentId: 'host',
          canvas: { width: 320, height: 200, backgroundColor: 'transparent' },
          blueprint: readyBlueprint('local_ready_fired'),
        },
      ],
    };
    const { dispatched } = await createViewerHarness({
      catalog: createHostResourceCatalog(),
      document: scopedDocument,
      resourcePort: createImmediateResourcePort().port,
      runtimeContributions: ALL_CAPABILITIES,
    });
    await flush();

    expect(hostEventNames(dispatched)).toContain('local_ready_fired');
  });
  it('schedules timer ticks and keeps different intervals isolated', async () => {
    vi.useFakeTimers();
    const { dispatched } = await createViewerHarness({
      catalog: createHostResourceCatalog(),
      document: screenWith(
        timerBlueprint([
          { interval: 2, eventName: 'tick_2' },
          { interval: 3, eventName: 'tick_3' },
        ]),
      ),
      resourcePort: createImmediateResourcePort().port,
      runtimeContributions: ALL_CAPABILITIES,
    });
    await flush();
    expect(hostEventNames(dispatched)).toEqual([]);

    await vi.advanceTimersByTimeAsync(6_000);
    const names = hostEventNames(dispatched);
    expect(names.filter((name) => name === 'tick_2')).toHaveLength(3);
    expect(names.filter((name) => name === 'tick_3')).toHaveLength(2);
  });

  it('creates no timer when the plan has no timer relation', async () => {
    vi.useFakeTimers();
    const { dispatched } = await createViewerHarness({
      catalog: createHostResourceCatalog(),
      document: screenWith(readyBlueprint()),
      resourcePort: createImmediateResourcePort().port,
      runtimeContributions: ALL_CAPABILITIES,
    });
    await flush();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(hostEventNames(dispatched)).toEqual(['ready_fired']);
  });

  it('stops timers on unload', async () => {
    vi.useFakeTimers();
    const { viewer, dispatched } = await createViewerHarness({
      catalog: createHostResourceCatalog(),
      document: screenWith(timerBlueprint([{ interval: 5, eventName: 'tick_5' }])),
      resourcePort: createImmediateResourcePort().port,
      runtimeContributions: ALL_CAPABILITIES,
    });
    await flush();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(hostEventNames(dispatched)).toHaveLength(1);

    viewer.unload();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(hostEventNames(dispatched)).toHaveLength(1);
  });

  it('stops timers while disconnected and resumes them on reconnect', async () => {
    vi.useFakeTimers();
    const { viewer, dispatched } = await createViewerHarness({
      catalog: createHostResourceCatalog(),
      document: screenWith(timerBlueprint([{ interval: 4, eventName: 'tick_4' }])),
      resourcePort: createImmediateResourcePort().port,
      runtimeContributions: ALL_CAPABILITIES,
    });
    await flush();

    viewer.disconnectedCallback();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(hostEventNames(dispatched)).toEqual([]);

    viewer.connectedCallback();
    await flush();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(hostEventNames(dispatched)).toEqual(['tick_4']);
  });

  it('does not emit ready when the blueprint cannot be compiled', async () => {
    const { dispatched } = await createViewerHarness({
      catalog: createHostResourceCatalog(),
      document: screenWith(readyBlueprint()),
      resourcePort: createImmediateResourcePort().port,
    });
    await flush();
    // 未授权任何能力：编译失败关闭，既不发 ready 也不渲染蓝图动作。
    expect(hostEventNames(dispatched)).toEqual([]);
  });
});
