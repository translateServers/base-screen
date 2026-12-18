import type {
  BaseScreenMaterialCatalog,
  BaseScreenMaterialConstructor,
} from '@base-screen/plugin-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { graphFromRules } from '../__fixtures__/blueprint-graph.js';
import {
  component,
  createDeferredResourcePort,
  createHostResourceCatalog,
  createImmediateResourcePort,
  createVariablePort,
  createViewerHarness,
  document,
  flush,
  hostSource,
  hostVariable,
  inlineVariable,
  resolveAll,
} from './__fixtures__/viewer-test-harness.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('BaseScreenViewerElement refresh and variable behavior', () => {
  it('updates complete document frames without aborting shared requests or replacing mounted materials', async () => {
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const initial = document([component('a', hostSource('orders'))], [inlineVariable('north')]);
    const { viewer, mount } = await createViewerHarness({
      catalog,
      document: initial,
      resourcePort: resources.port,
    });
    await flush();

    const elementA = mount.children[0]!;
    const request = resources.requests[0]!;
    const next = document(
      [{ ...component('a', hostSource('orders')), position: { x: 24, y: 0 } }, component('b')],
      [inlineVariable('east')],
    );
    const updated = viewer.updateDocumentFrame(next);
    expect(updated.ok).toBe(true);
    await flush();

    expect(viewer.document).toEqual(updated.ok ? updated.value : undefined);
    expect(mount.children).toHaveLength(2);
    expect(mount.children.find((element) => element.dataset.baseScreenComponentId === 'a')).toBe(
      elementA,
    );
    expect(resources.requests).toHaveLength(1);
    expect(request.aborted).toBe(false);
    expect(viewer.getVariable('region')?.value).toBe('east');

    request.resolveRequest({ ok: true, value: { rows: [{ id: 1 }] }, diagnostics: [] });
    await flush();
    expect(elementA.model?.dataState.status).toBe('ready');
    viewer.unload();
  });

  it('keeps a host-updated inline variable while accepting later document frames', async () => {
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const initial = document([component('a')], [inlineVariable('north')]);
    const { viewer } = await createViewerHarness({
      catalog,
      document: initial,
      resourcePort: resources.port,
    });
    const changed = viewer.getVariable('region')?.set('south');
    expect(changed?.ok).toBe(true);

    const updated = viewer.updateDocumentFrame(
      document([component('a')], [inlineVariable('east')]),
    );
    expect(updated.ok).toBe(true);
    expect(viewer.getVariable('region')?.value).toBe('south');
    viewer.unload();
  });

  it('rejects writes through a stale variable handle after a frame drops the variable', async () => {
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const initial = document([component('a')], [inlineVariable('north')]);
    const { viewer } = await createViewerHarness({
      catalog,
      document: initial,
      resourcePort: resources.port,
    });
    const handle = viewer.getVariable('region');
    expect(handle?.value).toBe('north');

    const updated = viewer.updateDocumentFrame(document([component('a')]));
    expect(updated.ok).toBe(true);
    expect(viewer.getVariable('region')).toBeUndefined();
    expect(handle?.value).toBeNull();
    const written = handle?.set('south');
    expect(written?.ok).toBe(false);
    expect(written?.diagnostics[0]?.code).toBe('PLUGIN_CORE_LIFECYCLE_INVALID');
    expect(written?.diagnostics[0]?.path).toEqual(['variables', 'region']);
    viewer.unload();
  });

  it('rejects an invalid document frame without replacing the current document or material', async () => {
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const initial = document([component('a', hostSource('orders'))]);
    const { viewer, mount } = await createViewerHarness({
      catalog,
      document: initial,
      resourcePort: resources.port,
    });
    await flush();

    const current = viewer.document;
    const element = mount.children[0];
    const invalid = document([component('a'), component('a')]);
    const result = viewer.updateDocumentFrame(invalid);

    expect(result.ok).toBe(false);
    expect(viewer.document).toBe(current);
    expect(mount.children).toEqual([element]);
    expect(resources.requests).toHaveLength(1);
    expect(resources.requests[0]?.aborted).toBe(false);
    viewer.unload();
  });

  it('skips catalog-incompatible streamed components while applying the rest of the frame', async () => {
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const initial = document([component('a')]);
    const { viewer, mount } = await createViewerHarness({
      catalog,
      document: initial,
      resourcePort: resources.port,
    });
    await flush();

    const unsupported = { ...component('unsupported'), type: 'base.unsupported' };
    const updated = viewer.updateDocumentFrame(document([component('a'), unsupported]));
    expect(updated.ok).toBe(true);
    expect(updated.diagnostics.some((item) => item.code === 'PLUGIN_CORE_IDENTITY_INVALID')).toBe(
      true,
    );
    await flush();

    expect(viewer.document?.components.map((item) => item.id)).toEqual(['a', 'unsupported']);
    expect(mount.children.map((element) => element.dataset.baseScreenComponentId)).toEqual(['a']);
    viewer.unload();
  });

  it('refreshes catalog without resetting the document, mounted material or in-flight resource', async () => {
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document([component('a', hostSource('orders'))]);
    const { viewer, mount } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
    });
    await flush();
    const element = mount.children[0];
    const next = createHostResourceCatalog();
    expect(viewer.refreshCatalog(next).ok).toBe(true);
    expect(viewer.catalog).toBe(next);
    expect(viewer.document).toBe(screen);
    expect(mount.children[0]).toBe(element);
    expect(resources.requests).toHaveLength(1);
    expect(resources.requests[0]?.aborted).toBe(false);
    viewer.unload();
  });

  it('rejects an incompatible catalog before changing mounted material and restores render failures', async () => {
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document([component('a', hostSource('orders'))]);
    const { viewer, mount } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
    });
    await flush();
    const original = mount.children[0];
    const missing: BaseScreenMaterialCatalog = {
      get: () => undefined,
      has: () => false,
      list: () => [],
    };
    expect(viewer.refreshCatalog(missing).ok).toBe(false);
    expect(viewer.catalog).toBe(catalog);
    expect(mount.children[0]).toBe(original);
    const entry = catalog.get('base.test')!;
    class BrokenMaterial {
      constructor() {
        throw new Error('broken material');
      }
    }
    const brokenEntry = {
      ...entry,
      constructor: BrokenMaterial as unknown as BaseScreenMaterialConstructor,
    };
    const broken: BaseScreenMaterialCatalog = {
      get: () => brokenEntry,
      has: () => true,
      list: () => [brokenEntry],
    };
    const failed = viewer.refreshCatalog(broken);
    expect(failed.ok).toBe(false);
    expect(failed.diagnostics.some((item) => item.code === 'PLUGIN_CORE_RENDER_FAILED')).toBe(true);
    expect(viewer.catalog).toBe(catalog);
    expect(viewer.document).toBe(screen);
    expect(mount.children).toHaveLength(1);
    expect(mount.children[0]?.model?.componentId).toBe('a');
    expect(resources.requests).toHaveLength(1);
    expect(viewer.refreshCatalog(createHostResourceCatalog()).ok).toBe(true);
    viewer.unload();
  });
  it('starts every current resource exactly once after host variables resolve', async () => {
    const variables = createVariablePort({ region: 'north' }, true);
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document(
      [
        component(
          'a',
          hostSource('orders', { region: { kind: 'variable', variableId: 'region' } }),
        ),
        component('b', hostSource('products')),
      ],
      [hostVariable('region', 'region')],
    );
    await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
    });

    // Variables are still pending: no resource query may fire yet.
    expect(variables.requests).toHaveLength(1);
    expect(resources.requests).toHaveLength(0);

    variables.requests[0]!.resolveRequest({
      ok: true,
      value: 'north',
      diagnostics: [],
    });
    await flush();

    // Both resources start, exactly one resolve per component, with the
    // evaluated variable value baked into the request params.
    expect(resources.requests).toHaveLength(2);
    expect(resources.requests.map((request) => request.request.dataSourceId).sort()).toEqual([
      'data-source-a',
      'data-source-b',
    ]);
    expect(
      resources.requests.find((request) => request.request.dataSourceId === 'data-source-a')
        ?.request.params,
    ).toEqual({ region: 'north' });
  });

  it.each(['initial', 'replacement'] as const)(
    'keeps component requests deferred while refreshing the catalog during %s document variables',
    async (mode) => {
      const variables = createVariablePort({ region: 'north' }, true);
      const resources = createDeferredResourcePort();
      const catalog = createHostResourceCatalog();
      const screen = document(
        [
          component(
            'b',
            hostSource('orders', { region: { kind: 'variable', variableId: 'region' } }),
          ),
        ],
        [hostVariable('region', 'region')],
      );
      const { viewer, mount } = await createViewerHarness({
        catalog,
        document:
          mode === 'initial'
            ? screen
            : document(
                [component('old')],
                [
                  {
                    id: 'region',
                    name: 'region',
                    initialValue: 'south',
                    controlled: false,
                    value: { kind: 'inline', value: 'south' },
                  },
                ],
              ),
        resourcePort: resources.port,
        variablePort: variables.port,
      });
      if (mode === 'replacement') viewer.document = screen;
      expect(variables.requests).toHaveLength(1);
      expect(resources.requests).toHaveLength(0);
      const mountedBefore = [...mount.children];

      expect(viewer.refreshCatalog({} as BaseScreenMaterialCatalog).ok).toBe(false);
      expect(
        viewer.refreshCatalog({ get: () => undefined, has: () => false, list: () => [] }).ok,
      ).toBe(false);
      expect(viewer.catalog).toBe(catalog);
      const next = createHostResourceCatalog();
      expect(viewer.refreshCatalog(next).ok).toBe(true);
      expect(viewer.catalog).toBe(next);
      expect(viewer.document).toBe(screen);
      await flush();
      expect(variables.requests).toHaveLength(1);
      expect(variables.requests[0]!.aborted).toBe(false);
      expect(resources.requests).toHaveLength(0);
      expect(mount.children).toEqual(mountedBefore);

      variables.requests[0]!.resolveRequest({ ok: true, value: 'north', diagnostics: [] });
      await flush();
      expect(variables.requests).toHaveLength(1);
      expect(resources.requests).toHaveLength(1);
      expect(resources.requests[0]!.request.params).toEqual({ region: 'north' });
      expect(resources.requests[0]!.request.dataSourceId).toBe('data-source-b');
      expect(mount.children).toHaveLength(1);
      expect(mount.children[0]?.model?.componentId).toBe('b');
      viewer.unload();
    },
  );

  it('refreshData() refreshes all current resources without remounting materials', async () => {
    const variables = createVariablePort({ region: 'north' });
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document([
      component('a', hostSource('orders')),
      component('b', hostSource('products')),
    ]);
    const { viewer, mount } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
    });
    await flush();

    expect(resources.requests).toHaveLength(2);
    const elementA = mount.children.find(
      (element) => element.dataset.baseScreenComponentId === 'a',
    )!;
    const elementB = mount.children.find(
      (element) => element.dataset.baseScreenComponentId === 'b',
    )!;
    resolveAll(resources.requests);
    await flush();
    expect(elementA.model?.dataState.status).toBe('ready');
    expect(elementB.model?.dataState.status).toBe('ready');

    viewer.refreshData();
    await flush();

    // The full refresh re-issues every current host resource (2 more resolves)
    // while the same material elements stay mounted and keep their ready state
    // (no global suspend-induced loading reset).
    expect(resources.requests).toHaveLength(4);
    expect(mount.children).toHaveLength(2);
    expect(mount.children[0]).toBe(elementA);
    expect(mount.children[1]).toBe(elementB);
    expect(elementA.model?.dataState.status).toBe('ready');
    expect(elementB.model?.dataState.status).toBe('ready');
    expect(resources.requests.some((request) => request.aborted)).toBe(false);
  });

  it('refreshData(componentId) only refreshes the target and leaves others ready', async () => {
    const variables = createVariablePort({ region: 'north' });
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document(
      [
        component(
          'a',
          hostSource('orders', { region: { kind: 'variable', variableId: 'region' } }),
        ),
        component('b', hostSource('products')),
      ],
      [hostVariable('region', 'region')],
    );
    const { viewer, mount } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
    });
    await flush();

    expect(resources.requests).toHaveLength(2);
    resolveAll(resources.requests);
    await flush();
    const elementB = mount.children.find(
      (element) => element.dataset.baseScreenComponentId === 'b',
    )!;
    const bRequestCount = resources.requests.filter(
      (request) => request.request.dataSourceId === 'data-source-b',
    ).length;

    viewer.refreshData('a');
    await flush();

    // Only the target component gets a new resolve; the sibling keeps its
    // ready state, is never aborted, and never calls resourcePort again.
    const afterRefresh = resources.requests.slice(2);
    expect(afterRefresh.map((request) => request.request.dataSourceId)).toEqual(['data-source-a']);
    expect(
      resources.requests.filter((request) => request.request.dataSourceId === 'data-source-b'),
    ).toHaveLength(bRequestCount);
    expect(
      resources.requests
        .filter((request) => request.request.dataSourceId === 'data-source-b')
        .every((request) => !request.aborted),
    ).toBe(true);
    expect(elementB.model?.dataState.status).toBe('ready');
  });

  it('a targeted refresh with an unknown component id produces zero calls', async () => {
    const variables = createVariablePort({ region: 'north' });
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document(
      [
        component(
          'a',
          hostSource('orders', { region: { kind: 'variable', variableId: 'region' } }),
        ),
      ],
      [hostVariable('region', 'region')],
    );
    const { viewer } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
    });
    await flush();

    const variableCalls = variables.requests.length;
    const resourceCalls = resources.requests.length;
    expect(variableCalls).toBe(1);
    expect(resourceCalls).toBe(1);

    viewer.refreshData('ghost');

    expect(variables.requests).toHaveLength(variableCalls);
    expect(resources.requests).toHaveLength(resourceCalls);
  });

  it('repeated refreshes of the same target while pending coalesce without cancelling', async () => {
    const variables = createVariablePort({ region: 'north' }, true);
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document(
      [
        component(
          'a',
          hostSource('orders', { region: { kind: 'variable', variableId: 'region' } }),
        ),
      ],
      [hostVariable('region', 'region')],
    );
    const { viewer } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
    });

    expect(variables.requests).toHaveLength(1);
    variables.requests[0]!.resolveRequest({
      ok: true,
      value: 'north',
      diagnostics: [],
    });
    await flush();
    expect(resources.requests).toHaveLength(1);
    const firstRequest = resources.requests[0]!;

    // The first refresh starts a fresh variable resolution; the second
    // refresh of the same target coalesces into the pending work instead of
    // cancelling and restarting the current target request.
    viewer.refreshData('a');
    viewer.refreshData('a');
    expect(variables.requests).toHaveLength(2);
    expect(resources.requests).toHaveLength(1);

    variables.requests[1]!.resolveRequest({
      ok: true,
      value: 'north',
      diagnostics: [],
    });
    await flush();

    expect(resources.requests).toHaveLength(1);
    expect(firstRequest.aborted).toBe(false);
    expect(firstRequest.signal.aborted).toBe(false);

    // Once the pending request settles, a fresh refresh re-issues exactly once
    // after its own variable resolution completes.
    firstRequest.resolveRequest({ ok: true, value: { ready: true }, diagnostics: [] });
    await flush();
    viewer.refreshData('a');
    expect(variables.requests).toHaveLength(3);
    variables.requests[2]!.resolveRequest({
      ok: true,
      value: 'north',
      diagnostics: [],
    });
    await flush();
    expect(resources.requests).toHaveLength(2);
    expect(resources.requests[1]!.aborted).toBe(false);
  });

  it('a changed evaluated param cancels the old request and re-fetches the new identity', async () => {
    const variables = createVariablePort({ region: 'north' });
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document(
      [
        component(
          'a',
          hostSource('orders', { region: { kind: 'variable', variableId: 'region' } }),
        ),
      ],
      [hostVariable('region', 'region')],
    );
    const { viewer } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
    });
    await flush();

    expect(resources.requests).toHaveLength(1);
    expect(resources.requests[0]!.request.params).toEqual({ region: 'north' });

    // The host variable changes; a targeted refresh re-evaluates the params,
    // which changes the raw query identity: the old generation is cancelled
    // and a new request starts with the new params.
    variables.values.region = 'south';
    viewer.refreshData('a');
    await flush();

    expect(resources.requests).toHaveLength(2);
    expect(resources.requests[0]!.aborted).toBe(true);
    expect(resources.requests[1]!.request.params).toEqual({ region: 'south' });
    expect(resources.requests[1]!.aborted).toBe(false);
  });

  it('refreshData object form: targeted refresh with trigger and traceId', async () => {
    const variables = createVariablePort({ region: 'north' });
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document(
      [
        component(
          'a',
          hostSource('orders', { region: { kind: 'variable', variableId: 'region' } }),
        ),
        component('b', hostSource('products')),
      ],
      [hostVariable('region', 'region')],
    );
    const { viewer } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
    });
    await flush();
    expect(resources.requests).toHaveLength(2);
    resolveAll(resources.requests);
    await flush();

    viewer.refreshData({ componentId: 'a', trigger: 'polling', traceId: 'trace-1' });
    await flush();
    const afterRefresh = resources.requests.slice(2);
    expect(afterRefresh.map((request) => request.request.dataSourceId)).toEqual(['data-source-a']);
    resolveAll(resources.requests.slice(2));
    await flush();

    viewer.refreshData({});
    await flush();
    const fullRefresh = resources.requests.slice(3);
    expect(fullRefresh.map((request) => request.request.dataSourceId).sort()).toEqual([
      'data-source-a',
      'data-source-b',
    ]);

    viewer.refreshData({ componentId: 'ghost', trigger: 'polling', traceId: 'trace-2' });
    await flush();
    expect(resources.requests.length).toBe(5);
    viewer.unload();
  });

  it('refreshData object form: unknown component id produces zero calls', async () => {
    const variables = createVariablePort({ region: 'north' });
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document(
      [component('a', hostSource('orders'))],
      [hostVariable('region', 'region')],
    );
    const { viewer } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
    });
    await flush();
    resolveAll(resources.requests);
    await flush();

    viewer.refreshData({ componentId: 'missing', trigger: 'manual' });
    await flush();
    expect(resources.requests).toHaveLength(1);
    viewer.unload();
  });

  it('a failing host variable falls back to initialValue instead of blocking the screen', async () => {
    const variables = createVariablePort({}, true);
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document(
      [
        component(
          'a',
          hostSource('orders', { region: { kind: 'variable', variableId: 'region' } }),
        ),
      ],
      [hostVariable('region', 'region')],
    );
    const { viewer } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
    });
    await flush();
    expect(variables.requests).toHaveLength(1);

    // 变量实例失败：变量回落 initialValue（不是 undefined），组件照常取数。
    variables.requests[0]!.resolveRequest({
      ok: false,
      diagnostics: [
        { severity: 'error', code: 'HOST_RESOURCE_UNAVAILABLE', path: [], message: 'down' },
      ],
    });
    await flush();

    expect(viewer.getVariable('region')?.value).toBeNull();
    expect(resources.requests).toHaveLength(1);
    expect(resources.requests[0]!.request.params).toEqual({ region: null });
  });

  it('a variable change only re-queries the components whose params depend on it', async () => {
    const variables = createVariablePort({ region: 'north', page: 1 });
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog(['change']);
    const screen = document(
      [
        component(
          'a',
          hostSource('orders', { region: { kind: 'variable', variableId: 'region' } }),
        ),
        component('b', hostSource('products', { page: { kind: 'variable', variableId: 'page' } })),
        component('trigger'),
      ],
      [
        // region 由蓝图写入 ⇒ inline（派生变量拒写）；page 仍是宿主派生值。
        {
          id: 'region',
          name: 'region',
          initialValue: 'north',
          controlled: false,
          value: { kind: 'inline' as const, value: 'north' },
        },
        hostVariable('page', 'page'),
      ],
      {
        ...graphFromRules([
          {
            id: 'set-region',
            trigger: { type: 'material-event', componentId: 'trigger', eventName: 'change' },
            actions: [
              {
                type: 'set-variable',
                variableId: 'region',
                value: { kind: 'literal', value: 'south' },
              },
            ],
          },
        ]),
      },
    );
    const { mount } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
      runtimeContributions: {
        getResourceType: (resourceType: string) =>
          resourceType === 'dataset'
            ? {
                kind: 'dataResourceType' as const,
                id: 'dataset',
                name: 'Dataset',
                configSchema: {
                  kind: 'object' as const,
                  properties: {
                    region: { kind: 'string' as const },
                    page: { kind: 'number' as const },
                  },
                  required: [],
                },
              }
            : undefined,
        hasBlueprintCapability: () => true,
      },
    });
    await flush();

    expect(resources.requests).toHaveLength(2);
    const aRequest = resources.requests.find(
      (request) => request.request.dataSourceId === 'data-source-a',
    )!;
    const bRequest = resources.requests.find(
      (request) => request.request.dataSourceId === 'data-source-b',
    )!;
    // Keep 'a' in flight so the identity change aborts its generation; settle
    // 'b' so it reaches ready.
    bRequest.resolveRequest({ ok: true, value: { ready: true }, diagnostics: [] });
    await flush();
    const elementB = mount.children.find(
      (element) => element.dataset.baseScreenComponentId === 'b',
    )!;
    expect(elementB.model?.dataState.status).toBe('ready');

    // A blueprint material event sets the 'region' variable. Only 'a', whose
    // params depend on 'region', re-queries; 'b' keeps its key, its request,
    // and its ready data state untouched.
    const trigger = mount.children.find(
      (element) => element.dataset.baseScreenComponentId === 'trigger',
    )!;
    trigger.fire({ name: 'change', payload: {} });
    await flush();

    const newRequests = resources.requests.slice(2);
    expect(newRequests).toHaveLength(1);
    expect(newRequests[0]!.request.dataSourceId).toBe('data-source-a');
    expect(newRequests[0]!.request.params).toEqual({ region: 'south' });
    expect(aRequest.aborted).toBe(true);
    expect(bRequest.aborted).toBe(false);
    expect(
      resources.requests.filter((request) => request.request.dataSourceId === 'data-source-b'),
    ).toHaveLength(1);
    expect(elementB.model?.dataState.status).toBe('ready');
  });

  it('a pending document change suspends the old resources and rejects late results', async () => {
    const variables = createVariablePort({ region: 'north' }, true);
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const oldDocument = document(
      [
        component(
          'old',
          hostSource('orders', { region: { kind: 'variable', variableId: 'region' } }),
        ),
      ],
      [hostVariable('region', 'region')],
    );
    const { viewer, mount } = await createViewerHarness({
      catalog,
      document: oldDocument,
      resourcePort: resources.port,
      variablePort: variables.port,
    });

    // The old document's variable resolves and its resource starts.
    expect(variables.requests).toHaveLength(1);
    variables.requests[0]!.resolveRequest({
      ok: true,
      value: 'north',
      diagnostics: [],
    });
    await flush();
    expect(resources.requests).toHaveLength(1);
    const oldRequest = resources.requests[0]!;

    // Replace the document while the new document's host variable is still
    // pending: the initial/document-change path must suspend the old resource
    // work (abort it) so it cannot resolve stale data under the new document.
    const newDocument = document(
      [
        component(
          'new',
          hostSource('products', { region: { kind: 'variable', variableId: 'region' } }),
        ),
      ],
      [hostVariable('region', 'region')],
    );
    viewer.document = newDocument;
    await flush();
    // 同变量、同来源 ⇒ 同一实例：切换文档命中实例缓存，不重复向宿主解析变量。
    expect(variables.requests).toHaveLength(1);
    expect(oldRequest.aborted).toBe(true);
    expect(oldRequest.signal.aborted).toBe(true);

    // 新文档立刻渲染（变量命中实例缓存）：旧挂载被拆掉，只剩新组件。
    expect(mount.children).toHaveLength(1);
    const elementNew = mount.children[0]!;
    expect(elementNew.dataset.baseScreenComponentId).toBe('new');
    expect(elementNew.model?.dataState.status).toBe('loading');

    // 旧请求的晚到结果被丢弃：既不能再挂到任何材料上，也不改写新结果。
    oldRequest.resolveRequest({ ok: true, value: { stale: true }, diagnostics: [] });
    await flush();
    expect(elementNew.model?.dataState.status).toBe('loading');

    // 新组件的请求按新参数取值。
    expect(resources.requests).toHaveLength(2);
    expect(resources.requests[1]!.request.dataSourceId).toBe('data-source-new');
    expect(resources.requests[1]!.request.params).toEqual({ region: 'north' });
    expect(resources.requests[1]!.aborted).toBe(false);
  });

  it('two viewer instances keep their resource and variable ports isolated', async () => {
    const variablesA = createVariablePort({ region: 'north' });
    const resourcesA = createDeferredResourcePort();
    const variablesB = createVariablePort({ region: 'south' });
    const resourcesB = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document(
      [
        component(
          'a',
          hostSource('orders', { region: { kind: 'variable', variableId: 'region' } }),
        ),
      ],
      [hostVariable('region', 'region')],
    );
    const harnessA = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resourcesA.port,
      variablePort: variablesA.port,
    });
    await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resourcesB.port,
      variablePort: variablesB.port,
    });
    await flush();

    expect(resourcesA.requests).toHaveLength(1);
    expect(resourcesB.requests).toHaveLength(1);
    expect(resourcesA.requests[0]!.request.params).toEqual({ region: 'north' });
    expect(resourcesB.requests[0]!.request.params).toEqual({ region: 'south' });

    // Settle the initial in-flight requests, then refresh viewer A only: A
    // re-issues its target while B's ports stay untouched.
    resolveAll(resourcesA.requests);
    resolveAll(resourcesB.requests);
    await flush();
    harnessA.viewer.refreshData('a');
    await flush();
    expect(resourcesA.requests).toHaveLength(2);
    expect(resourcesB.requests).toHaveLength(1);
    expect(variablesA.requests).toHaveLength(2);
    expect(variablesB.requests).toHaveLength(1);
  });

  it('a full polling refresh keeps polling and the same traceId for every component (RB2)', async () => {
    const variables = createVariablePort({ region: 'north' });
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document([
      component('a', hostSource('orders')),
      component('b', hostSource('products')),
    ]);
    const { viewer } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
    });
    await flush();
    expect(resources.requests).toHaveLength(2);
    resolveAll(resources.requests);
    await flush();

    viewer.refreshData({ trigger: 'polling', traceId: 'poll-trace-1' });
    await flush();

    // 全量轮询刷新：每个组件的 resolve 上下文都是 polling 且共享同一 traceId，
    // 任一组件都不消费/重置其他组件的 trigger/trace。
    const after = resources.requests.slice(2);
    expect(after.map((request) => request.request.dataSourceId).sort()).toEqual([
      'data-source-a',
      'data-source-b',
    ]);
    for (const request of after) {
      expect(request.context?.trigger).toBe('polling');
      expect(request.context?.traceId).toBe('poll-trace-1');
    }
    viewer.unload();
  });

  it('a manual refresh with a traceId keeps manual trigger and the traceId (RB2)', async () => {
    const variables = createVariablePort({ region: 'north' });
    const resources = createDeferredResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document([
      component('a', hostSource('orders')),
      component('b', hostSource('products')),
    ]);
    const { viewer } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
    });
    await flush();
    expect(resources.requests).toHaveLength(2);
    resolveAll(resources.requests);
    await flush();

    viewer.refreshData({ trigger: 'manual', traceId: 'manual-trace-1' });
    await flush();

    // 手动刷新同样携带 traceId（RB2）：manual trigger 下的 trace 不得被吞掉。
    const after = resources.requests.slice(2);
    expect(after.map((request) => request.request.dataSourceId).sort()).toEqual([
      'data-source-a',
      'data-source-b',
    ]);
    for (const request of after) {
      expect(request.context?.trigger).toBe('manual');
      expect(request.context?.traceId).toBe('manual-trace-1');
    }
    viewer.unload();
  });

  it('a refresh queued during an in-flight refresh keeps its own trigger and traceId (RB2)', async () => {
    const variables = createVariablePort({ region: 'north' }, true);
    const resources = createImmediateResourcePort();
    const catalog = createHostResourceCatalog();
    const screen = document(
      [component('a', hostSource('orders')), component('b', hostSource('products'))],
      [hostVariable('region', 'region')],
    );
    const { viewer } = await createViewerHarness({
      catalog,
      document: screen,
      resourcePort: resources.port,
      variablePort: variables.port,
    });

    // Initial load: the deferred variable resolves and both resources start.
    expect(variables.requests).toHaveLength(1);
    variables.requests[0]!.resolveRequest({
      ok: true,
      value: 'north',
      diagnostics: [],
    });
    await flush();
    expect(resources.requests).toHaveLength(2);
    expect(resources.requests.every((request) => request.context?.trigger === 'initial')).toBe(
      true,
    );

    // 一次手动刷新：数据源实例按 manual + 自己的 traceId 重新取数。
    viewer.refreshData({ trigger: 'manual', traceId: 'manual-trace-1' });
    expect(variables.requests).toHaveLength(2);
    await flush();
    const manual = resources.requests.slice(2);
    expect(manual).toHaveLength(2);
    expect(manual.every((request) => request.context?.trigger === 'manual')).toBe(true);
    expect(manual.every((request) => request.context?.traceId === 'manual-trace-1')).toBe(true);
    for (const request of manual) {
      request.resolveRequest({ ok: true, value: { ready: true }, diagnostics: [] });
    }
    await flush();

    // 随后的 polling 刷新带自己的 trigger/trace：每次调用独立派生上下文，
    // 不再有「排队等上一轮变量解析」的窗口。
    const baseline = resources.requests.length;
    viewer.refreshData({ trigger: 'polling', traceId: 'poll-trace-2' });
    await flush();
    const polling = resources.requests.slice(baseline);
    expect(polling).toHaveLength(2);
    expect(polling.every((request) => request.context?.trigger === 'polling')).toBe(true);
    expect(polling.every((request) => request.context?.traceId === 'poll-trace-2')).toBe(true);
    viewer.unload();
  });
});
