import type {
  ScreenBlueprintHostActionPort,
  ScreenBlueprintHostEvent,
  ScreenDiagnostic,
  ScreenDocument,
  ScreenHostCatalogPort,
  ScreenJsonObject,
  ScreenJsonValue,
  ScreenParseResult,
} from '@base-screen/contracts';
import type {
  ScreenBlueprintCanvasEffect,
  ScreenBlueprintVisibilityEffect,
} from '@base-screen/core';
import type { BaseScreenRuntimeContributionIndex } from '@base-screen/plugin-core';
import type { BaseScreenRenderer } from '@base-screen/renderer';
import { describe, expect, it, vi } from 'vitest';
import { DesignerCanvasRuntimeController } from '../../../src/browser/controllers/designer-canvas-runtime-controller.js';
import { graphFromRules } from '../../__fixtures__/blueprint-graph.js';

class FakeRenderer implements BaseScreenRenderer {
  readonly calls: string[] = [];
  readonly variables: ScreenJsonObject[] = [];
  readonly contexts: Array<{ readonly trigger?: string; readonly traceId?: string } | undefined> =
    [];
  readonly dataRequests: Array<{
    readonly dataSourceId: string;
    readonly parameters: ScreenJsonObject;
    readonly options: { readonly nodeId: string; readonly traceId: string };
  }> = [];
  readonly refreshes: (string | undefined)[] = [];
  readonly stateEffects: unknown[] = [];
  readonly visibilityEffects: (readonly ScreenBlueprintVisibilityEffect[])[] = [];

  render(
    _document?: ScreenDocument,
    context?: { readonly trigger?: string; readonly traceId?: string },
  ): ScreenParseResult<null> {
    this.calls.push('render');
    this.contexts.push(context);
    return { ok: true, value: null, diagnostics: [] };
  }

  suspendData(): void {
    this.calls.push('suspend');
  }

  setVariables(variables: ScreenJsonObject): ScreenParseResult<null> {
    this.calls.push('variables');
    this.variables.push(variables);
    return { ok: true, value: null, diagnostics: [] };
  }

  refreshData(componentId?: string): void {
    this.calls.push('refresh');
    this.refreshes.push(componentId);
  }

  applyBlueprintStateEffects(effects: readonly unknown[]): void {
    this.calls.push('state');
    this.stateEffects.push(...effects);
  }

  readComponentState(): undefined {
    return undefined;
  }

  resetComponentStates(): void {
    this.calls.push('reset-states');
  }

  // 数据源实例接口（T02c-2）：设计器画布运行时不走这条路径，桩实现即可。
  prepareDataSources(): void {}
  requestDataSource(
    dataSourceId: string,
    parameters: ScreenJsonObject,
    options: { readonly nodeId: string; readonly traceId: string },
  ): Promise<ScreenParseResult<ScreenJsonValue>> {
    this.dataRequests.push({ dataSourceId, parameters, options });
    return Promise.resolve({ ok: true, value: { requested: true }, diagnostics: [] });
  }
  refreshDataSource(): void {}
  readDataSourceValue(): undefined {
    return undefined;
  }
  isDataSourceSettled(): boolean {
    return false;
  }
  evaluateValueRef(): never {
    throw new Error('FakeRenderer does not evaluate value references.');
  }

  setInteractive(): ScreenParseResult<null> {
    return { ok: true, value: null, diagnostics: [] };
  }

  validateCatalog(): ScreenParseResult<null> {
    return { ok: true, value: null, diagnostics: [] };
  }

  setCatalog(): ScreenParseResult<null> {
    return { ok: true, value: null, diagnostics: [] };
  }

  applyBlueprintVisibilityEffects(
    effects: readonly ScreenBlueprintVisibilityEffect[],
  ): ScreenParseResult<null> {
    this.calls.push('visibility');
    this.visibilityEffects.push(effects);
    return { ok: true, value: null, diagnostics: [] };
  }

  resetBlueprintVisibility(): void {}
  applyBlueprintCanvasEffects(): void {}
  openCanvas(): boolean {
    return false;
  }
  closeCanvas(): boolean {
    return false;
  }
  announceStartPage(): void {}
  isCanvasOpen(): boolean {
    return false;
  }
  readonly currentPage = null;
  clear(): void {}
  dispose(): void {}
}

function documentWith(
  variables: ScreenDocument['variables'],
  backgroundColor = '#000000',
): ScreenDocument {
  return {
    canvas: { width: 960, height: 540, backgroundColor },
    components: [],
    variables,
    blueprint: { nodes: [], edges: [] },
  };
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function createHarness(
  variablePort?: ScreenHostCatalogPort,
  options: {
    readonly runtimeContributions?: BaseScreenRuntimeContributionIndex;
    readonly hostActionPort?: ScreenBlueprintHostActionPort;
    readonly applyCanvasEffects?: (
      effects: readonly ScreenBlueprintCanvasEffect[],
      variables: ScreenJsonObject,
      scopeId?: string,
    ) => void;
  } = {},
): {
  readonly controller: DesignerCanvasRuntimeController;
  readonly renderer: FakeRenderer;
  readonly diagnostics: ScreenDiagnostic[][];
  readonly hostEvents: ScreenBlueprintHostEvent[];
} {
  const renderer = new FakeRenderer();
  const diagnostics: ScreenDiagnostic[][] = [];
  const hostEvents: ScreenBlueprintHostEvent[] = [];
  const controller = new DesignerCanvasRuntimeController({
    getRenderer: () => renderer,
    getHostCatalogPort: () => variablePort,
    getRuntimeContributions: () => options.runtimeContributions,
    getBlueprintHostActionPort: () => options.hostActionPort,
    emitBlueprintHostEvent: (event) => hostEvents.push(event),
    emitDiagnostics: (items) => diagnostics.push([...items]),
    ...(options.applyCanvasEffects === undefined
      ? {}
      : { applyCanvasEffects: options.applyCanvasEffects }),
  });
  return { controller, renderer, diagnostics, hostEvents };
}

/** 只关心 resolve 的测试端口：list/describe 用不到，给最小实现。 */
function catalogPort(resolve: ScreenHostCatalogPort['resolve']): ScreenHostCatalogPort {
  return {
    list: async () => ({ ok: true as const, value: { items: [] }, diagnostics: [] }),
    describe: async () => ({ ok: false as const, diagnostics: [] }),
    resolve,
  };
}

describe('DesignerCanvasRuntimeController', () => {
  it('runs request-data actions in the Designer preview with the event-mapped parameters', async () => {
    const capabilities: BaseScreenRuntimeContributionIndex = {
      getResourceType: () => undefined,
      hasBlueprintCapability: () => true,
    };
    const screen: ScreenDocument = {
      ...documentWith([]),
      dataSources: [
        {
          id: 'alert-detail',
          name: 'Alert detail',
          source: { kind: 'dataset', datasetId: 'alert-detail' },
          params: { alertId: { kind: 'inline', value: 'ALT-001' } },
        },
      ],
      blueprint: graphFromRules([
        {
          id: 'row-detail',
          trigger: { type: 'material-event', componentId: 'alerts', eventName: 'rowClick' },
          actions: [
            {
              type: 'request-data',
              nodeId: 'request-node',
              dataSourceId: 'alert-detail',
              parameters: { alertId: { kind: 'event-payload', path: ['row', 'alertId'] } },
            },
          ],
        },
      ]),
    };
    const { controller, renderer } = createHarness(undefined, {
      runtimeContributions: capabilities,
    });
    expect(controller.render(screen).ok).toBe(true);
    controller.handleMaterialEvent({
      type: 'base-screen-material-event',
      componentId: 'alerts',
      name: 'rowClick',
      payload: { row: { alertId: 'ALT-004' } },
    });
    expect(renderer.dataRequests).toEqual([
      {
        dataSourceId: 'alert-detail',
        parameters: { alertId: 'ALT-004' },
        options: { nodeId: 'request-node', traceId: 'blueprint:request-node' },
      },
    ]);
  });

  it('previews a component state on the canvas and resets back to the judge', () => {
    const { controller, renderer } = createHarness();

    controller.previewComponentState('a', 'warn');
    controller.previewComponentState('a', 'default');

    expect(renderer.stateEffects).toEqual([
      { componentId: 'a', operation: 'set', stateId: 'warn' },
      { componentId: 'a', operation: 'reset' },
    ]);
  });

  it('applies static document variables before the canvas render', () => {
    const { controller, renderer } = createHarness();

    const result = controller.render(
      documentWith([
        { type: 'static', id: 'region', name: 'region', initialValue: 'north' },
        { type: 'static', id: 'count', name: 'count', initialValue: 2 },
      ]),
    );

    expect(result.ok).toBe(true);
    expect(renderer.calls).toEqual(['variables', 'render']);
    expect(renderer.variables).toEqual([{ region: 'north', count: 2 }]);
  });

  it('suspends resources until host variables resolve, then renders with the full snapshot', async () => {
    const resolve = vi.fn(async ({ sourceId }: { sourceId: string }) => ({
      ok: true as const,
      value: sourceId === 'tenant-region' ? 'north' : null,
      diagnostics: [],
    }));
    const { controller, renderer, diagnostics } = createHarness(catalogPort(resolve));

    const result = controller.render(
      documentWith([
        { type: 'static', id: 'count', name: 'count', initialValue: 2 },
        {
          type: 'data-source',
          id: 'region',
          name: 'region',
          initialValue: null,
          sourceId: 'tenant-region',
          controlled: true,
        },
      ]),
    );
    expect(result.ok).toBe(true);
    expect(renderer.calls).toEqual(['suspend', 'render']);

    await vi.waitFor(() =>
      expect(renderer.calls).toEqual(['suspend', 'render', 'variables', 'render']),
    );
    expect(resolve).toHaveBeenCalledWith({
      sourceId: 'tenant-region',
      params: {},
      purpose: 'runtime',
      signal: expect.any(AbortSignal),
    });
    expect(renderer.variables).toEqual([{ count: 2, region: 'north' }]);
    expect(diagnostics).toEqual([]);
  });

  it('reuses the resolved snapshot for commits that keep host variable declarations', async () => {
    const resolve = vi.fn(async () => ({ ok: true as const, value: 'north', diagnostics: [] }));
    const { controller, renderer } = createHarness(catalogPort(resolve));
    const variables: ScreenDocument['variables'] = [
      { type: 'static', id: 'count', name: 'count', initialValue: 2 },
      {
        type: 'data-source',
        id: 'region',
        name: 'region',
        initialValue: null,
        sourceId: 'tenant-region',
        controlled: true,
      },
    ];
    expect(controller.render(documentWith(variables)).ok).toBe(true);
    await vi.waitFor(() =>
      expect(renderer.calls).toEqual(['suspend', 'render', 'variables', 'render']),
    );

    // 与变量声明无关的提交（画布/组件变更）：不挂起、不重解析，直接用会话快照渲染。
    expect(controller.render(documentWith(variables, '#111111')).ok).toBe(true);
    expect(renderer.calls).toEqual([
      'suspend',
      'render',
      'variables',
      'render',
      'variables',
      'render',
    ]);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(renderer.variables).toEqual([
      { count: 2, region: 'north' },
      { count: 2, region: 'north' },
    ]);
  });

  it('re-suspends and re-resolves when host variable declarations change', async () => {
    let value = 'north';
    const { controller, renderer } = createHarness(
      catalogPort(async () => ({ ok: true, value, diagnostics: [] })),
    );
    expect(
      controller.render(
        documentWith([
          {
            type: 'data-source',
            id: 'region',
            name: 'region',
            initialValue: null,
            sourceId: 'tenant-region',
            controlled: true,
          },
        ]),
      ).ok,
    ).toBe(true);
    await vi.waitFor(() =>
      expect(renderer.calls).toEqual(['suspend', 'render', 'variables', 'render']),
    );

    value = 'south';
    expect(
      controller.render(
        documentWith([
          {
            type: 'data-source',
            id: 'region',
            name: 'region',
            initialValue: null,
            sourceId: 'tenant-region-2',
            controlled: true,
          },
        ]),
      ).ok,
    ).toBe(true);
    await vi.waitFor(() =>
      expect(renderer.calls).toEqual([
        'suspend',
        'render',
        'variables',
        'render',
        'suspend',
        'render',
        'variables',
        'render',
      ]),
    );
    expect(renderer.variables).toEqual([{ region: 'north' }, { region: 'south' }]);
  });

  it('blocks resource refresh and reports a stable diagnostic when a host variable is unavailable', async () => {
    const { controller, renderer, diagnostics } = createHarness();

    controller.render(
      documentWith([
        {
          type: 'data-source',
          id: 'region',
          name: 'region',
          initialValue: null,
          sourceId: 'tenant-region',
          controlled: true,
        },
      ]),
    );
    await vi.waitFor(() => expect(diagnostics).toHaveLength(1));

    expect(renderer.calls).toEqual(['suspend', 'render']);
    expect(diagnostics[0]?.[0]?.code).toBe('HOST_DATASET_VARIABLE_INVALID');
  });

  it('rejects a late host variable result after the document is replaced', async () => {
    const pending = deferred<{
      readonly ok: true;
      readonly value: string;
      readonly diagnostics: readonly [];
    }>();
    const { controller, renderer } = createHarness(catalogPort(() => pending.promise));

    controller.render(
      documentWith([
        {
          type: 'data-source',
          id: 'region',
          name: 'region',
          initialValue: null,
          sourceId: 'tenant-region',
          controlled: true,
        },
      ]),
    );
    controller.render(
      documentWith(
        [{ type: 'static', id: 'region', name: 'region', initialValue: 'south' }],
        '#111111',
      ),
    );
    pending.resolve({ ok: true, value: 'north', diagnostics: [] });
    await Promise.resolve();
    await Promise.resolve();

    expect(renderer.calls).toEqual(['suspend', 'render', 'variables', 'render']);
    expect(renderer.variables).toEqual([{ region: 'south' }]);
  });

  it('re-resolves host variables before full and targeted refreshes', async () => {
    let region = 'north';
    const { controller, renderer } = createHarness(
      catalogPort(async () => ({ ok: true, value: region, diagnostics: [] })),
    );
    const document = documentWith([
      {
        type: 'data-source',
        id: 'region',
        name: 'region',
        initialValue: null,
        sourceId: 'tenant-region',
        controlled: true,
      },
    ]);
    controller.render(document);
    await vi.waitFor(() => expect(renderer.variables).toHaveLength(1));

    region = 'south';
    controller.refreshData();
    await vi.waitFor(() => expect(renderer.refreshes).toEqual([undefined]));
    region = 'west';
    controller.refreshData('chart');
    await vi.waitFor(() => expect(renderer.refreshes).toEqual([undefined, 'chart']));

    expect(renderer.variables).toEqual([
      { region: 'north' },
      { region: 'south' },
      { region: 'west' },
    ]);
  });

  it('refreshes stable variable ids independently and skips unchanged renders', async () => {
    let value = 'north';
    const requests: Array<{ readonly sourceId: string; readonly purpose: string }> = [];
    const { controller, renderer } = createHarness(
      catalogPort(async (request) => {
        requests.push(request);
        return { ok: true, value, diagnostics: [] };
      }),
    );
    controller.render(
      documentWith([
        {
          type: 'data-source',
          id: 'region',
          name: 'region',
          initialValue: null,
          sourceId: 'shared-region',
          controlled: true,
        },
        {
          type: 'data-source',
          id: 'regionAlias',
          name: 'regionAlias',
          initialValue: null,
          sourceId: 'shared-region',
          controlled: true,
        },
      ]),
    );
    await vi.waitFor(() => expect(renderer.variables).toHaveLength(1));

    expect(requests).toHaveLength(2);
    // 合并端口后宿主只看到来源标识；两个变量共用同一来源，两次请求同形。
    expect(requests.map((request) => request.sourceId)).toEqual(['shared-region', 'shared-region']);
    expect(renderer.variables[0]).toEqual({ region: 'north', regionAlias: 'north' });

    value = 'south';
    controller.refreshVariables({
      variableIds: ['region', 'region'],
      traceId: 't-1',
    });
    await vi.waitFor(() => expect(renderer.variables).toHaveLength(2));
    expect(renderer.variables[1]).toEqual({ region: 'south', regionAlias: 'north' });
    expect(renderer.contexts.at(-1)).toEqual({ trigger: 'variable', traceId: 't-1' });

    controller.refreshVariables({ variableIds: ['region'] });
    await vi.waitFor(() => expect(requests).toHaveLength(4));
    await Promise.resolve();
    expect(renderer.variables).toHaveLength(2);
    expect(renderer.contexts).toHaveLength(3);
  });

  it('keeps the last successful snapshot when any variable in a refresh batch fails', async () => {
    let refresh = false;
    const { controller, renderer, diagnostics } = createHarness(
      catalogPort(async ({ sourceId }) =>
        refresh && sourceId === 'page-id'
          ? {
              ok: false,
              diagnostics: [
                {
                  severity: 'error' as const,
                  code: 'HOST_DATASET_VARIABLE_INVALID' as const,
                  path: [],
                  message: 'Unavailable.',
                },
              ],
            }
          : {
              ok: true,
              value: sourceId === 'region-id' ? (refresh ? 'south' : 'north') : 1,
              diagnostics: [],
            },
      ),
    );
    controller.render(
      documentWith([
        {
          type: 'data-source',
          id: 'region',
          name: 'region',
          initialValue: null,
          sourceId: 'region-id',
          controlled: true,
        },
        {
          type: 'data-source',
          id: 'page',
          name: 'page',
          initialValue: null,
          sourceId: 'page-id',
          controlled: true,
        },
      ]),
    );
    await vi.waitFor(() => expect(renderer.variables).toHaveLength(1));
    refresh = true;

    controller.refreshVariables();
    await vi.waitFor(() => expect(diagnostics).toHaveLength(1));

    expect(renderer.variables).toEqual([{ region: 'north', page: 1 }]);
    expect(renderer.contexts).toHaveLength(2);
    expect(renderer.refreshes).toEqual([]);
  });

  it('keeps legacy root routing until a target blueprint takes ownership', () => {
    const capabilities = {
      getResourceType: () => undefined,
      hasBlueprintCapability: () => true,
    };
    const makeBlueprint = (eventName: string) =>
      graphFromRules([
        {
          id: `opened-${eventName}`,
          trigger: { type: 'canvas-event', canvasId: 'target-page', eventName: 'opened' },
          requiredCapabilities: [
            'blueprint.trigger.canvas-event',
            'blueprint.action.emit-host-event',
          ],
          actions: [
            {
              type: 'emit-host-event',
              eventName,
              payload: { kind: 'literal', value: null },
            },
          ],
        },
      ]);
    const documentWithBlueprints = (
      targetBlueprint?: ScreenDocument['blueprint'],
    ): ScreenDocument => ({
      ...documentWith([]),
      blueprint: makeBlueprint('legacy_root_rule'),
      subCanvases: [
        {
          id: 'target-page',
          name: 'Target page',
          display: 'page',
          ...(targetBlueprint === undefined ? {} : { blueprint: targetBlueprint }),
        },
      ],
    });
    const openTargetPage = (document: ScreenDocument): readonly ScreenBlueprintHostEvent[] => {
      const { controller, diagnostics, hostEvents } = createHarness(undefined, {
        runtimeContributions: capabilities,
      });
      expect(controller.render(document).ok).toBe(true);
      controller.handleCanvasChange({
        type: 'canvas',
        canvasId: 'target-page',
        display: 'page',
        open: true,
        reason: 'host',
      });
      expect(diagnostics).toEqual([]);
      return hostEvents;
    };

    expect(openTargetPage(documentWithBlueprints())).toEqual([
      { name: 'legacy_root_rule', payload: null },
    ]);
    expect(openTargetPage(documentWithBlueprints(makeBlueprint('target_owned_rule')))).toEqual([
      { name: 'target_owned_rule', payload: null },
    ]);
  });

  it('applies component-state effects produced by Designer blueprint dispatch', () => {
    const { controller, renderer } = createHarness(undefined, {
      runtimeContributions: {
        getResourceType: () => undefined,
        hasBlueprintCapability: () => true,
      },
    });
    const document: ScreenDocument = {
      ...documentWith([]),
      components: [
        {
          id: 'button',
          type: 'base.text',
          name: 'button',
          parentId: null,
          position: { x: 0, y: 0 },
          size: { width: 100, height: 40 },
          rotation: 0,
          zIndex: 0,
          status: { locked: false, hidden: false },
          props: {},
          style: {},
          states: { items: [{ id: 'active', name: 'Active', style: {} }] },
          dataSource: null,
        },
      ],
      blueprint: graphFromRules([
        {
          id: 'set-button-state',
          trigger: { type: 'material-event', componentId: 'button', eventName: 'click' },
          requiredCapabilities: [
            'blueprint.trigger.material-event',
            'blueprint.action.component-state',
          ],
          actions: [
            { type: 'component-state', componentId: 'button', operation: 'set', stateId: 'active' },
          ],
        },
      ]),
    };

    expect(controller.render(document).ok).toBe(true);
    controller.handleMaterialEvent({
      componentId: 'button',
      type: 'base.text',
      name: 'click',
      payload: null,
    });

    expect(renderer.stateEffects).toEqual([
      { componentId: 'button', operation: 'set', stateId: 'active' },
    ]);
  });
  it('dispatches local canvas events only through their owning Designer blueprint scope', () => {
    const applied: Array<{
      readonly scopeId?: string;
      readonly effects: readonly ScreenBlueprintCanvasEffect[];
    }> = [];
    const { controller, diagnostics } = createHarness(undefined, {
      runtimeContributions: {
        getResourceType: () => undefined,
        hasBlueprintCapability: () => true,
      },
      applyCanvasEffects: (effects, _variables, scopeId) => {
        if (effects.length > 0)
          applied.push({ effects, ...(scopeId === undefined ? {} : { scopeId }) });
      },
    });
    const document: ScreenDocument = {
      ...documentWith([]),
      subCanvases: [
        { id: 'local-page', name: 'Local page', display: 'page', scopeId: 'scope-a' },
        {
          id: 'local-popup',
          name: 'Local popup',
          display: 'popup',
          scopeId: 'scope-a',
          width: 200,
          height: 120,
          backgroundColor: '#000000',
          borderRadius: 0,
          maskColor: 'rgba(0, 0, 0, 0.4)',
          closeOnMaskClick: true,
          closeOnEscape: true,
        },
        { id: 'other-page', name: 'Other page', display: 'page', scopeId: 'scope-b' },
      ],
      canvasScopes: [
        {
          id: 'scope-a',
          ownerComponentId: 'host-a',
          canvas: { width: 320, height: 200, backgroundColor: 'transparent' },
          startCanvasId: 'local-page',
          blueprint: graphFromRules([
            {
              id: 'open-local-popup',
              trigger: { type: 'canvas-event', canvasId: 'local-page', eventName: 'opened' },
              requiredCapabilities: [
                'blueprint.trigger.canvas-event',
                'blueprint.action.canvas-visibility',
              ],
              actions: [{ type: 'canvas-visibility', canvasId: 'local-popup', operation: 'open' }],
            },
          ]),
        },
        {
          id: 'scope-b',
          ownerComponentId: 'host-b',
          canvas: { width: 320, height: 200, backgroundColor: 'transparent' },
          startCanvasId: 'other-page',
          blueprint: { nodes: [], edges: [] },
        },
      ],
    };

    expect(controller.render(document).ok).toBe(true);
    controller.handleCanvasChange({
      type: 'canvas',
      canvasId: 'local-page',
      scopeId: 'scope-a',
      display: 'page',
      open: true,
      reason: 'blueprint',
    });

    expect(applied).toEqual([
      {
        scopeId: 'scope-a',
        effects: [{ type: 'canvas-visibility', canvasId: 'local-popup', operation: 'open' }],
      },
    ]);
    expect(diagnostics).toEqual([]);
  });
  it('dispatches Designer material events through the canonical blueprint runtime', () => {
    const hostActions: ScreenBlueprintHostEvent[] = [];
    const { controller, renderer, diagnostics, hostEvents } = createHarness(undefined, {
      runtimeContributions: {
        getResourceType: () => undefined,
        hasBlueprintCapability: () => true,
      },
      hostActionPort: {
        execute: (action) => {
          hostActions.push(action);
        },
      },
    });
    const document: ScreenDocument = {
      ...documentWith([{ type: 'static', id: 'status', name: 'status', initialValue: 'idle' }]),
      blueprint: {
        ...graphFromRules([
          {
            id: 'run-on-click',
            trigger: { type: 'material-event', componentId: 'button', eventName: 'valueClick' },
            actions: [
              {
                type: 'set-variable',
                variableId: 'status',
                value: { kind: 'literal', value: 'done' },
              },
              {
                type: 'emit-host-event',
                eventName: 'designer_blueprint_ran',
                payload: { kind: 'event-payload', path: ['value'] },
              },
              {
                type: 'host-action',
                actionId: 'open_detail',
                payload: { kind: 'literal', value: { id: 42 } },
              },
              {
                type: 'component-visibility',
                componentId: 'chart',
                operation: 'toggle',
              },
            ],
          },
        ]),
      },
    };

    expect(controller.render(document).ok).toBe(true);
    controller.handleMaterialEvent({
      componentId: 'button',
      type: 'base.text',
      name: 'valueClick',
      payload: { value: 'clicked' },
    });

    expect(renderer.calls).toEqual(['variables', 'render', 'variables', 'render', 'visibility']);
    expect(renderer.variables).toEqual([{ status: 'idle' }, { status: 'done' }]);
    expect(renderer.visibilityEffects).toEqual([[{ componentId: 'chart', operation: 'toggle' }]]);
    expect(hostEvents).toEqual([{ name: 'designer_blueprint_ran', payload: 'clicked' }]);
    expect(hostActions).toEqual([{ name: 'open_detail', payload: { id: 42 } }]);
    expect(diagnostics).toEqual([]);
  });

  it('exposes stable variable handles and dispatches data-updated rules', () => {
    const { controller, diagnostics } = createHarness(undefined, {
      runtimeContributions: {
        getResourceType: () => undefined,
        hasBlueprintCapability: () => true,
      },
    });
    const document: ScreenDocument = {
      ...documentWith([
        { type: 'static', id: 'status-id', name: 'status', initialValue: 'idle' },
        { type: 'static', id: 'mirror-id', name: 'mirror', initialValue: 'idle' },
      ]),
      blueprint: {
        ...graphFromRules([
          {
            id: 'mirror-status',
            trigger: {
              type: 'variable-event',
              variableId: 'status-id',
              eventName: 'data-updated',
            },
            actions: [
              {
                type: 'set-variable',
                variableId: 'mirror-id',
                value: { kind: 'variable', variableId: 'status-id' },
              },
            ],
          },
        ]),
      },
    };
    expect(controller.render(document).ok).toBe(true);
    const changes: unknown[] = [];
    const handle = controller.getVariable('status-id');
    const stop = handle?.onChange((value) => changes.push(value));

    expect(handle?.value).toBe('idle');
    expect(handle?.set('ready').ok).toBe(true);
    expect(handle?.value).toBe('ready');
    expect(controller.getVariable('mirror-id')?.value).toBe('ready');
    expect(changes).toEqual(['ready']);
    expect(controller.getVariable('missing')).toBeUndefined();
    stop?.();
    expect(diagnostics).toEqual([]);
  });

  it('keeps the canvas renderable but disables blueprint dispatch when capability compile fails', () => {
    const { controller, renderer, diagnostics } = createHarness(undefined, {
      runtimeContributions: {
        getResourceType: () => undefined,
        hasBlueprintCapability: () => false,
      },
    });
    const document: ScreenDocument = {
      ...documentWith([]),
      blueprint: {
        ...graphFromRules([
          {
            id: 'unsupported-visibility',
            trigger: { type: 'material-event', componentId: 'button', eventName: 'valueClick' },
            actions: [
              {
                type: 'component-visibility',
                componentId: 'chart',
                operation: 'hide',
              },
            ],
          },
        ]),
      },
    };

    expect(controller.render(document).ok).toBe(true);
    controller.handleMaterialEvent({
      componentId: 'button',
      type: 'base.text',
      name: 'valueClick',
      payload: null,
    });

    expect(renderer.calls).toEqual(['variables', 'render']);
    expect(renderer.visibilityEffects).toEqual([]);
    expect(diagnostics[0]?.[0]?.code).toBe('BLUEPRINT_CAPABILITY_UNAVAILABLE');
  });
});
