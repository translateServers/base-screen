import {
  collectDatasetIds,
  collectMaterialTypes,
  remapAssetReferences,
  safeBundleEntryName,
  sanitizeAssetBaseUrl,
} from '../src/screen-bundles/screen-bundle.collect';

describe('screen bundle collect helpers', () => {
  it('collects unique component material types', () => {
    const document = {
      components: [
        { type: 'base.text' },
        { type: 'host.online.ref-bubble' },
        { type: 'host.online.ref-bubble' },
        { type: '' },
        { type: 42 },
        null,
      ],
    };
    expect(collectMaterialTypes(document)).toEqual(['base.text', 'host.online.ref-bubble']);
  });

  it('collects dataset ids from dataSources and legacy dataSource nodes', () => {
    const document = {
      dataSources: [
        { id: 'ds-1', source: { kind: 'dataset', datasetId: 'monitor.lines' } },
        { id: 'ds-2', source: { kind: 'host-resource', resourceType: 'demo_metric' } },
      ],
      components: [{ dataSource: { type: 'dataset', datasetId: 'custom.sales' } }],
      nested: [{ datasetId: 'monitor.lines' }, { datasetId: 'custom.sales' }],
    };
    expect(collectDatasetIds(document)).toEqual(['monitor.lines', 'custom.sales']);
  });

  it('remaps host_image ids and asset content urls without mutating input', () => {
    const document = {
      canvas: {
        backgroundImage: 'http://localhost:3000/api/assets/old-bg/content',
      },
      components: [
        {
          id: 'image-1',
          dataSource: {
            type: 'host-resource',
            resourceType: 'host_image',
            resourceId: 'old-image',
          },
        },
      ],
      dataSources: [
        {
          id: 'ds-1',
          source: {
            kind: 'host-resource',
            resourceType: 'host_image',
            resourceId: 'old-image-2',
          },
        },
      ],
      note: '保留 https://example.com/other.png',
    };
    const map = new Map([
      ['old-bg', 'new-bg'],
      ['old-image', 'new-image'],
      ['old-image-2', 'new-image-2'],
    ]);
    const remapped = remapAssetReferences(document, map, '/api') as typeof document;
    expect(remapped.canvas.backgroundImage).toBe('/api/assets/new-bg/content');
    expect(remapped.components[0]?.dataSource.resourceId).toBe('new-image');
    expect(remapped.dataSources[0]?.source.resourceId).toBe('new-image-2');
    expect(remapped.note).toBe('保留 https://example.com/other.png');
    expect(document.canvas.backgroundImage).toBe('http://localhost:3000/api/assets/old-bg/content');
    expect(document.components[0]?.dataSource.resourceId).toBe('old-image');
  });

  it('keeps unrelated asset urls unchanged', () => {
    const document = { value: 'http://localhost:3000/api/assets/unknown/content' };
    const remapped = remapAssetReferences(document, new Map(), '/api') as typeof document;
    expect(remapped.value).toBe('http://localhost:3000/api/assets/unknown/content');
  });

  it('accepts only safe asset base urls', () => {
    expect(sanitizeAssetBaseUrl('/api')).toBe('/api');
    expect(sanitizeAssetBaseUrl('/api/')).toBe('/api');
    expect(sanitizeAssetBaseUrl('https://host.example/api/')).toBe('https://host.example/api');
    expect(sanitizeAssetBaseUrl('//evil.example')).toBeNull();
    expect(sanitizeAssetBaseUrl('ftp://host/api')).toBeNull();
    expect(sanitizeAssetBaseUrl('https://user:pass@host/api')).toBeNull();
    expect(sanitizeAssetBaseUrl('https://host/api?x=1')).toBeNull();
    expect(sanitizeAssetBaseUrl('')).toBeNull();
  });

  it('rejects unsafe zip entry names', () => {
    expect(safeBundleEntryName('bundle.json')).toBe(true);
    expect(safeBundleEntryName('materials/host.online.ref-bubble.json')).toBe(true);
    expect(safeBundleEntryName('../bundle.json')).toBe(false);
    expect(safeBundleEntryName('/bundle.json')).toBe(false);
    expect(safeBundleEntryName('materials\\bubble.json')).toBe(false);
    expect(safeBundleEntryName('assets//image.png')).toBe(false);
    expect(safeBundleEntryName('')).toBe(false);
  });
});
