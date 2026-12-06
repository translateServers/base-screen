import type {
  ScreenDataBinding,
  ScreenDatasetDefinition,
  ScreenDiagnostic,
  ScreenDocument,
  ScreenHostCatalogPort,
  ScreenHostDatasetPort,
  ScreenHostResourcePort,
  ScreenJsonValue,
  ScreenParseResult,
  ScreenUpdatePolicy,
  ScreenValueRef,
} from '@base-screen/contracts';
import type { ScreenDocumentTransaction, ScreenInteractionState } from '@base-screen/core';
import type {
  BaseScreenMaterialCatalog,
  BaseScreenMaterialCatalogEntry,
  BaseScreenRuntimeContributionIndex,
} from '@base-screen/plugin-core';
import type {
  DesignerDataSourceMode,
  DesignerDatasetAuthoringAction,
  DesignerDatasetAuthoringView,
  DesignerDatasetDraftView,
  DesignerDatasetPreviewView,
  DesignerDatasetWorkbenchStep,
  DesignerSourcePickerTab,
} from '../../dom/dataset/designer-dataset-dom.js';
import { DESIGNER_STATIC_DEFAULT_PAGE_SIZE } from '../../dom/static-data/designer-static-data-pagination.js';
import type { DesignerDataFlowScrollSync } from './designer-data-flow-scroll-sync.js';
import type { DesignerDatasetCatalogController } from './designer-dataset-catalog-controller.js';

export interface DesignerDatasetControllerCallbacks {
  readonly getCatalogPort: () => ScreenHostDatasetPort | undefined;
  readonly getDocument: () => ScreenDocument | undefined;
  readonly getInteraction: () => ScreenInteractionState;
  readonly getCatalog: () => BaseScreenMaterialCatalog | undefined;
  readonly getResourcePort: () => ScreenHostResourcePort | undefined;
  readonly getHostCatalogPort?: () => ScreenHostCatalogPort | undefined;
  readonly getRuntimeContributions: () => BaseScreenRuntimeContributionIndex | undefined;
  readonly executeTransaction: (
    transaction: ScreenDocumentTransaction,
  ) => ScreenParseResult<ScreenDocument>;
  readonly report: (diagnostics: readonly ScreenDiagnostic[]) => void;
  readonly refresh: (componentId?: string) => void;
  readonly isHostResourceSelectionButtonVisible?: () => boolean;
  readonly requestHostResourceSelection?: (componentId: string, materialType: string) => boolean;
  readonly requestAuthoringAction?: (
    action: DesignerDatasetAuthoringAction,
    detail?: Readonly<Record<string, string | number | boolean>>,
  ) => void;
  readonly copyText?: (value: string) => Promise<boolean>;
  readonly getWorkbenchHost?: () => HTMLElement | undefined;
  /**
   * 设计器顶层 overlay 宿主（`.designer` 之内的 shadow root 顶层容器，`z-index` 高于
   * 工作台模态）。取值选择器的浮层挂在这里，避免被模态或段 diff 裁剪/重建。
   * 缺省时 picker 退化到触发器所在的 `.designer` 子树，不抛错。
   */
  readonly getOverlayHost?: () => HTMLElement | undefined;
  readonly preserveScrollContinuity?: (render: () => void) => void;
  /** 数据面板「撤销」：走会话历史；由组合根注入，DOM 层不直接碰 session。 */
  readonly undo?: () => void;
  /** 会话是否还有可撤销步骤；用于状态条上的撤销入口。 */
  readonly canUndo?: () => boolean;
}

export class DesignerDatasetControllerState {
  descriptor: ScreenDatasetDefinition | undefined;
  draft: DesignerDatasetDraftView | undefined;
  mode: DesignerDataSourceMode = 'none';
  variableSourceId = '';
  staticDraft = 'null';
  staticValue: ScreenJsonValue = null;
  staticBinding: ScreenDataBinding | undefined;
  staticTab: 'table' | 'advanced' = 'table';
  staticPage = 0;
  staticPageSize = DESIGNER_STATIC_DEFAULT_PAGE_SIZE;
  workbenchOpen = false;
  catalogOpen = false;
  /** 来源浮层的当前页签；`catalogOpen` 为 false 时不影响渲染。 */
  sourcePickerTab: DesignerSourcePickerTab = 'dataset';
  /**
   * 来源选择器是否放大成覆盖工作区的大弹框（仍是同一个浮层，只是换了宿主与布局）。
   * 默认 false：保留原有的底部浮层用法；大弹框是数据集条目很多时的附加浏览方式。
   */
  sourcePickerExpanded = false;
  /** 变量页的搜索词（与数据集查询词分开，两个页签各自保留过滤条件）。 */
  variableQuery = '';
  feedbackText = '';
  draftDirty = false;
  confirmClose = false;
  preview = emptyDatasetPreview();
  activeStep: DesignerDatasetWorkbenchStep = 'source';
  authoring = createDatasetAuthoringView();
  previewController: AbortController | undefined;
  previewGeneration = 0;
  /** 字段映射/参数改动后的防抖自动应用；结构重绘/切换模式时必须清掉。 */
  autoApplyTimer: ReturnType<typeof setTimeout> | undefined;
  focusedComponentId: string | null = null;
  syncedDataSource: ScreenDocument['components'][number]['dataSource'] | undefined;
  /** 当前编辑的文档级数据实例；legacy 组件 / 新建绑定尚未落库时为 null。 */
  datasetInstanceId: string | null = null;
  syncedInstanceId: string | null = null;
  /** 展开绑定字段弹层的角色：面板每次重渲染都从这里恢复开合态。 */
  bindingOpenRoleId: string | null = null;
  /**
   * 参数从常量切到变量时记下最后一个常量值：切回「固定值」时恢复它，
   * 而不是退回数据集默认值（v7 的 lastFixed 行为）。
   */
  parameterInlineMemory = new Map<string, ScreenJsonValue>();
  /**
   * 折叠分组的手动开合覆盖：`<section>:<group>` → open。
   *
   * 只在**结构重绘**（切取值方式 / 换实例 / 提交）时清空，回到默认规则；
   * 参数输入这类同结构重绘必须保留——否则用户手动展开的组会被一次打字弹回去。
   */
  groupOpenOverrides = new Map<string, boolean>();
  panel: HTMLElement | undefined;
  feedback: HTMLElement | undefined;

  reset(): void {
    this.descriptor = undefined;
    this.draft = undefined;
    this.mode = 'none';
    this.variableSourceId = '';
    this.staticDraft = 'null';
    this.staticValue = null;
    this.staticBinding = undefined;
    this.staticTab = 'table';
    this.staticPage = 0;
    this.staticPageSize = DESIGNER_STATIC_DEFAULT_PAGE_SIZE;
    this.workbenchOpen = false;
    this.catalogOpen = false;
    this.sourcePickerTab = 'dataset';
    this.sourcePickerExpanded = false;
    this.variableQuery = '';
    this.feedbackText = '';
    this.draftDirty = false;
    this.confirmClose = false;
    this.preview = emptyDatasetPreview();
    this.clearAutoApply();
    this.activeStep = 'source';
    this.authoring = createDatasetAuthoringView();
    this.focusedComponentId = null;
    this.syncedDataSource = undefined;
    this.datasetInstanceId = null;
    this.syncedInstanceId = null;
    this.bindingOpenRoleId = null;
    this.parameterInlineMemory.clear();
    this.groupOpenOverrides.clear();
  }

  clearAutoApply(): void {
    if (this.autoApplyTimer === undefined) return;
    clearTimeout(this.autoApplyTimer);
    this.autoApplyTimer = undefined;
  }
}

export interface DesignerDatasetControllerContext {
  readonly callbacks: DesignerDatasetControllerCallbacks;
  readonly state: DesignerDatasetControllerState;
  readonly catalogController: DesignerDatasetCatalogController;
  readonly dataFlowScrollSync: DesignerDataFlowScrollSync;
  readonly currentComponent: () => ScreenDocument['components'][number] | undefined;
  readonly currentEntry: () => BaseScreenMaterialCatalogEntry | undefined;
  readonly renderSurface: () => void;
  readonly setFeedback: (message: string) => void;
  readonly cancelPreview: () => void;
  readonly restoreStaticExample: (render?: boolean) => void;
  readonly apply: () => void;
  readonly restoreDatasetDraft: () => void;
  /**
   * 参数位选中一个取值引用（常量 / 变量）。
   *
   * 挂在上下文而不是让 DOM 层回连控制器：浮层的 `onSelect` 是段渲染时闭包捕获的，
   * 真正改草稿的仍然是控制器这一处（`setDesignerDatasetParameter` + 段同步）。
   */
  readonly setParameterValueRef: (name: string, ref: ScreenValueRef) => void;
  readonly focusWorkbenchSection: (step: DesignerDatasetWorkbenchStep) => void;
  readonly testDatasetDraft: () => Promise<void>;
  readonly copyPreviewData: () => Promise<void>;
  readonly focusDataWorkbench: () => void;
  readonly restoreFullscreenActionFocus: () => void;
  readonly restoreBindingFieldFocus: (
    kind: 'dataset' | 'static',
    roleId: string,
    fieldId: string,
  ) => void;
}

/**
 * 工作台「更新方式」的初始值。给出实例的 `updatePolicy` 时如实回显（含 的 push
 * 回退间隔与保留行数）；没有实例级策略时按「手动」，与组头摘要同一口径。
 */
export function createDatasetAuthoringView(
  policy?: ScreenUpdatePolicy | undefined,
  processorId?: string | undefined,
): DesignerDatasetAuthoringView {
  const base: DesignerDatasetAuthoringView = {
    editorMode: 'visual',
    filterConfigured: processorId !== undefined && processorId !== '',
    loadingDisabled: false,
    controlled: false,
    refreshStrategy: 'manual',
    refreshInterval: 30,
  };
  if (policy === undefined) return base;
  if (policy.mode === 'auto') {
    return { ...base, refreshStrategy: 'auto', refreshInterval: policy.intervalSeconds ?? 30 };
  }
  if (policy.mode === 'push') {
    return {
      ...base,
      refreshStrategy: 'push',
      ...(policy.fallbackIntervalSeconds === undefined
        ? {}
        : { pushFallbackInterval: policy.fallbackIntervalSeconds }),
      ...(policy.retain?.rows === undefined ? {} : { pushRetainRows: policy.retain.rows }),
    };
  }
  return { ...base, refreshStrategy: policy.mode };
}

export function emptyDatasetPreview(open = false): DesignerDatasetPreviewView {
  return { status: 'idle', tab: 'response', message: '', open };
}
