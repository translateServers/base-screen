/**
 * 资产包依赖扫描与引用重写。
 *
 * 这些函数只认 Screen Document 的稳定 JSON 形状，不依赖 contracts 的 schema：
 * shared-backend 仍然不引入仅 ESM 的 `@base-screen/contracts`。真正的 canonical
 * 校验由宿主前端在预览阶段完成。
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 组件 type 去重。组件在文档里是扁平的 components 数组。 */
export function collectMaterialTypes(document: unknown): string[] {
  if (!isRecord(document) || !Array.isArray(document.components)) return [];
  const types = new Set<string>();
  for (const component of document.components) {
    if (!isRecord(component)) continue;
    const type = component.type;
    if (typeof type === 'string' && type.trim() !== '') types.add(type.trim());
  }
  return [...types];
}

/**
 * 数据集 id 去重。
 *
 * 递归扫描所有对象里的 `datasetId`，同时覆盖：
 * - `dataSources[].source = { kind: 'dataset', datasetId }`；
 * - 遗留 `component.dataSource = { type: 'dataset', datasetId }`；
 * - 未来在其它位置出现的 datasetId。
 */
export function collectDatasetIds(document: unknown): string[] {
  const ids = new Set<string>();
  collectDatasetIdsInto(document, ids, 0);
  return [...ids];
}

function collectDatasetIdsInto(value: unknown, ids: Set<string>, depth: number): void {
  if (depth > 64) return;
  if (Array.isArray(value)) {
    for (const item of value) collectDatasetIdsInto(item, ids, depth + 1);
    return;
  }
  if (!isRecord(value)) return;
  const datasetId = value.datasetId;
  if (typeof datasetId === 'string' && datasetId.trim() !== '') ids.add(datasetId.trim());
  for (const child of Object.values(value)) collectDatasetIdsInto(child, ids, depth + 1);
}

/** 素材引用路径：完整 URL 或相对路径都识别；用于预览和导入重写。 */
const ASSET_CONTENT_PATTERN =
  /(?:https?:\/\/[^"'\s)]+|\/[\w./~-]*)?\/assets\/([^/?#"'\s)]+)\/content(?:\?[^"'\s)]*)?/g;

/**
 * 重写文档里的素材引用：
 * - `resourceType === 'host_image'` 的对象改 `resourceId`；
 * - 字符串里 `/assets/<oldId>/content` 的完整 URL/路径改到目标素材地址。
 *
 * 返回深拷贝，不修改入参。
 */
export function remapAssetReferences(
  document: unknown,
  assetMap: ReadonlyMap<string, string>,
  assetBaseUrl: string,
): unknown {
  const base = assetBaseUrl.replace(/\/+$/u, '');
  return remapInto(document, assetMap, base, 0);
}

function remapInto(
  value: unknown,
  assetMap: ReadonlyMap<string, string>,
  assetBaseUrl: string,
  depth: number,
): unknown {
  if (depth > 64) return value;
  if (typeof value === 'string') {
    if (assetMap.size === 0) return value;
    return value.replace(ASSET_CONTENT_PATTERN, (match, id: string) => {
      const next = assetMap.get(decodeURIComponentSafe(id));
      return next === undefined ? match : `${assetBaseUrl}/assets/${next}/content`;
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => remapInto(item, assetMap, assetBaseUrl, depth + 1));
  }
  if (!isRecord(value)) return value;
  const output: Record<string, unknown> = {};
  const resourceId = value.resourceId;
  const isHostImage =
    value.resourceType === 'host_image' &&
    typeof resourceId === 'string' &&
    assetMap.has(resourceId);
  for (const [key, child] of Object.entries(value)) {
    output[key] = remapInto(child, assetMap, assetBaseUrl, depth + 1);
  }
  if (isHostImage) output.resourceId = assetMap.get(resourceId);
  return output;
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * 只接受同源相对路径或 http(s) 绝对地址；拒绝凭证、查询串和片段。
 * 返回去掉尾部 `/` 的基址，非法返回 null。
 */
export function sanitizeAssetBaseUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.length > 512) return null;
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return null;
    if (trimmed.includes('?') || trimmed.includes('#')) return null;
    const normalized = trimmed.replace(/\/+$/u, '');
    return normalized === '' ? '/' : normalized;
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.search !== '' || url.hash !== '') return null;
  return trimmed.replace(/\/+$/u, '');
}

/** zip entry 名安全：非空、非绝对、无反斜杠、无 `.` / `..` 段。 */
export function safeBundleEntryName(name: string): boolean {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (trimmed === '' || trimmed.length > 256) return false;
  if (trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes('\0')) return false;
  const segments = trimmed.split('/');
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}
