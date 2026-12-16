import type { BaseScreenMaterialCatalogEntry } from '@base-screen/plugin-core';
import type {
  BaseScreenFragmentWireframe,
  BaseScreenResolvedFragmentLibraryItem,
} from '../../../common/operations/material-library/material-library-fragments.js';
import {
  type BaseScreenMaterialLibraryGrouping,
  materialLibraryGroupCells,
  materialLibraryGroupMaterialTypes,
} from '../../../common/operations/material-library/material-library-grouping.js';
import type { BaseScreenResolvedMaterialLibraryItem } from '../../../common/operations/material-library/material-library-items.js';
import {
  type BaseScreenMaterialLibraryAction,
  type BaseScreenMaterialLibraryState,
} from '../../../common/operations/material-library/material-library-state.js';
import { DESIGNER_UI_TEXT } from '../../../common/ui-text/designer-ui-text.js';
import { type DesignerIconName, designerIcon } from '../../dom/designer-icons.js';
import {
  createDesignerCollectionPagination,
  type DesignerCollectionPage,
  paginateDesignerCollection,
} from '../designer-collection-dom.js';
import { createDesignerButton, createDesignerIconButton } from '../designer-ui-primitives.js';
import { createDesignerBadge } from '../panel/designer-chrome-primitives.js';

// 物料目录中未显式声明 libraryVisible 的条目默认可见（语义）。
type MaterialLibraryRenderable =
  | BaseScreenMaterialCatalogEntry
  | BaseScreenResolvedMaterialLibraryItem;

export function visibleLibraryMaterials(
  materials: readonly MaterialLibraryRenderable[],
): readonly BaseScreenResolvedMaterialLibraryItem[] {
  return materials
    .map(normalizeLibraryItem)
    .filter((entry) => entry.manifest.libraryVisible !== false);
}

// 分类稳定排序：去重后按固定比较器排序，保证顺序不随运行环境变化。
const MATERIAL_CATEGORY_COLLATOR = new Intl.Collator('zh-Hans');

export function materialLibraryCategories(
  materials: readonly MaterialLibraryRenderable[],
  fragments: readonly BaseScreenResolvedFragmentLibraryItem[] = [],
): readonly string[] {
  return [
    ...new Set([
      ...materials.map((entry) => entry.manifest.category),
      ...fragments.map((entry) => entry.fragment.category),
    ]),
  ].sort((left, right) => MATERIAL_CATEGORY_COLLATOR.compare(left, right));
}

// 目录状态到有界宿主动作的映射：面板只发事件，不做联网。
export function materialLibraryActions(
  status: BaseScreenMaterialLibraryState['status'],
): readonly BaseScreenMaterialLibraryAction[] {
  switch (status) {
    case 'loading':
    case 'ready':
      return [];
    case 'offline':
    case 'error':
      return ['retry'];
    case 'partial':
      return ['retry', 'details'];
    case 'update-available':
      return ['reload'];
  }
}

// 缩略图图标：从分类名按关键词确定性派生；无匹配时回退通用网格图标。
// 分类名是宿主定义的任意字符串，规则仅作展示优化，不进入任何契约。
// 调用方可传入「分类 + type」组合串，让 base.chart 之类的 type 也能命中关键词。
const MATERIAL_CATEGORY_ICON_RULES: readonly {
  readonly test: RegExp;
  readonly icon: DesignerIconName;
}[] = [
  // 中文关键词以 Unicode 转义书写：browser 树禁止内联 CJK 字面量（check-designer-ui）。
  // 折线要与 chart 语境连写才认（如 base.lineChart / 折线图）：聚合分组会把后代 type 拼成一串，
  // 裸匹配 line 会让「图表 + 表格」这类聚合分组误判成折线图。
  { test: /\u6298\u7ebf|line[\s._-]*charts?/i, icon: 'chart-line' },
  {
    test: /\u67f1\u72b6|\u6761\u5f62|\u56fe[\u8868\u7b7e]|chart|echarts|graph|bar/i,
    icon: 'chart-bar',
  },
  {
    test: /\u6307\u6807|\u6c34\u6ce2|\u6d41\u5411|stat|metric|liquid|indicator/i,
    icon: 'activity',
  },
  { test: /\u89c6\u9891|video/i, icon: 'play' },
  { test: /\u8868[\u683c\u5355]|table/i, icon: 'table' },
  { test: /\u5730[\u56fe\u7406]|map/i, icon: 'map' },
  { test: /\u5a92[\u4f53\u8d44]|\u56fe[\u7247\u50cf]|image|media|audio/i, icon: 'image' },
  { test: /\u6587[\u5b57\u672c]|text/i, icon: 'type' },
  // 桥接 / 最佳实践原先都落到兜底 'rect'，同一列里两枚图标完全一样，用户无法区分。
  // 两者语义不同：桥接是"跨框架接入"，最佳实践是"推荐范例"，各给专属符号。
  { test: /\u6865\u63a5|bridge/i, icon: 'link' },
  { test: /\u6700\u4f73\u5b9e\u8df5|best[\s._-]*practice/i, icon: 'star' },
  { test: /\u5bb9\u5668|\u7ec4|contain|group/i, icon: 'rect' },
  { test: /\u88c5\u9970|decor|sparkle/i, icon: 'sparkle' },
  {
    test: /\u77e9\u5f62|\u692d\u5706|\u56fe\u5f62|\u57fa\u7840|rect|ellipse|shape|basic/i,
    icon: 'shapes',
  },
];

export function materialCategoryIcon(category: string): DesignerIconName {
  for (const rule of MATERIAL_CATEGORY_ICON_RULES) {
    if (rule.test.test(category)) return rule.icon;
  }
  return 'grid';
}

/**
 * 列表行的类型色相：与图层树共用同一「按物料 type 稳定派生」规则，
 * 同一物料在图层、蓝图节点库与选中态里永远是同一色相。
 */
export function materialTypeHue(type: string): number {
  let hash = 0;
  for (let index = 0; index < type.length; index += 1) {
    hash = (hash * 31 + type.charCodeAt(index)) % 360;
  }
  return hash;
}

// 缩略图色相：FNV-1a 哈希到 0-359，短分类名（含 CJK）也能拉开色相差异；
// 量化到 30° 一档（12 档），同一图标家族的卡片不会因为多一个字符就整体偏色。
export function materialCategoryHue(category: string): number {
  let hash = 0x811c9dc5;
  for (const char of category) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (Math.round((hash % 360) / 30) * 30) % 360;
}

// 未配置宿主分组时保留 catalog 顺序；分组模式按宿主树和 materialTypes 声明顺序输出卡片。
export function orderedMaterialLibraryMaterials(
  materials: readonly MaterialLibraryRenderable[],
  grouping: BaseScreenMaterialLibraryGrouping | undefined,
): readonly BaseScreenResolvedMaterialLibraryItem[] {
  const visible = visibleLibraryMaterials(materials);
  if (grouping === undefined) return visible;
  const byType = new Map<string, BaseScreenResolvedMaterialLibraryItem[]>();
  for (const item of visible) {
    const bucket = byType.get(item.materialType) ?? [];
    bucket.push(item);
    byType.set(item.materialType, bucket);
  }
  return materialLibraryGroupMaterialTypes(grouping).flatMap((type) => byType.get(type) ?? []);
}

export type MaterialLibraryCard =
  | { readonly kind: 'material'; readonly item: BaseScreenResolvedMaterialLibraryItem }
  | { readonly kind: 'fragment'; readonly item: BaseScreenResolvedFragmentLibraryItem };

interface MaterialLibrarySnapshot {
  readonly cards: readonly MaterialLibraryCard[];
  readonly state: BaseScreenMaterialLibraryState | undefined;
}

const materialLibrarySnapshots = new WeakMap<HTMLElement, MaterialLibrarySnapshot>();

export function readMaterialLibraryCards(layout: ParentNode): readonly MaterialLibraryCard[] {
  const grid = layout.querySelector<HTMLElement>('[data-material-grid]');
  return grid === null ? [] : (materialLibrarySnapshots.get(grid)?.cards ?? []);
}

export function readMaterialLibrarySnapshot(
  layout: ParentNode,
): MaterialLibrarySnapshot | undefined {
  const grid = layout.querySelector<HTMLElement>('[data-material-grid]');
  return grid === null ? undefined : materialLibrarySnapshots.get(grid);
}

export function materialLibraryCardKey(card: MaterialLibraryCard): string {
  return card.kind === 'material' ? card.item.id : card.item.key;
}

export function renderMaterialLibraryPage(
  layout: ParentNode,
  cards: readonly MaterialLibraryCard[],
  requestedPageIndex: number,
  favorites: ReadonlySet<string> = new Set(),
): DesignerCollectionPage<MaterialLibraryCard> | undefined {
  const grid = layout.querySelector<HTMLElement>('[data-material-grid]');
  if (grid === null) return undefined;
  const snapshot = materialLibrarySnapshots.get(grid);
  const page = paginateDesignerCollection(cards, requestedPageIndex);
  grid.replaceChildren();
  for (const card of page.items) {
    const element =
      card.kind === 'material'
        ? createMaterialCard(grid.ownerDocument, card.item)
        : createFragmentCard(grid.ownerDocument, card.item);
    grid.appendChild(element);
    const favorite = element.querySelector<HTMLButtonElement>('[data-material-favorite]');
    if (favorite !== null)
      favorite.ariaPressed = String(favorites.has(materialLibraryCardKey(card)));
  }
  renderMaterialLibraryState(layout, snapshot?.state);
  const paginationHost = layout.querySelector<HTMLElement>('[data-material-library-pagination]');
  if (paginationHost !== null) {
    paginationHost.replaceChildren();
    const pagination = createDesignerCollectionPagination(
      grid.ownerDocument,
      'materials',
      DESIGNER_UI_TEXT.materials,
      page,
    );
    if (pagination !== undefined) paginationHost.appendChild(pagination);
  }
  return page;
}

/**
 * 物料与组合分片混排（决议 3）：
 * - 无宿主分组时按 category 混排——分片紧跟同 category 的最后一张物料卡，没有同类物料时排到末尾；
 * - 有宿主分组时按分组树先序输出「本组物料 → 本组分片」，未被任何分组引用的分片排到末尾，
 *   保证插件新增的分片在「全部」视图里总能被看到，而不是因宿主分组没跟上就消失。
 */
export function orderedMaterialLibraryCards(
  materials: readonly MaterialLibraryRenderable[],
  fragments: readonly BaseScreenResolvedFragmentLibraryItem[],
  grouping: BaseScreenMaterialLibraryGrouping | undefined,
): readonly MaterialLibraryCard[] {
  const visible = visibleLibraryMaterials(materials);
  if (grouping === undefined) {
    const cards = visible.map((item): MaterialLibraryCard => ({ kind: 'material', item }));
    for (const fragment of fragments) {
      let index = -1;
      for (const [position, card] of cards.entries()) {
        const category =
          card.kind === 'material' ? card.item.manifest.category : card.item.fragment.category;
        if (category === fragment.fragment.category) index = position;
      }
      const card: MaterialLibraryCard = { kind: 'fragment', item: fragment };
      if (index === -1) cards.push(card);
      else cards.splice(index + 1, 0, card);
    }
    return cards;
  }
  const byType = new Map<string, BaseScreenResolvedMaterialLibraryItem[]>();
  for (const item of visible) {
    const bucket = byType.get(item.materialType) ?? [];
    bucket.push(item);
    byType.set(item.materialType, bucket);
  }
  const byFragmentId = new Map(fragments.map((fragment) => [fragment.id, fragment]));
  const placed = new Set<string>();
  const cards: MaterialLibraryCard[] = [];
  for (const cell of materialLibraryGroupCells(grouping)) {
    for (const type of cell.materialTypes) {
      for (const item of byType.get(type) ?? []) cards.push({ kind: 'material', item });
    }
    for (const id of cell.fragmentIds) {
      const fragment = byFragmentId.get(id);
      if (fragment === undefined || placed.has(id)) continue;
      placed.add(id);
      cards.push({ kind: 'fragment', item: fragment });
    }
  }
  for (const fragment of fragments) {
    if (!placed.has(fragment.id)) cards.push({ kind: 'fragment', item: fragment });
  }
  return cards;
}

// 填充物料库：卡片网格、兼容分类 chips、宿主分组导航、面板数量徽标与目录状态投影一次完成。
export function populateMaterialLibrary(
  layout: ParentNode,
  materials: readonly MaterialLibraryRenderable[],
  materialLibraryState?: BaseScreenMaterialLibraryState,
  materialLibraryGrouping?: BaseScreenMaterialLibraryGrouping,
  fragments: readonly BaseScreenResolvedFragmentLibraryItem[] = [],
): void {
  const visible = visibleLibraryMaterials(materials);
  const ordered = orderedMaterialLibraryCards(materials, fragments, materialLibraryGrouping);
  const grid = layout.querySelector<HTMLElement>('[data-material-grid]');
  if (grid !== null) {
    materialLibrarySnapshots.set(grid, { cards: ordered, state: materialLibraryState });
    renderMaterialLibraryPage(layout, ordered, 0);
  }
  const categories = materialLibraryCategories(visible, fragments);
  const categoryRail = layout.querySelector<HTMLElement>('[data-material-categories]');
  if (categoryRail !== null) {
    categoryRail.replaceChildren();
    if (materialLibraryGrouping === undefined) {
      for (const category of categories) {
        const button = createDesignerButton(categoryRail.ownerDocument, {
          className: 'material-category-chip',
          pressed: false,
          variant: 'category',
        });
        button.dataset.materialCategoryFilter = category;
        // 图标 + 文字分段：图标装饰性 aria-hidden，可访问名称仍由文字标签提供。
        const glyph = categoryRail.ownerDocument.createElement('span');
        glyph.className = 'material-category-glyph';
        glyph.setAttribute('aria-hidden', 'true');
        glyph.innerHTML = designerIcon(materialCategoryIcon(category));
        const label = categoryRail.ownerDocument.createElement('span');
        label.className = 'material-category-label';
        label.textContent = category;
        button.append(glyph, label);
        categoryRail.appendChild(button);
      }
    }
    categoryRail.hidden = materialLibraryGrouping !== undefined || categories.length < 2;
  }
  const count = layout.querySelector<HTMLElement>('[data-material-count]');
  if (count !== null) {
    const total = visible.length + fragments.length;
    count.textContent = String(total);
    count.ariaLabel = DESIGNER_UI_TEXT.leftPanelCount(DESIGNER_UI_TEXT.materials, total);
    count.dataset.materialTotal = String(total);
  }
}

export function renderMaterialLibraryState(
  layout: ParentNode,
  state: BaseScreenMaterialLibraryState | undefined,
): void {
  const grid = layout.querySelector<HTMLElement>('[data-material-grid]');
  const snapshot = grid === null ? undefined : materialLibrarySnapshots.get(grid);
  if (grid !== null && snapshot !== undefined) {
    materialLibrarySnapshots.set(grid, { ...snapshot, state });
  }
  for (const card of layout.querySelectorAll<HTMLElement>('[data-material-card]')) {
    card.removeAttribute('data-material-draft');
    card.removeAttribute('data-material-unavailable');
    const button = materialCardControl(card);
    if (button !== null) {
      button.disabled = false;
      button.draggable = true;
    }
    renderMaterialBadge(card, 'draft', false, DESIGNER_UI_TEXT.materialDraft);
    renderMaterialBadge(card, 'unavailable', false, DESIGNER_UI_TEXT.materialUnavailable);
  }
  if (state === undefined) return;

  const draftTypes = new Set(state.draftTypes ?? []);
  const unavailableTypes = new Set(state.unavailableTypes ?? []);
  for (const card of layout.querySelectorAll<HTMLElement>('[data-material-card]')) {
    // 分片卡片不是草稿，但任一组成物料不可用时整片不可插入。
    const fragmentTypes = card.dataset.materialFragmentTypes;
    const type = card.dataset.materialType ?? '';
    const draft = fragmentTypes === undefined && draftTypes.has(type);
    const unavailable =
      fragmentTypes === undefined
        ? unavailableTypes.has(type)
        : fragmentTypes.split(' ').some((fragmentType) => unavailableTypes.has(fragmentType));
    card.toggleAttribute('data-material-draft', draft);
    card.toggleAttribute('data-material-unavailable', unavailable);
    const button = materialCardControl(card);
    if (button !== null) {
      button.disabled = unavailable;
      button.draggable = !unavailable;
    }
    renderMaterialBadge(card, 'draft', draft, DESIGNER_UI_TEXT.materialDraft);
    renderMaterialBadge(card, 'unavailable', unavailable, DESIGNER_UI_TEXT.materialUnavailable);
  }
}

// 缩略图网格卡片：预览缩略图（分类图标 + 确定性色相）+ 名称 + type + 悬浮收藏星标。
// 卡片可点击与拖拽添加（dragstart 由 DesignerPanelController 写入 dataTransfer）。
function createMaterialCard(
  ownerDocument: Document,
  entry: BaseScreenResolvedMaterialLibraryItem,
): HTMLElement {
  const wrap = ownerDocument.createElement('div');
  wrap.className = 'material-card-wrap';
  wrap.dataset.materialCard = entry.id;
  wrap.dataset.materialType = entry.materialType;
  wrap.dataset.materialCategory = entry.manifest.category;
  const card = createDesignerButton(ownerDocument, {
    ariaLabel: DESIGNER_UI_TEXT.addMaterial(entry.manifest.name),
    className: 'material-card',
  });
  card.dataset.materialType = entry.materialType;
  card.dataset.materialItemId = entry.id;
  card.draggable = true;
  const thumb = ownerDocument.createElement('span');
  thumb.className = 'material-thumb';
  thumb.setAttribute('aria-hidden', 'true');
  thumb.style.setProperty('--material-hue', String(materialCategoryHue(entry.manifest.category)));
  thumb.innerHTML = designerIcon(
    materialCategoryIcon(`${entry.manifest.category} ${entry.materialType}`),
  );
  const cover = entry.manifest.cover;
  if (cover !== undefined) {
    thumb.appendChild(createMaterialCoverImage(thumb.ownerDocument, cover, thumb));
  }
  // 名称与类型分层呈现；类型视觉上退出卡片布局（见 .material-type），
  // 完整标识仍保留在 DOM 中供命令面板使用；卡片与缩略图均不弹 tooltip 遮挡操作。
  const meta = ownerDocument.createElement('span');
  meta.className = 'material-card-meta';
  const name = ownerDocument.createElement('span');
  name.className = 'material-name';
  name.textContent = entry.manifest.name;
  const type = ownerDocument.createElement('span');
  type.className = 'material-type';
  type.textContent = entry.materialType;
  meta.append(name, type);
  card.append(thumb, meta);
  const favorite = createDesignerIconButton(ownerDocument, {
    className: 'material-favorite',
    icon: 'star',
    label: DESIGNER_UI_TEXT.favoriteMaterial(entry.manifest.name),
    pressed: false,
  });
  favorite.dataset.materialFavorite = entry.id;
  wrap.append(card, favorite);
  return wrap;
}

/** 卡片主按钮：物料卡用 `data-material-type`，分片卡用 `data-material-fragment`。 */
function materialCardControl(card: HTMLElement): HTMLButtonElement | null {
  return (
    card.querySelector<HTMLButtonElement>('[data-material-type]') ??
    card.querySelector<HTMLButtonElement>('[data-material-fragment]')
  );
}

// 分片卡片（决议 2/3）：与物料卡同构（缩略图 + 名称 + 悬浮收藏），角标「组合」区分；
// 未给封面时按试运行几何画示意线框，给了封面则封面叠在线框之上（失败时线框兜底）。
function createFragmentCard(
  ownerDocument: Document,
  entry: BaseScreenResolvedFragmentLibraryItem,
): HTMLElement {
  const { fragment } = entry;
  const wrap = ownerDocument.createElement('div');
  wrap.className = 'material-card-wrap';
  wrap.dataset.materialCard = entry.key;
  wrap.dataset.materialFragmentCard = entry.id;
  wrap.dataset.materialCategory = fragment.category;
  wrap.dataset.materialFragmentTypes = entry.materialTypes.join(' ');
  const card = createDesignerButton(ownerDocument, {
    ariaLabel: DESIGNER_UI_TEXT.addMaterialFragment(fragment.name),
    className: 'material-card',
  });
  card.dataset.materialFragment = entry.id;
  card.draggable = true;
  const thumb = ownerDocument.createElement('span');
  thumb.className = 'material-thumb';
  thumb.setAttribute('aria-hidden', 'true');
  thumb.style.setProperty('--material-hue', String(materialCategoryHue(fragment.category)));
  thumb.innerHTML = fragmentWireframeMarkup(entry.wireframe);
  if (fragment.cover !== undefined) {
    thumb.appendChild(createMaterialCoverImage(ownerDocument, fragment.cover, thumb));
  }
  createDesignerBadge(thumb, {
    text: DESIGNER_UI_TEXT.materialFragment,
    tone: 'accent',
    className: 'material-badge',
    dataset: { materialBadge: 'fragment' },
  });
  const meta = ownerDocument.createElement('span');
  meta.className = 'material-card-meta';
  const name = ownerDocument.createElement('span');
  name.className = 'material-name';
  name.textContent = fragment.name;
  const type = ownerDocument.createElement('span');
  type.className = 'material-type';
  type.textContent = entry.id;
  meta.append(name, type);
  card.append(thumb, meta);
  const favorite = createDesignerIconButton(ownerDocument, {
    className: 'material-favorite',
    icon: 'star',
    label: DESIGNER_UI_TEXT.favoriteMaterial(fragment.name),
    pressed: false,
  });
  favorite.dataset.materialFavorite = entry.key;
  wrap.append(card, favorite);
  return wrap;
}

// 示意线框：只用 currentColor 描边/半透明填充，颜色随缩略图色相与主题走，不写任何颜色字面量。
// 外壳只描边，其余节点半透明填充；non-scaling-stroke 让大尺寸分片缩进缩略图后线宽不变。
export function fragmentWireframeMarkup(wireframe: BaseScreenFragmentWireframe): string {
  const pad = Math.max(wireframe.width, wireframe.height) * 0.04;
  const viewBox = [-pad, -pad, wireframe.width + pad * 2, wireframe.height + pad * 2]
    .map(formatWireNumber)
    .join(' ');
  const radius = formatWireNumber(Math.min(wireframe.width, wireframe.height) * 0.03);
  const boxes = wireframe.boxes
    .map(
      (box) =>
        `<rect x="${formatWireNumber(box.x)}" y="${formatWireNumber(box.y)}" ` +
        `width="${formatWireNumber(box.width)}" height="${formatWireNumber(box.height)}" ` +
        `rx="${radius}" vector-effect="non-scaling-stroke" ` +
        (box.shell ? 'data-wire="shell"' : 'data-wire="node"') +
        '/>',
    )
    .join('');
  return (
    `<svg class="material-fragment-wireframe" viewBox="${viewBox}" ` +
    `preserveAspectRatio="xMidYMid meet" aria-hidden="true">${boxes}</svg>`
  );
}

function formatWireNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function normalizeLibraryItem(
  entry: MaterialLibraryRenderable,
): BaseScreenResolvedMaterialLibraryItem {
  if ('id' in entry && 'materialType' in entry) return entry;
  return {
    id: entry.manifest.type,
    materialType: entry.manifest.type,
    manifest: entry.manifest,
  };
}

// 宿主封面：校验后的 URL 以属性赋值写入 img.src，不 fetch、不预取、不代理；
// load 后由 CSS 以 opacity 过渡显现，error 时移除图片、恢复确定性占位图标。
// 加载标记同时写到图片自身与缩略图容器：前者驱动封面显现，后者驱动占位图标淡出
// （后代选择器，与 DOM 顺序无关）。
//
// 自适应适配：load 后按「容器 vs 图片自然尺寸」做一次性决策。小图（放大 >1.5×）与
// 异形图（宽高比偏差 >0.35）改 contain，避免模糊铺满或只剩局部；照片类保持 cover。决策通过缩略图
// 容器的 data-material-cover-fit="contain" 标记 + CSS 后代选择器生效，不写内联样式；cover 是缺省。
const COVER_MAX_UPSCALE = 1.5;
const COVER_MAX_ASPECT_MISMATCH = 0.35;

export function materialCoverFit(
  naturalWidth: number,
  naturalHeight: number,
  boxWidth: number,
  boxHeight: number,
): 'cover' | 'contain' {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    !Number.isFinite(boxWidth) ||
    !Number.isFinite(boxHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    boxWidth <= 0 ||
    boxHeight <= 0
  ) {
    return 'cover';
  }
  const upscale = Math.max(boxWidth / naturalWidth, boxHeight / naturalHeight);
  if (upscale > COVER_MAX_UPSCALE) {
    return 'contain';
  }
  const aspectMismatch =
    Math.abs(naturalWidth / naturalHeight - boxWidth / boxHeight) / (boxWidth / boxHeight);
  return aspectMismatch > COVER_MAX_ASPECT_MISMATCH ? 'contain' : 'cover';
}

function createMaterialCoverImage(
  ownerDocument: Document,
  src: string,
  thumb: HTMLElement,
): HTMLImageElement {
  const image = ownerDocument.createElement('img');
  image.className = 'material-cover';
  image.src = src;
  image.alt = '';
  image.draggable = false;
  image.loading = 'lazy';
  image.decoding = 'async';
  image.addEventListener('load', () => {
    image.dataset.materialCoverLoaded = 'true';
    thumb.dataset.materialCoverLoaded = 'true';
    if (
      materialCoverFit(
        image.naturalWidth,
        image.naturalHeight,
        image.clientWidth,
        image.clientHeight,
      ) === 'contain'
    ) {
      thumb.dataset.materialCoverFit = 'contain';
    }
  });
  image.addEventListener('error', () => {
    // 封面是绝对定位的叠层（inset:0 + opacity:0 直到 load），移除它不会让卡片换形。
    image.remove();
  });
  return image;
}

function renderMaterialBadge(
  card: HTMLElement,
  kind: 'draft' | 'unavailable',
  visible: boolean,
  label: string,
): void {
  const selector = '[data-material-badge="' + kind + '"]';
  const existing = card.querySelector<HTMLElement>(selector);
  if (!visible) {
    existing?.remove();
    return;
  }
  if (existing !== null) return;
  // 徽章叠加在缩略图内下角（thumb 为定位上下文且视觉隔离），卡片无需为状态预留空白。
  const thumb = card.querySelector<HTMLElement>('.material-thumb');
  createDesignerBadge(thumb ?? card, {
    text: label,
    tone: kind === 'unavailable' ? 'danger' : 'warning',
    className: 'material-badge',
    dataset: { materialBadge: kind },
  });
}
