import { DESIGNER_UI_TEXT } from '../../common/ui-text/designer-ui-text.js';
import { createDesignerButton } from './designer-ui-primitives.js';

/** Maximum number of interactive rows/cards mounted by one collection view. */
export const DESIGNER_COLLECTION_PAGE_SIZE = 50;

export interface DesignerCollectionPage<T> {
  readonly items: readonly T[];
  readonly pageIndex: number;
  readonly pageCount: number;
  readonly pageSize: number;
  readonly total: number;
  /** One-based inclusive result positions; zero when the collection is empty. */
  readonly start: number;
  readonly end: number;
  readonly hasPrevious: boolean;
  readonly hasNext: boolean;
}

export function paginateDesignerCollection<T>(
  items: readonly T[],
  requestedPageIndex: number,
  pageSize = DESIGNER_COLLECTION_PAGE_SIZE,
): DesignerCollectionPage<T> {
  const safePageSize = Number.isFinite(pageSize)
    ? Math.max(1, Math.floor(pageSize))
    : DESIGNER_COLLECTION_PAGE_SIZE;
  const pageCount = Math.ceil(items.length / safePageSize);
  const lastPage = Math.max(0, pageCount - 1);
  const pageIndex = Number.isFinite(requestedPageIndex)
    ? Math.min(lastPage, Math.max(0, Math.floor(requestedPageIndex)))
    : 0;
  const startOffset = pageIndex * safePageSize;
  const pageItems = items.slice(startOffset, startOffset + safePageSize);
  return {
    items: pageItems,
    pageIndex,
    pageCount,
    pageSize: safePageSize,
    total: items.length,
    start: items.length === 0 ? 0 : startOffset + 1,
    end: startOffset + pageItems.length,
    hasPrevious: pageIndex > 0,
    hasNext: pageIndex < lastPage,
  };
}

/**
 * Accessible, shared page controls for large local collections. The caller owns state and
 * handles `data-collection-page-owner` / `data-collection-page` clicks.
 */
export function createDesignerCollectionPagination<T>(
  ownerDocument: Document,
  owner: string,
  label: string,
  page: DesignerCollectionPage<T>,
): HTMLElement | undefined {
  if (page.pageCount < 2) return undefined;
  const navigation = ownerDocument.createElement('nav');
  navigation.className = 'designer-collection-pagination';
  navigation.setAttribute('aria-label', label);
  navigation.dataset.collectionPageOwner = owner;

  const previous = createDesignerButton(ownerDocument, {
    className: 'designer-collection-page-button',
    text: DESIGNER_UI_TEXT.collection.previous,
    ariaLabel: DESIGNER_UI_TEXT.collection.previous,
    disabled: !page.hasPrevious,
    variant: 'ghost',
  });
  previous.dataset.collectionPage = 'previous';
  const status = ownerDocument.createElement('span');
  status.className = 'designer-collection-page-status';
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  status.setAttribute('aria-live', 'polite');
  status.textContent = DESIGNER_UI_TEXT.collection.range(page.start, page.end, page.total);
  const next = createDesignerButton(ownerDocument, {
    className: 'designer-collection-page-button',
    text: DESIGNER_UI_TEXT.collection.next,
    ariaLabel: DESIGNER_UI_TEXT.collection.next,
    disabled: !page.hasNext,
    variant: 'ghost',
  });
  next.dataset.collectionPage = 'next';
  navigation.append(previous, status, next);
  return navigation;
}

/** Equivalent pagination chrome for renderers that own their panel as a keyed HTML template. */
export function designerCollectionPaginationMarkup<T>(
  owner: string,
  label: string,
  page: DesignerCollectionPage<T>,
): string {
  if (page.pageCount < 2) return '';
  const ownerAttribute = escapeCollectionAttribute(owner);
  const labelAttribute = escapeCollectionAttribute(label);
  const range = escapeCollectionAttribute(
    DESIGNER_UI_TEXT.collection.range(page.start, page.end, page.total),
  );
  return `<nav class="designer-collection-pagination" aria-label="${labelAttribute}" data-collection-page-owner="${ownerAttribute}">
    <button type="button" class="designer-control designer-button designer-collection-page-button" data-variant="ghost" data-collection-page="previous" aria-label="${DESIGNER_UI_TEXT.collection.previous}"${page.hasPrevious ? '' : ' disabled'}>${DESIGNER_UI_TEXT.collection.previous}</button>
    <span class="designer-collection-page-status" role="status" aria-live="polite" tabindex="-1">${range}</span>
    <button type="button" class="designer-control designer-button designer-collection-page-button" data-variant="ghost" data-collection-page="next" aria-label="${DESIGNER_UI_TEXT.collection.next}"${page.hasNext ? '' : ' disabled'}>${DESIGNER_UI_TEXT.collection.next}</button>
  </nav>`;
}

function escapeCollectionAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}
