import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { ASSET_MIME_EXTENSIONS } from '../assets/asset.types';
import { AssetsService, collectReferencedAssetIds } from '../assets/assets.service';
import type { HostCase } from '../common/host-case';
import { DatasetCatalogService } from '../datasets/dataset-catalog.service';
import { packageBelongsToCase } from '../material-packages/material-package-case';
import { MaterialPackagesService } from '../material-packages/material-packages.service';
import { validateScreenDocumentInput } from '../screens/screen-document-guard';
import { ScreensService } from '../screens/screens.service';
import {
  collectDatasetIds,
  collectMaterialTypes,
  isRecord,
  remapAssetReferences,
  safeBundleEntryName,
  sanitizeAssetBaseUrl,
} from './screen-bundle.collect';
import {
  SCREEN_ASSET_BUNDLE_FORMAT,
  SCREEN_ASSET_BUNDLE_VERSION,
  SCREEN_BUNDLE_DOCUMENT_FILE,
  SCREEN_BUNDLE_MANIFEST_FILE,
  SCREEN_BUNDLE_MAX_ASSET_BYTES,
  SCREEN_BUNDLE_MAX_ASSETS,
  SCREEN_BUNDLE_MAX_BYTES,
  SCREEN_BUNDLE_MAX_ENTRIES,
  SCREEN_BUNDLE_MAX_MATERIAL_CODE_BYTES,
  SCREEN_BUNDLE_MAX_MATERIALS,
  SCREEN_BUNDLE_MAX_UNCOMPRESSED_BYTES,
  type ScreenBundleAssetEntry,
  type ScreenBundleHostMaterialEntry,
  type ScreenBundleImportResult,
  type ScreenBundleManifest,
  type ScreenBundleMaterialEntry,
  type ScreenBundleMaterialFile,
  type ScreenBundleWarning,
} from './screen-bundle.types';

const MAX_SCREEN_NAME = 64;
const MAX_MATERIAL_NAME = 80;

export interface ScreenBundleExport {
  readonly buffer: Buffer;
  readonly fileName: string;
}

@Injectable()
export class ScreenBundlesService {
  private readonly logger = new Logger('ScreenBundlesService');

  constructor(
    private readonly screens: ScreensService,
    private readonly assets: AssetsService,
    private readonly materials: MaterialPackagesService,
    private readonly datasets: DatasetCatalogService,
  ) {}

  async exportScreen(screenId: string, caseName: HostCase): Promise<ScreenBundleExport> {
    const screen = await this.screens.get(screenId);
    if (screen.caseName !== caseName) {
      throw new NotFoundException({
        error: 'SCREEN_NOT_FOUND',
        message: '该大屏不属于当前案例宿主。',
      });
    }
    if (!isRecord(screen.document)) {
      throw new BadRequestException({
        error: 'BUNDLE_INVALID',
        message: '大屏文档不是对象，无法导出。',
      });
    }
    const document = screen.document;
    const files: Record<string, Uint8Array> = {};
    const materialEntries: ScreenBundleMaterialEntry[] = [];
    const hostMaterials: ScreenBundleHostMaterialEntry[] = [];
    const packages = await this.materials.listCase(caseName);
    const packageByType = new Map(packages.map((item) => [item.type, item]));
    for (const type of collectMaterialTypes(document)) {
      const material = packageByType.get(type);
      if (material === undefined) {
        hostMaterials.push({ type });
        continue;
      }
      const file = `materials/${type}.json`;
      const materialFile: ScreenBundleMaterialFile = {
        type: material.type,
        name: material.name,
        code: material.code,
        manifest: material.manifest,
      };
      files[file] = strToU8(JSON.stringify(materialFile, null, 2));
      materialEntries.push({ type: material.type, name: material.name, file });
    }

    const assetEntries: ScreenBundleAssetEntry[] = [];
    const missingAssets: string[] = [];
    for (const id of collectReferencedAssetIds(document)) {
      try {
        const { buffer, asset } = await this.assets.content(id);
        const extension = ASSET_MIME_EXTENSIONS.get(asset.mimeType) ?? '.bin';
        const file = `assets/${id}${extension}`;
        files[file] = new Uint8Array(buffer);
        assetEntries.push({
          id,
          name: asset.name,
          mimeType: asset.mimeType,
          byteSize: buffer.length,
          temporary: asset.temporary,
          file,
        });
      } catch (error) {
        missingAssets.push(id);
        this.logger.warn(
          `资产包导出跳过缺失素材：${id} ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const manifest: ScreenBundleManifest = {
      format: SCREEN_ASSET_BUNDLE_FORMAT,
      version: SCREEN_ASSET_BUNDLE_VERSION,
      exportedAt: new Date().toISOString(),
      source: {
        hostCase: screen.caseName,
        screenId: screen.id,
        screenName: screen.name,
        revision: screen.revision,
      },
      documentFile: SCREEN_BUNDLE_DOCUMENT_FILE,
      materials: materialEntries,
      assets: assetEntries,
      datasets: collectDatasetIds(document).map((datasetId) => ({ datasetId })),
      hostMaterials,
      missingAssets,
    };
    files[SCREEN_BUNDLE_MANIFEST_FILE] = strToU8(JSON.stringify(manifest, null, 2));
    files[SCREEN_BUNDLE_DOCUMENT_FILE] = strToU8(JSON.stringify(document, null, 2));

    const zipped = zipSync(files, { level: 6 });
    if (zipped.length > SCREEN_BUNDLE_MAX_BYTES) {
      throw new PayloadTooLargeException({
        error: 'BUNDLE_TOO_LARGE',
        message: `资产包不能超过 ${SCREEN_BUNDLE_MAX_BYTES / 1024 / 1024} MB。`,
      });
    }
    return {
      buffer: Buffer.from(zipped),
      fileName: `${safeFileStem(screen.name)}-${formatStamp(new Date())}.bsasset.zip`,
    };
  }

  async importBundle(input: {
    readonly buffer: Buffer;
    readonly caseName: HostCase;
    readonly assetBaseUrl: string | undefined;
  }): Promise<ScreenBundleImportResult> {
    if (input.buffer.length > SCREEN_BUNDLE_MAX_BYTES) {
      throw new PayloadTooLargeException({
        error: 'BUNDLE_TOO_LARGE',
        message: `资产包不能超过 ${SCREEN_BUNDLE_MAX_BYTES / 1024 / 1024} MB。`,
      });
    }
    const files = unzipBundle(input.buffer);
    const manifest = readManifest(files);
    const documentFile = files.get(manifest.documentFile);
    if (documentFile === undefined) {
      throw invalidBundle('资产包缺少 document.json。');
    }
    const document = readJson(documentFile, 'document.json');
    if (!isRecord(document)) {
      throw invalidBundle('资产包里的 document.json 不是对象。');
    }
    const validation = validateScreenDocumentInput(document);
    if (!validation.ok) {
      throw new BadRequestException({
        error: 'BUNDLE_DOCUMENT_INVALID',
        message: `资产包文档结构不合法：${validation.reason}`,
      });
    }
    const screenName = manifest.source.screenName.trim();
    if (screenName.length === 0 || screenName.length > MAX_SCREEN_NAME) {
      throw new BadRequestException({
        error: 'SCREEN_NAME_INVALID',
        message: '资产包里的页面名称必须在 1..64 个字符之间。',
      });
    }

    const warnings: ScreenBundleWarning[] = [];
    if (manifest.source.hostCase !== input.caseName) {
      warnings.push(
        warning(
          'HOST_CASE_DIFFERENT',
          `资产包来自 ${manifest.source.hostCase} 宿主，当前导入到 ${input.caseName} 宿主。`,
        ),
      );
    }
    for (const missing of manifest.missingAssets) {
      warnings.push(warning('ASSET_SOURCE_MISSING', `源宿主缺少素材引用：${missing}`));
    }

    const { installedMaterials, reusedMaterials } = await this.installMaterials(
      manifest,
      files,
      input.caseName,
      warnings,
    );

    const screenId = randomUUID();
    const importedAssetIds: string[] = [];
    const assetMap = new Map<string, string>();
    try {
      for (const entry of manifest.assets) {
        const data = files.get(entry.file);
        if (data === undefined) {
          throw invalidBundle(`资产包缺少素材文件：${entry.file}`);
        }
        if (data.length !== entry.byteSize) {
          throw new BadRequestException({
            error: 'ASSET_IMPORT_FAILED',
            message: `素材 ${entry.name} 的字节数与清单不一致。`,
          });
        }
        let imported;
        try {
          imported = await this.assets.importAsset({
            name: entry.name,
            mimeType: entry.mimeType,
            buffer: Buffer.from(data),
            temporary: entry.temporary,
            ...(entry.temporary ? { screenId } : {}),
          });
        } catch (error) {
          throw new BadRequestException({
            error: 'ASSET_IMPORT_FAILED',
            message: `素材 ${entry.name} 导入失败：${
              error instanceof Error ? error.message : '未知错误'
            }`,
          });
        }
        importedAssetIds.push(imported.id);
        assetMap.set(entry.id, imported.id);
      }

      const assetBaseUrl = sanitizeAssetBaseUrl(input.assetBaseUrl) ?? '/api';
      const remapped = remapAssetReferences(document, assetMap, assetBaseUrl);
      const remappedValidation = validateScreenDocumentInput(remapped);
      if (!remappedValidation.ok) {
        throw new BadRequestException({
          error: 'BUNDLE_DOCUMENT_INVALID',
          message: `素材引用重写后的文档不合法：${remappedValidation.reason}`,
        });
      }

      for (const entry of manifest.datasets) {
        try {
          await this.datasets.describe(entry.datasetId);
        } catch {
          warnings.push(
            warning(
              'DATASET_MISSING',
              `目标宿主没有数据集 ${entry.datasetId}，相关模块会显示为空。`,
            ),
          );
        }
      }

      const screen = await this.screens.createWithDocument({
        id: screenId,
        name: screenName,
        caseName: input.caseName,
        document: remapped,
      });
      return {
        screen,
        warnings,
        installedMaterials,
        reusedMaterials,
        importedAssets: importedAssetIds.length,
        requiredHostMaterials: uniqueSorted(manifest.hostMaterials.map((item) => item.type)),
      };
    } catch (error) {
      await this.cleanupImportedAssets(importedAssetIds);
      throw error;
    }
  }

  private async installMaterials(
    manifest: ScreenBundleManifest,
    files: ReadonlyMap<string, Uint8Array>,
    caseName: HostCase,
    warnings: ScreenBundleWarning[],
  ): Promise<{ installedMaterials: string[]; reusedMaterials: string[] }> {
    const installedMaterials: string[] = [];
    const reusedMaterials: string[] = [];
    const existing = new Map(
      (await this.materials.listCase(caseName)).map((item) => [item.type, item]),
    );
    for (const entry of manifest.materials) {
      const data = files.get(entry.file);
      if (data === undefined) {
        throw invalidBundle(`资产包缺少物料文件：${entry.file}`);
      }
      const file = readMaterialFile(data, entry);
      if (!packageBelongsToCase(file.code, caseName)) {
        warnings.push(
          warning(
            'MATERIAL_CASE_INCOMPATIBLE',
            `在线组件 ${file.type} 与当前 ${caseName} 宿主不兼容，已跳过安装。`,
          ),
        );
        continue;
      }
      const current = existing.get(file.type);
      if (current !== undefined) {
        if (current.code === file.code) {
          reusedMaterials.push(file.type);
        } else {
          warnings.push(
            warning(
              'MATERIAL_CONFLICT',
              `在线组件 ${file.type} 已存在且代码不同，保留目标宿主版本。`,
            ),
          );
        }
        continue;
      }
      try {
        const saved = await this.materials.create({
          type: file.type,
          name: file.name,
          manifest: { ...file.manifest },
          code: file.code,
        });
        installedMaterials.push(saved.type);
        existing.set(saved.type, saved);
      } catch (error) {
        warnings.push(
          warning(
            'MATERIAL_INSTALL_FAILED',
            `在线组件 ${file.type} 安装失败：${
              error instanceof Error ? error.message : '未知错误'
            }`,
          ),
        );
      }
    }
    return { installedMaterials, reusedMaterials };
  }

  private async cleanupImportedAssets(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      try {
        await this.assets.remove(id);
      } catch (error) {
        this.logger.warn(
          `资产包导入清理素材失败：${id} ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}

function unzipBundle(buffer: Buffer): Map<string, Uint8Array> {
  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(new Uint8Array(buffer));
  } catch {
    throw invalidBundle('资产包不是有效的 zip。');
  }
  const files = new Map<string, Uint8Array>();
  let totalBytes = 0;
  for (const [rawName, data] of Object.entries(unzipped)) {
    if (rawName.endsWith('/')) continue;
    if (!safeBundleEntryName(rawName)) {
      throw new BadRequestException({
        error: 'BUNDLE_ENTRY_INVALID',
        message: `资产包含有非法路径：${rawName}`,
      });
    }
    totalBytes += data.length;
    if (totalBytes > SCREEN_BUNDLE_MAX_UNCOMPRESSED_BYTES) {
      throw new PayloadTooLargeException({
        error: 'BUNDLE_TOO_LARGE',
        message: '资产包解压后体积超过限制。',
      });
    }
    files.set(rawName, data);
  }
  if (files.size === 0 || files.size > SCREEN_BUNDLE_MAX_ENTRIES) {
    throw invalidBundle('资产包文件数量不合法。');
  }
  return files;
}

function readManifest(files: ReadonlyMap<string, Uint8Array>): ScreenBundleManifest {
  const data = files.get(SCREEN_BUNDLE_MANIFEST_FILE);
  if (data === undefined) throw invalidBundle('资产包缺少 bundle.json。');
  const value = readJson(data, SCREEN_BUNDLE_MANIFEST_FILE);
  if (!isRecord(value)) throw invalidBundle('bundle.json 不是对象。');
  if (value.format !== SCREEN_ASSET_BUNDLE_FORMAT) {
    throw invalidBundle('不是 Base Screen 资产包。');
  }
  if (value.version !== SCREEN_ASSET_BUNDLE_VERSION) {
    throw new BadRequestException({
      error: 'BUNDLE_VERSION_UNSUPPORTED',
      message: `不支持的资产包版本：${String(value.version)}。`,
    });
  }
  const source = value.source;
  if (
    !isRecord(source) ||
    typeof source.hostCase !== 'string' ||
    typeof source.screenId !== 'string' ||
    typeof source.screenName !== 'string' ||
    typeof source.revision !== 'number'
  ) {
    throw invalidBundle('bundle.json.source 不完整。');
  }
  if (typeof value.documentFile !== 'string' || !safeBundleEntryName(value.documentFile)) {
    throw invalidBundle('bundle.json.documentFile 不合法。');
  }
  const materials = readMaterialEntries(value.materials);
  const assets = readAssetEntries(value.assets);
  if (materials.length > SCREEN_BUNDLE_MAX_MATERIALS) {
    throw invalidBundle(`在线组件不能超过 ${SCREEN_BUNDLE_MAX_MATERIALS} 个。`);
  }
  if (assets.length > SCREEN_BUNDLE_MAX_ASSETS) {
    throw invalidBundle(`素材不能超过 ${SCREEN_BUNDLE_MAX_ASSETS} 个。`);
  }
  return {
    format: SCREEN_ASSET_BUNDLE_FORMAT,
    version: SCREEN_ASSET_BUNDLE_VERSION,
    exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt : '',
    source: {
      hostCase: source.hostCase,
      screenId: source.screenId,
      screenName: source.screenName,
      revision: source.revision,
    },
    documentFile: value.documentFile,
    materials,
    assets,
    datasets: readDatasetEntries(value.datasets),
    hostMaterials: readHostMaterialEntries(value.hostMaterials),
    missingAssets: Array.isArray(value.missingAssets)
      ? value.missingAssets.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

function readMaterialEntries(value: unknown): ScreenBundleMaterialEntry[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw invalidBundle('bundle.json.materials 必须是数组。');
  return value.map((item) => {
    if (
      !isRecord(item) ||
      typeof item.type !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.file !== 'string' ||
      !safeBundleEntryName(item.file)
    ) {
      throw invalidBundle('bundle.json.materials 条目不完整。');
    }
    return { type: item.type, name: item.name, file: item.file };
  });
}

function readAssetEntries(value: unknown): ScreenBundleAssetEntry[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw invalidBundle('bundle.json.assets 必须是数组。');
  return value.map((item) => {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.mimeType !== 'string' ||
      typeof item.byteSize !== 'number' ||
      typeof item.temporary !== 'boolean' ||
      typeof item.file !== 'string' ||
      !safeBundleEntryName(item.file) ||
      item.byteSize < 0 ||
      item.byteSize > SCREEN_BUNDLE_MAX_ASSET_BYTES
    ) {
      throw invalidBundle('bundle.json.assets 条目不完整。');
    }
    return {
      id: item.id,
      name: item.name,
      mimeType: item.mimeType,
      byteSize: item.byteSize,
      temporary: item.temporary,
      file: item.file,
    };
  });
}

function readDatasetEntries(value: unknown): { datasetId: string }[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw invalidBundle('bundle.json.datasets 必须是数组。');
  return value.map((item) => {
    if (!isRecord(item) || typeof item.datasetId !== 'string') {
      throw invalidBundle('bundle.json.datasets 条目不完整。');
    }
    return { datasetId: item.datasetId };
  });
}

function readHostMaterialEntries(value: unknown): { type: string }[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw invalidBundle('bundle.json.hostMaterials 必须是数组。');
  return value.map((item) => {
    if (!isRecord(item) || typeof item.type !== 'string') {
      throw invalidBundle('bundle.json.hostMaterials 条目不完整。');
    }
    return { type: item.type };
  });
}

function readMaterialFile(
  data: Uint8Array,
  entry: ScreenBundleMaterialEntry,
): ScreenBundleMaterialFile {
  const value = readJson(data, entry.file);
  if (
    !isRecord(value) ||
    typeof value.type !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.code !== 'string' ||
    !isRecord(value.manifest) ||
    value.code.length === 0 ||
    Buffer.byteLength(value.code, 'utf8') > SCREEN_BUNDLE_MAX_MATERIAL_CODE_BYTES ||
    value.type !== entry.type ||
    !value.type.startsWith('host.online.') ||
    value.manifest.type !== value.type
  ) {
    throw invalidBundle(`物料文件 ${entry.file} 不合法。`);
  }
  return {
    type: value.type,
    name: value.name.trim().slice(0, MAX_MATERIAL_NAME) || value.type,
    code: value.code,
    manifest: value.manifest,
  };
}

function readJson(data: Uint8Array, name: string): unknown {
  try {
    return JSON.parse(strFromU8(data)) as unknown;
  } catch {
    throw invalidBundle(`${name} 不是合法 JSON。`);
  }
}

function invalidBundle(message: string): BadRequestException {
  return new BadRequestException({ error: 'BUNDLE_INVALID', message });
}

function warning(code: string, message: string): ScreenBundleWarning {
  return { code, message };
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

function safeFileStem(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .slice(0, 60);
  return cleaned.length === 0 ? 'screen' : cleaned;
}

function formatStamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}`;
}
