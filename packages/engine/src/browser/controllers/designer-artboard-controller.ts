import {
  MAX_POPUP_OFFSET,
  resolveScreenStartPageId,
  SCREEN_POPUP_ANCHORS,
  type ScreenComponentNode,
  type ScreenDiagnostic,
  type ScreenDocument,
  type ScreenPageCanvas,
  type ScreenParseResult,
  type ScreenPopupAnchor,
  type ScreenPopupCanvas,
  type ScreenPopupPlacement,
  type ScreenSubCanvas,
} from '@base-screen/contracts';
import type { ScreenDocumentCommand, ScreenDocumentTransaction } from '@base-screen/core';
import { pruneDesignerBlueprintEntities } from '../../common/operations/blueprint/designer-blueprint-graph.js';
import {
  type DesignerArtboardId,
  listDesignerCanvasComponentIds,
  readDesignerArtboardPath,
} from '../../common/session/designer-artboard.js';
import { DESIGNER_UI_TEXT } from '../../common/ui-text/designer-ui-text.js';
import { readDesignerColorPaletteValue } from '../dom/color/designer-color-palette-dom.js';
import { adoptDesignerFormControls } from '../dom/designer-form-controls-dom.js';
import { escapeHtml } from '../dom/designer-html-escape.js';
import { type DesignerIconName, designerIcon } from '../dom/designer-icons.js';

const TEXT = DESIGNER_UI_TEXT.artboard;

export interface DesignerArtboardContext {
  /** 完整文档（含全部从画布），不是当前画板视图。 */
  readonly getDocument: () => ScreenDocument | undefined;
  readonly getArtboard: () => DesignerArtboardId;
  readonly setArtboard: (artboard: DesignerArtboardId) => ScreenParseResult<null>;
  /** 在完整文档上提交一次可撤销事务。 */
  readonly execute: (transaction: ScreenDocumentTransaction) => ScreenParseResult<ScreenDocument>;
  readonly reportDiagnostics: (diagnostics: readonly ScreenDiagnostic[]) => void;
  readonly notify: (message: string) => void;
  /** 切换画板后让视口适应新画板。 */
  readonly fit: () => void;
  /** 参照底图开关变化（画布据此显示 / 隐藏参照层）。 */
  readonly onReferenceChange?: (visible: boolean) => void;
  /** 状态栏「事件」开着：参照层是实况预览，不受参照底图开关影响。 */
  readonly isLive?: () => boolean;
}

/** 新建弹框的默认外观：深色面板 + 半透明黑遮罩，点遮罩可关。 */
const DEFAULT_POPUP = {
  width: 640,
  height: 400,
  backgroundColor: '#141c2b',
  borderRadius: 8,
  maskColor: 'rgba(0, 0, 0, 0.6)',
  closeOnMaskClick: true,
  closeOnEscape: true,
} as const;

const ICON: Record<'main' | 'page' | 'popup', DesignerIconName> = {
  main: 'grid',
  page: 'doc',
  popup: 'copy',
};

/**
 * 标签条的可滚动方向：两端各留 1px 余量，小数像素下「刚好放下」不会被误判成溢出。
 * 值同时是 CSS 里 `[data-overflow]` 的取值，控制器据此决定哪一侧做渐隐。
 */
export function canvasTabsOverflow(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number,
): '' | 'start' | 'end' | 'both' {
  const start = scrollLeft > 1;
  const end = scrollLeft + clientWidth < scrollWidth - 1;
  if (start && end) return 'both';
  return start ? 'start' : end ? 'end' : '';
}

/**
 * 画布目标导航：主画布、页面与弹窗作为平级目标；目标之间的行为关系由蓝图维护。
 */
export class DesignerArtboardController {
  #strip: HTMLElement | undefined;
  #menu: HTMLElement | undefined;
  #host: HTMLElement | undefined;
  #context: DesignerArtboardContext | undefined;
  #open = false;
  #menuMode: 'create' | 'tab' | 'navigator' = 'create';
  /** 右键标签打开的菜单：目标画布（'' = 主画布或标签条空白）与指针位置；`undefined` = 「+」新建菜单。 */
  #tabMenu: { readonly id: string; readonly x: number; readonly y: number } | undefined;
  /** 正在原地改名的从画布 id。 */
  #renaming: string | undefined;
  #reference = true;
  /** 最近编辑的页面：编辑主画布时作参照底图。 */
  #lastPage: string | null = null;
  /** 标签条尺寸观测：溢出方向要在尺寸变化后重算。 */
  #stripObserver: ResizeObserver | undefined;

  connect(strip: HTMLElement, menu: HTMLElement, host: HTMLElement): void {
    this.#strip = strip;
    this.#menu = menu;
    this.#host = host;
    strip.addEventListener('wheel', this.#onStripWheel, { passive: false });
    // scroll 不冒泡：用捕获阶段监听列表自身的横向滚动，列表节点被重建也仍然有效。
    strip.addEventListener('scroll', this.#onStripScroll, true);
    this.#stripObserver?.disconnect();
    if (typeof ResizeObserver === 'function') {
      this.#stripObserver = new ResizeObserver(() => this.#syncTabOverflow());
      this.#stripObserver.observe(strip);
    }
    this.render();
  }

  release(): void {
    this.#strip?.removeEventListener('wheel', this.#onStripWheel);
    this.#strip?.removeEventListener('scroll', this.#onStripScroll, true);
    this.#stripObserver?.disconnect();
    this.#stripObserver = undefined;
    this.#strip = undefined;
    this.#menu = undefined;
    this.#host = undefined;
    this.#open = false;
    this.#menuMode = 'create';
    this.#tabMenu = undefined;
    this.#renaming = undefined;
  }

  setContext(context: DesignerArtboardContext): void {
    this.#context = context;
  }

  get menuOpen(): boolean {
    return this.#open;
  }

  /** 参照底图是否打开。 */
  get referenceVisible(): boolean {
    return this.#reference;
  }

  /**
   * 参照底图画哪块画布：编辑页面 / 弹框之外的从画布时垫主画布；编辑主画布时垫最近编辑的页面
   * （没有就第一个页面）。弹框画板尺寸与主画布不同，不垫参照。`undefined` = 不画。
   */
  referenceCanvas(): DesignerArtboardId | undefined {
    const document = this.#context?.getDocument();
    const live = this.#context?.isLive?.() === true;
    if (document === undefined || (!this.#reference && !live)) return undefined;
    const artboard = this.#context?.getArtboard() ?? null;
    if (artboard === null) return this.referencePage() ?? undefined;
    const current = findSubCanvas(document, artboard);
    return current?.display === 'page' ? null : undefined;
  }

  /**
   * 编辑主画布时垫在下面的页面：最近编辑 / 预览的页面，没有就取起始页。「事件」开着时它就是
   * 设计态里的「当前页」，蓝图切页在主画布上只换这一页（主画布组件保持原样、状态不丢）。
   */
  referencePage(): string | null {
    const document = this.#context?.getDocument();
    if (document === undefined) return null;
    const pages = (document.subCanvases ?? []).filter((canvas) => canvas.display === 'page');
    if (pages.some((page) => page.id === this.#lastPage)) return this.#lastPage;
    return resolveScreenStartPageId(document) ?? pages[0]?.id ?? null;
  }

  setReferencePage(pageId: string): void {
    if (this.#lastPage === pageId) return;
    this.#lastPage = pageId;
    this.#context?.onReferenceChange?.(this.#reference);
  }

  closeMenu(focusTrigger = true): boolean {
    if (!this.#open) return false;
    const tabMenu = this.#tabMenu;
    const mode = this.#menuMode;
    this.#open = false;
    this.#tabMenu = undefined;
    this.render();
    if (focusTrigger) {
      const trigger =
        mode === 'navigator'
          ? this.#strip?.querySelector<HTMLElement>('[data-artboard-navigator-toggle]')
          : mode === 'create'
            ? this.#strip?.querySelector<HTMLElement>('[data-artboard-create]')
            : tabMenu?.id === ''
              ? this.#strip?.querySelector<HTMLElement>('[data-artboard-create]')
              : tabMenu === undefined
                ? undefined
                : this.#tabButton(tabMenu.id);
      trigger?.focus();
    }
    return true;
  }

  /**
   * 右键画布标签：主画布与标签条空白处给「新建页面 / 新建弹框」；页面 / 弹框标签给重命名、
   * 设为起始页、改显示方式、复制、左移 / 右移与删除。菜单作用于被右键的那块画布，不切换编辑画板。
   */
  openTabMenu(target: Element, event: MouseEvent): boolean {
    if (target.closest('[data-canvas-tabs]') === null) return false;
    if (target.closest('[data-artboard-rename]') !== null) return true;
    const tab = target.closest<HTMLElement>('[data-artboard-select]');
    const id = tab?.dataset.artboardSelect ?? '';
    if (id !== '' && findSubCanvas(this.#context?.getDocument(), id) === undefined) return true;
    this.#tabMenu = { id, x: event.clientX, y: event.clientY };
    this.#menuMode = 'tab';
    this.#open = true;
    this.render();
    this.#menu?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    return true;
  }

  /** 双击页面 / 弹框标签原地改名。 */
  onDoubleClick(target: Element): boolean {
    const tab = target.closest<HTMLElement>('[data-canvas-tabs] [data-artboard-select]');
    const id = tab?.dataset.artboardSelect ?? '';
    if (id === '') return tab !== null;
    this.#startRename(id);
    return true;
  }

  /** 改名输入框：Enter 提交、Esc 取消；聚焦页面 / 弹框标签时 F2 开始改名。 */
  onKeyDown(event: KeyboardEvent): boolean {
    const target = event.target instanceof Element ? event.target : null;
    if (target === null) return false;
    const input = target.closest<HTMLInputElement>('[data-artboard-rename]');
    if (input !== null) {
      if (event.isComposing) return false;
      if (event.key === 'Enter') {
        event.preventDefault();
        this.#commitRename(input.value);
        return true;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.#cancelRename();
        return true;
      }
      return false;
    }
    if (event.key !== 'F2') return false;
    const tab = target.closest<HTMLElement>('[data-canvas-tabs] [data-artboard-select]');
    const id = tab?.dataset.artboardSelect ?? '';
    if (id === '') return false;
    event.preventDefault();
    this.#startRename(id);
    return true;
  }

  /** 改名输入框失焦即提交（与图层改名一致）。 */
  onFocusOut(event: FocusEvent): boolean {
    const input =
      event.target instanceof Element
        ? event.target.closest<HTMLInputElement>('[data-artboard-rename]')
        : null;
    if (input === null) return false;
    this.#commitRename(input.value);
    return true;
  }

  render(): void {
    const document = this.#context?.getDocument();
    const artboard = this.#context?.getArtboard() ?? null;
    if (artboard !== null && findSubCanvas(document, artboard)?.display === 'page') {
      this.#lastPage = artboard;
    }
    const strip = this.#strip;
    if (strip !== undefined) this.#renderStrip(strip, document, artboard);
    const menu = this.#menu;
    if (menu === undefined) return;
    menu.hidden = !this.#open;
    menu.setAttribute('role', this.#menuMode === 'navigator' ? 'dialog' : 'menu');
    if (!this.#open) {
      menu.replaceChildren();
      return;
    }
    const tabMenu = this.#tabMenu;
    const subCanvas =
      this.#menuMode === 'tab' && tabMenu !== undefined && tabMenu.id !== ''
        ? findSubCanvas(document, tabMenu.id)
        : undefined;
    if (this.#menuMode === 'navigator' && document !== undefined) {
      menu.setAttribute('aria-label', TEXT.navigatorTitle);
      menu.innerHTML = artboardNavigatorMarkup(document, this.#context?.getArtboard() ?? null);
    } else if (subCanvas !== undefined && document !== undefined) {
      menu.setAttribute('aria-label', TEXT.tabMenuAria(subCanvas.name));
      menu.innerHTML = subCanvasMenuMarkup(document, subCanvas);
    } else {
      menu.setAttribute('aria-label', TEXT.createMenu);
      menu.innerHTML = createMenuMarkup();
    }
    adoptDesignerFormControls(menu);
    if (this.#menuMode === 'tab' && tabMenu !== undefined)
      this.#positionAt(menu, tabMenu.x, tabMenu.y);
    else
      this.#position(
        menu,
        this.#menuMode === 'navigator'
          ? '[data-artboard-navigator-toggle]'
          : '[data-artboard-create]',
      );
  }

  onClick(target: Element): boolean {
    const navigatorToggle = target.closest<HTMLElement>('[data-artboard-navigator-toggle]');
    if (navigatorToggle !== null) {
      if (this.#open && this.#menuMode === 'navigator') this.closeMenu(false);
      else {
        this.#menuMode = 'navigator';
        this.#tabMenu = undefined;
        this.#open = true;
        this.render();
        this.#menu?.querySelector<HTMLElement>('[data-artboard-navigate]')?.focus();
      }
      return true;
    }
    const navigationTarget = target.closest<HTMLElement>('[data-artboard-navigate]');
    if (navigationTarget !== null) {
      const id = navigationTarget.dataset.artboardNavigate ?? '';
      this.closeMenu(false);
      this.#switch(id === '' ? null : id);
      return true;
    }
    const tabAction = target.closest<HTMLElement>('[data-artboard-tab-action]');
    if (tabAction !== null) {
      const id = this.#tabMenu?.id ?? '';
      this.closeMenu(false);
      this.#runTabAction(tabAction.dataset.artboardTabAction ?? '', id);
      return true;
    }
    if (target.closest('[data-artboard-rename]') !== null) return true;
    if (target.closest('[data-artboard-create]') !== null) {
      this.#open = !(this.#open && this.#menuMode === 'create');
      this.#menuMode = 'create';
      this.#tabMenu = undefined;
      this.render();
      if (this.#open) this.#menu?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
      return true;
    }
    const kind = target.closest<HTMLElement>('[data-artboard-create-kind]');
    if (kind !== null) {
      this.closeMenu(false);
      this.createSubCanvas(kind.dataset.artboardCreateKind === 'page' ? 'page' : 'popup');
      return true;
    }
    const select = target.closest<HTMLElement>('[data-artboard-select]');
    if (select !== null) {
      const id = select.dataset.artboardSelect ?? '';
      this.closeMenu(false);
      this.#switch(id === '' ? null : id);
      return true;
    }
    if (target.closest('[data-artboard-reference]') !== null) {
      this.#reference = !this.#reference;
      this.render();
      this.#context?.onReferenceChange?.(this.#reference);
      return true;
    }
    const display = target.closest<HTMLElement>('[data-sub-canvas-display]');
    if (display !== null) {
      const value = display.dataset.subCanvasDisplay;
      if (value === 'page' || value === 'popup') this.#changeDisplay(value);
      return true;
    }
    const anchor = target.closest<HTMLElement>('[data-popup-anchor]');
    if (anchor !== null) {
      const popup = this.#currentPopup();
      const value = anchor.dataset.popupAnchor as ScreenPopupAnchor | undefined;
      if (popup !== undefined && value !== undefined && SCREEN_POPUP_ANCHORS.includes(value)) {
        // 换锚点时偏移归零：保留旧偏移会让面板跳到作者预料之外的位置。
        this.#replace(withPlacement(popup, { anchor: value, offsetX: 0, offsetY: 0 }));
      }
      return true;
    }
    const action = target.closest<HTMLElement>('[data-sub-canvas-action]');
    if (action !== null) {
      const name = action.dataset.subCanvasAction;
      if (name === 'delete') this.deleteCurrentSubCanvas();
      else if (name === 'duplicate') this.duplicateCurrentSubCanvas();
      else if (name === 'set-start') this.#setStartPage();
      return true;
    }
    // 菜单外的点击：收起菜单但不吞掉这次点击。
    if (this.#open && target.closest('[data-artboard-menu]') === null) this.closeMenu(false);
    return false;
  }

  onChange(target: Element): boolean {
    // 改名输入框由 Enter / 失焦提交，change 只认领、不重复提交。
    if (target.closest('[data-artboard-rename]') !== null) return true;
    const field = target.closest<HTMLElement>('[data-sub-canvas-property], [data-popup-property]');
    if (field === null) return false;
    const current = this.#current();
    if (current === undefined) return true;
    const property = field.dataset.subCanvasProperty ?? field.dataset.popupProperty;
    let next: ScreenSubCanvas | undefined;
    if (property === 'name' && target instanceof HTMLInputElement) {
      const name = target.value.trim();
      next = name.length === 0 ? undefined : { ...current, name };
      if (next === undefined) target.value = current.name;
    } else if (
      property === 'customBackground' &&
      target instanceof HTMLInputElement &&
      current.display === 'page'
    ) {
      next = target.checked
        ? {
            ...current,
            backgroundColor: this.#context?.getDocument()?.canvas.backgroundColor ?? '#000000',
          }
        : withoutPageBackground(current);
    } else if (current.display === 'popup') {
      next = this.#popupChange(current, property, target);
    }
    if (next !== undefined) this.#replace(next);
    return true;
  }

  /** 新建顶层页面 / 弹窗目标，并切到它；关联行为留给该目标的蓝图。 */
  createSubCanvas(display: 'page' | 'popup'): boolean {
    const context = this.#context;
    const document = context?.getDocument();
    if (context === undefined || document === undefined) return false;
    const subCanvases = document.subCanvases ?? [];
    const ids = new Set(subCanvases.map((canvas) => canvas.id));
    const names = new Set(subCanvases.map((canvas) => canvas.name));
    const nameOf = display === 'page' ? TEXT.defaultPageName : TEXT.defaultPopupName;
    let index = 1;
    while (ids.has(`${display}-${index}`) || names.has(nameOf(index))) index++;
    const id = uniqueId(`${display}-${index}`, ids);
    const blueprint = { nodes: [], edges: [] } as const;
    const subCanvas: ScreenSubCanvas =
      display === 'page'
        ? { id, name: nameOf(index), display: 'page', blueprint }
        : { ...defaultPopup(id, nameOf(index), document), blueprint };
    const firstRootPage =
      display === 'page' &&
      !subCanvases.some((canvas) => canvas.display === 'page' && canvas.scopeId === undefined);
    const result = context.execute({
      commands: [
        {
          type: 'replace-sub-canvases',
          subCanvases: [...subCanvases, subCanvas],
          ...(firstRootPage ? { startCanvasId: id } : {}),
        },
      ],
    });
    if (!result.ok) {
      context.reportDiagnostics(result.diagnostics);
      return false;
    }
    this.#switch(subCanvas.id);
    context.notify(TEXT.created(subCanvas.name));
    return true;
  }

  /** 复制从画布（缺省当前画布；连同其中的组件，新 id），插在它后面并切过去。 */
  duplicateCurrentSubCanvas(id?: string): boolean {
    const context = this.#context;
    const document = context?.getDocument();
    const current = this.#current(id);
    if (context === undefined || document === undefined || current === undefined) return false;
    const subCanvases = document.subCanvases ?? [];
    const ids = new Set(subCanvases.map((canvas) => canvas.id));
    let index = 1;
    while (ids.has(`${current.display}-${index}`)) index++;
    const copy: ScreenSubCanvas = {
      ...current,
      id: `${current.display}-${index}`,
      name: TEXT.copyName(current.name),
    };
    const position = subCanvases.indexOf(current);
    const nextCanvases = [
      ...subCanvases.slice(0, position + 1),
      copy,
      ...subCanvases.slice(position + 1),
    ];
    const componentIds = new Set(document.components.map((component) => component.id));
    const inside = listDesignerCanvasComponentIds(document, current.id);
    const idMap = new Map<string, string>();
    for (const component of document.components) {
      if (!inside.has(component.id)) continue;
      let n = 1;
      while (componentIds.has(`${component.id}-copy-${n}`)) n++;
      const next = `${component.id}-copy-${n}`;
      componentIds.add(next);
      idMap.set(component.id, next);
    }
    // 父组件先于子组件加入：按祖先深度排序。
    const depthOf = (id: string): number => {
      let depth = 0;
      let current = document.components.find((component) => component.id === id);
      while (current?.parentId != null && depth < 256) {
        depth++;
        const parentId: string = current.parentId;
        current = document.components.find((component) => component.id === parentId);
      }
      return depth;
    };
    const copies = document.components
      .filter((component) => inside.has(component.id))
      .sort((left, right) => depthOf(left.id) - depthOf(right.id))
      .map((component) => ({
        ...component,
        id: idMap.get(component.id)!,
        parentId: component.parentId === null ? null : (idMap.get(component.parentId) ?? null),
        ...(component.parentId === null ? { canvasId: copy.id } : {}),
      }));
    const commands: ScreenDocumentCommand[] = [
      { type: 'replace-sub-canvases', subCanvases: nextCanvases },
      ...copies.map((component) => ({ type: 'add-component' as const, component })),
    ];
    const result = context.execute({ commands });
    if (!result.ok) {
      context.reportDiagnostics(result.diagnostics);
      return false;
    }
    this.#switch(copy.id);
    context.notify(TEXT.created(copy.name));
    return true;
  }

  /** 删除从画布（缺省当前画布）：连同其中的组件、蓝图里引用它们的节点一起移除，一次可撤销事务。 */
  /** 删除从画布（缺省当前画布）：连同其中的组件、作用域蓝图引用一起移除，一次可撤销事务。 */
  deleteCurrentSubCanvas(id?: string): boolean {
    const context = this.#context;
    const document = context?.getDocument();
    const current = this.#current(id);
    if (context === undefined || document === undefined || current === undefined) return false;
    const roots = document.components.filter(
      (component) => component.parentId === null && component.canvasId === current.id,
    );
    const removed = listDesignerCanvasComponentIds(document, current.id);
    const commands: ScreenDocumentCommand[] = [];
    const scope =
      current.scopeId === undefined
        ? undefined
        : document.canvasScopes?.find((candidate) => candidate.id === current.scopeId);
    if (scope !== undefined) {
      const blueprint = pruneDesignerBlueprintEntities(
        scope.blueprint ?? { nodes: [], edges: [] },
        {
          componentIds: removed,
          subCanvasIds: new Set([current.id]),
        },
      );
      const fallbackStart =
        scope.startCanvasId === current.id
          ? document.subCanvases?.find(
              (canvas) =>
                canvas.id !== current.id &&
                canvas.scopeId === scope.id &&
                canvas.display === 'page',
            )?.id
          : scope.startCanvasId;
      const { startCanvasId: _previousStart, blueprint: _previousBlueprint, ...rest } = scope;
      const nextScope = {
        ...rest,
        ...(fallbackStart === undefined ? {} : { startCanvasId: fallbackStart }),
        ...(scope.blueprint === undefined &&
        blueprint.nodes.length === 0 &&
        blueprint.edges.length === 0
          ? {}
          : { blueprint }),
      };
      const nextScopes = (document.canvasScopes ?? []).map((candidate) =>
        candidate.id === scope.id ? nextScope : candidate,
      );
      if (fallbackStart !== scope.startCanvasId || blueprint !== scope.blueprint) {
        commands.push({ type: 'replace-canvas-scopes', canvasScopes: nextScopes });
      }
    } else {
      const blueprint = pruneDesignerBlueprintEntities(document.blueprint, {
        componentIds: removed,
        subCanvasIds: new Set([current.id]),
      });
      if (blueprint !== document.blueprint) commands.push({ type: 'replace-blueprint', blueprint });
    }
    if (roots.length > 0) {
      commands.push({
        type: 'remove-components',
        componentIds: roots.map((component) => component.id),
      });
    }
    commands.push({
      type: 'replace-sub-canvases',
      subCanvases: (document.subCanvases ?? []).filter((candidate) => candidate.id !== current.id),
      ...(current.scopeId === undefined && document.startCanvasId === current.id
        ? { startCanvasId: null }
        : {}),
    });
    const result = context.execute({ commands });
    if (!result.ok) {
      context.reportDiagnostics(result.diagnostics);
      return false;
    }
    context.notify(TEXT.deleted(current.name));
    context.fit();
    return true;
  }
  /** 右键「移到…」：把根组件移到另一块画布（`null` = 主画布）。 */
  moveComponents(componentIds: readonly string[], canvasId: DesignerArtboardId): boolean {
    const context = this.#context;
    const document = context?.getDocument();
    if (context === undefined || document === undefined || componentIds.length === 0) return false;
    const roots = rootSelection(document, componentIds);
    const targetScopeId = findSubCanvas(document, canvasId)?.scopeId;
    const movedRoots = roots.filter((component) => component.scopeId !== targetScopeId);
    const componentIdsByScope = new Map<string | undefined, Set<string>>();
    const children = new Map<string, string[]>();
    for (const component of document.components) {
      if (component.parentId === null) continue;
      const siblings = children.get(component.parentId) ?? [];
      siblings.push(component.id);
      children.set(component.parentId, siblings);
    }
    const pending = movedRoots.map((component) => component.id);
    while (pending.length > 0) {
      const componentId = pending.pop()!;
      const component = document.components.find((candidate) => candidate.id === componentId);
      if (component === undefined) continue;
      const scopeComponents = componentIdsByScope.get(component.scopeId) ?? new Set<string>();
      scopeComponents.add(componentId);
      componentIdsByScope.set(component.scopeId, scopeComponents);
      pending.push(...(children.get(componentId) ?? []));
    }

    const commands: ScreenDocumentCommand[] = [];
    const globalRemoved = componentIdsByScope.get(undefined);
    if (globalRemoved !== undefined) {
      const blueprint = pruneDesignerBlueprintEntities(document.blueprint, {
        componentIds: globalRemoved,
      });
      if (blueprint !== document.blueprint) commands.push({ type: 'replace-blueprint', blueprint });
    }
    if ([...componentIdsByScope.keys()].some((scopeId) => scopeId !== undefined)) {
      const canvasScopes = (document.canvasScopes ?? []).map((scope) => {
        const removed = componentIdsByScope.get(scope.id);
        if (removed === undefined) return scope;
        const blueprint = pruneDesignerBlueprintEntities(
          scope.blueprint ?? { nodes: [], edges: [] },
          {
            componentIds: removed,
          },
        );
        return blueprint === scope.blueprint ? scope : { ...scope, blueprint };
      });
      if (canvasScopes.some((scope, index) => scope !== document.canvasScopes?.[index])) {
        commands.push({ type: 'replace-canvas-scopes', canvasScopes });
      }
    }
    commands.push({ type: 'move-components', componentIds: [...componentIds], canvasId });
    const result = context.execute({ commands });
    if (!result.ok) {
      context.reportDiagnostics(result.diagnostics);
      return false;
    }
    const name =
      canvasId === null ? TEXT.mainCanvas : (findSubCanvas(document, canvasId)?.name ?? canvasId);
    context.notify(TEXT.moved(name));
    return true;
  }

  /**
   * 组件右键菜单的画布段：「移到…」子菜单列出除当前画布外的全部画布；编辑主画布且文档有页面时，
   * 再给「置于从画布下方」勾选项。只作用于选区里的根组件（子组件随根组件）。
   */
  contextMenuSection(selectedIds: readonly string[]): string {
    const document = this.#context?.getDocument();
    if (document === undefined) return '';
    const roots = rootSelection(document, selectedIds);
    if (roots.length === 0) return '';
    const subCanvases = document.subCanvases ?? [];
    const artboard = this.#context?.getArtboard() ?? null;
    const targets: {
      readonly id: string;
      readonly name: string;
      readonly icon: DesignerIconName;
    }[] = [
      ...(artboard === null ? [] : [{ id: '', name: TEXT.mainCanvas, icon: ICON.main }]),
      ...subCanvases
        .filter((canvas) => canvas.id !== artboard)
        .map((canvas) => ({ id: canvas.id, name: canvas.name, icon: ICON[canvas.display] })),
    ];
    const items = targets
      .map(
        (target) =>
          `<button type="button" class="designer-control designer-button designer-menu-item" role="menuitem" data-move-to-canvas="${escapeHtml(target.id)}"><span class="menu-item-icon" aria-hidden="true"><span class="menu-item-glyph">${designerIcon(target.icon)}</span></span><span class="menu-item-label">${escapeHtml(target.name)}</span></button>`,
      )
      .join('');
    const move =
      targets.length === 0
        ? ''
        : `<div class="designer-menu-submenu-wrap">
    <button type="button" class="designer-control designer-button designer-menu-item designer-menu-submenu-trigger" data-submenu-toggle aria-haspopup="menu" aria-expanded="false" role="menuitem"><span class="menu-item-icon" aria-hidden="true">${designerIcon('layers')}</span><span class="menu-item-label">${TEXT.moveTo}</span><span class="designer-menu-submenu-arrow" aria-hidden="true">${designerIcon('chevron-right')}</span></button>
    <div class="designer-menu designer-submenu" data-submenu hidden role="menu">${items}</div>
  </div>`;
    const hasPages = subCanvases.some((canvas) => canvas.display === 'page');
    const below =
      artboard === null && hasPages
        ? `<button type="button" class="designer-control designer-button designer-menu-item" role="menuitemcheckbox" aria-checked="${String(roots.every((component) => component.belowSubCanvas === true))}" data-below-sub-canvas><span class="menu-item-icon" aria-hidden="true"><span class="menu-item-glyph">${designerIcon('send-to-back')}</span><span class="menu-item-check">${designerIcon('check')}</span></span><span class="menu-item-label">${TEXT.belowSubCanvas}</span></button>`
        : '';
    if (move === '' && below === '') return '';
    const moveSection =
      move === '' && below === ''
        ? ''
        : `<div class="designer-menu-separator" data-menu-separator role="separator"></div>${move}${below}`;
    return `${moveSection}`;
  }
  /** 右键画布段的点击：移到别的画布，或切换「置于从画布下方」。 */
  onContextMenuClick(target: Element, selectedIds: readonly string[]): boolean {
    const move = target.closest<HTMLElement>('[data-move-to-canvas]');
    const below = target.closest<HTMLElement>('[data-below-sub-canvas]');
    if (move === null && below === null) return false;
    const context = this.#context;
    const document = context?.getDocument();
    if (context === undefined || document === undefined) return true;
    const roots = rootSelection(document, selectedIds);
    if (roots.length === 0) return true;
    if (move !== null) {
      const id = move.dataset.moveToCanvas ?? '';
      this.moveComponents(
        roots.map((component) => component.id),
        id === '' ? null : id,
      );
      return true;
    }
    const next = !roots.every((component) => component.belowSubCanvas === true);
    const result = context.execute({
      commands: [
        {
          type: 'update-components',
          componentIds: roots.map((component) => component.id),
          patch: { belowSubCanvas: next ? true : null },
        },
      ],
    });
    if (!result.ok) context.reportDiagnostics(result.diagnostics);
    return true;
  }
  #renderStrip(
    strip: HTMLElement,
    document: ScreenDocument | undefined,
    artboard: DesignerArtboardId,
  ): void {
    const subCanvases = document?.subCanvases ?? [];
    const visibleCanvases = subCanvases;

    const tab = (
      id: string,
      display: 'main' | 'page' | 'popup',
      name: string,
      selected: boolean,
    ): string => {
      const star =
        display === 'page' &&
        document !== undefined &&
        isDesignerStartPage(document, findSubCanvas(document, id) as ScreenPageCanvas)
          ? `<span class="designer-canvas-tab-start" aria-label="${escapeHtml(TEXT.startPage)}" data-tip="${escapeHtml(TEXT.startPage)}">${designerIcon('star')}</span>`
          : '';
      const icon = `<span class="designer-canvas-tab-icon" aria-hidden="true">${designerIcon(ICON[display])}</span>`;
      if (id !== '' && id === this.#renaming) {
        return `<span class="designer-canvas-tab designer-canvas-tab-renaming" aria-selected="${String(selected)}" data-canvas-display="${display}">${icon}<input type="text" class="designer-control designer-input designer-canvas-tab-rename" data-artboard-rename value="${escapeHtml(name)}" aria-label="${escapeHtml(TEXT.renameAria)}" spellcheck="false" autocomplete="off"></span>`;
      }
      return `<button type="button" class="designer-control designer-button designer-canvas-tab" data-variant="ghost" role="tab" aria-selected="${String(selected)}" data-artboard-select="${escapeHtml(id)}" data-canvas-display="${display}">${icon}<span class="designer-canvas-tab-name">${escapeHtml(name)}</span>${star}</button>`;
    };
    const path = document === undefined ? [] : readDesignerArtboardPath(document, artboard);
    const pathLabel = path.map((item) => item.name).join(' / ');
    const breadcrumb = `<button type="button" class="designer-control designer-button designer-canvas-context" data-variant="ghost" data-artboard-navigator-toggle aria-haspopup="dialog" aria-expanded="${String(this.#open && this.#menuMode === 'navigator')}" aria-label="${escapeHtml(TEXT.breadcrumbAria)}：${escapeHtml(pathLabel)}" title="${escapeHtml(pathLabel)}"><span class="designer-canvas-context-icon" aria-hidden="true">${designerIcon('layers')}</span><span class="designer-canvas-context-path">${escapeHtml(pathLabel)}</span><span class="designer-canvas-context-chevron" aria-hidden="true">${designerIcon('chevron-down')}</span></button>`;
    const referenceAvailable = visibleCanvases.some((canvas) => canvas.display === 'page');
    const referenceLabel = this.#reference ? TEXT.referenceOnAria : TEXT.referenceOffAria;
    const markup = `${breadcrumb}
      <span class="designer-canvas-tabs-divider" aria-hidden="true"></span>
      <div class="designer-canvas-tabs-list" role="tablist" aria-label="${escapeHtml(TEXT.tabsAria)}">
        ${tab('', 'main', TEXT.mainCanvas, artboard === null)}
        ${visibleCanvases.map((canvas) => tab(canvas.id, canvas.display, canvas.name, canvas.id === artboard)).join('')}
      </div>
      <button type="button" class="designer-control designer-button designer-icon-button designer-canvas-tabs-add" data-variant="ghost" data-artboard-create aria-haspopup="menu" aria-expanded="${String(this.#open && this.#menuMode === 'create')}" aria-label="${escapeHtml(TEXT.createAria)}" data-tip="${escapeHtml(TEXT.createAria)}">${designerIcon('plus')}</button>
      ${
        referenceAvailable
          ? `<span class="designer-canvas-tabs-divider" aria-hidden="true"></span><button type="button" class="designer-control designer-button designer-canvas-tabs-reference" data-variant="ghost" data-artboard-reference aria-pressed="${String(this.#reference)}" aria-label="${escapeHtml(referenceLabel)}" data-tip="${escapeHtml(referenceLabel)}"><span aria-hidden="true">${designerIcon('layers')}</span><span>${TEXT.reference}</span></button>`
          : ''
      }`;
    if (strip.dataset.markup !== markup) {
      const scrollLeft = strip.querySelector<HTMLElement>('.designer-canvas-tabs-list')?.scrollLeft;
      strip.dataset.markup = markup;
      strip.innerHTML = markup;
      adoptDesignerFormControls(strip);
      const list = this.#tabList();
      if (list !== null && scrollLeft !== undefined) list.scrollLeft = scrollLeft;
      this.#revealTab(artboard);
    }
    this.#syncTabOverflow();
  }
  #popupChange(
    popup: ScreenPopupCanvas,
    property: string | undefined,
    target: Element,
  ): ScreenSubCanvas | undefined {
    if (property === 'maskColor') {
      const value = readDesignerColorPaletteValue(target);
      return value !== undefined && value.length > 0 ? { ...popup, maskColor: value } : undefined;
    }
    if (!(target instanceof HTMLInputElement)) return undefined;
    if (property === 'borderRadius') {
      const value = Math.round(Number(target.value));
      return Number.isFinite(value) && value >= 0 && value <= 200
        ? { ...popup, borderRadius: value }
        : undefined;
    }
    if (property === 'closeOnMaskClick') return { ...popup, closeOnMaskClick: target.checked };
    if (property === 'closeOnEscape') return { ...popup, closeOnEscape: target.checked };
    if (property === 'offsetX' || property === 'offsetY') {
      const value = Math.round(Number(target.value));
      if (Number.isFinite(value) && Math.abs(value) <= MAX_POPUP_OFFSET) {
        const placement = popup.placement ?? { anchor: 'center' as const, offsetX: 0, offsetY: 0 };
        return withPlacement(popup, { ...placement, [property]: value });
      }
      target.value = String(popup.placement?.[property] ?? 0);
    }
    return undefined;
  }

  /**
   * 切换显示方式（锚点与显示方式无关，蓝图连线不变）。页面 → 弹框按默认面板尺寸，
   * 并提示超出面板的组件数；弹框 → 页面去掉弹框专属字段与面板背景（透出主画布背景）。
   */
  #changeDisplay(display: 'page' | 'popup', id?: string): void {
    const context = this.#context;
    const document = context?.getDocument();
    const current = this.#current(id);
    if (context === undefined || document === undefined || current === undefined) return;
    if (current.display === display) return;
    const retained = {
      ...(current.scopeId === undefined ? {} : { scopeId: current.scopeId }),
      ...(current.blueprint === undefined ? {} : { blueprint: current.blueprint }),
    };
    const next: ScreenSubCanvas =
      display === 'page'
        ? { id: current.id, name: current.name, display: 'page', ...retained }
        : { ...defaultPopup(current.id, current.name, document), ...retained };
    const commands: ScreenDocumentCommand[] = [
      {
        type: 'replace-sub-canvases',
        subCanvases: (document.subCanvases ?? []).map((canvas) =>
          canvas.id === next.id ? next : canvas,
        ),
      },
    ];
    if (current.display === 'page' && display === 'popup') {
      if (current.scopeId === undefined && document.startCanvasId === current.id) {
        const fallback = (document.subCanvases ?? []).find(
          (canvas) =>
            canvas.id !== current.id && canvas.scopeId === undefined && canvas.display === 'page',
        );
        commands[0] = {
          type: 'replace-sub-canvases',
          subCanvases: (document.subCanvases ?? []).map((canvas) =>
            canvas.id === next.id ? next : canvas,
          ),
          startCanvasId: fallback?.id ?? null,
        };
      } else if (current.scopeId !== undefined) {
        const scope = document.canvasScopes?.find((candidate) => candidate.id === current.scopeId);
        if (scope?.startCanvasId === current.id) {
          const fallback = (document.subCanvases ?? []).find(
            (canvas) =>
              canvas.id !== current.id &&
              canvas.scopeId === current.scopeId &&
              canvas.display === 'page',
          );
          const nextScopes = (document.canvasScopes ?? []).map((candidate) => {
            if (candidate.id !== current.scopeId) return candidate;
            const { startCanvasId: _startCanvasId, ...rest } = candidate;
            return fallback === undefined ? rest : { ...rest, startCanvasId: fallback.id };
          });
          commands.unshift({ type: 'replace-canvas-scopes', canvasScopes: nextScopes });
        }
      }
    }
    const result = context.execute({ commands });
    if (!result.ok) {
      context.reportDiagnostics(result.diagnostics);
      return;
    }
    let overflow = 0;
    if (next.display === 'popup') {
      for (const component of document.components) {
        if (component.parentId !== null || component.canvasId !== current.id) continue;
        if (
          component.position.x + component.size.width > next.width ||
          component.position.y + component.size.height > next.height
        ) {
          overflow++;
        }
      }
    }
    context.notify(
      TEXT.displayChanged(display === 'page' ? TEXT.displayPage : TEXT.displayPopup, overflow),
    );
  }

  #setStartPage(id?: string): void {
    const context = this.#context;
    const document = context?.getDocument();
    const current = this.#current(id);
    if (context === undefined || document === undefined || current?.display !== 'page') return;
    const commands: ScreenDocumentCommand[] =
      current.scopeId === undefined
        ? [
            {
              type: 'replace-sub-canvases',
              subCanvases: document.subCanvases ?? [],
              startCanvasId: current.id,
            },
          ]
        : [
            {
              type: 'replace-canvas-scopes',
              canvasScopes: (document.canvasScopes ?? []).map((scope) =>
                scope.id === current.scopeId ? { ...scope, startCanvasId: current.id } : scope,
              ),
            },
          ];
    const result = context.execute({ commands });
    if (!result.ok) {
      context.reportDiagnostics(result.diagnostics);
      return;
    }
    context.notify(TEXT.startPageSet(current.name));
  }

  #switch(artboard: DesignerArtboardId): void {
    const context = this.#context;
    if (context === undefined) return;
    if (artboard === context.getArtboard()) return;
    const result = context.setArtboard(artboard);
    if (!result.ok) {
      context.reportDiagnostics(result.diagnostics);
      return;
    }
    context.fit();
    this.#tabButton(artboard ?? '')?.focus();
  }

  #current(id?: string): ScreenSubCanvas | undefined {
    return findSubCanvas(this.#context?.getDocument(), id ?? this.#context?.getArtboard() ?? null);
  }

  #runTabAction(action: string, id: string): void {
    if (action === 'create-page') this.createSubCanvas('page');
    else if (action === 'create-popup') this.createSubCanvas('popup');
    else if (id === '') return;
    else if (action === 'rename') this.#startRename(id);
    else if (action === 'set-start') this.#setStartPage(id);
    else if (action === 'to-page') this.#changeDisplay('page', id);
    else if (action === 'to-popup') this.#changeDisplay('popup', id);
    else if (action === 'duplicate') this.duplicateCurrentSubCanvas(id);
    else if (action === 'move-left') this.#reorder(id, -1);
    else if (action === 'move-right') this.#reorder(id, 1);
    else if (action === 'delete') this.deleteCurrentSubCanvas(id);
  }

  /** 左移 / 右移标签：调整从画布顺序（也是「上一页 / 下一页」的顺序）。 */
  #reorder(id: string, delta: -1 | 1): void {
    const context = this.#context;
    const subCanvases = [...(context?.getDocument()?.subCanvases ?? [])];
    const index = subCanvases.findIndex((canvas) => canvas.id === id);
    const current = subCanvases[index];
    if (context === undefined || index === -1 || current === undefined) return;
    const next = index + delta;
    if (next < 0 || next >= subCanvases.length) return;
    [subCanvases[index], subCanvases[next]] = [subCanvases[next]!, subCanvases[index]!];
    const result = context.execute({
      commands: [{ type: 'replace-sub-canvases', subCanvases }],
    });
    if (!result.ok) context.reportDiagnostics(result.diagnostics);
    else this.#tabButton(id)?.focus();
  }

  #startRename(id: string): void {
    if (findSubCanvas(this.#context?.getDocument(), id) === undefined) return;
    this.closeMenu(false);
    this.#renaming = id;
    this.render();
    const input = this.#strip?.querySelector<HTMLInputElement>('[data-artboard-rename]');
    input?.focus();
    input?.select();
  }

  #cancelRename(): void {
    const id = this.#renaming;
    if (id === undefined) return;
    this.#renaming = undefined;
    this.render();
    this.#tabButton(id)?.focus();
  }

  #commitRename(value: string): void {
    const id = this.#renaming;
    if (id === undefined) return;
    // 先退出改名态：提交引起的重渲染不能再画出输入框。
    this.#renaming = undefined;
    const current = findSubCanvas(this.#context?.getDocument(), id);
    const name = value.trim();
    if (current === undefined || name.length === 0 || name === current.name) {
      this.render();
      return;
    }
    if (this.#replace({ ...current, name })) this.#context?.notify(TEXT.renamed(name));
    else this.render();
  }

  #tabButton(id: string): HTMLElement | null | undefined {
    return this.#strip?.querySelector<HTMLElement>(`[data-artboard-select="${CSS.escape(id)}"]`);
  }

  #tabList(): HTMLElement | null {
    return this.#strip?.querySelector<HTMLElement>('.designer-canvas-tabs-list') ?? null;
  }

  /**
   * 滚轮横滚标签条：竖滚轮（含触控板双指）直接当横向滚动用，撞到两端就不再吞事件，
   * 让画布缩放 / 页面滚动照常接手。
   */
  #onStripWheel = (event: WheelEvent): void => {
    if (event.defaultPrevented) return;
    const list = this.#tabList();
    if (list === null) return;
    const max = list.scrollWidth - list.clientWidth;
    if (max <= 0) return;
    const raw = event.deltaX === 0 ? event.deltaY : event.deltaX;
    if (raw === 0) return;
    // deltaMode：0 像素、1 行、2 页。行按 16px 估算，页按可视宽度。
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? list.clientWidth : 1;
    const next = Math.min(Math.max(list.scrollLeft + raw * unit, 0), max);
    if (next === list.scrollLeft) return;
    list.scrollLeft = next;
    event.preventDefault();
    this.#syncTabOverflow();
  };

  #onStripScroll = (): void => {
    this.#syncTabOverflow();
  };

  /** 只在溢出方向真正变化时才写 DOM 属性，滚动过程中不产生无意义的样式失效。 */
  #syncTabOverflow(): void {
    const list = this.#tabList();
    if (list === null) return;
    const state = canvasTabsOverflow(list.scrollLeft, list.clientWidth, list.scrollWidth);
    if (state === '') {
      if (list.dataset.overflow !== undefined) delete list.dataset.overflow;
      return;
    }
    if (list.dataset.overflow !== state) list.dataset.overflow = state;
  }

  /**
   * 把当前画布的标签滚进可视区。已可见时不调整，避免每次重渲染都把用户的横向滚动位置拽回去。
   */
  #revealTab(artboard: DesignerArtboardId): void {
    const list = this.#tabList();
    const tab = this.#tabButton(artboard ?? '');
    if (list === null || tab === null || tab === undefined) return;
    const listRect = list.getBoundingClientRect();
    const tabRect = tab.getBoundingClientRect();
    if (tabRect.width === 0) return;
    if (tabRect.left < listRect.left) list.scrollLeft -= listRect.left - tabRect.left;
    else if (tabRect.right > listRect.right) list.scrollLeft += tabRect.right - listRect.right;
  }

  #currentPopup(): ScreenPopupCanvas | undefined {
    const current = this.#current();
    return current?.display === 'popup' ? current : undefined;
  }

  #replace(next: ScreenSubCanvas): boolean {
    const context = this.#context;
    const document = context?.getDocument();
    if (context === undefined || document === undefined) return false;
    const result = context.execute({
      commands: [
        {
          type: 'replace-sub-canvases',
          subCanvases: (document.subCanvases ?? []).map((canvas) =>
            canvas.id === next.id ? next : canvas,
          ),
        },
      ],
    });
    if (!result.ok) {
      context.reportDiagnostics(result.diagnostics);
      return false;
    }
    return true;
  }

  /** 右键菜单贴指针向上展开（标签条在画布底部），左右收进工作区。 */
  #positionAt(menu: HTMLElement, x: number, y: number): void {
    const host = this.#host;
    if (host === undefined) return;
    const hostRect = host.getBoundingClientRect();
    const maxLeft = Math.max(8, hostRect.width - menu.offsetWidth - 8);
    menu.style.left = `${Math.min(Math.max(8, x - hostRect.left), maxLeft)}px`;
    menu.style.top = 'auto';
    menu.style.bottom = `${Math.max(8, hostRect.bottom - y + 4)}px`;
  }

  /** 菜单挂在工作区上：标签条在画布底部，所以贴「+」按钮向上展开。 */
  #position(menu: HTMLElement, triggerSelector = '[data-artboard-create]'): void {
    const trigger = this.#strip?.querySelector<HTMLElement>(triggerSelector);
    const host = this.#host;
    if (trigger == null || host === undefined) return;
    const triggerRect = trigger.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    menu.style.left = `${Math.max(8, triggerRect.left - hostRect.left)}px`;
    menu.style.top = 'auto';
    menu.style.bottom = `${hostRect.bottom - triggerRect.top + 4}px`;
  }
}

function artboardNavigatorMarkup(document: ScreenDocument, active: DesignerArtboardId): string {
  const mainSelected = active === null;
  const main = `<button type="button" class="designer-control designer-button designer-menu-item designer-artboard-tree-canvas" data-artboard-navigate=""${mainSelected ? ' aria-current="page"' : ''}><span class="menu-item-icon" aria-hidden="true">${designerIcon(ICON.main)}</span><span class="menu-item-label">${TEXT.mainCanvas}</span><span class="designer-artboard-tree-kind">${TEXT.displayMain}</span></button>`;
  const targets = (document.subCanvases ?? [])
    .map((canvas) => {
      const selected = canvas.id === active;
      return `<button type="button" class="designer-control designer-button designer-menu-item designer-artboard-tree-canvas" data-artboard-navigate="${escapeHtml(canvas.id)}"${selected ? ' aria-current="page"' : ''}><span class="menu-item-icon" aria-hidden="true">${designerIcon(ICON[canvas.display])}</span><span class="menu-item-label">${escapeHtml(canvas.name)}</span><span class="designer-artboard-tree-kind">${canvas.display === 'page' ? TEXT.displayPage : TEXT.displayPopup}</span></button>`;
    })
    .join('');
  return `<section class="designer-artboard-navigator" aria-label="${TEXT.navigatorTreeAria}"><h2 class="designer-artboard-navigator-title">${TEXT.navigatorTitle}</h2><div class="designer-artboard-tree designer-artboard-target-list">${main}${targets}</div></section>`;
}

function menuItem(
  action: string,
  label: string,
  icon: DesignerIconName,
  options: { readonly disabled?: boolean; readonly kbd?: string; readonly danger?: boolean } = {},
): string {
  return `<button type="button" class="designer-control designer-button designer-menu-item" role="menuitem" data-artboard-tab-action="${action}"${options.danger === true ? ' data-menu-tone="danger"' : ''}${options.disabled === true ? ' disabled' : ''}><span class="menu-item-icon" aria-hidden="true">${designerIcon(icon)}</span><span class="menu-item-label">${escapeHtml(label)}</span>${options.kbd === undefined ? '' : `<kbd>${options.kbd}</kbd>`}</button>`;
}

const MENU_SEPARATOR =
  '<div class="designer-menu-separator" data-menu-separator role="separator"></div>';

function menuHeading(icon: DesignerIconName, label: string): string {
  return `<div class="designer-context-menu-heading"><span class="designer-context-menu-heading-icon" aria-hidden="true">${designerIcon(icon)}</span><span class="designer-context-menu-heading-label">${escapeHtml(label)}</span></div>`;
}

/** 「+」与主画布 / 空白处右键共用：新建页面、新建弹框。 */
function createMenuMarkup(): string {
  return `${menuHeading('layers', TEXT.createMenu)}
      <button type="button" class="designer-control designer-button designer-menu-item" role="menuitem" data-artboard-create-kind="page"><span class="menu-item-icon" aria-hidden="true">${designerIcon(ICON.page)}</span><span class="menu-item-label">${TEXT.createPage}</span></button>
      <button type="button" class="designer-control designer-button designer-menu-item" role="menuitem" data-artboard-create-kind="popup"><span class="menu-item-icon" aria-hidden="true">${designerIcon(ICON.popup)}</span><span class="menu-item-label">${TEXT.createPopup}</span></button>`;
}

function subCanvasMenuMarkup(document: ScreenDocument, subCanvas: ScreenSubCanvas): string {
  const subCanvases = document.subCanvases ?? [];
  const index = subCanvases.findIndex((canvas) => canvas.id === subCanvas.id);
  const isStart = isDesignerStartPage(document, subCanvas);
  return [
    menuHeading(ICON[subCanvas.display], subCanvas.name),
    menuItem('rename', TEXT.rename, 'pencil', { kbd: 'F2' }),
    subCanvas.display === 'page'
      ? menuItem('set-start', TEXT.setStartPage, 'star', { disabled: isStart })
      : '',
    subCanvas.display === 'page'
      ? menuItem('to-popup', TEXT.changeToPopup, ICON.popup)
      : menuItem('to-page', TEXT.changeToPage, ICON.page),
    menuItem('duplicate', TEXT.duplicate, 'duplicate'),
    MENU_SEPARATOR,
    menuItem('move-left', TEXT.moveLeft, 'chevron-left', { disabled: index <= 0 }),
    menuItem('move-right', TEXT.moveRight, 'chevron-right', {
      disabled: index === -1 || index >= subCanvases.length - 1,
    }),
    MENU_SEPARATOR,
    menuItem('delete', TEXT.deleteSubCanvas, 'trash', { danger: true }),
  ].join('');
}

function isDesignerStartPage(document: ScreenDocument, canvas: ScreenSubCanvas): boolean {
  if (canvas.display !== 'page') return false;
  return canvas.scopeId === undefined
    ? resolveScreenStartPageId(document) === canvas.id
    : document.canvasScopes?.find((scope) => scope.id === canvas.scopeId)?.startCanvasId ===
        canvas.id;
}

function uniqueId(base: string, used: ReadonlySet<string>): string {
  const candidate = base.slice(0, 124);
  if (!used.has(candidate)) return candidate;
  for (let index = 2; ; index++) {
    const suffix = `-${index}`;
    const next = `${candidate.slice(0, 128 - suffix.length)}${suffix}`;
    if (!used.has(next)) return next;
  }
}

function defaultPopup(id: string, name: string, document: ScreenDocument): ScreenPopupCanvas {
  return {
    id,
    name,
    display: 'popup',
    width: Math.min(DEFAULT_POPUP.width, document.canvas.width),
    height: Math.min(DEFAULT_POPUP.height, document.canvas.height),
    backgroundColor: DEFAULT_POPUP.backgroundColor,
    borderRadius: DEFAULT_POPUP.borderRadius,
    maskColor: DEFAULT_POPUP.maskColor,
    closeOnMaskClick: DEFAULT_POPUP.closeOnMaskClick,
    closeOnEscape: DEFAULT_POPUP.closeOnEscape,
  };
}

function withoutPageBackground(page: ScreenPageCanvas): ScreenPageCanvas {
  const { backgroundColor: _color, background: _background, ...rest } = page;
  return rest;
}

/** 居中且无偏移即缺省位置：不写 `placement`，文档保持最简。 */
function withPlacement(
  popup: ScreenPopupCanvas,
  placement: ScreenPopupPlacement,
): ScreenPopupCanvas {
  const { placement: _placement, ...rest } = popup;
  return placement.anchor === 'center' && placement.offsetX === 0 && placement.offsetY === 0
    ? rest
    : { ...rest, placement };
}

function findSubCanvas(
  document: ScreenDocument | undefined,
  artboard: DesignerArtboardId,
): ScreenSubCanvas | undefined {
  return artboard === null
    ? undefined
    : document?.subCanvases?.find((canvas) => canvas.id === artboard);
}

/** 选区里的根组件（子组件不能单独换画布）。 */
function rootSelection(
  document: ScreenDocument,
  selectedIds: readonly string[],
): readonly ScreenComponentNode[] {
  const selected = new Set(selectedIds);
  return document.components.filter(
    (component) => selected.has(component.id) && component.parentId === null,
  );
}
