import type {
  ScreenDocument,
  ScreenHostCatalogDescriptor,
  ScreenHostCatalogSummary,
  ScreenJsonValue,
  ScreenVariable,
} from '@base-screen/contracts';
import type { DesignerVariableReference } from '../../common/operations/designer-variable-operations.js';
import {
  type DesignerVariableView,
  readDesignerVariableViews,
} from '../../common/operations/designer-variable-view.js';
import { DESIGNER_UI_TEXT } from '../../common/ui-text/designer-ui-text.js';
import { designerIcon } from '../dom/designer-icons.js';
import {
  createDesignerCollectionPagination,
  paginateDesignerCollection,
} from './designer-collection-dom.js';
import { DESIGNER_ROW_CLASS, designerRowClass } from './designer-list-row.js';
import { createDesignerButton } from './designer-ui-primitives.js';
import {
  appendVariableReferenceList,
  createVariableReferenceCount,
} from './designer-variable-references-dom.js';
import {
  appendIconLabel,
  type DesignerVariableCatalogStatus,
  type DesignerVariableCreateDraft,
} from './designer-variables-editor-dom.js';
import {
  appendVariablesEmptyState,
  appendVariablesToolbar,
} from './designer-variables-toolbar-dom.js';
import { createDesignerBadge, createDesignerSection } from './panel/designer-chrome-primitives.js';

export interface DesignerVariablesDraft {
  readonly creating: boolean;
  readonly configuringIndex: number | undefined;
  readonly create: DesignerVariableCreateDraft;
  readonly renamingIndex: number | undefined;
  readonly editingDescriptionIndex: number | undefined;
  readonly editingValueIndex: number | undefined;
  readonly deletingIndex: number | undefined;
  readonly menuIndex: number | undefined;
  readonly canAddToBlueprint: boolean;
  readonly search: string;
  readonly pageIndex?: number | undefined;
  readonly typeFilter: 'all' | ScreenVariable['type'];
  readonly referenceCounts: ReadonlyMap<string, number>;
  readonly references: readonly DesignerVariableReference[];
  /** Stable variable id, retained under the historical view key for API locality. */
  readonly expandedVariableName: string | undefined;
  /** Stable variable id, retained under the historical view key for API locality. */
  readonly expandedReferenceName: string | undefined;
  readonly catalog: DesignerVariableCatalogView;
}

export interface DesignerVariableCatalogView {
  readonly query: string;
  readonly items: readonly ScreenHostCatalogSummary[];
  readonly nextCursor: string | undefined;
  readonly pageIndex: number;
  readonly hasPreviousPage: boolean;
  readonly hasNextPage: boolean;
  readonly feedback: string;
  readonly status?: DesignerVariableCatalogStatus | undefined;
  readonly selected: ScreenHostCatalogDescriptor | undefined;
  readonly previewVariableId: string | undefined;
  readonly previewStatus: 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';
  readonly previewSummary: string | undefined;
}

const VALUE_SUMMARY_LENGTH = 48;

export function renderDesignerVariables(
  panel: HTMLElement,
  document: ScreenDocument | undefined,
  draft: DesignerVariablesDraft,
): number {
  panel.replaceChildren();
  const variables = readDesignerVariableViews(document);
  panel.dataset.variableCount = String(variables.length);
  appendVariablesToolbar(panel, draft, variables.length);

  const content = panel.ownerDocument.createElement('div');
  content.className = 'variable-panel-content';
  if (variables.length === 0) {
    appendVariablesEmptyState(content, true);
    panel.appendChild(content);
    return 0;
  }
  const entries = variables
    .map((variable, index) => ({ index, variable }))
    .filter(({ variable }) => matchesVariableSearch(variable, draft.search))
    .filter(({ variable }) => draft.typeFilter === 'all' || variable.type === draft.typeFilter);
  if (entries.length === 0) {
    appendVariablesEmptyState(content, false, draft.search, draft.typeFilter);
    panel.appendChild(content);
    return 0;
  }
  const page = paginateDesignerCollection(entries, draft.pageIndex ?? 0);
  const pageEntryIds = new Set(page.items.map(({ variable }) => variable.id));
  // 原型按来源分组（设计变量 / 数据集 / 查询参数），组内保持文档顺序；
  // 每组在同一全局窗口中投影，列表只把 50 行挂载到 DOM。
  for (const group of variableGroups(entries)) {
    const visibleGroupEntries = group.entries.filter(({ variable }) =>
      pageEntryIds.has(variable.id),
    );
    if (visibleGroupEntries.length === 0) continue;
    const section = panel.ownerDocument.createElement('section');
    section.className = 'variable-group';
    section.dataset.variableGroup = group.types[0];
    const heading = panel.ownerDocument.createElement('p');
    heading.className = 'list-heading variable-group-heading';
    const glyph = panel.ownerDocument.createElement('span');
    glyph.className = 'variable-group-glyph';
    glyph.innerHTML = designerIcon(
      group.types[0] === 'data-source'
        ? 'database'
        : group.types[0] === 'url-query'
          ? 'link'
          : 'variable',
    );
    glyph.setAttribute('aria-hidden', 'true');
    const label = panel.ownerDocument.createElement('span');
    label.className = 'variable-group-label';
    label.textContent = group.label;
    const count = panel.ownerDocument.createElement('span');
    count.className = 'variable-group-count';
    count.textContent = String(group.entries.length);
    const add = createDesignerButton(panel.ownerDocument, {
      ariaLabel: DESIGNER_UI_TEXT.variables.groupAdd(group.label),
      className: 'variable-group-add',
      tip: DESIGNER_UI_TEXT.variables.groupAdd(group.label),
      variant: 'ghost',
    });
    add.dataset.variableAction =
      group.types[0] === 'data-source'
        ? 'create-data-source'
        : group.types[0] === 'url-query'
          ? 'create-url-query'
          : 'add';
    add.innerHTML = designerIcon('plus');
    heading.appendChild(glyph);
    heading.appendChild(label);
    heading.appendChild(count);
    heading.appendChild(add);
    section.appendChild(heading);
    const list = panel.ownerDocument.createElement('div');
    list.className = 'variable-list';
    list.setAttribute('role', 'list');
    list.setAttribute('aria-label', group.label);
    for (const { index, variable } of visibleGroupEntries) {
      const groupIndex = group.entries.findIndex((entry) => entry.variable.id === variable.id);
      appendVariableRow(list, variable, index, draft, groupIndex + 1, group.entries.length);
    }
    section.appendChild(list);
    content.appendChild(section);
  }
  const pagination = createDesignerCollectionPagination(
    panel.ownerDocument,
    'variables',
    DESIGNER_UI_TEXT.variables.list,
    page,
  );
  if (pagination !== undefined) content.appendChild(pagination);
  panel.appendChild(content);
  return page.pageIndex;
}

interface VariableGroup {
  readonly label: string;
  readonly types: readonly ScreenVariable['type'][];
  readonly entries: readonly { readonly index: number; readonly variable: DesignerVariableView }[];
}

function matchesVariableSearch(variable: DesignerVariableView, search: string): boolean {
  const query = search.trim().toLowerCase();
  if (query === '') return true;
  return [variable.name, variable.description ?? '', variable.sourceId, sourceLabel(variable.type)]
    .join(' ')
    .toLowerCase()
    .includes(query);
}

function variableGroups(
  entries: readonly { readonly index: number; readonly variable: DesignerVariableView }[],
): readonly VariableGroup[] {
  return [
    {
      label: DESIGNER_UI_TEXT.variables.groupStatic,
      types: ['static'],
      entries: entries.filter((entry) => entry.variable.type === 'static'),
    },
    {
      label: DESIGNER_UI_TEXT.variables.groupDataSource,
      types: ['data-source'],
      entries: entries.filter((entry) => entry.variable.type === 'data-source'),
    },
    {
      label: DESIGNER_UI_TEXT.variables.groupUrlQuery,
      types: ['url-query'],
      entries: entries.filter((entry) => entry.variable.type === 'url-query'),
    },
  ];
}

function appendVariableRow(
  list: HTMLElement,
  variable: DesignerVariableView,
  index: number,
  draft: DesignerVariablesDraft,
  position: number,
  setSize: number,
): void {
  const row = list.ownerDocument.createElement('div');
  row.className = designerRowClass(DESIGNER_ROW_CLASS.row, 'variable-row');
  row.dataset.density = 'default';
  row.dataset.variableRow = String(index);
  row.dataset.variableType = variable.type;
  row.dataset.variableId = variable.id;
  row.setAttribute('role', 'listitem');
  row.setAttribute('aria-posinset', String(position));
  row.setAttribute('aria-setsize', String(setSize));
  appendVariableSummary(row, variable, index, draft);
  list.appendChild(row);
}

function appendVariableSummary(
  row: HTMLElement,
  variable: DesignerVariableView,
  index: number,
  draft: DesignerVariablesDraft,
): void {
  const expanded = draft.expandedVariableName === variable.id;
  row.dataset.expanded = String(expanded);
  const header = row.ownerDocument.createElement('div');
  header.className = 'variable-row-header';
  const toggleLabel = expanded
    ? DESIGNER_UI_TEXT.variables.collapseVariable(variable.name)
    : DESIGNER_UI_TEXT.variables.expandVariable(variable.name);
  const toggle = createDesignerButton(row.ownerDocument, {
    ariaLabel: toggleLabel,
    className: designerRowClass(DESIGNER_ROW_CLASS.disclosure, 'variable-row-toggle'),
    tip: toggleLabel,
    variant: 'ghost',
  });
  toggle.dataset.variableAction = 'toggle-variable';
  toggle.dataset.variableIndex = String(index);
  toggle.setAttribute('aria-expanded', String(expanded));
  toggle.innerHTML = designerIcon(expanded ? 'chevron-down' : 'chevron-right');
  header.appendChild(toggle);
  header.appendChild(createVariableGlyph(row.ownerDocument, variable));

  const identity = row.ownerDocument.createElement('div');
  identity.className = 'variable-row-identity';
  const name = row.ownerDocument.createElement('code');
  name.className = designerRowClass(DESIGNER_ROW_CLASS.name, 'variable-name');
  name.textContent = variable.name;
  identity.appendChild(name);
  // 引用数常驻行内：扫读时不必展开就能判断「这个变量有没有被用到」。
  const referenceCount = draft.referenceCounts.get(variable.id) ?? 0;
  if (referenceCount > 0) {
    createDesignerBadge(identity, {
      ariaLabel: DESIGNER_UI_TEXT.variables.referenceCount(referenceCount),
      className: 'variable-row-references',
      text: String(referenceCount),
      tone: 'neutral',
    });
  }
  header.appendChild(identity);

  header.appendChild(createRowContext(row.ownerDocument, variable));
  appendCompactActions(header, variable, index, draft);
  row.appendChild(header);
}

/** 详情在检查器浮层中渲染；行本身只保留摘要、选中与展开状态。 */
export function appendVariableDetails(
  container: HTMLElement,
  variable: DesignerVariableView,
  index: number,
  draft: DesignerVariablesDraft,
): void {
  const details = container.ownerDocument.createElement('section');
  details.className = 'variable-details variable-detail-stack';
  details.dataset.variableDetails = variable.id;
  details.setAttribute('aria-label', variable.name);
  const referenceCount = draft.referenceCounts.get(variable.id) ?? 0;

  const meta = container.ownerDocument.createElement('div');
  meta.className = 'variable-detail-meta';
  for (const text of [
    sourceLabel(variable.type),
    referenceCount > 0
      ? DESIGNER_UI_TEXT.variables.referenceCount(referenceCount)
      : DESIGNER_UI_TEXT.variables.noReferences,
    variable.type === 'static'
      ? DESIGNER_UI_TEXT.variables.staticChip
      : variable.controlled
        ? DESIGNER_UI_TEXT.variables.enabled
        : DESIGNER_UI_TEXT.variables.disabled,
  ]) {
    const chip = container.ownerDocument.createElement('span');
    chip.className = 'variable-detail-chip';
    chip.textContent = text;
    meta.appendChild(chip);
  }
  details.appendChild(meta);

  details.appendChild(createValueDetail(container.ownerDocument, variable, index));
  if (variable.type !== 'static') {
    appendPreview(details, variable.id, draft.catalog);
  }

  const sourceSection = createDetailSection(
    container.ownerDocument,
    DESIGNER_UI_TEXT.variables.source,
  );
  sourceSection.appendChild(
    createDetailLine(
      container.ownerDocument,
      DESIGNER_UI_TEXT.variables.sourceTypeLabel,
      variableSourceLabel(variable),
    ),
  );
  if (variable.type !== 'static') {
    sourceSection.appendChild(
      createCodeDetail(
        container.ownerDocument,
        DESIGNER_UI_TEXT.variables.sourceId,
        variable.sourceId,
      ),
    );
  }
  details.appendChild(sourceSection);

  const runSection = createDetailSection(
    container.ownerDocument,
    DESIGNER_UI_TEXT.variables.sectionRun,
  );
  if (variable.type === 'static') {
    const line = container.ownerDocument.createElement('p');
    line.className = 'variable-detail-description';
    line.textContent = DESIGNER_UI_TEXT.variables.staticRunHint;
    runSection.appendChild(line);
  } else {
    runSection.appendChild(
      createDetailLine(
        container.ownerDocument,
        DESIGNER_UI_TEXT.variables.controlled,
        variable.controlled
          ? DESIGNER_UI_TEXT.variables.enabled
          : DESIGNER_UI_TEXT.variables.disabled,
      ),
    );
    if (variable.type === 'data-source') {
      runSection.appendChild(
        createDetailLine(
          container.ownerDocument,
          DESIGNER_UI_TEXT.variables.autoUpdate,
          variable.autoUpdate === undefined
            ? DESIGNER_UI_TEXT.variables.disabled
            : DESIGNER_UI_TEXT.variables.autoUpdateInterval(variable.autoUpdate.intervalSeconds),
        ),
      );
    }
  }
  details.appendChild(runSection);

  const descriptionSection = createDetailSection(
    container.ownerDocument,
    DESIGNER_UI_TEXT.variables.descriptionSection,
  );
  const description = container.ownerDocument.createElement('p');
  description.className = 'variable-detail-description';
  description.textContent = variable.description ?? DESIGNER_UI_TEXT.variables.addDescription;
  descriptionSection.appendChild(description);
  details.appendChild(descriptionSection);

  const usage = createVariableReferenceCount(
    container.ownerDocument,
    variable,
    index,
    referenceCount,
    draft.expandedReferenceName === variable.id,
  );
  usage.className = `${usage.className} variable-row-usage`.trim();
  const usageSection = createDetailSection(
    container.ownerDocument,
    DESIGNER_UI_TEXT.variables.usage,
  );
  usageSection.appendChild(usage);
  if (draft.expandedReferenceName === variable.id) {
    appendVariableReferenceList(
      usageSection,
      variable,
      index,
      draft.references.filter((reference) => reference.variableId === variable.id),
    );
  }
  details.appendChild(usageSection);
  container.appendChild(details);
}

/**
 * 行首 14px 图形：静态颜色值显示为色板（与原型设计变量同形），其余按来源取图标。
 * 展开箭头复用同一 20px 槽位、叠在图形上，避免 hover 时行几何变化。
 */
export function createVariableGlyph(
  ownerDocument: Document,
  variable: DesignerVariableView,
): HTMLElement {
  const glyph = ownerDocument.createElement('span');
  glyph.className = 'variable-row-glyph';
  const color = variable.type === 'static' ? colorValue(variable.initialValue) : undefined;
  if (color !== undefined) {
    const swatch = ownerDocument.createElement('span');
    swatch.className = designerRowClass(DESIGNER_ROW_CLASS.glyph, 'variable-swatch');
    swatch.style.background = color;
    swatch.setAttribute('aria-hidden', 'true');
    glyph.appendChild(swatch);
    return glyph;
  }
  const brick = ownerDocument.createElement('span');
  brick.className = designerRowClass(DESIGNER_ROW_CLASS.glyph, 'variable-type-brick');
  brick.innerHTML = designerIcon(
    variable.type === 'data-source'
      ? 'database'
      : variable.type === 'url-query'
        ? 'link'
        : 'variable',
  );
  glyph.appendChild(brick);
  return glyph;
}

function colorValue(value: ScreenJsonValue): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/iu.test(trimmed)) return trimmed;
  if (/^var\(--[\w-]+\)$/u.test(trimmed)) return trimmed;
  if (/^(?:rgb|rgba|hsl|hsla|oklch)\(/iu.test(trimmed)) return trimmed;
  return undefined;
}

function createRowContext(ownerDocument: Document, variable: DesignerVariableView): HTMLElement {
  const context = ownerDocument.createElement('div');
  context.className = 'variable-row-context';
  const label = ownerDocument.createElement('span');
  label.className = 'variable-row-context-label';
  label.textContent =
    variable.type === 'static'
      ? DESIGNER_UI_TEXT.variables.initialValue
      : DESIGNER_UI_TEXT.variables.sourceId;
  const value = ownerDocument.createElement('code');
  value.className = 'variable-row-context-value';
  value.textContent =
    variable.type === 'static'
      ? summarizeValue(formatValue(variable.initialValue))
      : variable.sourceId;
  context.appendChild(label);
  context.appendChild(value);
  return context;
}

function appendCompactActions(
  header: HTMLElement,
  variable: DesignerVariableView,
  index: number,
  draft: DesignerVariablesDraft,
): void {
  const actions = header.ownerDocument.createElement('div');
  actions.className = 'variable-row-actions';
  actions.setAttribute('role', 'group');
  actions.setAttribute('aria-label', DESIGNER_UI_TEXT.variables.actions(variable.name));
  const edit = createDesignerButton(header.ownerDocument, {
    ariaLabel: DESIGNER_UI_TEXT.variables.editConfiguration(variable.name),
    className: 'variable-row-edit',
    size: 'compact',
    tip: DESIGNER_UI_TEXT.variables.editConfiguration(variable.name),
    variant: 'ghost',
  });
  edit.dataset.variableAction = 'edit-config';
  edit.dataset.variableIndex = String(index);
  appendIconLabel(edit, 'sliders', DESIGNER_UI_TEXT.variables.editMenu);
  actions.appendChild(edit);
  const more = createDesignerButton(header.ownerDocument, {
    ariaLabel: DESIGNER_UI_TEXT.variables.moreMenu,
    className: 'variable-row-more',
    size: 'compact',
    tip: DESIGNER_UI_TEXT.variables.moreMenu,
    variant: 'ghost',
  });
  more.dataset.variableAction = 'more';
  more.dataset.variableIndex = String(index);
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', String(draft.menuIndex === index));
  appendIconLabel(more, 'more', DESIGNER_UI_TEXT.variables.moreShort);
  actions.appendChild(more);
  header.appendChild(actions);
}

function createValueDetail(
  ownerDocument: Document,
  variable: DesignerVariableView,
  index: number,
): HTMLElement {
  const serialized = formatValue(variable.initialValue);
  const button = createDesignerButton(ownerDocument, {
    ariaLabel: DESIGNER_UI_TEXT.variables.editValue(variable.name),
    className: 'variable-value-button',
    tip: serialized,
    variant: 'ghost',
  });
  button.dataset.variableAction = 'edit-value';
  button.dataset.variableIndex = String(index);
  const label = ownerDocument.createElement('span');
  label.className = 'variable-detail-label';
  label.textContent = DESIGNER_UI_TEXT.variables.initialValue;
  const type = ownerDocument.createElement('span');
  type.className = 'variable-detail-value-type';
  type.textContent = valueTypeName(variable.initialValue);
  label.appendChild(type);
  button.appendChild(label);
  const value = ownerDocument.createElement('code');
  value.className = 'variable-value';
  value.textContent = summarizeValue(serialized);
  button.appendChild(value);
  const edit = ownerDocument.createElement('span');
  edit.className = 'variable-detail-glyph';
  edit.innerHTML = designerIcon('pencil');
  button.appendChild(edit);
  return button;
}

function valueTypeName(value: ScreenJsonValue): string {
  if (value === null) return DESIGNER_UI_TEXT.variables.valueTypeNull;
  if (Array.isArray(value)) return DESIGNER_UI_TEXT.variables.valueTypeArray;
  switch (typeof value) {
    case 'number':
      return DESIGNER_UI_TEXT.variables.valueTypeNumber;
    case 'boolean':
      return DESIGNER_UI_TEXT.variables.valueTypeBoolean;
    case 'object':
      return DESIGNER_UI_TEXT.variables.valueTypeObject;
    default:
      return DESIGNER_UI_TEXT.variables.valueTypeText;
  }
}

function createDetailSection(ownerDocument: Document, title: string): HTMLElement {
  const host = ownerDocument.createElement('div');
  return createDesignerSection(host, {
    collapsible: false,
    title,
    className: 'variable-detail-section',
  }).element;
}

function createDetailLine(ownerDocument: Document, label: string, value: string): HTMLElement {
  const line = ownerDocument.createElement('div');
  line.className = 'variable-detail-line';
  const key = ownerDocument.createElement('span');
  key.className = 'variable-detail-label';
  key.textContent = label;
  const copy = ownerDocument.createElement('span');
  copy.className = 'variable-detail-copy';
  copy.textContent = value;
  line.appendChild(key);
  line.appendChild(copy);
  return line;
}

function createCodeDetail(ownerDocument: Document, label: string, value: string): HTMLElement {
  const line = createDetailLine(ownerDocument, label, value);
  const hostId = Object.assign(ownerDocument.createElement('code'), {
    className: 'variable-host-id',
    textContent: value,
  });
  hostId.setAttribute('data-tip', value);
  line.lastElementChild?.replaceWith(hostId);
  return line;
}

function appendPreview(
  row: HTMLElement,
  variableId: string,
  catalog: DesignerVariableCatalogView,
): void {
  if (catalog.previewVariableId !== variableId || catalog.previewStatus === 'idle') return;
  const preview = row.ownerDocument.createElement('section');
  preview.className = 'variable-preview';
  preview.dataset.variablePreviewStatus = catalog.previewStatus;
  const label = row.ownerDocument.createElement('strong');
  label.textContent =
    catalog.previewStatus === 'ready'
      ? DESIGNER_UI_TEXT.variables.previewReady
      : catalog.previewStatus === 'loading'
        ? DESIGNER_UI_TEXT.variables.previewLoading
        : catalog.previewStatus === 'unavailable'
          ? DESIGNER_UI_TEXT.variables.previewUnavailable
          : DESIGNER_UI_TEXT.variables.previewFailed;
  preview.appendChild(label);
  if (catalog.previewSummary !== undefined) {
    const summary = row.ownerDocument.createElement('pre');
    summary.textContent = catalog.previewSummary;
    preview.appendChild(summary);
  }
  row.appendChild(preview);
}

/** 来源文案：旧三形态沿用三桶文案，单形态记录用「常量 / 来源输出」。 */
function variableSourceLabel(variable: DesignerVariableView): string {
  switch (variable.valueRefKind) {
    case 'inline':
      return DESIGNER_UI_TEXT.variables.valueSourceConstant;
    case 'data-source-field':
      return DESIGNER_UI_TEXT.variables.valueSourceSourceOutput;
    default:
      // 旧三形态（`valueRefKind === undefined`）沿用三桶文案。
      return sourceLabel(variable.type);
  }
}

function sourceLabel(type: ScreenVariable['type']): string {
  return type === 'static'
    ? DESIGNER_UI_TEXT.variables.typeStatic
    : type === 'data-source'
      ? DESIGNER_UI_TEXT.variables.typeDataSource
      : DESIGNER_UI_TEXT.variables.typeUrlQuery;
}

function formatValue(value: ScreenJsonValue): string {
  return typeof value === 'string' && value !== '' ? value : JSON.stringify(value);
}

function summarizeValue(value: string): string {
  return value.length > VALUE_SUMMARY_LENGTH ? `${value.slice(0, VALUE_SUMMARY_LENGTH)}…` : value;
}
