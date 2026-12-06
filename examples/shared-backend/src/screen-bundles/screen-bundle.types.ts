import type { ScreenShape } from '../screens/screen.types';

/** 资产包格式与版本。版本只增不改；不认识的版本失败关闭。 */
export const SCREEN_ASSET_BUNDLE_FORMAT = 'base-screen.asset-bundle';
export const SCREEN_ASSET_BUNDLE_VERSION = 1;

/** 资产包限制：导出与导入共用，避免两边形成两套口径。 */
export const SCREEN_BUNDLE_MAX_BYTES = 64 * 1024 * 1024;
export const SCREEN_BUNDLE_MAX_UNCOMPRESSED_BYTES = 128 * 1024 * 1024;
export const SCREEN_BUNDLE_MAX_ENTRIES = 128;
export const SCREEN_BUNDLE_MAX_ASSETS = 32;
export const SCREEN_BUNDLE_MAX_MATERIALS = 50;
export const SCREEN_BUNDLE_MAX_ASSET_BYTES = 5 * 1024 * 1024;
export const SCREEN_BUNDLE_MAX_MATERIAL_CODE_BYTES = 200 * 1024;

export const SCREEN_BUNDLE_MANIFEST_FILE = 'bundle.json';
export const SCREEN_BUNDLE_DOCUMENT_FILE = 'document.json';

export interface ScreenBundleSource {
  readonly hostCase: string;
  readonly screenId: string;
  readonly screenName: string;
  readonly revision: number;
}

export interface ScreenBundleMaterialEntry {
  readonly type: string;
  readonly name: string;
  /** 相对 zip 根目录的 materials/<type>.json。 */
  readonly file: string;
}

export interface ScreenBundleAssetEntry {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly temporary: boolean;
  /** 相对 zip 根目录的 assets/<id><ext>。 */
  readonly file: string;
}

export interface ScreenBundleDatasetEntry {
  readonly datasetId: string;
}

export interface ScreenBundleHostMaterialEntry {
  readonly type: string;
}

export interface ScreenBundleManifest {
  readonly format: typeof SCREEN_ASSET_BUNDLE_FORMAT;
  readonly version: typeof SCREEN_ASSET_BUNDLE_VERSION;
  readonly exportedAt: string;
  readonly source: ScreenBundleSource;
  readonly documentFile: string;
  readonly materials: readonly ScreenBundleMaterialEntry[];
  readonly assets: readonly ScreenBundleAssetEntry[];
  readonly datasets: readonly ScreenBundleDatasetEntry[];
  readonly hostMaterials: readonly ScreenBundleHostMaterialEntry[];
  readonly missingAssets: readonly string[];
}

export interface ScreenBundleMaterialFile {
  readonly type: string;
  readonly name: string;
  readonly code: string;
  readonly manifest: Readonly<Record<string, unknown>>;
}

export interface ScreenBundleWarning {
  readonly code: string;
  readonly message: string;
  readonly detail?: Readonly<Record<string, unknown>>;
}

export interface ScreenBundleImportResult {
  readonly screen: ScreenShape;
  readonly warnings: readonly ScreenBundleWarning[];
  readonly installedMaterials: readonly string[];
  readonly reusedMaterials: readonly string[];
  readonly importedAssets: number;
  /** 文档引用、但目标宿主 catalog 未必提供的物料类型；由宿主前端复核。 */
  readonly requiredHostMaterials: readonly string[];
}
