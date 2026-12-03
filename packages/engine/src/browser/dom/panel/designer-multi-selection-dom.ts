import type { ScreenDocument } from '@base-screen/contracts';
import type { ScreenInteractionState } from '@base-screen/core';
import {
  BASE_SCREEN_RESERVED_STYLE_SCHEMAS,
  type BaseScreenMaterialCatalog,
} from '@base-screen/plugin-core';
import { commonStyleFields } from '../../../common/operations/selection/designer-multi-selection-operations.js';
import type { DesignerInspectorContext } from '../../../common/operations/style/designer-inspector.js';
import { designerMaterialEditorKeys } from '../../../common/operations/style/designer-material-appearance.js';
import { DESIGNER_UI_TEXT } from '../../../common/ui-text/designer-ui-text.js';
import { appendDesignerQuickStyle } from '../designer-quick-style-dom.js';
import {
  appendActionButton,
  appendBatchArrangeButton,
  appendBatchNumberInput,
  appendBatchStyleControl,
  appendListItem,
  appendSection,
  multiSelectionGroupUnavailableReason,
} from './designer-panel-primitives.js';

export function appendMultiSelectionControls(
  properties: HTMLElement,
  context: Extract<DesignerInspectorContext, { readonly kind: 'multi-selection' }>,
  document: ScreenDocument | undefined,
  interaction: ScreenInteractionState,
  catalog: BaseScreenMaterialCatalog | undefined,
): void {
  const summary = appendSection(properties, DESIGNER_UI_TEXT.propertiesPanel.selectionSummary);
  summary.className += ' designer-inspector-batch-summary';
  const list = properties.ownerDocument.createElement('ul');
  list.className = 'designer-inspector-summary';
  appendListItem(list, DESIGNER_UI_TEXT.propertiesPanel.multiSelect(context.summary.count));
  appendListItem(
    list,
    context.summary.sameParent
      ? DESIGNER_UI_TEXT.propertiesPanel.sameParentSelection
      : DESIGNER_UI_TEXT.propertiesPanel.mixedParentSelection,
  );
  if (context.summary.hasLocked) {
    appendListItem(list, DESIGNER_UI_TEXT.propertiesPanel.containsLockedSelection);
  }
  if (context.summary.hasHidden) {
    appendListItem(list, DESIGNER_UI_TEXT.propertiesPanel.containsHiddenSelection);
  }
  if (context.summary.canAlign)
    appendListItem(list, DESIGNER_UI_TEXT.propertiesPanel.alignAvailable);
  if (context.summary.canDistribute) {
    appendListItem(list, DESIGNER_UI_TEXT.propertiesPanel.distributeAvailable);
  }
  summary.appendChild(list);
  const arrange = appendSection(properties, DESIGNER_UI_TEXT.propertiesPanel.arrangeActions);
  arrange.className += ' designer-inspector-batch-arrange';
  const arrangeGrid = properties.ownerDocument.createElement('div');
  arrangeGrid.className = 'designer-inspector-batch-arrange-grid';
  for (const [action, label, icon] of [
    ['align-left', DESIGNER_UI_TEXT.propertiesPanel.alignLeft, 'align-left'],
    ['align-center', DESIGNER_UI_TEXT.propertiesPanel.alignCenter, 'align-center'],
    ['align-right', DESIGNER_UI_TEXT.propertiesPanel.alignRight, 'align-right'],
    ['align-top', DESIGNER_UI_TEXT.propertiesPanel.alignTop, 'align-top'],
    ['align-middle', DESIGNER_UI_TEXT.propertiesPanel.alignMiddle, 'align-middle'],
    ['align-bottom', DESIGNER_UI_TEXT.propertiesPanel.alignBottom, 'align-bottom'],
  ] as const) {
    appendBatchArrangeButton(
      arrangeGrid,
      label,
      action,
      icon,
      !context.summary.canAlign,
      DESIGNER_UI_TEXT.propertiesPanel.alignUnavailableCount,
    );
  }
  appendBatchArrangeButton(
    arrangeGrid,
    DESIGNER_UI_TEXT.propertiesPanel.distributeHorizontal,
    'distribute-horizontal',
    'distribute-h',
    !context.summary.canDistribute,
    DESIGNER_UI_TEXT.propertiesPanel.distributeUnavailableCount,
  );
  appendBatchArrangeButton(
    arrangeGrid,
    DESIGNER_UI_TEXT.propertiesPanel.distributeVertical,
    'distribute-vertical',
    'distribute-v',
    !context.summary.canDistribute,
    DESIGNER_UI_TEXT.propertiesPanel.distributeUnavailableCount,
  );
  arrange.appendChild(arrangeGrid);
  appendBatchGeometryControls(properties, context, interaction);
  appendBatchQuickConfiguration(properties, context, interaction, catalog);
  appendBatchStyleControls(properties, context, document, interaction, catalog);
  const actions = appendSection(properties, DESIGNER_UI_TEXT.propertiesPanel.groupActions);
  // 编组、锁定 / 隐藏是多选的高频操作，基础可见（ADR-0102 §7）。
  actions.className += ' designer-inspector-batch-secondary-actions';
  appendActionButton(
    actions,
    DESIGNER_UI_TEXT.propertiesPanel.actionGroup,
    'group',
    !context.summary.canGroup,
    multiSelectionGroupUnavailableReason(context.summary),
  );
  appendMultiSelectionStateActions(properties, context);
}

/**
 * 批量几何编辑区（ADR-0053 R1）：宽度/高度/旋转，值显示焦点组件当前值，
 * 编辑后应用到全部选中组件。全部锁定或无选中时禁用。
 */
function appendMultiSelectionStateActions(
  properties: HTMLElement,
  context: Extract<DesignerInspectorContext, { readonly kind: 'multi-selection' }>,
): void {
  const section = appendSection(properties, DESIGNER_UI_TEXT.propertiesPanel.selectionActions);
  section.className += ' designer-inspector-batch-secondary-actions';
  const allLocked = context.components.every((component) => component.status.locked);
  const allHidden = context.components.every((component) => component.status.hidden);
  appendActionButton(
    section,
    allLocked
      ? DESIGNER_UI_TEXT.propertiesPanel.actionUnlock
      : DESIGNER_UI_TEXT.propertiesPanel.actionLock,
    allLocked ? 'unlock' : 'lock',
    false,
    '',
  );
  appendActionButton(
    section,
    allHidden
      ? DESIGNER_UI_TEXT.propertiesPanel.actionShow
      : DESIGNER_UI_TEXT.propertiesPanel.actionHide,
    allHidden ? 'show' : 'hide',
    false,
    '',
  );
  appendActionButton(
    section,
    DESIGNER_UI_TEXT.propertiesPanel.actionDuplicate,
    'duplicate',
    false,
    '',
  );
  appendActionButton(
    section,
    DESIGNER_UI_TEXT.propertiesPanel.actionDelete,
    'delete',
    allLocked,
    allLocked ? DESIGNER_UI_TEXT.propertiesPanel.actionUnavailableAllLocked : '',
  );
}

function appendBatchGeometryControls(
  properties: HTMLElement,
  context: Extract<DesignerInspectorContext, { readonly kind: 'multi-selection' }>,
  interaction: ScreenInteractionState,
): void {
  const focused =
    context.components.find((item) => item.id === interaction.focusedComponentId) ??
    context.components[0];
  if (focused === undefined) return;
  const disabled =
    context.summary.hasLocked && context.components.every((item) => item.status.locked);
  const hint = disabled
    ? DESIGNER_UI_TEXT.propertiesPanel.batchAllLocked
    : DESIGNER_UI_TEXT.propertiesPanel.batchActionsHint(context.summary.count);
  const geometry = appendSection(properties, DESIGNER_UI_TEXT.propertiesPanel.geometry);
  geometry.className += ' designer-inspector-batch-geometry';
  const position = appendBatchFieldRow(
    geometry,
    DESIGNER_UI_TEXT.propertiesPanel.batchObjectPosition,
  );
  // 坐标是父级相对值：跨父级时批量写同一个本地坐标并不会视觉对齐，只保留读数能力。
  const positionDisabled = disabled || !context.summary.sameParent;
  const positionHint = disabled
    ? hint
    : context.summary.sameParent
      ? hint
      : DESIGNER_UI_TEXT.propertiesPanel.batchPositionCrossParentHint;
  appendBatchNumberInput(
    position,
    DESIGNER_UI_TEXT.propertiesPanel.x,
    'x',
    focused.position.x,
    context.components.some((item) => item.position.x !== focused.position.x),
    positionDisabled,
    positionHint,
  );
  appendBatchNumberInput(
    position,
    DESIGNER_UI_TEXT.propertiesPanel.y,
    'y',
    focused.position.y,
    context.components.some((item) => item.position.y !== focused.position.y),
    positionDisabled,
    positionHint,
  );
  const size = appendBatchFieldRow(geometry, DESIGNER_UI_TEXT.propertiesPanel.batchObjectSize);
  appendBatchNumberInput(
    size,
    DESIGNER_UI_TEXT.propertiesPanel.width,
    'width',
    focused.size.width,
    context.components.some((item) => item.size.width !== focused.size.width),
    disabled,
    hint,
  );
  appendBatchNumberInput(
    size,
    DESIGNER_UI_TEXT.propertiesPanel.height,
    'height',
    focused.size.height,
    context.components.some((item) => item.size.height !== focused.size.height),
    disabled,
    hint,
  );
  const rotation = appendBatchNumberInput(
    geometry,
    DESIGNER_UI_TEXT.propertiesPanel.rotation,
    'rotation',
    focused.rotation,
    context.components.some((item) => item.rotation !== focused.rotation),
    disabled,
    hint,
  );
  rotation.classList.add('designer-inspector-batch-rotation');
}

function appendBatchQuickConfiguration(
  properties: HTMLElement,
  context: Extract<DesignerInspectorContext, { readonly kind: 'multi-selection' }>,
  interaction: ScreenInteractionState,
  catalog: BaseScreenMaterialCatalog | undefined,
): void {
  const focused =
    context.components.find((item) => item.id === interaction.focusedComponentId) ??
    context.components[0];
  if (
    focused === undefined ||
    !context.components.every((component) => component.type === focused.type)
  ) {
    return;
  }
  const manifest = catalog?.get(focused.type)?.manifest;
  if (manifest === undefined) return;
  appendDesignerQuickStyle(properties, manifest, {
    components: context.components,
    includePresets: false,
    preferenceContext: `batch:${manifest.type}`,
    title: DESIGNER_UI_TEXT.propertiesPanel.quickConfiguration,
    variant: 'batch',
  });
}

function appendBatchFieldRow(parent: HTMLElement, labelText: string): HTMLElement {
  const row = parent.ownerDocument.createElement('div');
  row.className = 'designer-inspector-batch-field-row';
  const label = parent.ownerDocument.createElement('span');
  label.className = 'designer-inspector-batch-field-row-label';
  label.textContent = labelText;
  const controls = parent.ownerDocument.createElement('div');
  controls.className = 'designer-inspector-batch-field-row-controls';
  row.appendChild(label);
  row.appendChild(controls);
  parent.appendChild(row);
  return controls;
}

/**
 * 批量样式编辑区（ADR-0053 R2）：所有选中组件外观区 style 字段的交集；
 * 交集为空（混合类型）时仍提供引擎级保留样式（不透明度），避免整段空白。
 * 控件复用单选渲染（三段式调色板等）。
 */
function appendBatchStyleControls(
  properties: HTMLElement,
  context: Extract<DesignerInspectorContext, { readonly kind: 'multi-selection' }>,
  document: ScreenDocument | undefined,
  interaction: ScreenInteractionState,
  catalog: BaseScreenMaterialCatalog | undefined,
): void {
  if (document === undefined) return;
  const componentIds = context.components.map((item) => item.id);
  const fields = commonStyleFields(document, componentIds, catalog);
  const focused =
    context.components.find((item) => item.id === interaction.focusedComponentId) ??
    context.components[0];
  const manifest = focused === undefined ? undefined : catalog?.get(focused.type)?.manifest;
  // 引擎级保留样式（不透明度等）对所有物料生效，跨类型选择也必须有可调项（ADR-0099 §2.3）。
  const reservedFields = fields.includes('opacity') ? [] : (['opacity'] as const);
  if (manifest === undefined || focused === undefined) return;
  const disabled =
    context.summary.hasLocked && context.components.every((item) => item.status.locked);
  const hint = disabled
    ? DESIGNER_UI_TEXT.propertiesPanel.batchAllLocked
    : DESIGNER_UI_TEXT.propertiesPanel.batchActionsHint(context.summary.count);
  const style = appendSection(properties, DESIGNER_UI_TEXT.propertiesPanel.unifiedStyle);
  style.className += ' designer-inspector-batch-unified-style';
  for (const field of reservedFields) {
    const schema =
      manifest.styleSchema?.properties?.[field] ?? BASE_SCREEN_RESERVED_STYLE_SCHEMAS[field];
    if (schema?.kind !== 'number') continue;
    appendBatchStyleControl(
      style,
      DESIGNER_UI_TEXT.propertiesPanel.opacity,
      field,
      focused.style[field],
      context.components.some(
        (item) => JSON.stringify(item.style[field]) !== JSON.stringify(focused.style[field]),
      ),
      schema,
      'number',
      false,
      disabled,
      hint,
    );
  }
  const editorKeys = (item: { readonly type: string }) => {
    const itemManifest = catalog?.get(item.type)?.manifest;
    return itemManifest === undefined ? [] : designerMaterialEditorKeys(itemManifest, 'style');
  };
  for (const field of fields) {
    const schema = manifest.styleSchema?.properties?.[field];
    const entry = designerMaterialEditorKeys(manifest, 'style').find((item) => item.key === field);
    if (schema === undefined || entry === undefined) continue;
    appendBatchStyleControl(
      style,
      entry.field.label,
      field,
      focused.style[field],
      context.components.some(
        (item) => JSON.stringify(item.style[field]) !== JSON.stringify(focused.style[field]),
      ),
      schema,
      batchControl(entry.field.control),
      context.components.every((item) =>
        editorKeys(item).some(
          (candidate) => candidate.key === field && candidate.field.allowGradient === true,
        ),
      ),
      disabled,
      hint,
    );
  }
}

/** 批量控件只有五种形态：带量纲的数字与步进器都退成数字框，分段退成下拉。 */
function batchControl(control: string): 'color' | 'boolean' | 'select' | 'number' | 'text' {
  if (control === 'color' || control === 'boolean' || control === 'text') return control;
  if (control === 'select' || control === 'segmented') return 'select';
  return 'number';
}
