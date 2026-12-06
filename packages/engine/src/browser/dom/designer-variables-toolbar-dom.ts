import type { ScreenVariable } from '@base-screen/contracts';
import { DESIGNER_UI_TEXT } from '../../common/ui-text/designer-ui-text.js';
import { designerIcon } from '../dom/designer-icons.js';
import {
  createDesignerButton,
  createDesignerInput,
  createDesignerSegmented,
} from './designer-ui-primitives.js';
import { appendIconLabel } from './designer-variables-editor-dom.js';
import { appendDesignerEmptyState } from './panel/designer-chrome-primitives.js';

interface DesignerVariablesToolbarState {
  readonly creating: boolean;
  readonly search: string;
  readonly typeFilter: 'all' | ScreenVariable['type'];
}

export function appendVariablesToolbar(
  panel: HTMLElement,
  state: DesignerVariablesToolbarState,
  total: number,
): void {
  // 没有变量时搜索与筛选都没有意义，创建入口全部交给空态，避免同一屏出现两个「新建」。
  if (total === 0) return;
  const toolbar = panel.ownerDocument.createElement('div');
  toolbar.className = 'variable-panel-toolbar';

  const search = panel.ownerDocument.createElement('div');
  search.className = 'variable-search-field';
  const glyph = panel.ownerDocument.createElement('span');
  glyph.className = 'variable-search-glyph';
  glyph.innerHTML = designerIcon('search');
  glyph.setAttribute('aria-hidden', 'true');
  const input = createDesignerInput(panel.ownerDocument, {
    ariaLabel: DESIGNER_UI_TEXT.variables.search,
    className: 'variable-search-input',
    placeholder: DESIGNER_UI_TEXT.variables.searchPlaceholder,
    type: 'search',
    value: state.search,
  });
  input.dataset.variableSearch = 'true';
  input.autocomplete = 'off';
  input.spellcheck = false;
  const clear = createDesignerButton(panel.ownerDocument, {
    ariaLabel: DESIGNER_UI_TEXT.variables.clearSearch,
    className: 'variable-search-clear',
    tip: DESIGNER_UI_TEXT.variables.clearSearch,
    variant: 'ghost',
  });
  clear.dataset.variableAction = 'clear-search';
  clear.innerHTML = designerIcon('close');
  clear.hidden = state.search === '';
  search.appendChild(glyph);
  search.appendChild(input);
  search.appendChild(clear);
  toolbar.appendChild(search);

  const add = createDesignerButton(panel.ownerDocument, {
    ariaLabel: DESIGNER_UI_TEXT.variables.add,
    className: 'variable-add-button',
    disabled: state.creating,
    tip: DESIGNER_UI_TEXT.variables.add,
    variant: 'neutral',
  });
  add.dataset.variableAction = 'add';
  appendIconLabel(add, 'plus', DESIGNER_UI_TEXT.variables.newShort);
  toolbar.appendChild(add);

  // 来源筛选：列表已按来源分组，筛选只决定「看哪一组」，图标与行首图形同族。
  const filters = panel.ownerDocument.createElement('div');
  filters.className = 'variable-panel-filters';
  filters.appendChild(
    createDesignerSegmented(panel.ownerDocument, {
      ariaLabel: DESIGNER_UI_TEXT.variables.filterAria,
      className: 'variable-source-filter',
      selected: state.typeFilter,
      size: 'compact',
      options: [
        {
          value: 'all',
          icon: 'layers',
          label: DESIGNER_UI_TEXT.variables.filterAll,
          tip: DESIGNER_UI_TEXT.variables.filterAll,
          dataset: { variableAction: 'filter-all' },
        },
        {
          value: 'static',
          icon: 'variable',
          label: DESIGNER_UI_TEXT.variables.typeStatic,
          tip: DESIGNER_UI_TEXT.variables.typeStatic,
          dataset: { variableAction: 'filter-static' },
        },
        {
          value: 'data-source',
          icon: 'database',
          label: DESIGNER_UI_TEXT.variables.typeDataSource,
          tip: DESIGNER_UI_TEXT.variables.typeDataSource,
          dataset: { variableAction: 'filter-data-source' },
        },
        {
          value: 'url-query',
          icon: 'link',
          label: DESIGNER_UI_TEXT.variables.typeUrlQuery,
          tip: DESIGNER_UI_TEXT.variables.typeUrlQuery,
          dataset: { variableAction: 'filter-url-query' },
        },
      ],
    }).element,
  );
  toolbar.appendChild(filters);
  panel.appendChild(toolbar);
}

export function appendVariablesEmptyState(
  content: HTMLElement,
  noVariables: boolean,
  query = '',
  typeFilter: 'all' | ScreenVariable['type'] = 'all',
): void {
  const trimmed = query.trim();
  if (noVariables) {
    appendDesignerEmptyState(content, {
      icon: 'variable',
      title: DESIGNER_UI_TEXT.variables.emptyTitle,
      hint: DESIGNER_UI_TEXT.variables.emptyDescription,
      actions: [
        {
          label: DESIGNER_UI_TEXT.variables.addShort,
          variant: 'primary' as const,
          dataset: { variableAction: 'add' },
        },
      ],
    });
    return;
  }
  // 关键词优先：搜不到就是搜不到；只有在无关键词时才归因到来源筛选。
  if (trimmed !== '') {
    appendDesignerEmptyState(content, {
      icon: 'search',
      title: DESIGNER_UI_TEXT.variables.noResultsFor(trimmed),
      actions: [
        {
          label: DESIGNER_UI_TEXT.variables.clearSearch,
          ariaLabel: DESIGNER_UI_TEXT.variables.clearSearch,
          variant: 'ghost' as const,
          dataset: { variableAction: 'clear-search' },
        },
      ],
    });
    return;
  }
  if (typeFilter !== 'all') {
    appendDesignerEmptyState(content, {
      icon: 'search',
      title: DESIGNER_UI_TEXT.variables.noVariablesForType(sourceTypeLabel(typeFilter)),
      actions: [
        {
          label: DESIGNER_UI_TEXT.variables.showAllSources,
          ariaLabel: DESIGNER_UI_TEXT.variables.showAllSources,
          variant: 'ghost' as const,
          dataset: { variableAction: 'filter-all' },
        },
      ],
    });
    return;
  }
  appendDesignerEmptyState(content, {
    icon: 'search',
    title: DESIGNER_UI_TEXT.variables.noResults,
    actions: [
      {
        label: DESIGNER_UI_TEXT.variables.clearSearch,
        ariaLabel: DESIGNER_UI_TEXT.variables.clearSearch,
        variant: 'ghost' as const,
        dataset: { variableAction: 'clear-search' },
      },
    ],
  });
}

function sourceTypeLabel(type: ScreenVariable['type']): string {
  return type === 'static'
    ? DESIGNER_UI_TEXT.variables.typeStatic
    : type === 'data-source'
      ? DESIGNER_UI_TEXT.variables.typeDataSource
      : DESIGNER_UI_TEXT.variables.typeUrlQuery;
}
