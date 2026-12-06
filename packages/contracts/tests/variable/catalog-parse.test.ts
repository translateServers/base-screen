import { describe, expect, it } from 'vitest';
import { parseScreenHostCatalogDescriptor, parseScreenHostCatalogPage } from '../../src/index.js';

describe('host catalog summary parsing', () => {
  it('accepts non-ASCII display names while sourceId stays the identity', () => {
    const result = parseScreenHostCatalogPage({
      items: [
        { sourceId: 'production.clock', name: '当前时间', description: '本地时间。' },
        { sourceId: 'production.notice', name: '告警播报', description: null },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items.map((item) => item.name)).toEqual(['当前时间', '告警播报']);
  });

  it('rejects an empty display name', () => {
    const result = parseScreenHostCatalogPage({
      items: [{ sourceId: 'production.clock', name: '', description: null }],
    });

    expect(result.ok).toBe(false);
  });

  it('applies the same display-name rule to descriptors', () => {
    const result = parseScreenHostCatalogDescriptor({
      sourceId: 'production.clock',
      name: '当前时间',
      description: null,
      parameters: [],
      previewable: true,
    });

    expect(result.ok).toBe(true);
  });
});
