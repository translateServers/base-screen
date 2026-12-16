import {
  type ScreenDocument,
  type ScreenHostCatalogPort,
  type ScreenParseResult,
  type ScreenVariable,
} from '@base-screen/contracts';
import type { ScreenDocumentCommand } from '@base-screen/core';
import { collectVariableReferences } from '../../../common/operations/designer-variable-operations.js';
import { readDesignerVariableView } from '../../../common/operations/designer-variable-view.js';
import {
  type DesignerVariableInspectorSurface,
  ensureDesignerVariableInspector,
  renderDesignerVariableInspector,
  renderDesignerVariableRowMenu,
  repositionDesignerVariableOverlays,
} from '../../dom/designer-variable-inspector-dom.js';
import {
  type DesignerVariablesDraft,
  renderDesignerVariables,
} from '../../dom/designer-variables-dom.js';
import {
  syncHostCatalog,
  syncVariableSourceCard,
} from '../../dom/designer-variables-editor-dom.js';
import { DesignerVariableCatalogController } from './designer-variable-catalog-controller.js';
import { DesignerVariableEditorController } from './designer-variable-editor-controller.js';

export interface DesignerVariablesCallbacks {
  readonly getDocument: () => ScreenDocument | undefined;
  readonly getHostCatalogPort?: () => ScreenHostCatalogPort | undefined;
  readonly getOverlayHost?: () => HTMLElement | undefined;
  readonly executeCommand: (command: ScreenDocumentCommand) => ScreenParseResult<ScreenDocument>;
  readonly addToBlueprint?: (variableId: string) => void;
  readonly report: (result: ScreenParseResult<ScreenDocument>) => void;
}

/** Variable-panel orchestration; editing, catalog and preview requests have bounded controllers. */
export class DesignerVariablesController {
  #panel: HTMLElement | undefined;
  #scope: HTMLElement | undefined;
  #inspector: DesignerVariableInspectorSurface | undefined;
  #search = '';
  #pageIndex = 0;
  #typeFilter: 'all' | ScreenVariable['type'] = 'all';
  #expandedVariableId: string | undefined;
  #expandedReferenceId: string | undefined;
  #menuIndex: number | undefined;
  #lastDocument: ScreenDocument | undefined;
  #ownerWindow: Window | undefined;
  readonly #touchedFields = new Set<'name' | 'description' | 'value' | 'interval'>();
  readonly #validationTimers: Partial<
    Record<'name' | 'description' | 'value' | 'interval', ReturnType<typeof setTimeout>>
  > = {};
  #catalogQueryTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #catalog: DesignerVariableCatalogController;
  readonly #editor: DesignerVariableEditorController;

  constructor(private readonly callbacks: DesignerVariablesCallbacks) {
    this.#catalog = new DesignerVariableCatalogController({
      getHostCatalogPort: () => callbacks.getHostCatalogPort?.(),
      report: (diagnostics) => callbacks.report({ ok: false, diagnostics }),
      render: () => this.render(),
      renderCatalog: () => this.patchCatalog(),
    });
    this.#editor = new DesignerVariableEditorController({
      getDocument: () => this.#lastDocument ?? callbacks.getDocument(),
      getPanel: () => this.#scope ?? this.#panel,
      getCatalog: () => this.#catalog,
      executeCommand: callbacks.executeCommand,
      onVariableRenamed: () => {},
      report: callbacks.report,
      renderAndFocus: (selector) => this.renderAndFocus(selector),
    });
  }

  connect(panel: HTMLElement): void {
    this.#inspector?.layer.remove?.();
    this.#detachViewport();
    this.#panel = panel;
    this.#scope =
      this.callbacks.getOverlayHost?.() ??
      (typeof panel.closest === 'function' ? panel.closest<HTMLElement>('.designer') : null) ??
      panel;
    this.#inspector = undefined;
    this.#ownerWindow = panel.ownerDocument.defaultView ?? undefined;
    // 浮层几何依赖可见区：窗口尺寸或页面滚动变化时只重算位置，不重建内容。
    this.#ownerWindow?.addEventListener('resize', this.#onViewportChange);
    this.#ownerWindow?.addEventListener('scroll', this.#onViewportChange, { passive: true });
    this.render();
  }

  release(): void {
    this.#detachViewport();
    this.#clearCatalogQueryTimer();
    this.#inspector?.layer.remove?.();
    this.#inspector = undefined;
    this.#panel = undefined;
    this.#scope = undefined;
    this.#lastDocument = undefined;
    this.#expandedVariableId = undefined;
    this.#expandedReferenceId = undefined;
    this.#menuIndex = undefined;
    this.clearLiveValidation();
    this.#catalog.clear();
    this.#editor.reset();
  }

  /**
   * 关闭变量表单浮层：从设计切到蓝图等非画布模式时调用。
   * 不把焦点交回变量面板（面板已被蓝图替换），只收起编辑器、详情与行菜单。
   */
  closeInspector(): void {
    if (
      !this.hasActiveEditor() &&
      this.#expandedVariableId === undefined &&
      this.#menuIndex === undefined
    ) {
      return;
    }
    this.#clearCatalogQueryTimer();
    this.#menuIndex = undefined;
    this.#expandedVariableId = undefined;
    this.#expandedReferenceId = undefined;
    this.#editor.reset();
    this.#catalog.clear();
    this.clearLiveValidation();
    this.render();
  }

  render(): void {
    const panel = this.#panel;
    if (panel === undefined) return;
    if (!this.hasActiveEditor()) this.clearLiveValidation();
    const document = this.callbacks.getDocument();
    this.#lastDocument = document;
    const draft = this.currentDraft(this.disclosureState());
    this.#pageIndex = renderDesignerVariables(panel, document, draft);
    const scope = this.#scope ?? panel;
    const inspector = ensureDesignerVariableInspector(scope);
    this.#inspector = inspector;
    renderDesignerVariableInspector(inspector, panel, document, draft);
    renderDesignerVariableRowMenu(inspector, panel, document, draft);
  }

  /**
   * 目录局部刷新：只重绘目录子树，搜索框节点与折叠态保持不变。
   * 目录不在浮层里（例如编辑器已关闭）时退回全量重绘。
   */
  private patchCatalog(): void {
    const scope = this.#scope ?? this.#panel;
    if (scope === undefined) return;
    const section = scope.querySelector<HTMLElement>('[data-variable-catalog]') ?? null;
    if (section !== null) {
      syncHostCatalog(section, this.currentDraft().create);
      return;
    }
    // 表单态没有目录节点：目录在后台加载完成时只回填来源卡片，不重绘整张表单，
    // 否则正在输入的名称/说明会随一次目录回包丢焦点。
    syncVariableSourceCard(scope, this.currentDraft().create);
  }

  readonly #onViewportChange = (): void => {
    const panel = this.#panel;
    const inspector = this.#inspector;
    if (panel === undefined || inspector === undefined) return;
    repositionDesignerVariableOverlays(inspector, panel);
  };

  #detachViewport(): void {
    this.#ownerWindow?.removeEventListener('resize', this.#onViewportChange);
    this.#ownerWindow?.removeEventListener('scroll', this.#onViewportChange);
    this.#ownerWindow = undefined;
  }

  /**
   * 目录搜索：输入停顿 220ms 再向后端要第一页。
   *
   * 上千条目录靠搜索收窄范围，而不是把整页结果一次拉完；每次键入都发请求会
   * 让宿主在输入法组合期间反复查询，旧请求即使被 abort 也占用连接与权限校验。
   */
  #scheduleCatalogQuery(query: string): void {
    this.#clearCatalogQueryTimer();
    this.#catalogQueryTimer = setTimeout(() => {
      this.#catalogQueryTimer = undefined;
      this.#catalog.updateQuery(query);
    }, 220);
  }

  #clearCatalogQueryTimer(): void {
    if (this.#catalogQueryTimer === undefined) return;
    clearTimeout(this.#catalogQueryTimer);
    this.#catalogQueryTimer = undefined;
  }

  /** 全量重绘前快照折叠态，重绘后回填，避免用户展开的运行选项被重置为收起。 */
  private disclosureState(): { runOpen?: boolean | undefined } {
    const scope = this.#scope ?? this.#panel;
    if (scope === undefined) return {};
    const run = scope.querySelector<HTMLElement>('[data-variable-run-section]');
    return {
      ...(run === null ? {} : { runOpen: (run as HTMLDetailsElement).open === true }),
    };
  }

  currentDraft(
    disclosure: { catalogOpen?: boolean | undefined; runOpen?: boolean | undefined } = {},
  ): DesignerVariablesDraft {
    const document = this.#lastDocument ?? this.callbacks.getDocument();
    const catalog = this.#catalog.view;
    const editor = this.#editor.view;
    const references = document === undefined ? [] : collectVariableReferences(document);
    const referenceCounts = new Map<string, number>();
    for (const reference of references) {
      referenceCounts.set(
        reference.variableId,
        (referenceCounts.get(reference.variableId) ?? 0) + 1,
      );
    }
    const expandedReferenceName = references.some(
      (reference) => reference.variableId === this.#expandedReferenceId,
    )
      ? this.#expandedReferenceId
      : undefined;
    const expandedVariableName = document?.variables.some(
      (variable) => variable.id === this.#expandedVariableId,
    )
      ? this.#expandedVariableId
      : undefined;
    return {
      creating: editor.creating,
      configuringIndex: editor.configuringIndex,
      create: {
        type: editor.createType,
        name: editor.createName,
        description: editor.createDescription,
        valueSource: editor.createValueSource,
        sourceId: editor.selectedSourceId,
        catalogOpen: editor.catalogOpen,
        catalogExpanded: editor.catalogExpanded,
        controlled: editor.createControlled,
        autoUpdate: editor.createAutoUpdate,
        autoUpdateInterval: editor.createAutoUpdateInterval,
        catalogQuery: catalog.query,
        catalogItems: catalog.items,
        catalogCursor: catalog.nextCursor,
        catalogPageIndex: catalog.pageIndex,
        catalogHasPreviousPage: catalog.hasPreviousPage,
        catalogHasNextPage: catalog.hasNextPage,
        catalogFeedback: catalog.feedback,
        catalogStatus: catalog.status,
        previewStatus: catalog.previewStatus,
        previewSummary: catalog.previewSummary,
        ...disclosure,
      },
      renamingIndex: editor.renamingIndex,
      editingDescriptionIndex: editor.editingDescriptionIndex,
      editingValueIndex: editor.editingValueIndex,
      deletingIndex: editor.deletingIndex,
      menuIndex: this.#menuIndex,
      canAddToBlueprint: this.callbacks.addToBlueprint !== undefined,
      search: this.#search,
      pageIndex: this.#pageIndex,
      typeFilter: this.#typeFilter,
      referenceCounts,
      references,
      expandedVariableName,
      expandedReferenceName,
      catalog,
    };
  }

  onClick(target: Element): boolean {
    const pageControl = target.closest<HTMLButtonElement>(
      '[data-collection-page-owner="variables"] [data-collection-page]',
    );
    if (pageControl?.dataset.collectionPage !== undefined) {
      this.#pageIndex += pageControl.dataset.collectionPage === 'next' ? 1 : -1;
      this.render();
      this.#panel
        ?.querySelector<HTMLElement>(
          '[data-collection-page-owner="variables"] .designer-collection-page-status',
        )
        ?.focus();
      return true;
    }
    const actionTarget = target.closest<HTMLElement>('[data-variable-action]');
    const action = actionTarget?.dataset.variableAction;
    if (action === undefined) {
      if (this.#menuIndex !== undefined) {
        this.#menuIndex = undefined;
        this.render();
      }
      return false;
    }
    if (this.#menuIndex !== undefined && action !== 'more') this.#menuIndex = undefined;
    const index = Number(
      target.closest<HTMLElement>('[data-variable-index]')?.dataset.variableIndex ?? -1,
    );
    switch (action) {
      case 'clear-search':
        this.#search = '';
        this.#pageIndex = 0;
        this.renderAndFocus('[data-variable-search]');
        return true;
      case 'add':
        this.clearLiveValidation();
        this.#editor.beginCreate('static');
        return true;
      case 'create-data-source':
        this.clearLiveValidation();
        this.#editor.beginCreate('data-source');
        return true;
      case 'create-url-query':
        this.clearLiveValidation();
        this.#editor.beginCreate('url-query');
        return true;
      case 'create-type-static':
      case 'create-type-data-source':
      case 'create-type-url-query':
        this.#clearCatalogQueryTimer();
        this.#editor.switchCreateType(
          action === 'create-type-static'
            ? 'static'
            : action === 'create-type-data-source'
              ? 'data-source'
              : 'url-query',
        );
        return true;
      case 'select-host':
        this.#clearCatalogQueryTimer();
        this.#editor.captureCreateInputs();
        void this.#editor.selectHost(actionTarget!.dataset.sourceId ?? '');
        return true;
      case 'open-catalog':
        this.#editor.openCatalog();
        return true;
      case 'close-catalog':
        this.#clearCatalogQueryTimer();
        this.#editor.closeCatalog();
        return true;
      case 'expand-catalog':
        this.#editor.expandCatalog();
        return true;
      case 'collapse-catalog':
        this.#editor.collapseCatalog();
        return true;
      case 'clear-catalog-search': {
        this.#clearCatalogQueryTimer();
        const input =
          this.#scope?.querySelector<HTMLInputElement>('[data-variable-catalog-search]') ?? null;
        if (input !== null) input.value = '';
        this.#catalog.updateQuery('');
        input?.focus();
        return true;
      }
      case 'catalog-next':
        this.#editor.captureCreateInputs();
        this.#catalog.nextPage();
        return true;
      case 'catalog-previous':
        this.#editor.captureCreateInputs();
        this.#catalog.previousPage();
        return true;
      case 'catalog-retry':
        this.#editor.captureCreateInputs();
        this.#catalog.retry();
        return true;
      case 'filter-all':
      case 'filter-static':
      case 'filter-data-source':
      case 'filter-url-query': {
        this.#pageIndex = 0;
        this.#typeFilter =
          action === 'filter-all'
            ? 'all'
            : action === 'filter-static'
              ? 'static'
              : action === 'filter-data-source'
                ? 'data-source'
                : 'url-query';
        this.#menuIndex = undefined;
        this.renderAndFocus(`[data-variable-action="${action}"]`);
        return true;
      }
      case 'cancel':
        this.#clearCatalogQueryTimer();
        this.#editor.cancel(index);
        return true;
      case 'close-inspector':
        this.#clearCatalogQueryTimer();
        this.#menuIndex = undefined;
        if (this.hasActiveEditor()) {
          this.#editor.cancel(index);
        } else if (this.#expandedVariableId !== undefined) {
          this.#expandedVariableId = undefined;
          this.#expandedReferenceId = undefined;
          this.renderAndFocus(
            `[data-variable-action="toggle-variable"][data-variable-index="${index}"]`,
          );
        }
        return true;
      case 'more': {
        const opening = this.#menuIndex !== index;
        this.#menuIndex = opening ? index : undefined;
        this.render();
        if (opening) {
          this.#scope
            ?.querySelector<HTMLElement>('[data-variable-row-menu] [role="menuitem"]')
            ?.focus();
        } else {
          this.#panel
            ?.querySelector<HTMLElement>(
              `[data-variable-action="more"][data-variable-index="${index}"]`,
            )
            ?.focus();
        }
        return true;
      }
      case 'rename':
        this.#editor.beginRowEdit(index, 'rename');
        return true;
      case 'edit-config':
        this.#editor.beginConfiguration(index);
        return true;
      case 'edit-description':
        this.#editor.beginRowEdit(index, 'description');
        return true;
      case 'edit-value':
        this.#editor.beginRowEdit(index, 'value');
        return true;
      case 'duplicate':
        this.#editor.duplicateVariable(index);
        return true;
      case 'toggle-variable': {
        const variable =
          this.#lastDocument?.variables[index] ?? this.callbacks.getDocument()?.variables[index];
        if (variable === undefined) return true;
        const expanded = this.#expandedVariableId === variable.id;
        this.#expandedVariableId = expanded ? undefined : variable.id;
        this.#menuIndex = undefined;
        if (expanded && this.#expandedReferenceId === variable.id) {
          this.#expandedReferenceId = undefined;
        }
        this.renderAndFocus(
          `[data-variable-action="toggle-variable"][data-variable-index="${index}"]`,
        );
        return true;
      }
      case 'references': {
        const variable =
          this.#lastDocument?.variables[index] ?? this.callbacks.getDocument()?.variables[index];
        if (variable === undefined) return true;
        const open =
          this.#expandedVariableId === variable.id && this.#expandedReferenceId === variable.id;
        this.#expandedVariableId = variable.id;
        this.#expandedReferenceId = open ? undefined : variable.id;
        this.#menuIndex = undefined;
        this.renderAndFocus(`[data-variable-action="references"][data-variable-index="${index}"]`);
        return true;
      }
      case 'delete':
        this.#editor.requestDelete(index);
        return true;
      case 'preview': {
        const document = this.#lastDocument ?? this.callbacks.getDocument();
        const entry = document?.variables[index];
        if (document !== undefined && entry !== undefined) {
          this.#expandedVariableId = entry.id;
          this.#expandedReferenceId = undefined;
          this.#menuIndex = undefined;
          void this.#catalog.preview(readDesignerVariableView(document, entry));
          this.render();
        }
        return true;
      }
      case 'add-to-blueprint': {
        const variable =
          this.#lastDocument?.variables[index] ?? this.callbacks.getDocument()?.variables[index];
        this.#menuIndex = undefined;
        if (variable !== undefined) this.callbacks.addToBlueprint?.(variable.id);
        this.render();
        return true;
      }
      case 'confirm-create':
        this.#editor.confirmCreate();
        return true;
      case 'confirm-config':
        this.#editor.confirmCreate();
        return true;
      case 'confirm-rename':
        this.#editor.confirmRename(index);
        return true;
      case 'confirm-description':
        this.#editor.confirmDescription(index);
        return true;
      case 'confirm-value':
        this.#editor.confirmValue(index);
        return true;
      case 'confirm-delete':
        this.#editor.deleteVariable(index);
        return true;
      default:
        return false;
    }
  }

  onInput(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) {
      return false;
    }
    if (target.dataset.variableSearch !== undefined) {
      this.#search = target.value;
      this.#pageIndex = 0;
      this.#menuIndex = undefined;
      this.renderAndRestoreInput('[data-variable-search]', target.value.length);
      return true;
    }
    if (target.dataset.variableCatalogSearch !== undefined) {
      this.#editor.captureCreateInputs();
      this.#scheduleCatalogQuery(target.value);
      return true;
    }
    const field = liveFieldForInput(target);
    if (field !== undefined) {
      this.#editor.captureCreateInputs();
      if (this.#validationTimers[field] !== undefined) {
        clearTimeout(this.#validationTimers[field]);
      }
      if (field === 'description') {
        this.#editor.validateLive(field);
      } else if (field === 'value') {
        this.#validationTimers[field] = setTimeout(() => {
          this.#editor.validateLive('value');
        }, 400);
      } else if (field === 'name' && this.#touchedFields.has('name')) {
        this.#validationTimers[field] = setTimeout(() => {
          this.#editor.validateLive('name');
        }, 300);
      }
      return true;
    }
    return false;
  }

  onFocusOut(event: FocusEvent): boolean {
    const target = event.target;
    if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) {
      return false;
    }
    const field = liveFieldForInput(target);
    if (field === undefined) return false;
    const next = event.relatedTarget;
    if (next instanceof HTMLElement && next.closest('[data-variable-action]') !== null) {
      return true;
    }
    this.#editor.captureCreateInputs();
    this.#touchedFields.add(field);
    if (this.#validationTimers[field] !== undefined) {
      clearTimeout(this.#validationTimers[field]);
      delete this.#validationTimers[field];
    }
    this.#editor.validateLive(field);
    return true;
  }

  onChange(target: EventTarget | null): boolean {
    if (target instanceof HTMLInputElement) {
      if (target.dataset.variableCreateControlled !== undefined) {
        this.#editor.captureCreateInputs();
        return true;
      }
      if (target.dataset.variableCreateAutoUpdate !== undefined) {
        this.#editor.captureCreateInputs();
        this.renderAndFocus('[data-variable-create-auto-update]');
        return true;
      }
      return false;
    }
    if (!(target instanceof HTMLSelectElement)) return false;
    if (target.dataset.variableCreateType !== undefined) {
      if (
        target.value === 'static' ||
        target.value === 'data-source' ||
        target.value === 'url-query'
      ) {
        this.#editor.switchCreateType(target.value);
      }
      return true;
    }
    return false;
  }

  onKeyDown(event: KeyboardEvent): boolean {
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      !event.isComposing &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      (event.key === 'Enter' || event.key === ' ') &&
      target.closest('[data-variable-action="references"]') !== null
    ) {
      event.preventDefault();
      if (!event.repeat) this.onClick(target);
      return true;
    }
    if (target instanceof HTMLElement && this.#menuIndex !== undefined && !event.isComposing) {
      const index = this.#menuIndex;
      if (event.key === 'Escape') {
        event.preventDefault();
        this.#menuIndex = undefined;
        this.renderAndFocus(`[data-variable-action="more"][data-variable-index="${index}"]`);
        return true;
      }
      if (
        (event.key === 'ArrowDown' || event.key === 'ArrowUp') &&
        (target.closest('[data-variable-row-menu]') !== null ||
          target.closest('[data-variable-action="more"]') !== null)
      ) {
        event.preventDefault();
        const items = [
          ...(this.#scope?.querySelectorAll<HTMLElement>(
            '[data-variable-row-menu] [role="menuitem"]',
          ) ?? []),
        ];
        if (items.length > 0) {
          const current = items.indexOf(document.activeElement as HTMLElement);
          const delta = event.key === 'ArrowDown' ? 1 : -1;
          items[(current + delta + items.length) % items.length]?.focus();
        }
        return true;
      }
    }
    if (
      target instanceof HTMLElement &&
      !event.isComposing &&
      target.closest('[data-variable-catalog-picker]') !== null
    ) {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.#clearCatalogQueryTimer();
        this.#editor.closeCatalog();
        return true;
      }
      if (
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        (event.key === 'ArrowDown' ||
          event.key === 'ArrowUp' ||
          event.key === 'Home' ||
          event.key === 'End')
      ) {
        event.preventDefault();
        const options = [
          ...(this.#scope?.querySelectorAll<HTMLElement>('[data-variable-action="select-host"]') ??
            []),
        ];
        if (options.length === 0) return true;
        const root = target.getRootNode() as Document | ShadowRoot;
        const current = options.indexOf(root.activeElement as HTMLElement);
        let next = current;
        if (event.key === 'ArrowDown') {
          next = current < 0 ? 0 : Math.min(current + 1, options.length - 1);
        } else if (event.key === 'ArrowUp') {
          next = current < 0 ? options.length - 1 : Math.max(current - 1, 0);
        } else if (event.key === 'Home') {
          next = 0;
        } else {
          next = options.length - 1;
        }
        options[next]?.focus();
        return true;
      }
    }
    if (
      target instanceof HTMLElement &&
      event.key === 'Escape' &&
      !event.isComposing &&
      (target.closest('[data-variable-editor]') !== null ||
        target.closest('[data-variable-inspector]') !== null)
    ) {
      event.preventDefault();
      this.#editor.cancel(
        Number(target.closest<HTMLElement>('[data-variable-index]')?.dataset.variableIndex ?? -1),
      );
      return true;
    }
    if (!(target instanceof HTMLInputElement)) return false;
    const index = Number(
      target.dataset.variableRename ??
        target.dataset.variableDescription ??
        target.dataset.variableValue ??
        -1,
    );
    const editing =
      index >= 0 ||
      target.dataset.variableCreateName !== undefined ||
      target.dataset.variableCreateDescription !== undefined ||
      target.dataset.variableCreateValue !== undefined;
    if (!editing) return false;
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      this.#editor.cancel(index);
      return true;
    }
    if (event.key !== 'Enter' || event.isComposing) return false;
    event.preventDefault();
    if (target.dataset.variableRename !== undefined) this.#editor.confirmRename(index);
    else if (target.dataset.variableDescription !== undefined) {
      this.#editor.confirmDescription(index);
    } else if (target.dataset.variableValue !== undefined) this.#editor.confirmValue(index);
    else this.#editor.confirmCreate();
    return true;
  }

  private clearLiveValidation(): void {
    for (const field of ['name', 'description', 'value', 'interval'] as const) {
      if (this.#validationTimers[field] !== undefined) {
        clearTimeout(this.#validationTimers[field]);
        delete this.#validationTimers[field];
      }
    }
    this.#touchedFields.clear();
  }

  private hasActiveEditor(): boolean {
    const view = this.#editor.view;
    return (
      view.creating ||
      view.renamingIndex !== undefined ||
      view.editingDescriptionIndex !== undefined ||
      view.editingValueIndex !== undefined ||
      view.deletingIndex !== undefined
    );
  }

  private renderAndFocus(selector: string): void {
    this.render();
    const target =
      this.#scope?.querySelector<HTMLElement>(selector) ??
      this.#panel?.querySelector<HTMLElement>(selector);
    const fallback =
      this.#scope?.querySelector<HTMLElement>('[data-variable-action="add"]') ??
      this.#panel?.querySelector<HTMLElement>('[data-variable-action="add"]');
    (target ?? fallback)?.focus();
  }

  private renderAndRestoreInput(selector: string, position: number): void {
    this.render();
    const input =
      this.#scope?.querySelector<HTMLInputElement>(selector) ??
      this.#panel?.querySelector<HTMLInputElement>(selector);
    input?.focus();
    input?.setSelectionRange(position, position);
  }
}

function liveFieldForInput(
  target: HTMLInputElement | HTMLTextAreaElement,
): 'name' | 'description' | 'value' | 'interval' | undefined {
  if (target.dataset.variableCreateName !== undefined) return 'name';
  if (target.dataset.variableCreateDescription !== undefined) return 'description';
  if (target.dataset.variableCreateValue !== undefined) return 'value';
  if (target.dataset.variableCreateAutoUpdateInterval !== undefined) return 'interval';
  return undefined;
}
