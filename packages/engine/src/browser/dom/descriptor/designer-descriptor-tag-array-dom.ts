import type { ScreenJsonObject, ScreenJsonValue } from '@base-screen/contracts';
import {
  type BaseScreenMaterialEditorField,
  type BaseScreenMaterialPropSchema,
  resolveSchema,
} from '@base-screen/plugin-core';
import { DESIGNER_UI_TEXT } from '../../../common/ui-text/designer-ui-text.js';
import {
  createDesignerColorPalette,
  readDesignerColorPaletteValue,
} from '../color/designer-color-palette-dom.js';
import { createDesignerFieldRow } from '../designer-field-primitives.js';
import { designerIcon } from '../designer-icons.js';
import {
  appendDesignerFieldMessage,
  createDesignerButton,
  createDesignerCheckbox,
  createDesignerSegmented,
} from '../designer-ui-primitives.js';
import {
  createDescriptorControl,
  createDescriptorRangeControl,
  descriptorFieldSchema,
} from './designer-descriptor-control-dom.js';
import {
  type DesignerDescriptorContext,
  readFieldTargetValue,
} from './designer-descriptor-model.js';

type AffixSide = 'prefix' | 'suffix';

interface AffixEditor {
  readonly anchor: HTMLElement;
  readonly cleanup: () => void;
}

let openEditor: AffixEditor | undefined;

/**
 * tag-array：数组项以标签呈现。前缀/后缀不再占一列分组文字，改由标签自身的
 * 「前 / 后」侧别徽标区分；标签同时带出各项的字重、颜色与字号差异。
 * 点击标签或「添加」才打开悬浮窗。
 * 悬浮窗内是本地草稿——输入过程不写文档，应用时由数组事务一次性写回整份数组，
 * 取消、Esc、点击外部都只丢弃草稿。这样检查器整栏重绘不会把半成品写进 canonical 文档。
 */
export function appendDescriptorTagArrayControls(
  parent: HTMLElement,
  field: BaseScreenMaterialEditorField,
  context: DesignerDescriptorContext,
): void {
  const ownerDocument = parent.ownerDocument;
  const container = ownerDocument.createElement('div');
  container.className = 'designer-descriptor-affixes';
  // 分区标题已经是「前后缀」，字段行不再重复同一标题；保留分组语义给读屏。
  container.setAttribute('role', 'group');
  container.setAttribute('aria-label', field.label);

  const items = readAffixItems(field, context);
  const arraySchema = descriptorFieldSchema(field, context);
  const maxItems = arraySchema?.kind === 'array' ? arraySchema.maxItems : undefined;
  const canAdd = maxItems === undefined || items.length < maxItems;
  const tags = ownerDocument.createElement('div');
  tags.className = 'designer-affix-tags';
  // 先前缀后后缀：同一侧聚在一起，侧别仍由每枚标签的徽标交代。
  for (const side of ['prefix', 'suffix'] as const) {
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      if (!isRecordValue(item) || item.side !== side || typeof item.text !== 'string') continue;
      if (item.text === '') continue;
      tags.appendChild(createAffixTag(container, field, context, side, index, item));
    }
  }
  // 添加入口跟标签同排：有标签时收成一枚加号胶囊，空态展开成「+ 添加前后缀」。
  const hasTags = tags.childElementCount > 0;
  tags.appendChild(createAffixAddButton(container, field, context, canAdd, maxItems, hasTags));
  container.appendChild(tags);
  parent.appendChild(container);
}

/**
 * 添加入口不再单独占一行：它跟标签一起排，有标签时收成虚线加号胶囊，
 * 空态展开成「+ 添加前后缀」。类型仍然在悬浮窗里选，不为两侧各放一个 +。
 */
function createAffixAddButton(
  container: HTMLElement,
  field: BaseScreenMaterialEditorField,
  context: DesignerDescriptorContext,
  canAdd: boolean,
  maxItems: number | undefined,
  compact: boolean,
): HTMLButtonElement {
  const ownerDocument = container.ownerDocument;
  const button = createDesignerButton(ownerDocument, {
    className: 'designer-affix-add',
  });
  const label = DESIGNER_UI_TEXT.descriptor.affix.addAffix;
  const icon = ownerDocument.createElement('span');
  icon.className = 'designer-affix-add-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = designerIcon('plus');
  const text = ownerDocument.createElement('span');
  text.className = 'designer-affix-add-label';
  text.textContent = label;
  button.append(icon, text);
  button.dataset.compact = String(compact);
  button.setAttribute('aria-label', label);
  button.dataset.tip = canAdd
    ? label
    : DESIGNER_UI_TEXT.descriptor.affix.limitReached(maxItems ?? 0);
  button.disabled = !canAdd;
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openAffixEditor(container, field, context, -1, 'prefix', button);
  });
  return button;
}

function createAffixTag(
  container: HTMLElement,
  field: BaseScreenMaterialEditorField,
  context: DesignerDescriptorContext,
  side: AffixSide,
  index: number,
  item: ScreenJsonObject,
): HTMLButtonElement {
  const ownerDocument = container.ownerDocument;
  const text = typeof item.text === 'string' ? item.text : '';
  const button = ownerDocument.createElement('button');
  button.type = 'button';
  button.className = 'designer-affix-tag';
  button.dataset.descriptorAffixEdit = String(index);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  const sideLabel =
    side === 'prefix'
      ? DESIGNER_UI_TEXT.descriptor.affix.editPrefix
      : DESIGNER_UI_TEXT.descriptor.affix.editSuffix;
  button.setAttribute('aria-label', DESIGNER_UI_TEXT.descriptor.affix.tagLabel(sideLabel, text));
  button.dataset.tip = text;

  // 标签自己交代侧别与样式：「前 / 后」徽标取代左侧分组文字，色点交代颜色，
  // 字重落到文字上，字号只在偏离正文时追加一枚极小读数。
  // 22px 高的胶囊放不下 42px 的排版，但「和正文不同」必须一眼可见。
  const sideBadge = ownerDocument.createElement('span');
  sideBadge.className = 'designer-affix-tag-side';
  sideBadge.setAttribute('aria-hidden', 'true');
  sideBadge.textContent =
    side === 'prefix'
      ? DESIGNER_UI_TEXT.descriptor.affix.prefixShort
      : DESIGNER_UI_TEXT.descriptor.affix.suffixShort;
  button.appendChild(sideBadge);

  const color = typeof item.color === 'string' && item.color !== '' ? item.color : undefined;
  if (color !== undefined) {
    const dot = ownerDocument.createElement('span');
    dot.className = 'designer-affix-tag-dot';
    dot.setAttribute('aria-hidden', 'true');
    dot.style.backgroundColor = color;
    button.appendChild(dot);
  }
  const label = ownerDocument.createElement('span');
  label.className = 'designer-affix-tag-text';
  label.textContent = text;
  if (item.fontWeight === '400' || item.fontWeight === '700') {
    label.style.fontWeight = item.fontWeight;
  }
  button.appendChild(label);
  const size =
    typeof item.fontSize === 'number' && Number.isFinite(item.fontSize) ? item.fontSize : undefined;
  const bodySize =
    typeof context.component.style.fontSize === 'number'
      ? context.component.style.fontSize
      : undefined;
  if (size !== undefined && size !== bodySize) {
    const meta = ownerDocument.createElement('span');
    meta.className = 'designer-affix-tag-meta';
    meta.textContent = String(size);
    button.appendChild(meta);
  }
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openAffixEditor(container, field, context, index, side, button);
  });
  return button;
}

function openAffixEditor(
  container: HTMLElement,
  field: BaseScreenMaterialEditorField,
  context: DesignerDescriptorContext,
  index: number,
  initialSide: AffixSide,
  anchor: HTMLElement,
): void {
  closeAffixEditor();
  const ownerDocument = container.ownerDocument;
  const items = readAffixItems(field, context);
  const record = index >= 0 && isRecordValue(items[index]) ? items[index] : undefined;
  const editing = record !== undefined;
  const currentSide =
    record?.side === 'suffix' || record?.side === 'prefix' ? record.side : initialSide;
  const copy = DESIGNER_UI_TEXT.descriptor.affix;
  let side: AffixSide = currentSide;
  const titleFor = (): string =>
    editing
      ? side === 'prefix'
        ? copy.editPrefix
        : copy.editSuffix
      : side === 'prefix'
        ? copy.newPrefix
        : copy.newSuffix;
  const placeholderFor = (): string =>
    side === 'prefix' ? copy.prefixPlaceholder : copy.suffixPlaceholder;
  const title = titleFor();
  const arraySchema = descriptorFieldSchema(field, context);
  const itemSchema = arraySchema?.kind === 'array' ? arraySchema.items : undefined;
  const itemFields = field.itemFields ?? [];

  const panel = ownerDocument.createElement('div');
  panel.className = 'designer-affix-editor';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', title);

  const header = ownerDocument.createElement('div');
  header.className = 'designer-affix-editor-header';
  const heading = ownerDocument.createElement('span');
  heading.className = 'designer-affix-editor-title';
  heading.textContent = title;
  const close = ownerDocument.createElement('button');
  close.type = 'button';
  close.className = 'designer-affix-editor-close';
  close.textContent = '×';
  close.setAttribute('aria-label', copy.cancel);
  header.append(heading, close);

  const form = ownerDocument.createElement('div');
  form.className = 'designer-affix-editor-fields';

  const sideField = findItemField(itemFields, 'side');
  const textField = findItemField(itemFields, 'text') ?? draftField('text', copy.text, 'text');
  const fontSizeField =
    findItemField(itemFields, 'fontSize') ?? draftField('fontSize', copy.fontSize, 'number');
  const fontWeightField =
    findItemField(itemFields, 'fontWeight') ?? draftField('fontWeight', copy.fontWeight, 'select');
  const colorField = findItemField(itemFields, 'color') ?? draftField('color', copy.color, 'color');
  const spacingField =
    findItemField(itemFields, 'spacing') ?? draftField('spacing', copy.spacing, 'number');
  const bodyStyle = context.component.style;
  const bodyFontSize = typeof bodyStyle.fontSize === 'number' ? bodyStyle.fontSize : undefined;
  const bodyFontWeight =
    bodyStyle.fontWeight === '400' || bodyStyle.fontWeight === '700' ? bodyStyle.fontWeight : '400';
  const bodyColor =
    typeof bodyStyle.color === 'string' && bodyStyle.color !== '' ? bodyStyle.color : '#ffffff';
  // 「跟随正文」= 该项没有显式值：新建项默认三项都跟随；编辑旧项时按落库的键判断。
  let fontSizeFollows = typeof record?.fontSize !== 'number';
  let fontWeightFollows = record?.fontWeight !== '400' && record?.fontWeight !== '700';
  let colorFollows = typeof record?.color !== 'string' || record.color === '';

  const segmented = createDesignerSegmented(ownerDocument, {
    ariaLabel: sideField?.label ?? copy.type,
    selection: 'radio',
    selected: side,
    options: [
      { value: 'prefix', label: copy.prefix },
      { value: 'suffix', label: copy.suffix },
    ],
  });
  appendFieldRow(form, sideField?.label ?? copy.type, segmented.element);

  // 文案、字号、字重、颜色都复用检查器的字段控件：文本/下拉/滑杆读数/取色器同源，
  // 不再在浮层里维护第二套原生控件。
  const textHandle = createDescriptorControl(
    ownerDocument,
    textField,
    itemSchemaFor(textField, itemSchema),
    typeof record?.text === 'string' ? record.text : '',
    context.datasetFields,
  );
  const textInput = textHandle.valueTarget as HTMLInputElement;
  textInput.setAttribute('aria-label', textField.label);
  textInput.placeholder = placeholderFor();
  const textRow = appendFieldRow(form, textField.label, textHandle.element);
  const hint = appendDesignerFieldMessage(textRow, textInput, 'affix-text');
  const updateEditorCopy = (): void => {
    const nextTitle = titleFor();
    heading.textContent = nextTitle;
    panel.setAttribute('aria-label', nextTitle);
    textInput.placeholder = placeholderFor();
  };
  textInput.addEventListener('input', () => {
    textInput.removeAttribute('aria-invalid');
    hint.textContent = '';
  });
  for (const [value, option] of segmented.buttons) {
    option.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (value !== 'prefix' && value !== 'suffix') return;
      side = value;
      for (const [key, candidate] of segmented.buttons) {
        candidate.ariaChecked = String(key === side);
        candidate.tabIndex = key === side ? 0 : -1;
      }
      updateEditorCopy();
    });
  }

  const fontSizeSchema = itemSchemaFor(fontSizeField, itemSchema);
  const sizeHandle =
    createDescriptorRangeControl(
      ownerDocument,
      fontSizeField,
      fontSizeSchema,
      typeof record?.fontSize === 'number' ? record.fontSize : bodyFontSize,
    ) ??
    createDescriptorControl(
      ownerDocument,
      fontSizeField,
      fontSizeSchema,
      typeof record?.fontSize === 'number' ? record.fontSize : bodyFontSize,
      context.datasetFields,
    );
  sizeHandle.valueTarget.setAttribute('aria-label', fontSizeField.label);
  const setSizeDisabled = (disabled: boolean): void => {
    if (sizeHandle.element instanceof HTMLInputElement) sizeHandle.element.disabled = disabled;
    sizeHandle.valueTarget.disabled = disabled;
  };
  const sizeFollow = createAffixFollowToggle(
    ownerDocument,
    fontSizeField.label,
    fontSizeFollows,
    (following) => {
      fontSizeFollows = following;
      setSizeDisabled(following);
    },
  );
  setSizeDisabled(fontSizeFollows);
  appendFieldRow(
    form,
    fontSizeField.label,
    sizeHandle.element,
    sizeHandle.trailing,
    sizeFollow.element,
    'designer-affix-style-control',
  );

  const weightHandle = createDescriptorControl(
    ownerDocument,
    fontWeightField,
    itemSchemaFor(fontWeightField, itemSchema),
    record?.fontWeight === '400' || record?.fontWeight === '700'
      ? record.fontWeight
      : bodyFontWeight,
    context.datasetFields,
  );
  weightHandle.valueTarget.setAttribute('aria-label', fontWeightField.label);
  const weightTrigger = weightHandle.element.querySelector<HTMLButtonElement>(
    '.designer-select-trigger',
  );
  const setWeightDisabled = (disabled: boolean): void => {
    weightHandle.valueTarget.disabled = disabled;
    if (weightTrigger !== null) weightTrigger.disabled = disabled;
  };
  const weightFollow = createAffixFollowToggle(
    ownerDocument,
    fontWeightField.label,
    fontWeightFollows,
    (following) => {
      fontWeightFollows = following;
      setWeightDisabled(following);
    },
  );
  setWeightDisabled(fontWeightFollows);
  appendFieldRow(
    form,
    fontWeightField.label,
    weightHandle.element,
    undefined,
    weightFollow.element,
  );

  const palette = createDesignerColorPalette(
    ownerDocument,
    typeof record?.color === 'string' && record.color !== '' ? record.color : bodyColor,
    `${context.component.id}:affix:color`,
    { allowGradient: colorField.allowGradient === true },
  );
  const colorControl = palette.controls[0]!;
  colorControl.setAttribute('aria-label', colorField.label);
  const colorTrigger = palette.element.querySelector<HTMLButtonElement>(
    '[data-color-palette-action="toggle"]',
  );
  colorTrigger?.setAttribute('aria-label', colorField.label);
  const setColorDisabled = (disabled: boolean): void => {
    colorControl.disabled = disabled;
    if (colorTrigger !== null) colorTrigger.disabled = disabled;
  };
  const colorFollow = createAffixFollowToggle(
    ownerDocument,
    colorField.label,
    colorFollows,
    (following) => {
      colorFollows = following;
      setColorDisabled(following);
    },
  );
  setColorDisabled(colorFollows);
  appendFieldRow(form, colorField.label, palette.element, undefined, colorFollow.element);

  // 间距独立于正文字号：直接写数值，0 表示紧贴正文。
  const spacingSchema = itemSchemaFor(spacingField, itemSchema);
  const spacingValue = typeof record?.spacing === 'number' ? record.spacing : 0;
  const spacingHandle =
    createDescriptorRangeControl(ownerDocument, spacingField, spacingSchema, spacingValue) ??
    createDescriptorControl(
      ownerDocument,
      spacingField,
      spacingSchema,
      spacingValue,
      context.datasetFields,
    );
  spacingHandle.valueTarget.setAttribute('aria-label', spacingField.label);
  appendFieldRow(form, spacingField.label, spacingHandle.element, spacingHandle.trailing);

  const actions = ownerDocument.createElement('div');
  actions.className = 'designer-affix-editor-actions';
  if (editing) {
    const remove = createDesignerButton(ownerDocument, {
      text: copy.remove,
      className: 'designer-affix-editor-remove',
    });
    remove.dataset.descriptorArrayPath = JSON.stringify(field.path);
    remove.dataset.descriptorArrayAction = 'remove';
    remove.dataset.descriptorArrayIndex = String(index);
    // 提交后检查器会重绘；浮层挂在检查器外，需要自己收掉。微任务让点击先完成冒泡。
    remove.addEventListener('click', () => queueMicrotask(() => closeAffixEditor()));
    actions.appendChild(remove);
  }
  const cancel = createDesignerButton(ownerDocument, { text: copy.cancel });
  cancel.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeAffixEditor(true);
  });
  const apply = createDesignerButton(ownerDocument, {
    text: copy.apply,
    variant: 'primary',
    className: 'designer-affix-editor-apply',
  });
  apply.dataset.descriptorArrayPath = JSON.stringify(field.path);
  apply.dataset.descriptorArrayAction = 'set';
  apply.dataset.descriptorArrayIndex = String(editing ? index : items.length);
  apply.addEventListener('click', (event) => {
    if (textInput.value.trim() === '') {
      event.preventDefault();
      event.stopPropagation();
      textInput.setAttribute('aria-invalid', 'true');
      hint.textContent = copy.missingText;
      textInput.focus();
      return;
    }
    const item: Record<string, ScreenJsonValue> = {
      side,
      text: textInput.value,
    };
    // 跟随中的项不落键：渲染层缺省回退正文，正文样式改了前后缀自动跟着变。
    if (!fontSizeFollows) {
      const sizeRaw = sizeHandle.valueTarget.value.trim();
      if (sizeRaw !== '') {
        const fontSize = Number(sizeRaw);
        if (Number.isFinite(fontSize)) item.fontSize = fontSize;
      }
    }
    if (!fontWeightFollows) {
      const weight = weightHandle.valueTarget.value;
      if (weight === '400' || weight === '700') item.fontWeight = weight;
    }
    if (!colorFollows) {
      const color = readDesignerColorPaletteValue(colorControl) ?? colorControl.value;
      if (color !== '') item.color = color;
    }
    const spacingRaw = spacingHandle.valueTarget.value.trim();
    if (spacingRaw !== '') {
      const spacing = Number(spacingRaw);
      if (Number.isFinite(spacing) && spacing >= 0) item.spacing = spacing;
    }
    apply.dataset.descriptorArrayItem = JSON.stringify(item);
    queueMicrotask(() => closeAffixEditor());
  });
  actions.append(cancel, apply);
  close.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    closeAffixEditor(true);
  });

  panel.append(header, form, actions);
  // 浮层挂到设计器根上的独立图层：检查器滚动区有 overflow 裁切，且祖先可能建立包含块，
  // fixed 会相对那个祖先而不是视口。变量检查器也用同一套「根图层 + 绝对定位」。
  const scope = container.closest<HTMLElement>('.designer');
  let layer: HTMLDivElement | undefined;
  if (scope !== null) {
    layer = ownerDocument.createElement('div');
    layer.className = 'designer-affix-editor-layer';
    layer.appendChild(panel);
    scope.appendChild(layer);
  } else {
    container.appendChild(panel);
  }
  panel.style.position = layer === undefined ? 'fixed' : 'absolute';
  panel.style.left = '0px';
  panel.style.top = '0px';
  panel.style.visibility = 'hidden';
  // 图层本身 pointer-events:none，卡片必须显式接管指针；否则点击会穿透到下层，
  // 外部 pointerdown 判定把浮层当成「点到外面」而立刻收起。
  panel.style.pointerEvents = 'auto';
  positionAffixEditor(panel, anchor, layer);

  const doc = ownerDocument;
  const onPointerDown = (event: Event): void => {
    const target = event.target;
    if (target === null) return;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    if (panel.contains(target as Node) || anchor.contains(target as Node)) return;
    if (path.includes(panel) || path.includes(anchor)) return;
    closeAffixEditor();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    // 取色器自己处理 Escape：只关取色器，不能再让设计器把选区也清掉。
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    const origin = path.find((node): node is Element => node instanceof Element);
    if (origin !== undefined && origin.closest('.designer-color-palette') !== null) {
      event.stopPropagation();
      return;
    }
    if (panel.querySelector('.designer-color-popover:not([hidden])') !== null) {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    closeAffixEditor(true);
  };
  const onScroll = (event: Event): void => {
    // 卡片自身滚动（字段较多的草稿）不能把自己关掉；只有外层检查器/页面滚动才收起。
    const target = event.target;
    if (target instanceof Node && panel.contains(target)) return;
    closeAffixEditor();
  };
  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('keydown', onKeyDown, true);
  doc.addEventListener('scroll', onScroll, true);
  const view = doc.defaultView;
  view?.addEventListener('resize', onScroll);
  anchor.setAttribute('aria-expanded', 'true');
  panel.style.visibility = '';
  textInput.focus();

  openEditor = {
    anchor,
    cleanup: () => {
      doc.removeEventListener('pointerdown', onPointerDown, true);
      doc.removeEventListener('keydown', onKeyDown, true);
      doc.removeEventListener('scroll', onScroll, true);
      view?.removeEventListener('resize', onScroll);
      anchor.setAttribute('aria-expanded', 'false');
      if (layer === undefined) panel.remove();
      else layer.remove();
    },
  };
}

function closeAffixEditor(restoreFocus = false): void {
  const current = openEditor;
  openEditor = undefined;
  if (current === undefined) return;
  const { anchor } = current;
  current.cleanup();
  if (restoreFocus && anchor.isConnected) anchor.focus();
}

function positionAffixEditor(
  panel: HTMLElement,
  anchor: HTMLElement,
  layer: HTMLElement | undefined,
): void {
  const view = panel.ownerDocument.defaultView;
  const viewportWidth = view?.innerWidth ?? 1280;
  const viewportHeight = view?.innerHeight ?? 800;
  const width = panel.offsetWidth || 280;
  const height = panel.offsetHeight || 280;
  const margin = 8;
  const layerRect = layer?.getBoundingClientRect();
  const originX = layerRect?.left ?? 0;
  const originY = layerRect?.top ?? 0;
  const surfaceWidth = layerRect?.width ?? viewportWidth;
  const inspector = anchor.closest<HTMLElement>('.properties');
  if (inspector !== null) {
    const inspectorRect = inspector.getBoundingClientRect();
    if (inspectorRect.width > 0) {
      // 与变量检查器同一套横向锚定：浮在检查器左侧的工作区上方；
      // 纵向跟随触发按钮，按钮在面板下方时浮层也落在下方，不跳到工作区顶部。
      const workspace =
        anchor.closest<HTMLElement>('.designer')?.querySelector<HTMLElement>('.workspace') ?? null;
      const workspaceRect = workspace?.getBoundingClientRect() ?? null;
      const visibleTop = Math.max(workspaceRect?.top ?? originY, originY, 0);
      const visibleBottom = Math.min(
        workspaceRect?.bottom ?? layerRect?.bottom ?? viewportHeight,
        layerRect?.bottom ?? viewportHeight,
        viewportHeight,
      );
      panel.style.maxHeight = `${Math.max(160, visibleBottom - visibleTop - margin * 2)}px`;
      const measuredHeight = panel.offsetHeight || height;
      const anchorRect = anchor.getBoundingClientRect();
      const left = Math.max(
        margin,
        Math.min(inspectorRect.left - originX - width - 10, surfaceWidth - width - margin),
      );
      const topViewport = Math.max(
        visibleTop + margin,
        Math.min(anchorRect.top, visibleBottom - measuredHeight - margin),
      );
      panel.style.left = `${left}px`;
      panel.style.top = `${topViewport - originY}px`;
      panel.style.zIndex = '60';
      return;
    }
  }
  // 没有检查器布局（如局部预览）时退回标签锚点：优先下方，放不下再翻到上方。
  const rect = anchor.getBoundingClientRect();
  const gap = 6;
  const left = Math.min(
    Math.max(rect.left - originX, margin),
    Math.max(margin, surfaceWidth - width - margin),
  );
  const below = rect.bottom - originY + gap;
  const above = rect.top - originY - height - gap;
  const top =
    below + height <= viewportHeight - margin
      ? below
      : Math.max(margin, Math.min(above, viewportHeight - height - margin));
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  panel.style.zIndex = '60';
}

/**
 * 「跟随正文」勾选：勾上时不落库、由渲染层回退正文；取消勾选后当前值成为显式值。
 * 勾选状态禁用对应控件，避免看起来可改但实际不会落库。
 */
function createAffixFollowToggle(
  ownerDocument: Document,
  label: string,
  following: boolean,
  onChange: (following: boolean) => void,
): { readonly element: HTMLElement } {
  const wrapper = ownerDocument.createElement('label');
  wrapper.className = 'designer-affix-follow';
  const input = createDesignerCheckbox(ownerDocument, {
    ariaLabel: DESIGNER_UI_TEXT.descriptor.affix.followLabel(label),
    checked: following,
  });
  const text = ownerDocument.createElement('span');
  text.className = 'designer-affix-follow-text';
  text.textContent = DESIGNER_UI_TEXT.descriptor.affix.follow;
  wrapper.append(input, text);
  input.addEventListener('change', () => onChange(input.checked));
  return { element: wrapper };
}

function appendFieldRow(
  form: HTMLElement,
  label: string,
  control: HTMLElement,
  trailing?: HTMLElement,
  leading?: HTMLElement,
  controlClassName?: string,
): HTMLElement {
  // 与检查器同一条字段行骨架：74px 标签列 + 控件列、30px 行盒、6px 行距。
  // 用 span 容器避免标签点击激活行内第一个按钮/取色器。
  const row = createDesignerFieldRow(form.ownerDocument, { label, tagName: 'span' });
  if (controlClassName !== undefined) row.control.classList.add(controlClassName);
  if (leading !== undefined) row.control.appendChild(leading);
  row.control.appendChild(control);
  if (trailing !== undefined) row.control.appendChild(trailing);
  form.appendChild(row.field);
  return row.field;
}

function readAffixItems(
  field: BaseScreenMaterialEditorField,
  context: DesignerDescriptorContext,
): readonly ScreenJsonValue[] {
  const value = readFieldTargetValue(field, field.path, context);
  return Array.isArray(value) ? value : [];
}

function findItemField(
  itemFields: readonly BaseScreenMaterialEditorField[],
  key: string,
): BaseScreenMaterialEditorField | undefined {
  return itemFields.find((item) => item.path.length === 1 && item.path[0] === key);
}

function draftField(
  id: string,
  label: string,
  control: BaseScreenMaterialEditorField['control'],
): BaseScreenMaterialEditorField {
  return { id, target: 'props', path: [id], label, control };
}

function itemSchemaFor(
  field: BaseScreenMaterialEditorField,
  schema: BaseScreenMaterialPropSchema | undefined,
): BaseScreenMaterialPropSchema | undefined {
  if (schema?.kind !== 'object') return undefined;
  return resolveSchema(field.path, schema);
}

function isRecordValue(value: ScreenJsonValue | undefined): value is ScreenJsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
