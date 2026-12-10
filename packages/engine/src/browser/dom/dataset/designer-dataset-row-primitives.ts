import { DESIGNER_UI_TEXT } from '../../../common/ui-text/designer-ui-text.js';
import { designerIcon } from '../../dom/designer-icons.js';
import { createDesignerButton } from '../designer-ui-primitives.js';

/**
 * 数据源面板的行原语。
 *
 * 数据源检查器不是属性表单：`.designer-field` 是「74px 标签列 + 控件列」，而这里讲的是
 * 「标识 / 内容 / 动作」三类槽位的列表行。四类行（来源摘要、绑定方式、字段映射、请求参数）
 * 过去各自拼 DOM、各自写窄宽度约束，结果在窄检查器里收缩行为不一致：有的 `nowrap`
 * 溢出面板，有的动作被长内容挤出右边界。
 *
 * 本模块把行结构与槽位类名集中到一处，窄宽度契约只在
 * `designer-workbench-data-binding.css` 定义一份：
 * - `.designer-data-panel-row`：可换行、`min-width: 0`；
 * - `.designer-data-panel-row-fixed`：图标 / 徽标等固定槽位；
 * - `.designer-data-panel-row-main`：可收缩的主内容；
 * - `.designer-data-panel-row-action`：动作槽位，永远不参与收缩。
 *
 * 行自身保留既有类名：视觉层与浏览器断言仍按原来的选择器工作。映射行是
 * 「62px 角色列 + 字段列」的网格，不套 flex 行契约，只共享这里的结构定义。
 */

const ROW_CLASS = 'designer-data-panel-row';
const FIXED_CLASS = 'designer-data-panel-row-fixed';
const MAIN_CLASS = 'designer-data-panel-row-main';
const ACTION_CLASS = 'designer-data-panel-row-action';

function createRow(ownerDocument: Document, className: string): HTMLDivElement {
  const row = ownerDocument.createElement('div');
  row.className = `${ROW_CLASS} ${className}`;
  return row;
}

export interface DesignerDatasetSummaryRowOptions {
  readonly name: string;
  readonly datasetId: string;
}

export interface DesignerDatasetSummaryRow {
  readonly element: HTMLDivElement;
}

/** 来源摘要行：图标 + 名称/类型徽标 + 数据集 ID +「更换来源」。 */
export function createDatasetSummaryRow(
  ownerDocument: Document,
  options: DesignerDatasetSummaryRowOptions,
): DesignerDatasetSummaryRow {
  const header = createRow(ownerDocument, 'designer-dataset-summary-header');
  const mark = ownerDocument.createElement('span');
  mark.className = `designer-dataset-summary-mark ${FIXED_CLASS}`;
  mark.setAttribute('aria-hidden', 'true');
  mark.innerHTML = designerIcon('table');
  const copy = ownerDocument.createElement('div');
  copy.className = `designer-dataset-summary-copy ${MAIN_CLASS}`;
  const nameLine = ownerDocument.createElement('div');
  nameLine.className = 'designer-dataset-summary-name-line';
  const name = ownerDocument.createElement('strong');
  name.className = 'designer-dataset-summary-title';
  name.textContent = options.name;
  const badge = ownerDocument.createElement('span');
  badge.className = `designer-dataset-summary-kind ${FIXED_CLASS}`;
  badge.textContent = DESIGNER_UI_TEXT.dataset.kindBadge;
  nameLine.append(name, badge);
  const key = ownerDocument.createElement('span');
  key.className = 'designer-dataset-summary-key';
  key.dataset.datasetSourceKey = 'true';
  key.textContent = options.datasetId;
  key.title = options.datasetId;
  copy.append(nameLine, key);
  const change = createDesignerButton(ownerDocument, {
    size: 'compact',
    text: DESIGNER_UI_TEXT.dataSource.sourceChange,
    variant: 'ghost',
  });
  change.classList.add(ACTION_CLASS);
  change.dataset.datasetChange = 'true';
  header.append(mark, copy, change);
  return { element: header };
}

export interface DesignerDatasetSourceBindingRowOptions {
  readonly label: string;
  readonly value: string;
  readonly changeLabel: string;
}

export interface DesignerDatasetSourceBindingRow {
  readonly element: HTMLDivElement;
  readonly change: HTMLButtonElement;
}

/** 绑定方式行：标签 + 取值 +「更换绑定方式」。 */
export function createDatasetSourceBindingRow(
  ownerDocument: Document,
  options: DesignerDatasetSourceBindingRowOptions,
): DesignerDatasetSourceBindingRow {
  const row = createRow(ownerDocument, 'designer-dataset-source-binding');
  row.dataset.sourceKindRow = 'true';
  const label = ownerDocument.createElement('span');
  label.className = `designer-dataset-source-binding-label ${FIXED_CLASS}`;
  label.textContent = options.label;
  const value = ownerDocument.createElement('span');
  value.className = `designer-dataset-source-binding-value ${MAIN_CLASS}`;
  value.textContent = options.value;
  const change = createDesignerButton(ownerDocument, {
    size: 'compact',
    text: options.changeLabel,
    variant: 'ghost',
  });
  change.classList.add(ACTION_CLASS);
  change.dataset.sourceKindChange = 'true';
  row.append(label, value, change);
  return { element: row, change };
}

export interface DesignerDatasetBindingRoleRowOptions {
  readonly roleId: string;
  readonly roleLabel: string;
}

export interface DesignerDatasetBindingRoleRow {
  readonly element: HTMLDivElement;
  readonly fieldList: HTMLDivElement;
}

/** 字段映射行：角色列 + 字段列。列宽由 CSS 网格负责，这里只固定结构与语义。 */
export function createDatasetBindingRoleRow(
  ownerDocument: Document,
  options: DesignerDatasetBindingRoleRowOptions,
): DesignerDatasetBindingRoleRow {
  const row = ownerDocument.createElement('div');
  row.className = 'designer-dataset-binding-role';
  row.dataset.datasetBindingRole = options.roleId;
  const label = ownerDocument.createElement('strong');
  label.className = 'designer-dataset-binding-label';
  label.textContent = options.roleLabel;
  const fieldList = ownerDocument.createElement('div');
  fieldList.className = 'designer-dataset-field-list';
  fieldList.setAttribute('role', 'group');
  fieldList.setAttribute('aria-label', options.roleLabel);
  row.append(label, fieldList);
  return { element: row, fieldList };
}

export interface DesignerDatasetParameterRowOptions {
  readonly name: string;
  readonly label: string;
  readonly required: boolean;
}

export interface DesignerDatasetParameterRow {
  readonly element: HTMLDivElement;
  readonly head: HTMLDivElement;
  readonly control: HTMLDivElement;
}

/** 请求参数行：标签 + 取值方式开关 + 整行取值控件。 */
export function createDatasetParameterRow(
  ownerDocument: Document,
  options: DesignerDatasetParameterRowOptions,
): DesignerDatasetParameterRow {
  const element = ownerDocument.createElement('div');
  element.className = 'designer-dataset-parameter';
  element.dataset.datasetParameterRow = options.name;
  const head = createRow(ownerDocument, 'designer-dataset-parameter-head');
  const label = ownerDocument.createElement('span');
  label.className = `designer-dataset-parameter-label ${MAIN_CLASS}`;
  label.textContent = options.label;
  if (options.required) {
    const required = ownerDocument.createElement('span');
    required.className = 'designer-field-required';
    required.setAttribute('aria-hidden', 'true');
    required.textContent = '*';
    label.appendChild(required);
  }
  head.appendChild(label);
  const control = ownerDocument.createElement('div');
  control.className = 'designer-dataset-parameter-control';
  control.dataset.datasetParameterControl = options.name;
  element.append(head, control);
  return { element, head, control };
}
