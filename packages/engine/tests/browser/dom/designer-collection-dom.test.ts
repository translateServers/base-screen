import { describe, expect, it } from 'vitest';
import { paginateDesignerCollection } from '../../../src/browser/dom/designer-collection-dom.js';

describe('designer collection pagination', () => {
  it('clamps requested pages and reports stable one-based ranges', () => {
    const values = Array.from({ length: 125 }, (_, index) => index);
    const last = paginateDesignerCollection(values, 100);

    expect(last.pageIndex).toBe(2);
    expect(last.items).toHaveLength(25);
    expect(last.start).toBe(101);
    expect(last.end).toBe(125);
    expect(last.hasPrevious).toBe(true);
    expect(last.hasNext).toBe(false);
  });

  it('returns an empty, safe page for empty collections and invalid page indexes', () => {
    const empty = paginateDesignerCollection([], Number.NaN);
    const negative = paginateDesignerCollection([1, 2], -4, 1);

    expect(empty).toMatchObject({ pageIndex: 0, pageCount: 0, start: 0, end: 0, items: [] });
    expect(negative).toMatchObject({ pageIndex: 0, start: 1, end: 1, items: [1] });
  });
});
