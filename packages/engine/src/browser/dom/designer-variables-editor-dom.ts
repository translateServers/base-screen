import type { ScreenHostCatalogSummary, ScreenVariable } from '@base-screen/contracts';
import type { DesignerVariableView } from '../../common/operations/designer-variable-view.js';
import { DESIGNER_UI_TEXT } from '../../common/ui-text/designer-ui-text.js';
import { type DesignerIconName, designerIcon } from '../dom/designer-icons.js';
import { createDesignerFieldRow, createDesignerSwitchField } from './designer-field-primitives.js';
import {
  createDesignerButton,
  createDesignerIconButton,
  createDesignerInput,
  createDesignerSegmented,
  createDesignerTextarea,
} from './designer-ui-primitives.js';
import { createDesignerBadge, createDesignerSection } from './panel/designer-chrome-primitives.js';

export interface DesignerVariableCreateDraft {
  readonly type: ScreenVariable['type'];
  readonly name: string;
  readonly description: string;
  readonly valueSource: string;
  readonly sourceId: string | undefined;
  readonly controlled: boolean;
  readonly autoUpdate: boolean;
  readonly autoUpdateInterval: string;
  readonly catalogQuery: string;
  readonly catalogItems: readonly ScreenHostCatalogSummary[];
  readonly catalogCursor: string | undefined;
  readonly catalogPageIndex?: number | undefined;
  readonly catalogHasPreviousPage?: boolean | undefined;
  readonly catalogHasNextPage?: boolean | undefined;
  readonly catalogFeedback: string;
  readonly previewStatus: 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';
  readonly previewSummary: string | undefined;
  /** 目录加载状态：区分「加载中 / 有结果 / 无匹配 / 失败 / 不可用」，供反馈句着色与重试出口使用。 */
  readonly catalogStatus?: DesignerVariableCatalogStatus | undefined;
  /** 主从视图：为 true 时卡片只渲染来源选择视图，表单本身暂不出现。 */
  readonly catalogOpen?: boolean | undefined;
  /** 放大浏览：选择视图铺满更大的卡片，用于长目录。 */
  readonly catalogExpanded?: boolean | undefined;
  /** 运行选项折叠态快照。 */
  readonly runOpen?: boolean | undefined;
}

/** 目录状态：文案仍走 `catalogFeedback`，这里只表达状态本身。 */
export type DesignerVariableCatalogStatus =
  | 'loading'
  | 'ready'
  | 'empty'
  | 'failed'
  | 'unavailable';

const SOURCE_TYPES: readonly {
  readonly type: ScreenVariable['type'];
  readonly action: string;
}[] = [
  { type: 'static', action: 'create-type-static' },
  { type: 'data-source', action: 'create-type-data-source' },
  { type: 'url-query', action: 'create-type-url-query' },
];

export function appendVariableBadge(
  parent: HTMLElement,
  type: ScreenVariable['type'],
): HTMLElement {
  const tone = type === 'data-source' ? 'accent' : type === 'url-query' ? 'success' : 'neutral';
  return createDesignerBadge(parent, {
    text: sourceTypeLabel(type),
    tone,
    dataset: { variableType: type },
  });
}

export function appendCreateEditor(
  content: HTMLElement,
  draft: DesignerVariableCreateDraft,
  configuringIndex?: number,
): void {
  const editor = content.ownerDocument.createElement('section');
  editor.className = 'variable-editor variable-create-row';
  editor.dataset.variableEditor = configuringIndex === undefined ? 'create' : 'configuration';
  editor.dataset.variableIndex = String(configuringIndex ?? -1);
  editor.dataset.variableCreateType = draft.type;
  editor.setAttribute(
    'aria-label',
    configuringIndex === undefined
      ? DESIGNER_UI_TEXT.variables.createTitle
      : DESIGNER_UI_TEXT.variables.editConfigurationTitle,
  );
  const errorId = 'designer-variable-create-error';
  const summary = editor.ownerDocument.createElement('div');
  summary.className = 'variable-error-summary';
  summary.dataset.variableErrorSummary = '';
  summary.setAttribute('role', 'alert');
  summary.hidden = true;
  editor.appendChild(summary);
  appendBasicSection(editor, draft, errorId);
  appendSourceSection(editor, draft);
  appendValueSection(editor, draft, configuringIndex, errorId);
  appendEditorError(editor, errorId);
  appendEditorActions(
    editor,
    configuringIndex === undefined ? 'confirm-create' : 'confirm-config',
    configuringIndex ?? -1,
    configuringIndex === undefined
      ? DESIGNER_UI_TEXT.variables.create
      : DESIGNER_UI_TEXT.variables.save,
  );
  content.appendChild(editor);
}

export function appendRenameEditor(
  row: HTMLElement,
  variable: DesignerVariableView,
  index: number,
): void {
  appendEditorHeading(row, DESIGNER_UI_TEXT.variables.renameTitle, variable.name, variable.type);
  const errorId = `designer-variable-rename-error-${index}`;
  const input = appendEditorField(row, {
    label: DESIGNER_UI_TEXT.variables.name,
    dataKey: 'variableRename',
    dataValue: String(index),
    describedBy: errorId,
  });
  input.value = variable.name;
  appendEditorError(row, errorId);
  appendEditorActions(row, 'confirm-rename', index, DESIGNER_UI_TEXT.variables.save);
}

export function appendDescriptionEditor(
  row: HTMLElement,
  variable: DesignerVariableView,
  index: number,
): void {
  appendEditorHeading(
    row,
    DESIGNER_UI_TEXT.variables.editDescriptionTitle,
    variable.name,
    variable.type,
  );
  const errorId = `designer-variable-description-error-${index}`;
  const input = appendEditorField(row, {
    label: DESIGNER_UI_TEXT.variables.descriptionLabel,
    dataKey: 'variableDescription',
    dataValue: String(index),
    describedBy: errorId,
  });
  input.value = variable.description ?? '';
  appendEditorError(row, errorId);
  appendEditorActions(row, 'confirm-description', index, DESIGNER_UI_TEXT.variables.save);
}

export function appendValueEditor(
  row: HTMLElement,
  variable: DesignerVariableView,
  index: number,
): void {
  appendEditorHeading(row, DESIGNER_UI_TEXT.variables.editValueTitle, variable.name, variable.type);
  const errorId = `designer-variable-value-error-${index}`;
  const input = appendEditorField(row, {
    label: DESIGNER_UI_TEXT.variables.initialValue,
    dataKey: 'variableValue',
    dataValue: String(index),
    describedBy: errorId,
    json: true,
  });
  input.value = JSON.stringify(variable.initialValue);
  appendEditorError(row, errorId);
  appendEditorActions(row, 'confirm-value', index, DESIGNER_UI_TEXT.variables.save);
}

export function appendDeleteConfirmation(row: HTMLElement, name: string, index: number): void {
  const confirmation = row.ownerDocument.createElement('div');
  confirmation.className = 'variable-delete-confirmation';
  const glyph = row.ownerDocument.createElement('span');
  glyph.className = 'variable-delete-glyph';
  glyph.innerHTML = designerIcon('trash');
  confirmation.appendChild(glyph);
  const copy = row.ownerDocument.createElement('span');
  copy.className = 'variable-delete-copy';
  const title = row.ownerDocument.createElement('strong');
  title.textContent = DESIGNER_UI_TEXT.variables.confirmDeleteVariable(name);
  copy.appendChild(title);
  const hint = row.ownerDocument.createElement('small');
  hint.textContent = DESIGNER_UI_TEXT.variables.deleteHint;
  copy.appendChild(hint);
  confirmation.appendChild(copy);
  row.appendChild(confirmation);
  appendEditorActions(row, 'confirm-delete', index, DESIGNER_UI_TEXT.variables.delete, true);
}

export function appendIconLabel(target: HTMLElement, icon: DesignerIconName, label: string): void {
  const glyph = target.ownerDocument.createElement('span');
  glyph.className = 'variable-button-glyph';
  glyph.innerHTML = designerIcon(icon);
  target.appendChild(glyph);
  const copy = target.ownerDocument.createElement('span');
  copy.className = 'variable-button-label';
  copy.textContent = label;
  target.appendChild(copy);
}

function appendBasicSection(
  editor: HTMLElement,
  draft: DesignerVariableCreateDraft,
  describedBy: string,
): void {
  const section = appendFormSection(
    editor,
    DESIGNER_UI_TEXT.variables.sectionBasic,
    'variable-section-basic',
  );
  const name = appendEditorField(section, {
    label: DESIGNER_UI_TEXT.variables.name,
    required: true,
    dataKey: 'variableCreateName',
    describedBy,
  });
  name.value = draft.name;
  const description = appendEditorField(section, {
    label: DESIGNER_UI_TEXT.variables.descriptionLabel,
    multiline: true,
    dataKey: 'variableCreateDescription',
    describedBy,
  });
  description.value = draft.description;
}

/**
 * 来源分区：类型卡在上、当前来源卡在下。
 *
 * 目录不再是表单里的一段手风琴——它是一张**独立的子视图**（见 renderSourcePickerPanel）。
 * 这样类型与来源各占一行稳定高度，打开目录不会把取值和运行选项推到屏幕外。
 */
function appendSourceSection(editor: HTMLElement, draft: DesignerVariableCreateDraft): void {
  const section = appendFormSection(
    editor,
    DESIGNER_UI_TEXT.variables.sectionSource,
    'variable-section-source',
  );
  appendSourceTypeChooser(section, draft.type);
  if (draft.type === 'static') return;
  appendSourceTrigger(section, draft);
}

function appendSourceTypeChooser(section: HTMLElement, selected: ScreenVariable['type']): void {
  const ownerDocument = section.ownerDocument;
  const row = createDesignerFieldRow(ownerDocument, {
    label: DESIGNER_UI_TEXT.variables.sourceTypeLabel,
    tagName: 'span',
  });
  const segmented = createDesignerSegmented(ownerDocument, {
    ariaLabel: DESIGNER_UI_TEXT.variables.sourceTypeLabel,
    selected,
    options: SOURCE_TYPES.map((option) => ({
      value: option.type,
      label: sourceTypeLabel(option.type),
      dataset: { variableAction: option.action },
    })),
  });
  row.control.appendChild(segmented.element);
  section.appendChild(row.field);
}

function appendSourceTrigger(section: HTMLElement, draft: DesignerVariableCreateDraft): void {
  const ownerDocument = section.ownerDocument;
  const selected = draft.sourceId !== undefined && draft.sourceId !== '';
  const item = selected
    ? draft.catalogItems.find((candidate) => candidate.sourceId === draft.sourceId)
    : undefined;
  const row = createDesignerFieldRow(ownerDocument, {
    label: DESIGNER_UI_TEXT.variables.sourceFieldLabel,
    tagName: 'span',
  });
  const trigger = ownerDocument.createElement('button');
  trigger.type = 'button';
  trigger.className = 'variable-source-trigger';
  trigger.dataset.variableAction = 'open-catalog';
  trigger.dataset.variableCatalogSummary = 'true';
  trigger.dataset.variableSourceCard = 'true';
  trigger.dataset.sourceState = selected ? 'selected' : 'empty';
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', String(draft.catalogOpen === true));
  const nameText = selected
    ? (item?.name ?? draft.sourceId ?? DESIGNER_UI_TEXT.variables.unselectedSource)
    : DESIGNER_UI_TEXT.variables.sourceSelect;
  trigger.setAttribute(
    'aria-label',
    selected
      ? DESIGNER_UI_TEXT.variables.selectHost(nameText)
      : DESIGNER_UI_TEXT.variables.sourceSelect,
  );
  if (selected) {
    const name = ownerDocument.createElement('span');
    name.className = 'variable-source-trigger-name';
    name.dataset.variableSourceName = 'true';
    name.textContent = nameText;
    const separator = ownerDocument.createElement('span');
    separator.className = 'variable-source-trigger-separator';
    separator.setAttribute('aria-hidden', 'true');
    separator.textContent = '·';
    const id = ownerDocument.createElement('code');
    id.className = 'variable-source-trigger-id';
    id.dataset.variableSelectedHostId = draft.sourceId ?? '';
    id.textContent = draft.sourceId ?? '';
    id.setAttribute('data-tip', draft.sourceId ?? '');
    trigger.append(name, separator, id);
    if (typeof item?.description === 'string' && item.description !== '') {
      trigger.dataset.tip = item.description;
      trigger.setAttribute('aria-description', item.description);
    }
  } else {
    const empty = ownerDocument.createElement('span');
    empty.className = 'variable-source-trigger-empty';
    empty.textContent = DESIGNER_UI_TEXT.variables.sourceSelect;
    trigger.appendChild(empty);
  }
  const caret = ownerDocument.createElement('span');
  caret.className = 'variable-source-trigger-caret';
  caret.setAttribute('aria-hidden', 'true');
  caret.innerHTML = designerIcon('chevron-down');
  trigger.appendChild(caret);
  row.control.appendChild(trigger);
  section.appendChild(row.field);
}

/**
 * 目录回包只回填来源触发器上的名称与 ID。
 *
 * 选择视图关闭后，目录列表可能还在后台补第一页；此时若整张表单重绘，正在输入的名称会丢焦点。
 * 触发器的已选/未选结构由选择动作触发全量重绘，这里只更新文本。
 */
export function syncVariableSourceCard(
  root: HTMLElement,
  draft: DesignerVariableCreateDraft,
): void {
  if (draft.type === 'static' || draft.sourceId === undefined || draft.sourceId === '') return;
  const trigger = root.querySelector<HTMLElement>('[data-variable-source-card]');
  if (trigger === null) return;
  const item = draft.catalogItems.find((candidate) => candidate.sourceId === draft.sourceId);
  const name = trigger.querySelector<HTMLElement>('[data-variable-source-name]');
  if (name !== null) {
    name.textContent = item?.name ?? draft.sourceId;
  }
  const id = trigger.querySelector<HTMLElement>('[data-variable-selected-host-id]');
  if (id !== null) {
    id.textContent = draft.sourceId;
    id.dataset.variableSelectedHostId = draft.sourceId;
  }
  if (typeof item?.description === 'string' && item.description !== '') {
    trigger.dataset.tip = item.description;
    trigger.setAttribute('aria-description', item.description);
  }
}

function appendValueSection(
  editor: HTMLElement,
  draft: DesignerVariableCreateDraft,
  configuringIndex: number | undefined,
  describedBy: string,
): void {
  const section = appendFormSection(
    editor,
    DESIGNER_UI_TEXT.variables.sectionValue,
    'variable-section-value',
  );
  const value = appendEditorField(section, {
    label: DESIGNER_UI_TEXT.variables.initialValue,
    multiline: true,
    dataKey: 'variableCreateValue',
    describedBy,
    json: true,
  });
  value.value = draft.valueSource;
  if (draft.type === 'static' || configuringIndex === undefined) return;
  appendResponseField(section, draft, configuringIndex);
  appendRunSection(editor, draft, describedBy);
}

function appendRunSection(
  editor: HTMLElement,
  draft: DesignerVariableCreateDraft,
  describedBy: string,
): void {
  const runState = [
    `${
      DESIGNER_UI_TEXT.variables.controlled
    } ${draft.controlled ? DESIGNER_UI_TEXT.variables.stateOn : DESIGNER_UI_TEXT.variables.stateOff}`,
  ];
  if (draft.type === 'data-source') {
    runState.push(
      `${DESIGNER_UI_TEXT.variables.autoUpdate} ${
        draft.autoUpdate ? DESIGNER_UI_TEXT.variables.stateOn : DESIGNER_UI_TEXT.variables.stateOff
      }`,
    );
  }
  const run = appendFormSection(
    editor,
    DESIGNER_UI_TEXT.variables.sectionRun,
    'variable-section-run',
    {
      className: 'variable-run-section',
      collapsible: true,
      open: draft.runOpen ?? (draft.controlled || draft.autoUpdate),
      summary: runState.join(' · '),
    },
  );
  run.dataset.variableRunSection = '';
  appendRunSwitch(
    run,
    DESIGNER_UI_TEXT.variables.controlled,
    'variableCreateControlled',
    draft.controlled,
  );
  if (draft.type === 'data-source') {
    appendRunSwitch(
      run,
      DESIGNER_UI_TEXT.variables.autoUpdate,
      'variableCreateAutoUpdate',
      draft.autoUpdate,
    );
    const interval = appendEditorField(run, {
      label: DESIGNER_UI_TEXT.variables.autoUpdateFrequency,
      dataKey: 'variableCreateAutoUpdateInterval',
      describedBy,
      number: true,
    }) as HTMLInputElement;
    interval.min = '1';
    interval.max = '86400';
    interval.step = '1';
    interval.value = draft.autoUpdateInterval;
    interval.disabled = !draft.autoUpdate;
  }
}

/**
 * 来源选择面板：搜索 + 单选列表 + 翻页。
 *
 * 面板挂在检查器之外的浮层里，表单本身不切换、不消失；点来源触发器打开，点遮罩/关闭/选择后收起。
 * 结构保持 `[data-variable-catalog]` / `[data-variable-catalog-dynamic]`，目录控制器仍只替换
 * 动态子树，搜索框节点与输入法组合状态在查询/翻页时保持不变。
 */
export function renderSourcePickerPanel(
  panel: HTMLElement,
  draft: DesignerVariableCreateDraft,
): void {
  const ownerDocument = panel.ownerDocument;
  panel.replaceChildren();
  const picker = ownerDocument.createElement('section');
  picker.className = 'variable-catalog-picker';
  picker.dataset.variableCatalog = '';
  picker.dataset.variableCatalogPicker = 'true';
  picker.dataset.expanded = String(draft.catalogExpanded === true);

  const head = ownerDocument.createElement('div');
  head.className = 'variable-catalog-picker-head';
  const title = ownerDocument.createElement('strong');
  title.className = 'variable-source-picker-title';
  title.textContent = DESIGNER_UI_TEXT.variables.pickerTitle;
  const count = ownerDocument.createElement('span');
  count.className = 'variable-catalog-picker-count';
  count.dataset.variableCatalogCount = '';
  const actions = ownerDocument.createElement('div');
  actions.className = 'variable-catalog-picker-actions';
  const expanded = draft.catalogExpanded === true;
  const expand = createDesignerButton(ownerDocument, {
    ariaLabel: expanded
      ? DESIGNER_UI_TEXT.variables.catalogCollapse
      : DESIGNER_UI_TEXT.variables.catalogExpand,
    className: 'variable-catalog-expand',
    size: 'compact',
    text: expanded
      ? DESIGNER_UI_TEXT.variables.catalogCollapse
      : DESIGNER_UI_TEXT.variables.catalogExpand,
    variant: 'ghost',
  });
  expand.dataset.variableAction = expanded ? 'collapse-catalog' : 'expand-catalog';
  const close = createDesignerIconButton(ownerDocument, {
    className: 'variable-source-picker-close',
    icon: 'close',
    label: DESIGNER_UI_TEXT.variables.catalogClose,
    size: 'compact',
    variant: 'ghost',
  });
  close.dataset.variableAction = 'close-catalog';
  actions.append(count, expand, close);
  head.append(title, actions);

  const searchField = ownerDocument.createElement('div');
  searchField.className = 'variable-catalog-search';
  const searchGlyph = ownerDocument.createElement('span');
  searchGlyph.className = 'variable-catalog-search-glyph';
  searchGlyph.setAttribute('aria-hidden', 'true');
  searchGlyph.innerHTML = designerIcon('search');
  const search = createDesignerInput(ownerDocument, {
    ariaLabel: DESIGNER_UI_TEXT.variables.catalogSearch,
    className: 'variable-catalog-search-input',
    placeholder: DESIGNER_UI_TEXT.variables.catalogSearch,
    value: draft.catalogQuery,
  });
  search.autocomplete = 'off';
  search.dataset.variableCatalogSearch = 'true';
  const clear = ownerDocument.createElement('button');
  clear.type = 'button';
  clear.className = 'variable-catalog-search-clear';
  clear.dataset.variableAction = 'clear-catalog-search';
  clear.dataset.variableCatalogClear = 'true';
  clear.setAttribute('aria-label', DESIGNER_UI_TEXT.variables.clearSearch);
  clear.innerHTML = designerIcon('close');
  clear.hidden = draft.catalogQuery === '';
  searchField.append(searchGlyph, search, clear);

  const dynamic = ownerDocument.createElement('div');
  dynamic.className = 'variable-catalog-dynamic';
  dynamic.dataset.variableCatalogDynamic = '';

  picker.append(head, searchField, dynamic);
  panel.appendChild(picker);
  syncHostCatalog(picker, draft);
}

/** 目录局部刷新：只改数量与动态子树，搜索框与折叠态原样保留。 */
export function syncHostCatalog(section: HTMLElement, draft: DesignerVariableCreateDraft): void {
  const count = section.querySelector<HTMLElement>('[data-variable-catalog-count]');
  if (count !== null) count.textContent = catalogCountText(draft);
  const clear = section.querySelector<HTMLElement>('[data-variable-catalog-clear]');
  if (clear !== null) clear.hidden = draft.catalogQuery === '';
  const dynamic = section.querySelector<HTMLElement>('[data-variable-catalog-dynamic]');
  if (dynamic !== null) fillCatalogDynamic(dynamic, draft);
}

/** 计数先回答「本页看到多少」；总页数不可知，翻页由底部上一页/下一页承担。 */
function catalogCountText(draft: DesignerVariableCreateDraft): string {
  return draft.catalogItems.length === 0
    ? ''
    : DESIGNER_UI_TEXT.variables.catalogPageCount(draft.catalogItems.length);
}

function fillCatalogDynamic(dynamic: HTMLElement, draft: DesignerVariableCreateDraft): void {
  const ownerDocument = dynamic.ownerDocument;
  dynamic.replaceChildren();
  if (draft.catalogItems.length === 0) {
    appendCatalogState(dynamic, draft);
    return;
  }
  const currentMissing =
    draft.sourceId !== undefined &&
    draft.sourceId !== '' &&
    !draft.catalogItems.some((item) => item.sourceId === draft.sourceId);
  if (currentMissing) {
    const current = ownerDocument.createElement('div');
    current.className = 'variable-catalog-current';
    current.dataset.variableCatalogCurrent = 'true';
    const label = ownerDocument.createElement('span');
    label.className = 'variable-catalog-current-label';
    label.textContent = DESIGNER_UI_TEXT.variables.catalogCurrent;
    current.appendChild(label);
    appendCatalogOption(
      current,
      {
        sourceId: draft.sourceId ?? '',
        name: draft.sourceId ?? '',
        description: null,
      },
      true,
    );
    dynamic.appendChild(current);
  }
  const list = ownerDocument.createElement('div');
  list.className = 'variable-catalog-list';
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', DESIGNER_UI_TEXT.variables.pickerTitle);
  for (const item of draft.catalogItems) {
    appendCatalogOption(list, item, item.sourceId === draft.sourceId);
  }
  dynamic.appendChild(list);
  // 分页条常驻：单页时上一页/下一页禁用，但控件本身要在——否则作者不知道列表是分页的。
  if (draft.catalogItems.length > 0) {
    const loading = draft.catalogStatus === 'loading';
    const pager = ownerDocument.createElement('div');
    pager.className = 'variable-catalog-pager';
    const previous = createDesignerButton(ownerDocument, {
      className: 'variable-catalog-page',
      disabled: loading || draft.catalogHasPreviousPage !== true,
      size: 'compact',
      text: DESIGNER_UI_TEXT.variables.catalogPagePrevious,
      variant: 'ghost',
    });
    previous.dataset.variableAction = 'catalog-previous';
    const label = ownerDocument.createElement('span');
    label.className = 'variable-catalog-page-label';
    label.dataset.variableCatalogPageLabel = 'true';
    label.textContent = loading
      ? DESIGNER_UI_TEXT.variables.catalogPageLoading
      : DESIGNER_UI_TEXT.variables.catalogPage((draft.catalogPageIndex ?? 0) + 1);
    const next = createDesignerButton(ownerDocument, {
      className: 'variable-catalog-page',
      disabled: loading || draft.catalogHasNextPage !== true,
      size: 'compact',
      text: DESIGNER_UI_TEXT.variables.catalogPageNext,
      variant: 'ghost',
    });
    next.dataset.variableAction = 'catalog-next';
    pager.append(previous, label, next);
    dynamic.appendChild(pager);
  }
  if (draft.catalogStatus === 'failed' || draft.catalogStatus === 'unavailable') {
    const error = ownerDocument.createElement('p');
    error.className = 'variable-catalog-error';
    error.setAttribute('role', 'alert');
    error.textContent = draft.catalogFeedback;
    dynamic.appendChild(error);
    if (draft.catalogStatus === 'failed') {
      const retry = createDesignerButton(ownerDocument, {
        className: 'variable-catalog-retry',
        size: 'compact',
        text: DESIGNER_UI_TEXT.variables.catalogRetry,
        variant: 'ghost',
      });
      retry.dataset.variableAction = 'catalog-retry';
      dynamic.appendChild(retry);
    }
  }
}

function appendCatalogOption(
  parent: HTMLElement,
  item: ScreenHostCatalogSummary,
  selected: boolean,
): void {
  const ownerDocument = parent.ownerDocument;
  const button = ownerDocument.createElement('button');
  button.type = 'button';
  button.className = 'variable-catalog-option';
  button.dataset.variableAction = 'select-host';
  button.dataset.sourceId = item.sourceId;
  button.setAttribute('aria-pressed', String(selected));
  button.setAttribute('aria-label', DESIGNER_UI_TEXT.variables.selectHost(item.name));
  if (item.description !== null && item.description !== '') {
    button.dataset.tip = item.description;
  }
  const radio = ownerDocument.createElement('span');
  radio.className = 'variable-catalog-radio';
  radio.setAttribute('aria-hidden', 'true');
  const copy = ownerDocument.createElement('span');
  copy.className = 'variable-catalog-option-copy';
  const name = ownerDocument.createElement('strong');
  name.className = 'variable-catalog-option-name';
  name.textContent = item.name;
  copy.appendChild(name);
  if (item.description !== null && item.description !== '') {
    const description = ownerDocument.createElement('span');
    description.className = 'variable-catalog-option-description';
    description.textContent = item.description;
    copy.appendChild(description);
  }
  const check = ownerDocument.createElement('span');
  check.className = 'variable-catalog-option-check';
  check.setAttribute('aria-hidden', 'true');
  check.innerHTML = designerIcon('check');
  button.append(radio, copy, check);
  parent.appendChild(button);
}

function appendCatalogState(dynamic: HTMLElement, draft: DesignerVariableCreateDraft): void {
  const ownerDocument = dynamic.ownerDocument;
  const status = draft.catalogStatus;
  const state = ownerDocument.createElement('div');
  state.className = 'variable-catalog-state';
  state.setAttribute('role', status === 'failed' || status === 'unavailable' ? 'alert' : 'status');
  const glyph = ownerDocument.createElement('span');
  glyph.className = 'variable-catalog-state-glyph';
  if (status === 'loading') {
    glyph.classList.add('variable-catalog-spinner');
    glyph.setAttribute('aria-hidden', 'true');
  } else {
    glyph.setAttribute('aria-hidden', 'true');
    glyph.innerHTML = designerIcon(status === 'empty' ? 'search' : 'database');
  }
  const title = ownerDocument.createElement('p');
  title.className = 'variable-catalog-state-title';
  title.textContent =
    draft.catalogFeedback !== ''
      ? draft.catalogFeedback
      : status === 'empty'
        ? DESIGNER_UI_TEXT.variables.catalogEmpty
        : status === 'failed'
          ? DESIGNER_UI_TEXT.variables.catalogFailed
          : status === 'unavailable'
            ? DESIGNER_UI_TEXT.variables.catalogUnavailable
            : DESIGNER_UI_TEXT.variables.catalogLoading;
  state.appendChild(glyph);
  state.appendChild(title);
  const hint = stateHint(draft);
  if (hint !== '') {
    const hintElement = ownerDocument.createElement('p');
    hintElement.className = 'variable-catalog-state-hint';
    hintElement.textContent = hint;
    state.appendChild(hintElement);
  }
  if (status === 'failed') {
    const retry = createDesignerButton(ownerDocument, {
      className: 'variable-catalog-retry',
      size: 'compact',
      text: DESIGNER_UI_TEXT.variables.catalogRetry,
      variant: 'ghost',
    });
    retry.dataset.variableAction = 'catalog-retry';
    state.appendChild(retry);
  }
  if (status === 'empty' && draft.catalogQuery.trim() !== '') {
    const clear = createDesignerButton(ownerDocument, {
      className: 'variable-catalog-retry',
      size: 'compact',
      text: DESIGNER_UI_TEXT.variables.clearSearch,
      variant: 'ghost',
    });
    clear.dataset.variableAction = 'clear-catalog-search';
    state.appendChild(clear);
  }
  dynamic.appendChild(state);
}

function stateHint(draft: DesignerVariableCreateDraft): string {
  if (draft.catalogStatus === 'unavailable') {
    return DESIGNER_UI_TEXT.variables.catalogUnavailableHint;
  }
  if (draft.catalogStatus === 'failed') {
    return DESIGNER_UI_TEXT.variables.catalogFailedHint;
  }
  if (draft.catalogStatus === 'empty' && draft.catalogQuery.trim() !== '') {
    return DESIGNER_UI_TEXT.variables.catalogEmptyHint;
  }
  return '';
}

function appendRunSwitch(
  editor: HTMLElement,
  label: string,
  dataKey: 'variableCreateControlled' | 'variableCreateAutoUpdate',
  checked: boolean,
): void {
  // 布尔设置与检查器同一条开关行：标签在左、开关贴右，整行可点。
  const { field, input } = createDesignerSwitchField(editor.ownerDocument, {
    className: 'variable-run-switch',
    label,
    checked,
  });
  input.dataset[dataKey] = 'true';
  editor.appendChild(field);
}

function appendResponseField(
  editor: HTMLElement,
  draft: DesignerVariableCreateDraft,
  configuringIndex: number | undefined,
): void {
  const section = editor.ownerDocument.createElement('section');
  section.className = 'variable-response-field';
  section.dataset.variablePreviewStatus = draft.previewStatus;
  const heading = editor.ownerDocument.createElement('div');
  heading.className = 'variable-response-head';
  const label = editor.ownerDocument.createElement('span');
  label.className = 'variable-response-title';
  label.textContent = DESIGNER_UI_TEXT.variables.responseResult;
  heading.appendChild(label);
  if (configuringIndex !== undefined) {
    const refresh = createDesignerButton(editor.ownerDocument, {
      size: 'compact',
      text: DESIGNER_UI_TEXT.variables.responseRefresh,
      variant: 'ghost',
    });
    refresh.dataset.variableAction = 'preview';
    refresh.dataset.variableIndex = String(configuringIndex);
    heading.appendChild(refresh);
  }
  section.appendChild(heading);
  if (draft.previewSummary !== undefined) {
    const response = editor.ownerDocument.createElement('pre');
    response.textContent = draft.previewSummary;
    section.appendChild(response);
  } else {
    const response = editor.ownerDocument.createElement('p');
    response.textContent =
      draft.previewStatus === 'loading'
        ? DESIGNER_UI_TEXT.variables.previewLoading
        : draft.previewStatus === 'unavailable'
          ? DESIGNER_UI_TEXT.variables.previewUnavailable
          : draft.previewStatus === 'error'
            ? DESIGNER_UI_TEXT.variables.previewFailed
            : DESIGNER_UI_TEXT.variables.responseEmpty;
    section.appendChild(response);
  }
  editor.appendChild(section);
}

function sourceTypeLabel(type: ScreenVariable['type']): string {
  return type === 'static'
    ? DESIGNER_UI_TEXT.variables.typeStatic
    : type === 'data-source'
      ? DESIGNER_UI_TEXT.variables.typeDataSource
      : DESIGNER_UI_TEXT.variables.typeUrlQuery;
}

/** 表单分区：与右栏检查器同一个面板件分区组件，标题行、发丝线与折叠行为共用一处。 */
function appendFormSection(
  editor: HTMLElement,
  title: string,
  key: string,
  options: {
    readonly className?: string;
    readonly collapsible?: boolean;
    readonly open?: boolean;
    readonly summary?: string;
  } = {},
): HTMLElement {
  return createDesignerSection(editor, {
    collapsible: options.collapsible ?? false,
    key,
    title,
    ...(options.className === undefined ? {} : { className: options.className }),
    ...(options.open === undefined ? {} : { open: options.open }),
    ...(options.summary === undefined ? {} : { summary: options.summary }),
  }).element;
}

interface EditorFieldOptions {
  readonly label: string;
  readonly required?: boolean;
  readonly multiline?: boolean;
  readonly number?: boolean;
  readonly dataKey:
    | 'variableCreateName'
    | 'variableCreateDescription'
    | 'variableCreateValue'
    | 'variableCreateProcessor'
    | 'variableCreateAutoUpdateInterval'
    | 'variableRename'
    | 'variableDescription'
    | 'variableValue';
  readonly dataValue?: string;
  readonly describedBy: string;
  readonly json?: boolean;
}

function appendEditorField(
  editor: HTMLElement,
  options: EditorFieldOptions,
): HTMLInputElement | HTMLTextAreaElement {
  const row = createDesignerFieldRow(editor.ownerDocument, {
    label: options.label,
    controlClassName: 'variable-input-wrap',
  });
  const field = row.field;
  const controlId = `designer-${options.dataKey}`;
  (field as HTMLLabelElement).htmlFor = controlId;
  if (options.required) {
    const required = editor.ownerDocument.createElement('span');
    required.className = 'variable-required';
    required.textContent = '*';
    required.setAttribute('aria-hidden', 'true');
    row.labelText.appendChild(required);
  }
  const input = options.multiline
    ? createDesignerTextarea(editor.ownerDocument)
    : createDesignerInput(editor.ownerDocument, {
        appearance: options.number === true ? 'number' : 'text',
      });
  input.id = controlId;
  input.dataset[options.dataKey] = options.dataValue ?? 'true';
  if (!options.multiline) {
    (input as HTMLInputElement).autocomplete = 'off';
  }
  input.spellcheck = !options.json;
  const fieldKey = editorFieldKey(options.dataKey);
  const fieldErrorId = `${options.describedBy}-${options.dataKey}-error`;
  input.setAttribute(
    'aria-describedby',
    [...(fieldKey === undefined ? [] : [fieldErrorId]), options.describedBy].join(' '),
  );
  row.control.appendChild(input);
  if (fieldKey === 'name') {
    input.dataset.affix = 'icon';
    const check = editor.ownerDocument.createElement('span');
    check.className = 'variable-input-check';
    check.dataset.variableNameCheck = '';
    check.innerHTML = designerIcon('check');
    check.hidden = true;
    row.control.appendChild(check);
  }
  if (fieldKey !== undefined) {
    const error = editor.ownerDocument.createElement('p');
    error.id = fieldErrorId;
    error.className = 'variable-field-error designer-field-message';
    error.dataset.variableFieldError = fieldKey;
    error.setAttribute('role', 'alert');
    error.hidden = true;
    field.appendChild(error);
  }
  editor.appendChild(field);
  return input;
}

function editorFieldKey(
  dataKey: EditorFieldOptions['dataKey'],
): 'name' | 'description' | 'value' | 'interval' | undefined {
  if (dataKey === 'variableCreateName') return 'name';
  if (dataKey === 'variableCreateDescription') return 'description';
  if (dataKey === 'variableCreateValue') return 'value';
  if (dataKey === 'variableCreateAutoUpdateInterval') return 'interval';
  return undefined;
}

function appendEditorHeading(
  editor: HTMLElement,
  title: string,
  context?: string,
  type?: ScreenVariable['type'],
): void {
  const heading = editor.ownerDocument.createElement('header');
  heading.className = 'variable-editor-heading';
  if (type !== undefined) appendVariableBadge(heading, type);
  const copy = editor.ownerDocument.createElement('span');
  copy.className = 'variable-editor-title';
  const strong = editor.ownerDocument.createElement('strong');
  strong.textContent = title;
  copy.appendChild(strong);
  if (context !== undefined) {
    const code = editor.ownerDocument.createElement('code');
    code.textContent = context;
    code.setAttribute('data-tip', context);
    copy.appendChild(code);
  }
  heading.appendChild(copy);
  editor.appendChild(heading);
}

function appendEditorError(editor: HTMLElement, id: string): void {
  const error = editor.ownerDocument.createElement('p');
  error.id = id;
  error.className = 'variable-editor-error';
  error.dataset.variableError = 'true';
  error.setAttribute('role', 'alert');
  error.hidden = true;
  editor.appendChild(error);
}

function appendEditorActions(
  editor: HTMLElement,
  action:
    | 'confirm-create'
    | 'confirm-config'
    | 'confirm-rename'
    | 'confirm-description'
    | 'confirm-value'
    | 'confirm-delete',
  index: number,
  confirmLabel: string,
  danger = false,
): void {
  const actions = editor.ownerDocument.createElement('footer');
  actions.className = 'variable-editor-actions';
  const cancel = createDesignerButton(editor.ownerDocument, {
    ariaLabel: DESIGNER_UI_TEXT.variables.cancel,
    size: 'compact',
    text: DESIGNER_UI_TEXT.variables.cancel,
    variant: 'ghost',
  });
  cancel.dataset.variableAction = 'cancel';
  cancel.dataset.variableIndex = String(index);
  actions.appendChild(cancel);
  const confirm = createDesignerButton(editor.ownerDocument, {
    ariaLabel: danger ? DESIGNER_UI_TEXT.variables.delete : DESIGNER_UI_TEXT.variables.confirm,
    size: 'compact',
    tip: DESIGNER_UI_TEXT.variables.editHint,
    variant: danger ? 'danger' : 'primary',
  });
  confirm.dataset.variableAction = action;
  confirm.dataset.variableIndex = String(index);
  appendIconLabel(confirm, danger ? 'trash' : 'check', confirmLabel);
  actions.appendChild(confirm);
  editor.appendChild(actions);
}
