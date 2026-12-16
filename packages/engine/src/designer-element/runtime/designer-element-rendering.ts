import {
  readScreenVariableRecord,
  type ScreenDocument,
  type ScreenJsonObject,
  type ScreenJsonValue,
  type ScreenParseResult,
} from '@base-screen/contracts';
import { getScreenComponentBounds } from '@base-screen/core';
import {
  type BaseScreenCanvasChange,
  type BaseScreenMaterialEvent,
  type BaseScreenRenderer,
  createBaseScreenRenderer,
} from '@base-screen/renderer';
import { renderDesignerInteractionPanel } from '../../browser/dom/designer-interaction-dom.js';
import { renderDesignerLeftPanelGroups } from '../../browser/dom/designer-left-panel-groups-dom.js';
import {
  type DesignerOffscreenIndicatorInput,
  renderDesignerOffscreenIndicator,
} from '../../browser/dom/designer-offscreen-indicator-dom.js';
import { renderDesignerSelection } from '../../browser/dom/designer-selection-dom.js';
import {
  createDesignerWorkspace,
  populateMaterialLibrary,
  renderMaterialLibraryState,
} from '../../browser/dom/workspace/designer-workspace.js';
import {
  adoptDesignerStyleSheets,
  createDesignerStyle,
} from '../../browser/styles/designer-style.js';
import {
  designerCanvasPointToClientPoint,
  getDesignerCanvasBounds,
} from '../../browser/viewport/designer-canvas-coordinates.js';
import {
  BASE_SCREEN_MATERIAL_LIBRARY_ACTION_EVENT,
  type BaseScreenMaterialLibraryAction,
  type BaseScreenMaterialLibraryActionEventDetail,
} from '../../common/operations/material-library/material-library-state.js';
import { DESIGNER_UI_TEXT } from '../../common/ui-text/designer-ui-text.js';
import { getDesignerGeometryDocument } from './designer-element-geometry.js';
import { renderSampleMarks } from './designer-element-sample-data.js';
import { cancelDesignerSkeletonTimeout } from './designer-element-skeleton.js';
import {
  type DesignerElementHost,
  type DesignerElementState,
  getDesignerElementState,
} from './designer-element-state.js';

export function initialize(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  if (
    !element.isConnected ||
    elementState.catalog === undefined ||
    elementState.renderer !== undefined
  ) {
    return;
  }
  const shadow = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
  // 运行时已就绪：骨架的兜底计时到此为止，迟到的超时不得覆盖真实界面。
  cancelDesignerSkeletonTimeout(element);
  // 若骨架已经先画过，完整初始化只同步搭壳与控制台，物料库与画布渲染拆到后续帧。
  const deferHydration = elementState.skeletonShown;
  elementState.skeletonShown = false;
  // 优先挂共享构造样式表（多实例单一 CSSOM 副本）；环境不支持时回退 style 元素。
  const styleFallback = adoptDesignerStyleSheets(shadow)
    ? []
    : [createDesignerStyle(element.ownerDocument)];
  shadow.replaceChildren(
    ...styleFallback,
    createDesignerWorkspace(
      element.ownerDocument,
      elementState.resolvedMaterialLibraryItems,
      elementState.toolMaterialTypes,
      elementState.materialLibraryState,
      elementState.materialLibraryGrouping,
      elementState.leftPanelGroups,
      deferHydration,
      elementState.runtime.listMaterialLibraryFragmentItems(element),
    ),
  );
  if (!deferHydration) {
    elementState.panelController.refreshMaterialLibrary(
      shadow.querySelector<HTMLElement>('.designer'),
    );
  }
  elementState.viewportElement = shadow.querySelector<HTMLDivElement>('[data-viewport]')!;
  elementState.canvas = shadow.querySelector<HTMLDivElement>('[data-canvas]')!;
  elementState.selection = shadow.querySelector<HTMLDivElement>('[data-selection]')!;
  elementState.offscreenArrow =
    shadow.querySelector<HTMLButtonElement>('[data-offscreen-arrow]') ?? undefined;
  elementState.properties = shadow.querySelector<HTMLDivElement>('[data-properties]')!;
  elementState.dataPanel = shadow.querySelector<HTMLDivElement>('[data-inspector-pane="data"]')!;
  elementState.interactionPanel = shadow.querySelector<HTMLDivElement>(
    '[data-inspector-pane="interaction"]',
  )!;
  elementState.statusFeedback = shadow.querySelector<HTMLElement>('[data-status-feedback]')!;
  elementState.contextMenu = shadow.querySelector<HTMLElement>('[data-context-menu]')!;
  elementState.notificationController.connect(
    shadow.querySelector<HTMLElement>('[data-notifications]')!,
  );
  elementState.tooltipController.connect(
    shadow,
    shadow.querySelector<HTMLElement>('[data-tooltip]')!,
  );
  elementState.errorConsoleController.connect(
    shadow.querySelector<HTMLElement>('[data-error-console]')!,
    shadow.querySelector<HTMLButtonElement>('[data-error-console-toggle]')!,
  );
  elementState.changeController.connect(
    shadow.querySelector<HTMLElement>('[data-draft-bar]')!,
    shadow.querySelector<HTMLElement>('[data-change-pane]')!,
    shadow.querySelector<HTMLElement>('[data-canvas-ghost]')!,
    shadow.querySelector<HTMLElement>('[data-right-panel]')!,
  );
  const intentInput = shadow.querySelector<HTMLTextAreaElement>('[data-intent-input]');
  const intentSubmit = shadow.querySelector<HTMLButtonElement>('[data-intent-submit]');
  const intentScope = shadow.querySelector<HTMLElement>('[data-intent-scope]');
  const intentScopeClear = shadow.querySelector<HTMLButtonElement>('[data-intent-scope-clear]');
  const intentStatus = shadow.querySelector<HTMLElement>('[data-intent-status]');
  const intentConfirm = shadow.querySelector<HTMLElement>('[data-intent-confirm]');
  const intentRefs = shadow.querySelector<HTMLElement>('[data-intent-refs]');
  const intentRefAdd = shadow.querySelector<HTMLButtonElement>('[data-intent-ref-add]');
  if (
    intentInput !== null &&
    intentSubmit !== null &&
    intentScope !== null &&
    intentScopeClear !== null &&
    intentStatus !== null &&
    intentConfirm !== null &&
    intentRefs !== null &&
    intentRefAdd !== null
  ) {
    elementState.intentController.connect(
      elementState.instanceId,
      intentInput,
      intentSubmit,
      intentScope,
      intentScopeClear,
      intentStatus,
      intentConfirm,
      intentRefs,
      intentRefAdd,
    );
    // 问句与取消出口就在意图状态行上：不新建浮层，也不再占一块界面。
    elementState.intentChoiceController.connect(intentStatus);
  }
  const displayLayer = shadow.querySelector<HTMLElement>('[data-display-overlay-layer]');
  if (displayLayer !== null) elementState.targetDisplayController.connect(displayLayer);
  const displayPanel = shadow.querySelector<HTMLElement>('[data-display-panel]');
  const displayToggle = shadow.querySelector<HTMLElement>('[data-display-toggle]');
  if (displayPanel !== null && displayToggle !== null) {
    elementState.targetDisplayController.setPanel(displayPanel, displayToggle);
  }
  const artboardStrip = shadow.querySelector<HTMLElement>('[data-canvas-tabs]');
  const artboardMenu = shadow.querySelector<HTMLElement>('[data-artboard-menu]');
  const artboardHost = shadow.querySelector<HTMLElement>('.workspace');
  if (artboardStrip !== null && artboardMenu !== null && artboardHost !== null) {
    elementState.artboardController.connect(artboardStrip, artboardMenu, artboardHost);
  }
  const designerRoot = shadow.querySelector<HTMLElement>('.designer');
  const presentationHint = shadow.querySelector<HTMLElement>('[data-presentation-lock-hint]');
  if (designerRoot !== null && presentationHint !== null) {
    elementState.presentationLockController.connect(designerRoot, presentationHint, {
      canEnter: () => elementState.changeController.pending === undefined,
      notifyBlocked: () =>
        elementState.notificationController.notify(
          DESIGNER_UI_TEXT.presentationLock.blocked,
          'error',
        ),
      refit: () => elementState.viewportController.fit(),
    });
  }
  elementState.runtime.renderDesignerElementMaterialLibraryState(element);
  const eventsPanel = shadow.querySelector<HTMLDivElement>('[data-events-panel]');
  if (eventsPanel !== null) elementState.integrationController.connect(eventsPanel);
  elementState.importController.connect(
    shadow.querySelector<HTMLElement>('[data-import-confirmation]')!,
  );
  elementState.previewController.connect(shadow);
  elementState.projectWorkspaceController.connect(
    shadow.querySelector<HTMLElement>('[data-project-workspace]')!,
  );
  elementState.layers = shadow.querySelector<HTMLDivElement>('[data-layers]')!;
  elementState.variablesController.connect(shadow.querySelector<HTMLElement>('[data-variables]')!);
  elementState.projectFeedbackController.connect(
    shadow.querySelector<HTMLElement>('[data-project-conflict]')!,
  );
  elementState.workbenchController.initialize();
  // 档位属性先于 ready 写入：宿主在收到 ready 时即可读到 data-size-tier。
  elementState.sizeTierController.connect(element);
  elementState.runtime.createRenderer(element);
  elementState.gestureController.connect(elementState.canvas);
  elementState.gestureController.connectViewport(elementState.viewportElement);
  elementState.viewportController.connect(elementState.viewportElement, elementState.canvas);
  elementState.coordinateEntryController.connect();
  elementState.sizeEntryController.connect();
  elementState.surfaceRouter.connect(shadow, elementState.surfaceBindings);
  elementState.blueprintWorkbenchController.connect(shadow);
  elementState.runtime.connectWindowGuards(element);
  if (deferHydration) {
    scheduleDeferredHydration(element);
  } else if (elementState.session.document !== undefined) {
    elementState.runtime.renderDocument(element, elementState.session.document);
    elementState.runtime.renderInteraction(element);
  }
  element.setAttribute('data-designer-state', 'ready');
}

/**
 * 骨架先画过的场景：物料库（左栏）与画布文档分两帧补齐。第一帧先出面板内容，
 * 第二帧再挂物料，避免大文档的物料挂载与取数阻塞首屏。
 */
export function scheduleDeferredHydration(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  elementState.deferredPanelHydration = true;
  elementState.deferredCanvasHydration = elementState.session.document !== undefined;
  if (elementState.deferredCanvasHydration) {
    element.setAttribute('data-designer-canvas-state', 'pending');
  }
  scheduleHydrationFrame(element);
}

export function resumeDeferredHydration(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  if (!elementState.deferredPanelHydration && !elementState.deferredCanvasHydration) return;
  scheduleHydrationFrame(element);
}

export function cancelDeferredHydration(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);
  const frame = elementState.deferredHydrationFrame;

  if (frame === undefined) return;
  cancelHydrationFrame(frame);
  elementState.deferredHydrationFrame = undefined;
}

function scheduleHydrationFrame(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  if (elementState.deferredHydrationFrame !== undefined) return;
  elementState.deferredHydrationFrame = requestHydrationFrame(() => {
    elementState.deferredHydrationFrame = undefined;
    if (!element.isConnected) return;
    if (elementState.deferredPanelHydration) {
      hydrateDeferredPanels(element);
      if (elementState.deferredCanvasHydration) scheduleHydrationFrame(element);
      return;
    }
    if (elementState.deferredCanvasHydration) hydrateDeferredCanvas(element);
  });
}

function hydrateDeferredPanels(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);
  const layout = element.shadowRoot?.querySelector<HTMLElement>('.designer') ?? null;

  elementState.deferredPanelHydration = false;
  if (layout === null) return;
  populateMaterialLibrary(
    layout,
    elementState.resolvedMaterialLibraryItems,
    elementState.materialLibraryState,
    elementState.materialLibraryGrouping,
    elementState.runtime.listMaterialLibraryFragmentItems(element),
  );
  elementState.panelController.refreshMaterialLibrary(layout);
}

function hydrateDeferredCanvas(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);
  const document = elementState.session.document;

  if (document === undefined) {
    elementState.deferredCanvasHydration = false;
    return;
  }
  elementState.runtime.renderDocument(element, document);
  elementState.runtime.renderInteraction(element);
  // 首个文档已落定：标记清除，重连时不再重复渲染同一帧。
  elementState.deferredCanvasHydration = false;
}

function requestHydrationFrame(callback: () => void): number {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    return globalThis.requestAnimationFrame(callback);
  }
  return globalThis.setTimeout(callback, 0) as unknown as number;
}

/**
 * 首屏缩放补做：首帧渲染时视窗可能还没有布局（宽高为 0），fitOnFirstRender 会返回
 * false 并保留标记。这里排帧重试，最多等 10 帧——超过就认为容器确实不可见
 * （display:none / 折叠），留待元素下次可见时不再处理，避免空转。
 */
const INITIAL_ZOOM_RETRY_LIMIT = 10;

function scheduleInitialZoomRetry(element: DesignerElementHost, attempt = 0): void {
  if (attempt >= INITIAL_ZOOM_RETRY_LIMIT) return;
  requestHydrationFrame(() => {
    if (!element.isConnected) return;
    const elementState = getDesignerElementState(element);
    if (elementState.initialZoomApplied) return;
    elementState.initialZoomApplied = elementState.viewportController.fitOnFirstRender();
    if (!elementState.initialZoomApplied) scheduleInitialZoomRetry(element, attempt + 1);
  });
}

function cancelHydrationFrame(frame: number): void {
  if (typeof globalThis.cancelAnimationFrame === 'function') {
    globalThis.cancelAnimationFrame(frame);
    return;
  }
  globalThis.clearTimeout(frame);
}

export function renderDocument(
  element: DesignerElementHost,
  document: ScreenDocument,
): ScreenParseResult<void> {
  const elementState = getDesignerElementState(element);

  elementState.runtime.initialize(element);
  // 画布覆盖层（参考线/选区）的 z-index 由组件数派生（token 中 calc），
  // 保证始终高于组件的 painter order z-index（0..N-1）。
  element.style.setProperty(
    '--designer-canvas-component-count',
    String(document.components.length),
  );
  if (elementState.renderer === undefined) {
    return { ok: true, value: undefined, diagnostics: [] };
  }
  const rendered = elementState.canvasRuntimeController.render(document);
  if (rendered.ok) {
    elementState.autoWidthController.sync(document);
    elementState.workbenchController.invalidateGeometry();
    elementState.runtime.syncCanvasFrameSize(element, document);
    elementState.previewController.sync(document);
    elementState.targetDisplayController.setDocument(document);
    renderSampleMarks(element, document);
    // 首个文档首次落定：画布尺寸此时才是准的，按它决定要不要退到「适应窗口」。
    // 只做一次——之后的文档变更（改属性、加组件、切场景）都不许动用户当前的缩放。
    // 首次渲染发生在 shadow DOM 刚 replaceChildren 之后，此时视窗还没布局
    // （clientWidth 为 0），所以这里可能拿不到尺寸；拿不到就排帧重试，
    // 而不是等下一次文档变更（可能永远不来）。
    if (!elementState.initialZoomApplied) {
      elementState.initialZoomApplied = elementState.viewportController.fitOnFirstRender();
      if (!elementState.initialZoomApplied) scheduleInitialZoomRetry(element);
    }
  }
  elementState.deferredCanvasHydration = false;
  element.setAttribute('data-designer-canvas-state', 'ready');
  // 宿主声明了数据集通道：首帧落定后的下一帧再预热数据面板，别让它挤进首屏关键路径。
  if (elementState.datasetPort !== undefined) {
    elementState.datasetController.warmUpAfterFirstFrame();
  }
  return rendered.ok
    ? { ok: true, value: undefined, diagnostics: rendered.diagnostics }
    : { ok: false, diagnostics: rendered.diagnostics };
}

export function syncCanvasFrameSize(element: DesignerElementHost, document: ScreenDocument): void {
  const elementState = getDesignerElementState(element);

  const canvas = elementState.canvas;
  if (canvas === undefined) return;
  const width = `${document.canvas.width}px`;
  const height = `${document.canvas.height}px`;
  if (canvas.style.width !== width) canvas.style.width = width;
  if (canvas.style.height !== height) canvas.style.height = height;
}

export function renderInteraction(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  // 状态栏反馈是"最近一次失败"的临时读数：选区变化即开启新上下文，清掉旧提示。
  if (elementState.statusFeedback !== undefined) elementState.statusFeedback.textContent = '';
  elementState.panelController.captureInspectorGroupPreferences(element.shadowRoot);
  elementState.runtime.renderSelection(element);
  elementState.runtime.renderOffscreenIndicator(element);
  elementState.coordinateEntryController.sync();
  elementState.sizeEntryController.sync();
  elementState.runtime.renderProperties(element);
  elementState.runtime.renderInspectorInteraction(element);
  elementState.runtime.renderLayers(element);
  elementState.runtime.renderControls(element);
  elementState.runtime.syncDesignerPluginPanels(element);
  const selectedIds = elementState.session.interaction.selectedComponentIds;
  elementState.intentController.syncScope(
    selectedIds,
    (id) =>
      elementState.session.document?.components.find((component) => component.id === id)?.name,
  );
  // 选区是「点选候选」的唯一信号：收敛到一个候选时，选择会话在这里收束。
  elementState.intentChoiceController.onSelectionChange(selectedIds);
  elementState.integrationController.render();
  elementState.workbenchController.renderInspectorTabs();
}

export function renderLeftPanelGroups(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  const layout = element.shadowRoot?.querySelector<HTMLElement>('.designer');
  if (layout === null || layout === undefined) return;
  renderDesignerLeftPanelGroups(layout, elementState.leftPanelGroups);
  elementState.runtime.syncDesignerPluginPanels(element);
  elementState.workbenchController.refreshLeftPanelGroups();
  elementState.blueprintWorkbenchController.refreshLeftPanelGroups();
}

export function renderDesignerElementMaterialLibraryState(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  const shadow = element.shadowRoot;
  if (shadow === null || shadow === undefined) return;
  renderMaterialLibraryState(shadow, elementState.materialLibraryState);
  elementState.errorConsoleController.recordMaterialLibraryState(elementState.materialLibraryState);
}

export function renderMaterialLibraryGrouping(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  const shadow = element.shadowRoot;
  if (shadow === null || shadow === undefined || elementState.catalog === undefined) return;
  const layout = shadow.querySelector<HTMLElement>('.designer');
  if (layout === null) return;
  populateMaterialLibrary(
    layout,
    elementState.resolvedMaterialLibraryItems,
    elementState.materialLibraryState,
    elementState.materialLibraryGrouping,
    elementState.runtime.listMaterialLibraryFragmentItems(element),
  );
  elementState.panelController.refreshMaterialLibrary(layout);
}

export function renderMaterialLibraryItems(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  elementState.runtime.renderMaterialLibraryGrouping(element);
}

export function requestMaterialLibraryAction(
  element: DesignerElementHost,
  action: BaseScreenMaterialLibraryAction,
): void {
  element.dispatchEvent(
    new CustomEvent<BaseScreenMaterialLibraryActionEventDetail>(
      BASE_SCREEN_MATERIAL_LIBRARY_ACTION_EVENT,
      { detail: { action }, bubbles: true, composed: true },
    ),
  );
}

export function renderSelection(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  renderDesignerSelection(
    elementState.selection,
    element.ownerDocument,
    getDesignerGeometryDocument(elementState),
    elementState.session.interaction.selectedComponentIds,
    elementState.catalog,
  );
}

/**
 * 选中目标完全在可见画布区域之外时，在视窗边缘画一个指向目标的箭头。
 * 目标真正可见时隐藏；多选只跟随焦点组件。点击箭头由 viewport 控制器带到目标。
 */
export function renderOffscreenIndicator(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  renderDesignerOffscreenIndicator(
    elementState.offscreenArrow,
    offscreenIndicatorInput(elementState),
  );
}

function offscreenIndicatorInput(
  elementState: DesignerElementState,
): DesignerOffscreenIndicatorInput | undefined {
  const interaction = elementState.session.interaction;
  const componentId =
    interaction.focusedComponentId ??
    (interaction.selectedComponentIds.length === 1
      ? interaction.selectedComponentIds[0]
      : undefined);
  const viewport = elementState.viewportElement;
  const canvas = elementState.canvas;
  if (componentId === undefined || viewport === undefined || canvas === undefined) {
    return undefined;
  }
  const component = getDesignerGeometryDocument(elementState)?.components.find(
    (item) => item.id === componentId,
  );
  const visible = elementState.viewportController.visibleCanvasBounds();
  if (component === undefined || visible === undefined) return undefined;
  const bounds = getScreenComponentBounds(component);
  const intersects =
    bounds.right > visible.left &&
    bounds.left < visible.right &&
    bounds.bottom > visible.top &&
    bounds.top < visible.bottom;
  if (intersects) return undefined;
  const view = viewport.getBoundingClientRect();
  if (!(view.width > 0 && view.height > 0)) return undefined;
  const zoom = elementState.viewportController.state.zoom;
  // getBoundingClientRect 已包含画布平移，这里只做缩放换算；绝对定位的箭头以视口
  // 内边距盒为坐标系，所以再扣除视口矩形与自身边框。
  const center = designerCanvasPointToClientPoint(
    { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 },
    getDesignerCanvasBounds(canvas),
    zoom,
  );
  return {
    componentId: component.id,
    componentName: component.name,
    target: {
      x: center.clientX - (view.left + viewport.clientLeft),
      y: center.clientY - (view.top + viewport.clientTop),
    },
    viewport: { width: viewport.clientWidth, height: viewport.clientHeight },
  };
}

export function renderControls(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  // 数据面板只由 renderProperties 渲染：renderControls 的调用场景（工具/脏状态/
  // 剪贴板/项目阶段）不改变其输入，重复渲染既浪费也打断面板输入焦点。
  elementState.runtime.renderToolControls(element);
  elementState.runtime.renderOperationControls(element);
  elementState.runtime.renderProjectStatus(element);
  elementState.variablesController.render();
  elementState.panelController.refreshInspectorUi(element.shadowRoot);
  elementState.topbarController.render();
  elementState.blueprintWorkbenchController.render();
}

export function renderLayers(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  elementState.layersController.render(elementState.layers);
}

export function renderProperties(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  elementState.scrollContinuityController.preserve(element.shadowRoot, () => {
    // 数据面板只有一条渲染路径：宿主接不接 datasetPort 只决定 dataset 这个 mode 可不可用，
    // 不再决定「用哪套面板」。属性面板与数据面板各渲染自己的 DOM 区；
    // dataPanel 只作为滚动守护的挂载线索传下去，不参与渲染决策。
    elementState.panelController.render(elementState.properties, elementState.dataPanel);
    elementState.datasetController.render(elementState.dataPanel);
  });
}

export function renderInspectorInteraction(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  const available = renderDesignerInteractionPanel(
    elementState.interactionPanel,
    elementState.session.document,
    elementState.session.interaction,
    elementState.catalog,
    elementState.runtimeContributions,
  );
  element.shadowRoot
    ?.querySelector<HTMLButtonElement>('[data-inspector-tab="interaction"]')
    ?.toggleAttribute('disabled', !available);
  const eventsPanel =
    elementState.interactionPanel?.querySelector<HTMLDivElement>('[data-events-panel]');
  if (eventsPanel !== null && eventsPanel !== undefined) {
    elementState.integrationController.connect(eventsPanel);
  }
}

export function createRenderer(element: DesignerElementHost): void {
  const elementState = getDesignerElementState(element);

  if (elementState.canvas === undefined || elementState.catalog === undefined) return;
  const content = elementState.canvas.querySelector<HTMLDivElement>('[data-canvas-content]');
  if (content === null) return;
  elementState.renderer = createBaseScreenRenderer({
    // Renderer 只挂载到内容层：内容层按 canonical 画布边界裁剪，外层 canvas
    // 继续承载选区、变换手柄和参考线等作者覆盖层。
    root: content,
    catalog: elementState.catalog,
    mode: 'design',
    // 状态栏「事件」开关是交互模式的唯一来源：渲染器重建后开关状态保持。
    interactive: elementState.workbenchController.nativeEventsEnabled,
    // 设计态原生事件（interactive 开启时）转发给宿主，与 Viewer 的
    // base-screen-material-event 同形同语义。
    onMaterialEvent: (event) => elementState.runtime.forwardNativeMaterialEvent(element, event),
    resourcePort: elementState.resourcePort,
    ...(elementState.hostCatalogPort === undefined
      ? {}
      : { hostCatalogPort: elementState.hostCatalogPort }),
    ...(elementState.datasetPort === undefined ? {} : { datasetPort: elementState.datasetPort }),
    // 设计态渲染器获得设计执行上下文（RB2）：design mode，不绑定项目。
    executionMode: 'design',
    ...(elementState.runtimeContributions === undefined
      ? {}
      : { contributionIndex: elementState.runtimeContributions }),
    // 组件状态改变：正在检查的组件换了状态时重绘检查器，「当前 x → 状态」与生效标记跟上画布。
    onComponentStateChange: (change) => {
      const selected = elementState.session.interaction.selectedComponentIds;
      if (selected.length === 1 && selected[0] === change.componentId) {
        elementState.runtime.renderProperties(element);
      }
    },
  });
  createGhostRenderer(elementState);
  const previewHost = elementState.canvas.querySelector<HTMLElement>('[data-popup-preview-layer]');
  const previewRoot = elementState.canvas.querySelector<HTMLElement>('[data-popup-preview-root]');
  if (previewHost !== null && previewRoot !== null) {
    elementState.popupPreviewController.connect(previewHost, previewRoot);
  }
  const referenceHost = elementState.canvas.querySelector<HTMLElement>('[data-canvas-reference]');
  const referenceRoot = elementState.canvas.querySelector<HTMLElement>(
    '[data-canvas-reference-root]',
  );
  if (referenceHost !== null && referenceRoot !== null) {
    elementState.referenceLayerController.connect(referenceHost, referenceRoot);
  }
}

/**
 * 参照底图渲染器：同一份目录与端口，预览模式；默认不可交互，「事件」开着时由参照层
 * 控制器切成可交互，物料事件经控制器还原组件 id 后进蓝图。
 */
export function createReferenceRenderer(
  element: DesignerElementHost,
  root: HTMLElement,
): BaseScreenRenderer | undefined {
  const elementState = getDesignerElementState(element);
  if (elementState.catalog === undefined) return undefined;
  return createBaseScreenRenderer({
    root,
    catalog: elementState.catalog,
    mode: 'preview',
    interactive: false,
    onMaterialEvent: (event) => elementState.referenceLayerController.handleMaterialEvent(event),
    resourcePort: elementState.resourcePort,
    ...(elementState.hostCatalogPort === undefined
      ? {}
      : { hostCatalogPort: elementState.hostCatalogPort }),
    ...(elementState.datasetPort === undefined ? {} : { datasetPort: elementState.datasetPort }),
    executionMode: 'design',
    ...(elementState.runtimeContributions === undefined
      ? {}
      : { contributionIndex: elementState.runtimeContributions }),
  });
}

/**
 * 设计态弹框预览渲染器：同一份目录与端口，预览模式、可交互，
 * 所以弹框浮层（遮罩、定位、Esc、焦点）与查看器一致；只由弹框预览控制器按需创建。
 */
export function createPopupPreviewRenderer(
  element: DesignerElementHost,
  root: HTMLElement,
  onMaterialEvent: (event: BaseScreenMaterialEvent) => void,
  onCanvasChange: (change: BaseScreenCanvasChange) => void,
): BaseScreenRenderer | undefined {
  const elementState = getDesignerElementState(element);
  if (elementState.catalog === undefined) return undefined;
  return createBaseScreenRenderer({
    root,
    catalog: elementState.catalog,
    mode: 'preview',
    interactive: true,
    onMaterialEvent,
    onCanvasChange,
    resourcePort: elementState.resourcePort,
    ...(elementState.hostCatalogPort === undefined
      ? {}
      : { hostCatalogPort: elementState.hostCatalogPort }),
    ...(elementState.datasetPort === undefined ? {} : { datasetPort: elementState.datasetPort }),
    executionMode: 'design',
    ...(elementState.runtimeContributions === undefined
      ? {}
      : { contributionIndex: elementState.runtimeContributions }),
  });
}

/**
 * 幽灵草案渲染器：同一份目录与端口，只读挂载到 `[data-canvas-ghost]`。
 *
 * 它与主渲染器完全隔离——草案的物料实例、数据请求和条件样式都不会影响画布上的
 * 真实文档；宿主丢弃草案时只需 `clear()`，不产生任何文档侧副作用。
 */
function createGhostRenderer(elementState: DesignerElementState): void {
  // 渲染器会把挂载根写成 `position: relative`，所以叠加层的定位放在外层，
  // 内层只作为渲染器根节点，避免两套定位互相覆盖。
  const ghost = elementState.canvas?.querySelector<HTMLDivElement>('[data-canvas-ghost-root]');
  if (ghost === null || ghost === undefined || elementState.catalog === undefined) return;
  elementState.ghostRenderer = createBaseScreenRenderer({
    root: ghost,
    catalog: elementState.catalog,
    mode: 'design',
    // 草案层不参与交互：原生事件关闭，也不会转发回宿主。
    interactive: false,
    onMaterialEvent: () => {},
    resourcePort: elementState.resourcePort,
    ...(elementState.hostCatalogPort === undefined
      ? {}
      : { hostCatalogPort: elementState.hostCatalogPort }),
    ...(elementState.datasetPort === undefined ? {} : { datasetPort: elementState.datasetPort }),
    executionMode: 'design',
    ...(elementState.runtimeContributions === undefined
      ? {}
      : { contributionIndex: elementState.runtimeContributions }),
  });
  const ghostHandlers = {
    render: (document: ScreenDocument) => {
      const renderer = elementState.ghostRenderer;
      if (renderer === undefined) return false;
      // 草案可能带来新变量（智能体生成的联动）：数据源参数引用它们时，草案层没有取值会
      // 报「变量没有值」。画布已有的变量沿用当前值，草案新增的取初值。
      renderer.setVariables(
        ghostVariables(document, elementState.canvasRuntimeController.readVariables()),
      );
      return renderer.render(document).ok;
    },
    clear: () => elementState.ghostRenderer?.clear(),
  };
  elementState.changeController.setGhostHandlers(ghostHandlers);
}

function ghostVariables(
  document: ScreenDocument,
  current: ScreenJsonObject | undefined,
): ScreenJsonObject {
  const values: Record<string, ScreenJsonValue> = {};
  for (const variable of document.variables) {
    const record = readScreenVariableRecord(variable);
    if (current !== undefined && Object.hasOwn(current, record.id)) {
      values[record.id] = current[record.id] as ScreenJsonValue;
    } else if (!(record.controlled && record.value.kind === 'data-source-field')) {
      values[record.id] = record.initialValue;
    }
  }
  return values;
}

export function applyNativeEvents(element: DesignerElementHost, enabled: boolean): void {
  const elementState = getDesignerElementState(element);

  // 关掉「事件」时收起设计态弹框预览：预览只在交互模式下存在。
  if (!enabled) {
    elementState.popupPreviewController.reset();
    elementState.pagePreviewController.reset();
  }
  // 参照层随「事件」在只读底图与实况之间切换。
  elementState.referenceLayerController.sync();
  const renderer = elementState.renderer;
  if (renderer === undefined) return;
  const result = renderer.setInteractive(enabled);
  if (!result.ok) elementState.runtime.emitDiagnostics(element, result.diagnostics);
}

export function forwardNativeMaterialEvent(
  element: DesignerElementHost,
  event: BaseScreenMaterialEvent,
  scopeId?: string,
): void {
  getDesignerElementState(element).canvasRuntimeController.handleMaterialEvent(event, scopeId);
  element.dispatchEvent(
    new CustomEvent<BaseScreenMaterialEvent>('base-screen-material-event', {
      bubbles: true,
      composed: true,
      detail: event,
    }),
  );
}

export function executeOperationFromTarget(element: DesignerElementHost, target: Element): boolean {
  const elementState = getDesignerElementState(element);

  const pluginControl = target.closest<HTMLButtonElement>('[data-plugin-command]');
  const pluginCommandId = pluginControl?.dataset.pluginCommand;
  if (pluginControl !== null && pluginCommandId !== undefined) {
    if (pluginControl.disabled) return true;
    elementState.menuController.closeContextMenu();
    elementState.menuController.closeMenus();
    elementState.runtime.executePluginCommand(element, pluginCommandId);
    return true;
  }

  const control = target.closest<HTMLButtonElement>('[data-action], [data-menu-action]');
  const id = control?.dataset.action ?? control?.dataset.menuAction;
  if (id === undefined || elementState.operations.get(id) === undefined) return false;
  elementState.menuController.closeContextMenu();
  elementState.menuController.closeMenus();
  return elementState.operations.execute(id, undefined);
}
