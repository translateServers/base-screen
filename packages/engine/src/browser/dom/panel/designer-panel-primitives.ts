import type { ScreenJsonValue } from '@base-screen/contracts';
import type { BaseScreenMaterialPropSchema } from '@base-screen/plugin-core';
import type { DesignerInspectorContext } from '../../../common/operations/style/designer-inspector.js';
import { DESIGNER_UI_TEXT } from '../../../common/ui-text/designer-ui-text.js';
import type { DesignerIconName } from '../../dom/designer-icons.js';
import { createDesignerColorPalette } from '../color/designer-color-palette-dom.js';
import {
  appendDesignerFieldReset,
  appendDesignerRangeField,
  createDesignerFieldElement,
  createDesignerFieldRow,
  createDesignerSwitchField,
  DESIGNER_ALIGNMENT_ICONS,
  type DesignerFieldRow,
  isDesignerAlignmentEnum,
  isDesignerRangeEligible,
} from '../designer-field-primitives.js';
import { enhanceDesignerSelect } from '../designer-select-dom.js';
import {
  appendDesignerFieldMessage,
  createDesignerButton,
  createDesignerCheckbox,
  createDesignerIconButton,
  createDesignerInput,
  createDesignerSegmented,
  createDesignerSelect,
  createDesignerSwitch,
  createDesignerTextarea,
} from '../designer-ui-primitives.js';
import { createDesignerSection } from './designer-chrome-primitives.js';

function isSelectLike(
  input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
): input is HTMLSelectElement {
  return typeof input.tagName === 'string' && input.tagName.toLowerCase() === 'select';
}

/** 数值区间是否适合双控件（滑杆 + 数字）；无界或超大跨度保持数字输入。 */
function isRangeEligible(
  schema: BaseScreenMaterialPropSchema,
): schema is Extract<BaseScreenMaterialPropSchema, { readonly kind: 'number' }> {
  return schema.kind === 'number' && isDesignerRangeEligible(schema.minimum, schema.maximum);
}

/** 控件落位：开关之外的控件都进控件列；开关走 `createDesignerSwitchField` 的行式布局。 */
function placeFieldControl(
  control: HTMLElement,
  input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
): void {
  if (isSelectLike(input)) {
    control.appendChild(enhanceDesignerSelect(input).element);
  } else {
    control.appendChild(input);
  }
}

export function appendInput(
  parent: HTMLElement,
  labelText: string,
  property: string,
  value: string | number,
  type = 'text',
  min?: string,
): HTMLElement {
  const field = createDesignerFieldElement(parent.ownerDocument, { label: labelText });
  const symbol = geometryPropertySymbol(property);
  if (symbol !== undefined) field.dataset.propertySymbol = symbol;
  const input = createDesignerInput(parent.ownerDocument, {
    appearance: type === 'number' ? 'number' : 'text',
    value: String(value),
    ...(min === undefined ? {} : { min }),
    ...(type === 'number' ? { step: 1 } : {}),
  });
  input.dataset.property = property;
  if (type === 'number') appendNumericKeyboardNudge(input);
  field.appendChild(input);
  appendDesignerFieldMessage(field, input, `property-${property}`);
  parent.appendChild(field);
  return field;
}

/**
 * 数值字段的键盘微调：原生 ↑/↓ 已按 step=1 生效，这里只补 Shift 的 10 倍档。
 * 装配阶段的三列网格放不下减/值/加三段式，所以不换控件外观，只加能力。
 */
function appendNumericKeyboardNudge(input: HTMLInputElement): void {
  input.addEventListener('keydown', (event) => {
    if (!event.shiftKey) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const current = Number(input.value);
    if (!Number.isFinite(current)) return;
    event.preventDefault();
    input.value = String(current + (event.key === 'ArrowUp' ? 10 : -10));
    input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  });
}

function geometryPropertySymbol(property: string): string | undefined {
  if (property === 'x') return 'X';
  if (property === 'y') return 'Y';
  if (property === 'width') return 'W';
  if (property === 'height') return 'H';
  if (property === 'rotation') return '°';
  if (property === 'zIndex') return 'Z';
  return undefined;
}

/** 批量数值输入（ADR-0053）：带 `data-multi-property` 标记，经独立事务分派。 */
export function appendBatchNumberInput(
  parent: HTMLElement,
  labelText: string,
  multiProperty: string,
  value: number,
  mixed: boolean,
  disabled: boolean,
  hint: string,
): HTMLElement {
  const field = createDesignerFieldElement(parent.ownerDocument, { label: labelText });
  const input = createDesignerInput(parent.ownerDocument, {
    appearance: 'number',
    disabled,
    value: mixed ? '' : String(value),
  });
  if (mixed) {
    input.placeholder = DESIGNER_UI_TEXT.inspectorUi.mixed;
    input.dataset.mixed = 'true';
  }
  input.dataset.multiProperty = multiProperty;
  input.setAttribute('data-tip', hint);
  field.appendChild(input);
  appendDesignerFieldMessage(field, input, `multi-property-${multiProperty}`);
  parent.appendChild(field);
  return field;
}

/** 批量样式控件（ADR-0053）：复用单选控件渲染，color 字段走统一三段式调色板。 */
export function appendBatchStyleControl(
  parent: HTMLElement,
  labelText: string,
  style: string,
  value: ScreenJsonValue | undefined,
  mixed: boolean,
  schema: BaseScreenMaterialPropSchema,
  control: string,
  allowGradient: boolean,
  disabled: boolean,
  hint: string,
): void {
  if (control === 'boolean') {
    const { field, input } = createDesignerSwitchField(parent.ownerDocument, {
      label: labelText,
      checked: !mixed && value === true,
      disabled,
    });
    input.dataset.multiProperty = `style:${style}`;
    input.setAttribute('data-tip', hint);
    if (mixed) {
      input.dataset.mixed = 'true';
      input.indeterminate = true;
    }
    appendDesignerFieldMessage(field, input, `multi-style-${style}`);
    parent.appendChild(field);
    return;
  }
  const isColor = control === 'color';
  const row = createDesignerFieldRow(parent.ownerDocument, {
    label: labelText,
    ...(isColor ? { tagName: 'span', stacked: true } : {}),
  });
  if (isColor) {
    const palette = createDesignerColorPalette(
      parent.ownerDocument,
      typeof value === 'string' ? value : undefined,
      `multi:style:${style}`,
      { allowGradient },
    );
    for (const input of palette.controls) {
      input.dataset.multiProperty = `style:${style}`;
      input.disabled = disabled;
      input.setAttribute('data-tip', hint);
      if (mixed) input.dataset.mixed = 'true';
    }
    row.control.appendChild(palette.element);
    appendDesignerFieldMessage(row.field, palette.controls[0]!, `multi-style-${style}`);
  } else {
    // 不透明度在面板上按百分比读写（与单选公共区一致），事务侧仍写 0–1 的 canonical 值。
    const percent = style === 'opacity' && schema.kind === 'number';
    const displayValue =
      percent && !mixed && typeof value === 'number' ? Math.round(value * 100) : value;
    const input = createControl(parent.ownerDocument, displayValue, schema, control, labelText);
    input.dataset.multiProperty = `style:${style}`;
    if (percent) input.dataset.opacityPercent = 'true';
    input.disabled = disabled;
    input.setAttribute('data-tip', hint);
    if (mixed) {
      input.dataset.mixed = 'true';
      if (control === 'select' && isSelectLike(input)) {
        const option = parent.ownerDocument.createElement('option');
        option.value = '';
        option.textContent = DESIGNER_UI_TEXT.inspectorUi.mixed;
        option.selected = true;
        input.prepend(option);
      } else {
        input.value = '';
        (input as HTMLInputElement | HTMLTextAreaElement).placeholder =
          DESIGNER_UI_TEXT.inspectorUi.mixed;
      }
    }
    placeFieldControl(row.control, input);
    appendDesignerFieldMessage(row.field, input, `multi-style-${style}`);
  }
  parent.appendChild(row.field);
}

export function appendCheckbox(
  parent: HTMLElement,
  labelText: string,
  property: string,
  value: boolean,
): void {
  const field = createDesignerFieldElement(parent.ownerDocument, { label: labelText });
  // 状态段勾选框（原型 .insp-row + `.inspector-pane input[type="checkbox"]`）：原生 checkbox + 强调色，
  // 显式 aria-label 与原型标记一致（锁定 / 隐藏）。
  const input = createDesignerCheckbox(parent.ownerDocument, {
    ariaLabel: labelText,
    checked: value,
    value: String(value),
  });
  input.dataset.property = property;
  input.addEventListener('change', () => {
    input.value = String(input.checked);
  });
  field.appendChild(input);
  appendDesignerFieldMessage(field, input, `property-${property}`);
  parent.appendChild(field);
}

/**
 * 状态类布尔（锁定 / 隐藏）用胶囊开关。
 *
 * 语义上它和「行为」段的 boolean 保留键是同一件事（开关某个能力），却一个用方形 checkbox、
 * 一个用 switch，同一栏里紧邻两行就出现两种开关语汇。这里统一到 switch；
 * checkbox 只留给真正的多选场景。
 */
export function appendPropertySwitch(
  parent: HTMLElement,
  labelText: string,
  property: string,
  value: boolean,
): void {
  const { field, input } = createDesignerSwitchField(parent.ownerDocument, {
    label: labelText,
    checked: value,
  });
  input.dataset.property = property;
  input.addEventListener('change', () => {
    input.value = String(input.checked);
  });
  appendDesignerFieldMessage(field, input, `property-${property}`);
  parent.appendChild(field);
}

/** 属性 / 样式布尔：与页面配置同一个开关字段行，整行可点（ADR-0102 §5）。 */
function appendSwitchControl(
  parent: HTMLElement,
  labelText: string,
  value: ScreenJsonValue | undefined,
  target: 'prop' | 'style',
  key: string,
): void {
  const { field, input } = createDesignerSwitchField(parent.ownerDocument, {
    label: labelText,
    checked: value === true,
  });
  if (target === 'prop') input.dataset.prop = key;
  else input.dataset.style = key;
  appendDesignerFieldMessage(field, input, `${target}-${key}`);
  parent.appendChild(field);
}

export function appendPropControl(
  parent: HTMLElement,
  labelText: string,
  prop: string,
  value: ScreenJsonValue | undefined,
  schema: BaseScreenMaterialPropSchema,
  control: string,
  paletteKey: string,
  allowGradient: boolean,
): void {
  if (control === 'boolean') {
    appendSwitchControl(parent, labelText, value, 'prop', prop);
    return;
  }
  const isColor = control === 'color';
  const row = createDesignerFieldRow(parent.ownerDocument, {
    label: labelText,
    ...(isColor ? { tagName: 'span' } : {}),
    ...(isColor || control === 'json' ? { stacked: true } : {}),
  });
  if (isColor) {
    const palette = createDesignerColorPalette(
      parent.ownerDocument,
      typeof value === 'string' ? value : undefined,
      paletteKey,
      { allowGradient },
    );
    for (const input of palette.controls) input.dataset.prop = prop;
    row.control.appendChild(palette.element);
    appendDesignerFieldMessage(row.field, palette.controls[0]!, `prop-${prop}`);
  } else {
    const input = createControl(parent.ownerDocument, value, schema, control, labelText);
    input.dataset.prop = prop;
    placeFieldControl(row.control, input);
    appendDesignerFieldMessage(row.field, input, `prop-${prop}`);
  }
  parent.appendChild(row.field);
}

export interface DesignerStyleControlExtras {
  /** 可选键：已设置时提供「恢复自动」，清空即删除该键。 */
  readonly optional?: boolean;
  /** 读数单位（内嵌在读数右缘）。 */
  readonly unit?: string;
  /** 「自动」时滑杆停的位置：取该键缺省时的实际效果值，而不是最小值。 */
  readonly autoValue?: number;
}

export function appendStyleControl(
  parent: HTMLElement,
  labelText: string,
  style: string,
  value: ScreenJsonValue | undefined,
  schema: BaseScreenMaterialPropSchema,
  control: string,
  paletteKey: string,
  allowGradient: boolean,
  extras: DesignerStyleControlExtras = {},
): void {
  if (control === 'boolean') {
    appendSwitchControl(parent, labelText, value, 'style', style);
    return;
  }
  const isColor = control === 'color';
  const range = control === 'number' && isRangeEligible(schema);
  const resettable = range && extras.optional === true && typeof value === 'number';
  const row = createDesignerFieldRow(parent.ownerDocument, {
    label: labelText,
    ...(isColor ? { tagName: 'span', stacked: true } : {}),
    // 复位按钮不能落在 <label> 里（见 appendDesignerFieldReset）。
    ...(resettable ? { tagName: 'span' } : {}),
  });
  if (isColor) {
    const palette = createDesignerColorPalette(
      parent.ownerDocument,
      typeof value === 'string' ? value : undefined,
      paletteKey,
      { allowGradient },
    );
    for (const input of palette.controls) input.dataset.style = style;
    row.control.appendChild(palette.element);
    appendDesignerFieldMessage(row.field, palette.controls[0]!, `style-${style}`);
  } else if (range && schema.kind === 'number') {
    const number = appendStyleRangeControl(row, labelText, style, value, schema, extras);
    if (resettable) appendDesignerFieldReset(row.labelText, number, labelText);
  } else if (control === 'select' && isAlignmentEnum(schema)) {
    appendStyleSegmentedControl(row, labelText, style, value, schema);
  } else {
    const input = createControl(parent.ownerDocument, value, schema, control, labelText);
    input.dataset.style = style;
    placeFieldControl(row.control, input);
    appendDesignerFieldMessage(row.field, input, `style-${style}`);
  }
  parent.appendChild(row.field);
}

/**
 * 连续数值样式（字号 / 字间距 / 行高…）：滑杆 + 数字双控件，几何与原型 `.range-row` 一致。
 * 只有数字输入携带 `data-style`（唯一值载体）；滑杆在 change 时把值转发给它，避免同一字段
 * 出现两个同属性控件，也让查询/自动化始终命中同一个值载体。
 */
function appendStyleRangeControl(
  row: DesignerFieldRow,
  labelText: string,
  style: string,
  value: ScreenJsonValue | undefined,
  schema: Extract<BaseScreenMaterialPropSchema, { readonly kind: 'number' }>,
  extras: DesignerStyleControlExtras,
): HTMLInputElement {
  const minimum = schema.minimum ?? 0;
  const maximum = schema.maximum ?? 100;
  const current =
    typeof value === 'number' && Number.isFinite(value) ? value : (extras.autoValue ?? minimum);
  const step = Number.isInteger(minimum) && Number.isInteger(maximum) ? 1 : 0.01;
  const rangeField = appendDesignerRangeField(row.control, {
    ariaLabel: labelText,
    min: minimum,
    max: maximum,
    step,
    // 可选数值未设置时保持空输入（与普通 number 控件一致），滑杆停在最小值；
    // 一旦用户拖动滑杆，数字读数立即补上并成为提交值。
    value: value === undefined ? '' : String(current),
    rangeValue: String(current),
    numberClassName: 'designer-field-range-value',
    ...(extras.unit === undefined ? {} : { numberSymbol: extras.unit }),
    ...(value === undefined
      ? { placeholder: DESIGNER_UI_TEXT.inspectorUi.autoValue, empty: true }
      : {}),
    forwardRangeChange: true,
  });
  rangeField.range.dataset.styleRange = style;
  rangeField.number.dataset.style = style;
  appendDesignerFieldMessage(row.field, rangeField.number, `style-${style}`);
  return rangeField.number;
}

/** 三档水平对齐（left / center / right）在原型里是图标分段控件。 */
function isAlignmentEnum(
  schema: BaseScreenMaterialPropSchema,
): schema is Extract<BaseScreenMaterialPropSchema, { readonly kind: 'enum' }> {
  return schema.kind === 'enum' && isDesignerAlignmentEnum(schema.values);
}

/**
 * 对齐分段控件：原生 select 仍是唯一值载体与 change 源（`data-style` 只挂它），
 * 可见按钮只负责改值并派发 change，键盘与既有事务管线保持不变。
 */
function appendStyleSegmentedControl(
  row: DesignerFieldRow,
  labelText: string,
  style: string,
  value: ScreenJsonValue | undefined,
  schema: Extract<BaseScreenMaterialPropSchema, { readonly kind: 'enum' }>,
): void {
  const ownerDocument = row.field.ownerDocument;
  const current = typeof value === 'string' ? value : String(schema.values[0]);
  const select = createDesignerSelect(ownerDocument, {
    ariaLabel: labelText,
    options: schema.values.map((option) => ({
      label: String(option),
      selected: String(option) === current,
      value: String(option),
    })),
    value: current,
  });
  select.className += ' designer-segmented-native';
  select.dataset.style = style;
  const { element: segmented, buttons } = createDesignerSegmented(ownerDocument, {
    ariaLabel: labelText,
    selected: current,
    options: schema.values.map(String).map((optionValue) => ({
      value: optionValue,
      label: optionValue,
      ariaLabel: optionValue,
      icon: DESIGNER_ALIGNMENT_ICONS[optionValue] ?? 'align-left',
      dataset: { segmentedValue: optionValue },
    })),
  });
  for (const [optionValue, option] of buttons) {
    option.addEventListener('click', () => {
      if (select.value === optionValue) return;
      select.value = optionValue;
      for (const [key, candidate] of buttons) candidate.ariaPressed = String(key === optionValue);
      select.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    });
  }
  row.control.append(segmented, select);
  appendDesignerFieldMessage(row.field, select, `style-${style}`);
}

export function appendSection(
  parent: HTMLElement,
  title: string,
  advanced = false,
  open?: boolean,
  key?: string,
  summary?: string,
): HTMLElement {
  // Sections render as native disclosures so every region can be collapsed with
  // pointer or keyboard; open state is persisted by the inspector group
  // preferences machinery in DesignerPanelController. `key` 是折叠偏好的稳定标识，
  // 不传就会退化成按出现顺序生成的 section-N（插分区即平移）。
  return createDesignerSection(parent, {
    advanced,
    title,
    ...(open === undefined ? {} : { open }),
    ...(key === undefined ? {} : { key }),
    ...(summary === undefined ? {} : { summary }),
  }).element;
}

export function appendFieldGrid(parent: HTMLElement): HTMLElement {
  const grid = parent.ownerDocument.createElement('div');
  grid.className = 'designer-field-grid';
  parent.appendChild(grid);
  return grid;
}

export function appendListItem(parent: HTMLElement, text: string): void {
  const item = parent.ownerDocument.createElement('li');
  item.textContent = text;
  parent.appendChild(item);
}

export function appendActionButton(
  parent: HTMLElement,
  label: string,
  action: string,
  disabled: boolean,
  unavailableReason: string,
): void {
  const button = createDesignerButton(parent.ownerDocument, {
    disabled,
    text: label,
    ...(disabled ? { ariaLabel: `${label}：${unavailableReason}`, tip: unavailableReason } : {}),
  });
  button.dataset.action = action;
  parent.appendChild(button);
}

export function appendBatchArrangeButton(
  parent: HTMLElement,
  label: string,
  action: string,
  icon: DesignerIconName,
  disabled: boolean,
  unavailableReason: string,
): void {
  const title = disabled ? `${label}：${unavailableReason}` : label;
  const button = createDesignerIconButton(parent.ownerDocument, {
    ariaLabel: title,
    className: 'designer-inspector-batch-arrange-button',
    disabled,
    icon,
    label,
    tip: title,
  });
  button.dataset.action = action;
  parent.appendChild(button);
}

export function multiSelectionGroupUnavailableReason(
  summary: Extract<DesignerInspectorContext, { readonly kind: 'multi-selection' }>['summary'],
): string {
  if (summary.count < 2) return DESIGNER_UI_TEXT.propertiesPanel.groupUnavailableCount;
  if (!summary.sameParent) return DESIGNER_UI_TEXT.propertiesPanel.groupUnavailableDifferentParents;
  if (summary.hasLocked) return DESIGNER_UI_TEXT.propertiesPanel.groupUnavailableLocked;
  return '';
}

export function createControl(
  ownerDocument: Document,
  value: ScreenJsonValue | undefined,
  schema: BaseScreenMaterialPropSchema,
  control: string,
  ariaLabel?: string,
): HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement {
  if (control === 'boolean') {
    // 元素 boolean 属性（自适应宽度 / 提示框 / 波纹动画…）：原型检查器没有对应行（引擎独有面），
    // 按设计体系推导为布尔「设置项」——与描述符 boolean 字段、页面配置开关同一形态（.switch），
    // 而不是状态段勾选框（锁定 / 隐藏）。
    return createDesignerSwitch(ownerDocument, {
      ...(ariaLabel === undefined ? {} : { ariaLabel }),
      checked: value === true,
    });
  }
  if (control === 'select' && schema.kind === 'enum') {
    return createDesignerSelect(ownerDocument, {
      options: schema.values.map((optionValue) => ({
        label: String(optionValue),
        selected: value === optionValue,
        value: String(optionValue),
      })),
    });
  }
  if (control === 'json') {
    const input = createDesignerTextarea(ownerDocument);
    input.value = JSON.stringify(value);
    return input;
  }
  const appearance = control === 'number' || control === 'color' ? control : 'text';
  return createDesignerInput(ownerDocument, {
    appearance,
    value: String(value ?? ''),
  });
}
