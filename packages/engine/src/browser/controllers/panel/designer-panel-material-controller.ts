import type { ScreenComponentNode, ScreenDocument, ScreenPosition } from '@base-screen/contracts';
import {
  type BaseScreenMaterialManifest,
  resolveBaseScreenMaterialDefaultStyle,
} from '@base-screen/plugin-core';
import { roundScreenGeometry } from '../../../common/operations/element/designer-geometry.js';
import {
  nextMaterialComponentId,
  nextMaterialComponentZIndex,
} from '../../../common/operations/material-component/material-component.js';
import type { BaseScreenResolvedFragmentLibraryItem } from '../../../common/operations/material-library/material-library-fragments.js';
import {
  type BaseScreenMaterialLibraryGrouping,
  hasMaterialLibraryGroup,
  materialLibraryGroupFragmentIds,
  materialLibraryGroupMaterialTypes,
} from '../../../common/operations/material-library/material-library-grouping.js';
import {
  type BaseScreenResolvedMaterialLibraryItem,
  createInitialDataSourceForMaterialLibraryItem,
} from '../../../common/operations/material-library/material-library-items.js';
import { DESIGNER_UI_TEXT } from '../../../common/ui-text/designer-ui-text.js';
import { DESIGNER_COLLECTION_PAGE_SIZE } from '../../dom/designer-collection-dom.js';
import {
  type MaterialLibraryCard,
  materialLibraryCardKey,
  readMaterialLibrarySnapshot,
  renderMaterialLibraryPage,
} from '../../dom/material-library/designer-material-library-dom.js';
import { DesignerMaterialGroupNavigationController } from './designer-material-group-navigation-controller.js';
import type { DesignerPanelControllerCallbacks } from './designer-panel-controller-callbacks.js';

export const MATERIAL_DRAG_TYPE = 'application/x-base-screen-material';
export const MATERIAL_LIBRARY_ITEM_DRAG_TYPE = 'application/x-base-screen-material-library-item';
// 组合分片拖放：只携带分片 id，落点时由 Engine 重新查已解析的分片并整片插入。
export const MATERIAL_LIBRARY_FRAGMENT_DRAG_TYPE = 'application/x-base-screen-material-fragment';
// 搜索输入渲染防抖窗口：快速连续输入合并为一次渲染，避免每键一次布局失效。
export const MATERIAL_SEARCH_DEBOUNCE_MS = 120;
// 单击添加的层叠步长与循环步数：始终锚定在可见区域中心，不随文档组件数无限外移。
const MATERIAL_INSERTION_CASCADE_STEP = 16;
const MATERIAL_INSERTION_CASCADE_STEPS = 8;

/** Owns material-library browsing, filtering, keyboard navigation, and add/drag intents. */
export class DesignerPanelMaterialController {
  #filter: 'all' | 'favorite' | 'recent' = 'all';
  #search = '';
  #pageIndex = 0;
  #category: string | undefined;
  #groupId: string | undefined;
  #searchTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #favorites = new Set<string>();
  readonly #recents: string[] = [];
  readonly #navigation = new DesignerMaterialGroupNavigationController((groupId, layout) =>
    this.selectGroup(groupId, layout),
  );

  constructor(private readonly callbacks: DesignerPanelControllerCallbacks) {}

  dispose(): void {
    this.#navigation.dispose();
    if (this.#searchTimer !== undefined) {
      clearTimeout(this.#searchTimer);
      this.#searchTimer = undefined;
    }
  }

  dismissTransientSurfaces(): void {
    this.#navigation.dismissTransient();
  }

  refresh(layout: HTMLElement | null): void {
    const grouping = this.grouping;
    if (
      this.#groupId !== undefined &&
      (grouping === undefined || !hasMaterialLibraryGroup(grouping, this.#groupId))
    ) {
      this.#groupId = undefined;
    }
    if (layout === null) {
      this.#navigation.dispose();
      return;
    }
    this.#navigation.refresh(layout, grouping, this.#groupId);
    this.render(layout);
  }

  onClick(target: Element): boolean {
    if (this.#navigation.onClick(target)) return true;
    const pageControl = target.closest<HTMLButtonElement>(
      '[data-collection-page-owner="materials"] [data-collection-page]',
    );
    if (pageControl?.dataset.collectionPage !== undefined) {
      const layout = pageControl.closest<HTMLElement>('.designer');
      this.#pageIndex += pageControl.dataset.collectionPage === 'next' ? 1 : -1;
      this.render(layout);
      layout
        ?.querySelector<HTMLElement>(
          '[data-collection-page-owner="materials"] .designer-collection-page-status',
        )
        ?.focus();
      return true;
    }
    const reset = target.closest<HTMLElement>('[data-material-library-reset]');
    if (reset?.dataset.materialLibraryReset !== undefined) {
      this.#filter = 'all';
      this.#pageIndex = 0;
      this.#category = undefined;
      this.#groupId = undefined;
      const layout = reset.closest<HTMLElement>('.designer');
      if (layout !== null) this.#navigation.refresh(layout, this.grouping, undefined);
      this.clearSearch(layout);
      const grid = layout?.querySelector<HTMLElement>('[data-material-grid]');
      if (grid != null) grid.scrollTop = 0;
      return true;
    }
    const clearSearch = target.closest<HTMLButtonElement>('[data-material-search-clear]');
    if (clearSearch !== null) {
      this.clearSearch(clearSearch.closest<HTMLElement>('.designer'));
      return true;
    }
    const favorite = target.closest<HTMLButtonElement>('[data-material-favorite]');
    if (favorite?.dataset.materialFavorite !== undefined) {
      const key = favorite.dataset.materialFavorite;
      const layout = favorite.closest<HTMLElement>('.designer');
      this.toggleFavorite(key);
      this.render(layout);
      this.focusMaterialCard(layout, key, true);
      return true;
    }
    const filter =
      target.closest<HTMLButtonElement>('[data-material-filter]')?.dataset.materialFilter;
    if (filter === 'all' || filter === 'favorite' || filter === 'recent') {
      this.#filter = filter;
      this.#pageIndex = 0;
      this.render(target.closest<HTMLElement>('.designer'));
      return true;
    }
    const category = target.closest<HTMLButtonElement>('[data-material-category-filter]')?.dataset
      .materialCategoryFilter;
    if (category !== undefined) {
      this.#category = this.#category === category ? undefined : category;
      this.#pageIndex = 0;
      this.render(target.closest<HTMLElement>('.designer'));
      return true;
    }
    const libraryAction = target.closest<HTMLButtonElement>('[data-material-library-action]')
      ?.dataset.materialLibraryAction;
    if (libraryAction === 'retry' || libraryAction === 'reload' || libraryAction === 'details') {
      this.callbacks.requestMaterialLibraryAction?.(libraryAction);
      return true;
    }
    const fragmentCard = target.closest<HTMLElement>('[data-material-fragment]');
    const fragmentId = fragmentCard?.dataset.materialFragment;
    if (fragmentCard != null && fragmentId !== undefined) {
      this.addFragment(fragmentId);
      const layout = fragmentCard.closest<HTMLElement>('.designer');
      this.render(layout);
      this.focusMaterialCard(layout, this.libraryFragment(fragmentId)?.key ?? fragmentId);
      return true;
    }
    const materialCard = target.closest<HTMLElement>('[data-material-type]');
    if (materialCard?.dataset.materialType === undefined) return false;
    const itemId = materialCard.dataset.materialItemId ?? materialCard.dataset.materialType;
    this.add(itemId);
    this.recordRecent(itemId);
    const layout = materialCard.closest<HTMLElement>('.designer');
    this.render(layout);
    this.focusMaterialCard(layout, itemId);
    return true;
  }

  onDragStart(event: DragEvent): boolean {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return false;
    const fragmentId = target.closest<HTMLElement>('[data-material-fragment]')?.dataset
      .materialFragment;
    if (fragmentId !== undefined) {
      const fragment = this.libraryFragment(fragmentId);
      if (fragment === undefined || !this.isFragmentAvailable(fragment)) return false;
      if (event.dataTransfer !== null && event.dataTransfer !== undefined) {
        event.dataTransfer.setData(MATERIAL_LIBRARY_FRAGMENT_DRAG_TYPE, fragmentId);
        event.dataTransfer.effectAllowed = 'copy';
      }
      return true;
    }
    const material = target.closest<HTMLElement>('[data-material-type]');
    const materialType = material?.dataset.materialType;
    const itemId = material?.dataset.materialItemId;
    if (
      materialType === undefined ||
      this.callbacks.isMaterialAvailable?.(materialType) === false
    ) {
      return false;
    }
    if (event.dataTransfer !== null && event.dataTransfer !== undefined) {
      event.dataTransfer.setData(MATERIAL_DRAG_TYPE, materialType);
      if (itemId !== undefined) event.dataTransfer.setData(MATERIAL_LIBRARY_ITEM_DRAG_TYPE, itemId);
      event.dataTransfer.effectAllowed = 'copy';
    }
    return true;
  }

  onInput(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLInputElement) || target.dataset.materialSearch === undefined) {
      return false;
    }
    if (this.#searchTimer !== undefined) clearTimeout(this.#searchTimer);
    const layout = target.closest<HTMLElement>('.designer');
    this.#searchTimer = setTimeout(() => {
      this.#searchTimer = undefined;
      this.#search = target.value.trim().toLocaleLowerCase();
      this.render(layout);
    }, MATERIAL_SEARCH_DEBOUNCE_MS);
    return true;
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.#navigation.onKeyDown(event)) return true;
    const search = event.target;
    if (
      event.key === 'Escape' &&
      !event.isComposing &&
      search instanceof HTMLInputElement &&
      search.dataset.materialSearch !== undefined &&
      (this.#search !== '' || search.value !== '')
    ) {
      event.preventDefault();
      this.clearSearch(search.closest<HTMLElement>('.designer'));
      return true;
    }
    // 物料卡与分片卡分开查找（不依赖逗号选择器列表）；分片卡及其祖先都不带 data-material-type。
    const materialCard =
      event.target instanceof HTMLElement
        ? (event.target.closest<HTMLButtonElement>('[data-material-type]') ??
          event.target.closest<HTMLButtonElement>('[data-material-fragment]'))
        : undefined;
    if (materialCard === null || materialCard === undefined) return false;
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      const fragmentId = materialCard.dataset.materialFragment;
      const type = materialCard.dataset.materialType;
      if (fragmentId !== undefined) {
        this.addFragment(fragmentId);
        const layout = materialCard.closest<HTMLElement>('.designer');
        this.render(layout);
        this.focusMaterialCard(layout, this.libraryFragment(fragmentId)?.key ?? fragmentId);
      } else if (type !== undefined) {
        const itemId = materialCard.dataset.materialItemId ?? type;
        this.add(itemId);
        this.recordRecent(itemId);
        const layout = materialCard.closest<HTMLElement>('.designer');
        this.render(layout);
        this.focusMaterialCard(layout, itemId);
      }
      return true;
    }
    return this.navigateGrid(materialCard, event);
  }

  private add(itemId: string): void {
    const document = this.callbacks.getDocument();
    const item = this.libraryItem(itemId);
    const entry =
      item === undefined ? undefined : this.callbacks.getCatalog()?.get(item.materialType);
    if (
      document === undefined ||
      item === undefined ||
      entry === undefined ||
      this.callbacks.isMaterialAvailable?.(item.materialType) === false
    ) {
      return;
    }
    const manifest = item.manifest;
    const component: ScreenComponentNode = {
      id: nextMaterialComponentId(document, manifest.type),
      type: manifest.type,
      name: manifest.name,
      parentId: null,
      position: this.insertionPosition(document, manifest),
      size: manifest.defaultSize,
      rotation: 0,
      zIndex: nextMaterialComponentZIndex(document),
      status: { locked: false, hidden: false },
      props: manifest.defaultProps,
      style: resolveBaseScreenMaterialDefaultStyle(manifest, document.theme),
      dataSource: createInitialDataSourceForMaterialLibraryItem(item),
    };
    const result = this.callbacks.executeCommand({ type: 'add-component', component });
    result.ok ? this.select([component.id]) : this.callbacks.emitDiagnostics(result.diagnostics);
  }

  /**
   * 单击物料卡的落点：放进「当前可见视口 ∩ 画布」，组件比可见区域大时至少露出左上角。
   *
   * 旧实现按文档组件数无限级联（64 + n * 16），组件多时新节点会落到画布外，
   * 用户看到的是「点了没反应」。可见区域缺失时退回整张画布，保持原有无视口场景可用。
   */
  private insertionPosition(
    document: ScreenDocument,
    manifest: BaseScreenMaterialManifest,
  ): ScreenPosition {
    const { defaultSize } = manifest;
    const visible = this.callbacks.getVisibleCanvasBounds?.();
    const left = Math.max(0, visible?.left ?? 0);
    const top = Math.max(0, visible?.top ?? 0);
    const right = Math.min(document.canvas.width, visible?.right ?? document.canvas.width);
    const bottom = Math.min(document.canvas.height, visible?.bottom ?? document.canvas.height);
    // 视口完全在画布外时没有既在画布内又可见的位置，退回整张画布。
    const region =
      right > left && bottom > top
        ? { left, top, right, bottom }
        : { left: 0, top: 0, right: document.canvas.width, bottom: document.canvas.height };
    const cascade =
      (document.components.length % MATERIAL_INSERTION_CASCADE_STEPS) *
      MATERIAL_INSERTION_CASCADE_STEP;
    return {
      x: roundScreenGeometry(
        Math.max(
          region.left,
          Math.min(
            (region.left + region.right - defaultSize.width) / 2 + cascade,
            region.right - defaultSize.width,
          ),
        ),
      ),
      y: roundScreenGeometry(
        Math.max(
          region.top,
          Math.min(
            (region.top + region.bottom - defaultSize.height) / 2 + cascade,
            region.bottom - defaultSize.height,
          ),
        ),
      ),
    };
  }

  private addFragment(fragmentId: string): void {
    const fragment = this.libraryFragment(fragmentId);
    if (
      fragment === undefined ||
      this.callbacks.getDocument() === undefined ||
      !this.isFragmentAvailable(fragment)
    ) {
      return;
    }
    this.callbacks.insertMaterialLibraryFragment?.(fragmentId);
    this.recordRecent(fragment.key);
  }

  private isFragmentAvailable(fragment: BaseScreenResolvedFragmentLibraryItem): boolean {
    return fragment.materialTypes.every(
      (type) => this.callbacks.isMaterialAvailable?.(type) !== false,
    );
  }

  private selectGroup(groupId: string | undefined, layout: HTMLElement | null): void {
    const grouping = this.grouping;
    if (
      grouping === undefined ||
      (groupId !== undefined && !hasMaterialLibraryGroup(grouping, groupId))
    ) {
      return;
    }
    const changed = this.#groupId !== groupId;
    this.#groupId = groupId;
    if (changed) this.#pageIndex = 0;
    if (layout === null) return;
    this.#navigation.refresh(layout, grouping, this.#groupId);
    this.render(layout);
    const grid = layout.querySelector<HTMLElement>('[data-material-grid]');
    if (changed && grid !== null) grid.scrollTop = 0;
  }

  private clearSearch(layout: HTMLElement | null): void {
    if (this.#searchTimer !== undefined) {
      clearTimeout(this.#searchTimer);
      this.#searchTimer = undefined;
    }
    if (layout === null) return;
    const input = layout.querySelector<HTMLInputElement>('[data-material-search]');
    if (input !== null) input.value = '';
    this.#search = '';
    this.#pageIndex = 0;
    this.render(layout);
    input?.focus();
  }

  private navigateGrid(current: HTMLButtonElement, event: KeyboardEvent): boolean {
    const layout = current.closest<HTMLElement>('.designer');
    if (layout === null) return false;
    const cards = materialCardControls(layout).filter(
      (card) =>
        !card.disabled && card.closest<HTMLElement>('[data-material-card]')?.hidden !== true,
    );
    const index = cards.indexOf(current);
    const delta =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : undefined;
    let next: HTMLButtonElement | undefined;
    if (delta !== undefined) next = cards[index + delta];
    else if (event.key === 'Home') next = cards[0];
    else if (event.key === 'End') next = cards.at(-1);
    if (next === undefined) return false;
    event.preventDefault();
    next.focus();
    return true;
  }

  private toggleFavorite(id: string): void {
    if (this.#favorites.has(id)) this.#favorites.delete(id);
    else this.#favorites.add(id);
  }

  private recordRecent(id: string): void {
    const index = this.#recents.indexOf(id);
    if (index >= 0) this.#recents.splice(index, 1);
    this.#recents.unshift(id);
    this.#recents.splice(12);
  }

  private render(layout: HTMLElement | null): void {
    if (layout === null) return;
    const snapshot = readMaterialLibrarySnapshot(layout);
    if (snapshot !== undefined && snapshot.cards.length > DESIGNER_COLLECTION_PAGE_SIZE) {
      this.renderPagedMaterialLibrary(layout, snapshot.cards);
      return;
    }
    const grouping = this.grouping;
    const groupedTypes =
      grouping === undefined || this.#groupId === undefined
        ? undefined
        : new Set(materialLibraryGroupMaterialTypes(grouping, this.#groupId));
    const groupedFragmentIds =
      grouping === undefined || this.#groupId === undefined
        ? undefined
        : new Set(materialLibraryGroupFragmentIds(grouping, this.#groupId));
    for (const card of layout.querySelectorAll<HTMLElement>('[data-material-card]')) {
      const itemId = card.dataset.materialCard;
      const fragmentId = card.dataset.materialFragmentCard;
      let category: string;
      let searchable: string;
      let inGroup: boolean;
      if (fragmentId !== undefined) {
        const fragment = this.libraryFragment(fragmentId)?.fragment;
        category = fragment?.category ?? card.dataset.materialCategory ?? '';
        searchable =
          `${fragment?.name ?? ''} ${fragmentId} ${category} ${fragment?.keywords.join(' ') ?? ''}`.toLocaleLowerCase();
        inGroup = groupedFragmentIds === undefined || groupedFragmentIds.has(fragmentId);
      } else {
        const item = itemId === undefined ? undefined : this.libraryItem(itemId);
        const materialType = item?.materialType ?? card.dataset.materialType;
        category = item?.manifest.category ?? card.dataset.materialCategory ?? '';
        searchable =
          `${item?.manifest.name ?? ''} ${materialType ?? ''} ${category} ${item?.manifest.keywords.join(' ') ?? ''}`.toLocaleLowerCase();
        inGroup =
          groupedTypes === undefined ||
          (materialType !== undefined && groupedTypes.has(materialType));
      }
      const included =
        itemId !== undefined &&
        (this.#filter === 'all' ||
          (this.#filter === 'favorite' && this.#favorites.has(itemId)) ||
          (this.#filter === 'recent' && this.#recents.includes(itemId))) &&
        searchable.includes(this.#search) &&
        inGroup &&
        (grouping !== undefined || this.#category === undefined || category === this.#category);
      card.hidden = !included;
      const favorite = card.querySelector<HTMLButtonElement>('[data-material-favorite]');
      if (favorite !== null && itemId !== undefined) {
        favorite.ariaPressed = String(this.#favorites.has(itemId));
      }
    }
    const clear = layout.querySelector<HTMLButtonElement>('[data-material-search-clear]');
    if (clear !== null) clear.hidden = this.#search === '';
    for (const control of layout.querySelectorAll<HTMLButtonElement>('[data-material-filter]')) {
      control.ariaPressed = String(control.dataset.materialFilter === this.#filter);
    }
    for (const control of layout.querySelectorAll<HTMLButtonElement>(
      '[data-material-category-filter]',
    )) {
      control.ariaPressed = String(control.dataset.materialCategoryFilter === this.#category);
    }
    const empty = layout.querySelector<HTMLElement>('[data-material-search-empty]');
    const reset = layout.querySelector<HTMLElement>('[data-material-library-reset]');
    const unfiltered =
      this.#search === '' &&
      this.#filter === 'all' &&
      this.#groupId === undefined &&
      (grouping !== undefined || this.#category === undefined);
    if (reset !== null) reset.hidden = unfiltered;
    if (empty !== null) {
      empty.hidden = [...layout.querySelectorAll<HTMLElement>('[data-material-card]')].some(
        (card) => !card.hidden,
      );
      const title = empty.querySelector<HTMLElement>('.designer-empty-title');
      // 目录本身为空不是「筛选无结果」，文案不能暗示换个条件再搜。
      if (title !== null)
        title.textContent = unfiltered
          ? DESIGNER_UI_TEXT.materialCatalogEmpty
          : DESIGNER_UI_TEXT.materialSearchEmpty;
    }
  }

  private renderPagedMaterialLibrary(
    layout: HTMLElement,
    cards: readonly MaterialLibraryCard[],
  ): void {
    const grouping = this.grouping;
    const groupedTypes =
      grouping === undefined || this.#groupId === undefined
        ? undefined
        : new Set(materialLibraryGroupMaterialTypes(grouping, this.#groupId));
    const groupedFragmentIds =
      grouping === undefined || this.#groupId === undefined
        ? undefined
        : new Set(materialLibraryGroupFragmentIds(grouping, this.#groupId));
    const filtered = cards.filter((card) =>
      this.isIncludedCard(card, grouping, groupedTypes, groupedFragmentIds),
    );
    const page = renderMaterialLibraryPage(layout, filtered, this.#pageIndex, this.#favorites);
    this.#pageIndex = page?.pageIndex ?? 0;

    const clear = layout.querySelector<HTMLButtonElement>('[data-material-search-clear]');
    if (clear !== null) clear.hidden = this.#search === '';
    for (const control of layout.querySelectorAll<HTMLButtonElement>('[data-material-filter]')) {
      control.ariaPressed = String(control.dataset.materialFilter === this.#filter);
    }
    for (const control of layout.querySelectorAll<HTMLButtonElement>(
      '[data-material-category-filter]',
    )) {
      control.ariaPressed = String(control.dataset.materialCategoryFilter === this.#category);
    }
    const empty = layout.querySelector<HTMLElement>('[data-material-search-empty]');
    const reset = layout.querySelector<HTMLElement>('[data-material-library-reset]');
    const unfiltered =
      this.#search === '' &&
      this.#filter === 'all' &&
      this.#groupId === undefined &&
      (grouping !== undefined || this.#category === undefined);
    if (reset !== null) reset.hidden = unfiltered;
    if (empty !== null) {
      empty.hidden = filtered.length !== 0;
      const title = empty.querySelector<HTMLElement>('.designer-empty-title');
      if (title !== null) {
        title.textContent = unfiltered
          ? DESIGNER_UI_TEXT.materialCatalogEmpty
          : DESIGNER_UI_TEXT.materialSearchEmpty;
      }
    }
  }

  private isIncludedCard(
    card: MaterialLibraryCard,
    grouping: BaseScreenMaterialLibraryGrouping | undefined,
    groupedTypes: ReadonlySet<string> | undefined,
    groupedFragmentIds: ReadonlySet<string> | undefined,
  ): boolean {
    const key = materialLibraryCardKey(card);
    if (
      (this.#filter === 'favorite' && !this.#favorites.has(key)) ||
      (this.#filter === 'recent' && !this.#recents.includes(key))
    ) {
      return false;
    }
    const isFragment = card.kind === 'fragment';
    const category = isFragment ? card.item.fragment.category : card.item.manifest.category;
    const searchable = isFragment
      ? `${card.item.fragment.name} ${card.item.id} ${category} ${card.item.fragment.keywords.join(' ')}`
      : `${card.item.manifest.name} ${card.item.materialType} ${category} ${card.item.manifest.keywords.join(' ')}`;
    const inGroup = isFragment
      ? groupedFragmentIds === undefined || groupedFragmentIds.has(card.item.id)
      : groupedTypes === undefined || groupedTypes.has(card.item.materialType);
    return (
      searchable.toLocaleLowerCase().includes(this.#search) &&
      inGroup &&
      (grouping !== undefined || this.#category === undefined || category === this.#category)
    );
  }

  private focusMaterialCard(layout: HTMLElement | null, key: string, favorite = false): void {
    if (layout === null) return;
    for (const card of layout.querySelectorAll<HTMLElement>('[data-material-card]')) {
      if (card.dataset.materialCard !== key) continue;
      const selector = favorite
        ? '[data-material-favorite]'
        : '[data-material-type], [data-material-fragment]';
      card.querySelector<HTMLElement>(selector)?.focus();
      return;
    }
  }

  private select(componentIds: readonly string[]): void {
    this.callbacks.reduceSelection({
      type: 'replace-selection',
      componentIds,
      focusedComponentId: componentIds.at(-1) ?? null,
    });
  }

  private get grouping(): BaseScreenMaterialLibraryGrouping | undefined {
    return this.callbacks.getMaterialLibraryGrouping?.();
  }

  private libraryFragment(id: string): BaseScreenResolvedFragmentLibraryItem | undefined {
    return this.callbacks.getMaterialLibraryFragments?.().find((fragment) => fragment.id === id);
  }

  private libraryItem(id: string): BaseScreenResolvedMaterialLibraryItem | undefined {
    const projected = this.callbacks.getMaterialLibraryItems?.().find((item) => item.id === id);
    if (projected !== undefined) return projected;
    const entry = this.callbacks.getCatalog()?.get(id);
    return entry === undefined
      ? undefined
      : { id, materialType: entry.manifest.type, manifest: entry.manifest };
  }
}

/**
 * 物料卡与分片卡的主按钮，按文档顺序。两类分开查询再按 DOM 位置归并，
 * 只有两类同时存在时才需要排序。
 */
function materialCardControls(layout: HTMLElement): HTMLButtonElement[] {
  const materials = [...layout.querySelectorAll<HTMLButtonElement>('button[data-material-type]')];
  const fragments = [
    ...layout.querySelectorAll<HTMLButtonElement>('button[data-material-fragment]'),
  ];
  if (fragments.length === 0) return materials;
  if (materials.length === 0) return fragments;
  return [...materials, ...fragments].sort((left, right) =>
    left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
}
