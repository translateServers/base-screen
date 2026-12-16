import type {
  ScreenComponentNode,
  ScreenDataSourceSource,
  ScreenDiagnostic,
  ScreenJsonObject,
  ScreenResourceExecutionContext,
  ScreenSourceDelivery,
} from '@base-screen/contracts';
import {
  type BaseScreenMaterialCatalog,
  validateBaseScreenMaterialProps,
} from '@base-screen/plugin-core';
import { BlueprintVisibilityController } from '../blueprint-visibility.js';
import { CanvasScopeController } from '../canvas-scope-layer.js';
import {
  DataSourceRuntime,
  type DataSourceRuntimeObserverEvent,
} from '../resource/data-source-runtime.js';
import { ResourceRequestCoordinator } from '../resource/request-coordinator.js';
import {
  SOURCE_SHARE_DATASET,
  SOURCE_SHARE_RESOURCE,
  SourceQueryPort,
  type SourceQueryRequest,
} from '../resource/source-query-port.js';
import type { CreateBaseScreenRendererOptions } from './renderer.js';
import { ComponentStateMemory } from './renderer-component-states.js';
import type {
  ComponentValidationCache,
  MountedMaterial,
  RenderCandidate,
} from './renderer-types.js';

export interface RendererState {
  readonly options: CreateBaseScreenRendererOptions;
  catalog: BaseScreenMaterialCatalog;
  mounted: Map<string, MountedMaterial>;
  candidates: Map<string, RenderCandidate>;
  /** 当前文档每个组件含祖先容器合成的透明度，由 render() 重算。 */
  opacities: ReadonlyMap<string, number>;
  document: import('@base-screen/contracts').ScreenDocument | undefined;
  lastValidatedInput: import('@base-screen/contracts').ScreenDocument | undefined;
  validationCache: ComponentValidationCache;
  /**
   * 解析结果里的组件 → 宿主传入的组件。文档解析对首次出现的组件引用做克隆、对上一份输入里已有的
   * 引用原样复用，同一个输入组件因此在相邻两次渲染里先是克隆、后是它本身。model 重赋值守卫按
   * 输入组件判定，未变组件才不会在下一次渲染被白白重写一遍。
   */
  readonly componentSources: WeakMap<ScreenComponentNode, ScreenComponentNode>;
  variables: ScreenJsonObject;
  dataSuspended: boolean;
  disposed: boolean;
  interactive: boolean;
  coordinator: ResourceRequestCoordinator<SourceQueryRequest> | undefined;
  readonly sourceQueries: SourceQueryPort;
  /** 数据源实例运行时：请求身份、缓存、代际的唯一所有者。 */
  readonly dataSources: DataSourceRuntime;
  readonly visibility: BlueprintVisibilityController;
  /** 从画布运行时；设计态不建页面层与浮层。 */
  readonly subCanvases: CanvasScopeController;
  /** 组件状态的会话记忆：判定结果、蓝图设置与最近一次生效的状态。 */
  readonly componentStates: ComponentStateMemory;
  /** 实例状态变化后由 Renderer 注入的重投影钩子（构造期先给空实现）。 */
  onDataSourceChanged: (dataSourceId: string) => void;
  /** 切页后按同一文档重新渲染；由 Renderer 注入。 */
  requestRender: () => void;
}

export function createRendererState(options: CreateBaseScreenRendererOptions): RendererState {
  if (!isResourceTimeoutValid(options.resourceTimeoutMs ?? 15_000)) {
    throw new RangeError('resourceTimeoutMs must be an integer between 100 and 60000.');
  }
  const sourceQueries = new SourceQueryPort(
    options.resourcePort,
    options.datasetPort,
    options.hostCatalogPort,
  );
  let state!: RendererState;
  const coordinator =
    options.resourcePort !== undefined ||
    options.datasetPort !== undefined ||
    options.hostCatalogPort !== undefined
      ? new ResourceRequestCoordinator<SourceQueryRequest>(
          {
            resolve: (request, resolveOptions) => sourceQueries.query(request, resolveOptions),
          },
          (shareScope) => isShareableSource(shareScope, options),
          options.resourceTimeoutMs ?? 15_000,
        )
      : undefined;
  const dataSources = new DataSourceRuntime({
    sourcePort: sourceQueries,
    coordinator,
    isSuspended: () => state.dataSuspended,
    createExecutionContext: (context, dataSourceId) =>
      createExecutionContext(state, dataSourceId, context),
    emit: (event) => emitDataSourceEvent(state, event),
    onChanged: (dataSourceId) => state.onDataSourceChanged(dataSourceId),
    validateParams: (source, params) => validateHostResourceParams(state, source, params),
    push: {
      // 设计态不订阅：push 实例在画布上只做一次 authoring preview 拉取。
      enabled: options.mode !== 'design',
      delivery: (source) => pushDeliveryOf(state, source),
      snapshotTimeoutMs: options.resourceTimeoutMs ?? 15_000,
      onWarning: (item) => options.onDiagnostic?.(item),
    },
  });
  state = {
    options,
    catalog: options.catalog,
    mounted: new Map(),
    candidates: new Map(),
    opacities: new Map(),
    document: undefined,
    lastValidatedInput: undefined,
    validationCache: { entries: new Map() },
    componentSources: new WeakMap(),
    variables: {},
    dataSuspended: false,
    disposed: false,
    interactive: options.interactive,
    coordinator,
    sourceQueries,
    dataSources,
    visibility: new BlueprintVisibilityController(options.root),
    subCanvases: new CanvasScopeController({
      root: options.root,
      enabled: options.mode !== 'design',
      onChange: options.onCanvasChange,
      requestRender: () => state.requestRender(),
      onTransitionLimit: () =>
        options.onDiagnostic?.({
          severity: 'error',
          code: 'PLUGIN_CORE_RENDER_FAILED',
          path: ['subCanvases'],
          message: 'Nested canvas transitions exceeded the runtime safety limit.',
        }),
      ...(options.initialPageId === undefined ? {} : { initialPageId: options.initialPageId }),
    }),
    componentStates: new ComponentStateMemory(),
    onDataSourceChanged: () => {},
    requestRender: () => {},
  };
  return state;
}

/**
 * 数据源请求的共享范围由来源决定：
 * - `dataset`：只有数据集端口显式声明 `queryScope:'dataset'` 才共享；
 * - `host-resource`：按贡献声明的 `queryScope:'resource'`（声明缺失时按资源域处理）；
 * - `host-catalog` / `url-query`：恒不共享。
 *
 * 注意请求键已含实例 id，因此共享只在「同一实例的同一请求重复发起」时才有意义——
 * 那是 `DataSourceRuntime` 自己要挡掉的情况。这里保留协调器的共享语义是为了维持
 * 宿主声明的可观察行为，不是靠它去合并两个不同实例。
 */
function isShareableSource(shareScope: string, options: CreateBaseScreenRendererOptions): boolean {
  if (shareScope === SOURCE_SHARE_DATASET) {
    return options.datasetPort?.queryScope === 'dataset';
  }
  if (shareScope === SOURCE_SHARE_RESOURCE) return true;
  return false;
}

/** 宿主资源类型参数门控：configSchema 不通过时实例直接失败，不发请求。 */
function validateHostResourceParams(
  state: RendererState,
  source: ScreenDataSourceSource,
  params: ScreenJsonObject,
): ScreenDiagnostic | undefined {
  if (source.kind !== 'host-resource') return undefined;
  const index = state.options.contributionIndex;
  if (index === undefined) return undefined;
  const resourceType = index.getResourceType(source.resourceType);
  if (resourceType === undefined) {
    return {
      severity: 'error',
      code: 'HOST_RESOURCE_FAILED',
      path: [],
      message: 'Host resource type is not enabled by an active plugin contribution.',
    };
  }
  const validated = validateBaseScreenMaterialProps(params, resourceType.configSchema);
  if (validated.ok) return undefined;
  return {
    severity: 'error',
    code: 'HOST_RESOURCE_FAILED',
    path: [],
    message: 'Host resource request failed.',
  };
}

/**
 * 来源的推送能力：
 * - `host-resource`：以插件贡献的 `delivery.push` 为准；宿主没有提供贡献索引时不做类型门控
 *   （与 configSchema 门控同一口径），只看端口是否实现了 `subscribe`；
 * - `host-catalog`：渲染器拿不到目录项描述，运行时只看端口是否实现了 `subscribe`，
 *   `ScreenHostCatalogDescriptor.delivery` 由设计器在作者面门控；
 * - `dataset` / `url-query`：不支持。
 */
function pushDeliveryOf(
  state: RendererState,
  source: ScreenDataSourceSource,
): ScreenSourceDelivery['push'] | undefined {
  if (source.kind === 'host-resource') {
    const index = state.options.contributionIndex;
    if (index === undefined) return {};
    return index.getResourceType(source.resourceType)?.delivery?.push;
  }
  if (source.kind === 'host-catalog') return {};
  return undefined;
}

export function emitDataSourceEvent(
  state: RendererState,
  event: DataSourceRuntimeObserverEvent,
): void {
  const observer = state.options.observer;
  if (observer === undefined) return;
  try {
    observer({
      type: event.type,
      requestId: event.requestId ?? `${event.dataSourceId}:${event.resourceType}:cancel`,
      componentId: event.componentId,
      resourceType: event.resourceType,
      resourceId: event.resourceId,
      context: event.context,
      durationMs: event.startedAt === undefined ? 0 : Date.now() - event.startedAt,
      ...(event.fieldCount === undefined ? {} : { fieldCount: event.fieldCount }),
      ...(event.rowCount === undefined ? {} : { rowCount: event.rowCount }),
      ...(event.code === undefined ? {} : { code: event.code }),
      ...(event.cursor === undefined ? {} : { cursor: event.cursor }),
      ...(event.connection === undefined ? {} : { connection: event.connection }),
    });
  } catch {
    // Observer failures are isolated from rendering.
  }
}

export function createExecutionContext(
  state: RendererState,
  _dataSourceId: string,
  context: { readonly trigger: string; readonly traceId: string },
): ScreenResourceExecutionContext {
  return {
    instanceId: state.options.instanceId ?? 'renderer',
    mode: state.options.executionMode ?? 'viewer',
    trigger: context.trigger as ScreenResourceExecutionContext['trigger'],
    traceId: context.traceId,
    ...(state.options.projectId === undefined ? {} : { projectId: state.options.projectId }),
    ...(state.options.documentRevision === undefined
      ? {}
      : { documentRevision: state.options.documentRevision }),
  };
}

export function defaultExecutionContext(state: RendererState): ScreenResourceExecutionContext {
  return createExecutionContext(state, '', { trigger: 'manual', traceId: '' });
}

function isResourceTimeoutValid(value: number): boolean {
  return Number.isInteger(value) && value >= 100 && value <= 60_000;
}
