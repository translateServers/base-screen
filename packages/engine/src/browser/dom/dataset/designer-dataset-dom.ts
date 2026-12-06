import { DESIGNER_UI_TEXT } from '../../../common/ui-text/designer-ui-text.js';
import { createDesignerButton } from '../designer-ui-primitives.js';
import { renderDataPanelNoticeSlot } from './designer-data-panel-notice.js';
import { refreshStrategyNotice } from './designer-dataset-authoring-dom.js';
import { disposeDatasetSections } from './designer-dataset-config-dom.js';
import { renderDataSourceFlow } from './designer-dataset-flow-dom.js';
import { datasetAction } from './designer-dataset-primitives.js';
import { createDatasetSection } from './designer-dataset-sections.js';
import type { DesignerDataSourcePanelOptions } from './designer-dataset-types.js';
import { renderSourceSheet } from './designer-source-sheet-dom.js';

export type {
  DesignerDataSourceMode,
  DesignerDataSourcePanelOptions,
  DesignerDatasetAuthoringAction,
  DesignerDatasetAuthoringView,
  DesignerDatasetDraftView,
  DesignerDatasetEditorMode,
  DesignerDatasetPreviewTab,
  DesignerDatasetPreviewView,
  DesignerDatasetRefreshStrategy,
  DesignerDatasetWorkbenchStep,
  DesignerSourcePickerTab,
} from './designer-dataset-types.js';

export interface DesignerDataSourcePanelSurface {
  readonly feedback: HTMLElement;
}

export function renderDesignerDataSourcePanel(
  options: DesignerDataSourcePanelOptions,
): DesignerDataSourcePanelSurface {
  const { panel } = options;
  // 整块重绘前先销毁段内挂载的取值选择器：浮层挂在段之外，不销毁就会留在 overlay 宿主上。
  disposeDatasetSections(panel);
  panel.replaceChildren();
  const section = panel.ownerDocument.createElement('section');
  section.className = 'designer-data-source-panel';
  section.dataset.dataSourcePanel = 'true';
  section.dataset.inspectorSearchSection = 'true';
  section.appendChild(renderDataPanelNoticeSlot(panel.ownerDocument, options.dataState));
  const sampleNotice = renderSampleDataNotice(panel.ownerDocument, options);
  if (sampleNotice !== undefined) section.appendChild(sampleNotice);
  const flow = renderDataSourceFlow(options);
  section.appendChild(flow);

  const feedback = panel.ownerDocument.createElement('p');
  feedback.className = 'designer-data-source-feedback';
  feedback.dataset.datasetFeedback = 'true';
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-live', 'polite');
  feedback.textContent = options.feedback;
  const content = flow.querySelector<HTMLElement>('.designer-inspector-data-flow-content');
  const actionBar = content?.querySelector<HTMLElement>('.designer-dataset-actions');
  if (actionBar !== null && actionBar !== undefined) actionBar.before(feedback);
  else (content ?? section).appendChild(feedback);
  panel.appendChild(section);
  // 来源浮层挂在 `.properties` 上而不是 pane 里：它要盖住底部状态条与整页内边距，
  // 而 pane 是 grid 的一行（盖不住）。pane 每次整块重建，浮层是它的**兄弟**，
  // 所以每次渲染先清掉上一份，避免「关掉浮层后还留着一层透明的点击遮罩」。
  // 放大态改挂到顶层 overlay host：它覆盖整个设计器工作区，适合上百上千条数据源。
  const propertiesHost = panel.closest<HTMLElement>('.properties') ?? panel;
  const expandedHost = options.sourcePickerExpanded === true ? options.overlayHost : undefined;
  const layerHost = expandedHost ?? propertiesHost;
  const hosts = new Set<HTMLElement>([propertiesHost]);
  if (options.overlayHost !== undefined) hosts.add(options.overlayHost);
  for (const host of hosts) {
    for (const stale of host.querySelectorAll('[data-source-sheet]')) stale.remove();
  }
  if (options.catalogOpen && options.surface === 'inspector') {
    layerHost.appendChild(renderSourceSheet(options));
  }
  return { feedback };
}

/**
 * 示例数据提示：选中组件的取值是智能体给的示例数据时，在数据面板顶部说明，
 * 并给出两条出路——「绑定数据集」打开来源浮层，「保留为常量」去掉标记（一次事务、可撤销）。
 * 只在检查器里出现；数据工作台面向数据集本身，不关心某个组件的取值。
 */
function renderSampleDataNotice(
  ownerDocument: Document,
  options: DesignerDataSourcePanelOptions,
): HTMLElement | undefined {
  const value = options.dataValue;
  if (options.surface !== 'inspector' || value?.kind !== 'inline' || value.sample !== true) {
    return undefined;
  }
  const text = DESIGNER_UI_TEXT.sampleData;
  const bar = ownerDocument.createElement('div');
  bar.className = 'designer-data-notice designer-sample-data-notice';
  bar.dataset.dataNoticeTone = 'warning';
  bar.dataset.sampleInspectorNotice = '';
  bar.setAttribute('role', 'status');
  const message = ownerDocument.createElement('span');
  message.className = 'designer-data-notice-text';
  message.textContent = text.inspectorNotice;
  const actions = ownerDocument.createElement('span');
  actions.className = 'designer-sample-data-actions';
  const bind = createDesignerButton(ownerDocument, {
    className: 'designer-data-notice-retry',
    text: text.bind,
  });
  // 复用既有「更换来源」动作：打开来源浮层，落在数据集页签上。
  bind.dataset.datasetChange = '';
  bind.dataset.tip = text.bindTip;
  const keep = createDesignerButton(ownerDocument, {
    className: 'designer-data-notice-retry',
    text: text.keep,
  });
  keep.dataset.sampleAction = 'keep';
  keep.dataset.tip = text.keepTip;
  actions.append(bind, keep);
  bar.append(message, actions);
  return bar;
}

export function renderDesignerDatasetWorkbench(
  options: DesignerDataSourcePanelOptions,
): HTMLElement {
  const ownerDocument = options.panel.ownerDocument;
  const workbench = ownerDocument.createElement('div');
  workbench.className = 'designer-data-workbench-shell';
  workbench.dataset.datasetWorkbench = 'true';
  workbench.dataset.inspectorSearchSection = 'true';
  workbench.dataset.inspectorSearchText = [
    options.descriptor?.name ?? DESIGNER_UI_TEXT.dataSource.workbench,
    DESIGNER_UI_TEXT.dataSource.sourceStep,
    DESIGNER_UI_TEXT.dataSource.mappingStep,
    DESIGNER_UI_TEXT.dataSource.transformStep,
    DESIGNER_UI_TEXT.dataSource.previewStep,
    DESIGNER_UI_TEXT.dataSource.refreshStep,
  ].join(' ');
  const header = ownerDocument.createElement('header');
  header.className = 'designer-workbench-header';
  const heading = ownerDocument.createElement('div');
  heading.appendChild(
    datasetAction(ownerDocument, 'close-workbench', DESIGNER_UI_TEXT.dataSource.backToCanvas),
  );
  const identity = ownerDocument.createElement('span');
  identity.className = 'designer-workbench-identity';
  const title = ownerDocument.createElement('h3');
  title.textContent = options.descriptor?.name ?? DESIGNER_UI_TEXT.dataSource.workbench;
  const draft = ownerDocument.createElement('span');
  draft.className = 'designer-workbench-draft';
  draft.dataset.dirty = String(options.dirty);
  draft.textContent = options.dirty
    ? DESIGNER_UI_TEXT.dataSource.draft
    : DESIGNER_UI_TEXT.dataSource.synced;
  // 工作台与内联面板是同一份数据的两个投影：脏标记来自同一个 `options.dirty`。
  identity.append(title, draft);
  heading.appendChild(identity);
  const headerActions = ownerDocument.createElement('div');
  headerActions.className = 'designer-workbench-actions';
  headerActions.append(
    datasetAction(
      ownerDocument,
      'toggle-preview',
      options.preview.open
        ? DESIGNER_UI_TEXT.dataSource.previewClose
        : DESIGNER_UI_TEXT.dataSource.previewOpen,
      'preview-toggle',
    ),
    datasetAction(
      ownerDocument,
      'test',
      options.preview.status === 'loading'
        ? DESIGNER_UI_TEXT.dataSource.testing
        : DESIGNER_UI_TEXT.dataSource.test,
      undefined,
      options.descriptor === undefined ||
        !options.resourceAvailable ||
        options.preview.status === 'loading',
    ),
    datasetAction(
      ownerDocument,
      'apply',
      DESIGNER_UI_TEXT.dataSource.apply('dataset'),
      'primary',
      !options.dirty || options.descriptor === undefined || !options.resourceAvailable,
    ),
  );
  header.append(heading, headerActions);

  const closeConfirm = renderCloseConfirmation(ownerDocument, options.confirmClose);

  const steps = ownerDocument.createElement('nav');
  steps.className = 'designer-data-workbench-steps';
  steps.dataset.inspectorSearchSection = 'true';
  steps.dataset.inspectorSearchText = [
    DESIGNER_UI_TEXT.dataSource.sourceStep,
    DESIGNER_UI_TEXT.dataSource.mappingStep,
    DESIGNER_UI_TEXT.dataSource.transformStep,
    DESIGNER_UI_TEXT.dataSource.previewStep,
    DESIGNER_UI_TEXT.dataSource.refreshStep,
  ].join(' ');
  steps.setAttribute('aria-label', DESIGNER_UI_TEXT.dataSource.workbench);
  for (const [step, label, availability] of [
    ['source', DESIGNER_UI_TEXT.dataSource.sourceStep, 'available'],
    [
      'mapping',
      DESIGNER_UI_TEXT.dataSource.mappingStep,
      options.descriptor === undefined ? 'pending' : 'available',
    ],
    ['transform', DESIGNER_UI_TEXT.dataSource.transformStep, 'unavailable'],
    [
      'preview',
      DESIGNER_UI_TEXT.dataSource.previewStep,
      options.descriptor === undefined ? 'pending' : 'available',
    ],
    ['refresh', DESIGNER_UI_TEXT.dataSource.refreshStep, 'available'],
  ] as const) {
    const item = ownerDocument.createElement('button');
    item.type = 'button';
    item.dataset.workbenchStep = step;
    item.dataset.state =
      availability === 'available' && options.activeStep === step ? 'current' : availability;
    item.setAttribute('aria-current', options.activeStep === step ? 'step' : 'false');
    item.disabled = availability === 'pending' || availability === 'unavailable';
    item.textContent = label;
    steps.appendChild(item);
  }

  const editor = ownerDocument.createElement('main');
  editor.className = 'designer-static-data-content';
  editor.dataset.designerScrollScope = `data-workbench-editor:${options.scrollScope}`;
  // 工作台与内联面板吃同一批 section 节点（工厂产出），这里只决定摆在第几列。
  editor.appendChild(requireSection('host-link', options));
  // 工作台不渲染 `value` 段：它的取值方式由顶部 5 步导航表达（`[data-workbench-step]`）。
  // 目录与配置共用一个 `source` 段（两者互斥），与检查器完全同源。
  editor.appendChild(requireSection('source', options));
  // 数据集有描述符才有映射 / 变换步骤；host-resource 没有描述符，但更新策略（authoring）
  // 仍是实例级字段，必须出现在工作台里——它是检查器只读事实唯一的「在别处修改」落点。
  if (options.descriptor !== undefined || options.mode === 'host-resource') {
    editor.append(
      requireSection('authoring', options),
      renderWorkbenchNotice(
        ownerDocument,
        'transform',
        DESIGNER_UI_TEXT.dataSource.transformStep,
        DESIGNER_UI_TEXT.dataSource.transformUnavailable,
      ),
      renderWorkbenchNotice(
        ownerDocument,
        'refresh',
        DESIGNER_UI_TEXT.dataSource.refreshStep,
        refreshStrategyNotice(options.authoring),
      ),
    );
  }

  const preview = requireSection('preview', options);
  const body = ownerDocument.createElement('div');
  body.className = 'designer-data-workbench-grid';
  body.append(steps, editor, preview);

  workbench.dataset.kind = 'dataset';
  workbench.dataset.inspectorPane = 'data';
  workbench.append(header, closeConfirm, body);
  return workbench;
}

function requireSection(
  key: Parameters<typeof createDatasetSection>[0],
  options: DesignerDataSourcePanelOptions,
): HTMLElement {
  const element = createDatasetSection(key, options);
  if (element === undefined) throw new Error(`DATASET_SECTION_UNAVAILABLE:${key}`);
  return element;
}

function renderCloseConfirmation(ownerDocument: Document, visible: boolean): HTMLElement {
  const confirmation = ownerDocument.createElement('section');
  confirmation.className = 'designer-workbench-confirm';
  confirmation.hidden = !visible;
  confirmation.dataset.datasetDiscardConfirm = 'true';
  const copy = ownerDocument.createElement('span');
  const title = ownerDocument.createElement('strong');
  title.textContent = DESIGNER_UI_TEXT.dataSource.discardTitle;
  const detail = ownerDocument.createElement('small');
  detail.textContent = DESIGNER_UI_TEXT.dataSource.discardDetail;
  copy.append(title, detail);
  const actions = ownerDocument.createElement('span');
  actions.append(
    datasetAction(ownerDocument, 'keep-editing', DESIGNER_UI_TEXT.dataSource.keepEditing),
    datasetAction(
      ownerDocument,
      'discard-workbench',
      DESIGNER_UI_TEXT.dataSource.discard,
      'danger',
    ),
  );
  confirmation.append(copy, actions);
  return confirmation;
}

function renderWorkbenchNotice(
  ownerDocument: Document,
  step: string,
  titleText: string,
  detailText: string,
): HTMLElement {
  const section = ownerDocument.createElement('section');
  section.className = 'designer-dataset-config-section designer-data-workbench-notice';
  section.dataset.workbenchSection = step;
  section.dataset.inspectorSearchSection = 'true';
  section.dataset.inspectorSearchText = `${titleText} ${detailText}`;
  section.tabIndex = -1;
  const title = ownerDocument.createElement('h4');
  title.textContent = titleText;
  const detail = ownerDocument.createElement('p');
  detail.textContent = detailText;
  section.append(title, detail);
  return section;
}
