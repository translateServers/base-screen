import {
  migrateScreenDocument,
  parseScreenDocument,
  type ScreenDiagnostic,
  type ScreenDocument,
} from 'base-screen/contracts';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { ScreenBundleManifestShape } from '../types';
import { loadHostRuntime } from './host-runtime';

const BUNDLE_FORMAT = 'base-screen.asset-bundle';
const BUNDLE_VERSION = 1;
const MAX_BUNDLE_BYTES = 64 * 1024 * 1024;

export interface ScreenBundlePreview {
  readonly manifest: ScreenBundleManifestShape;
  readonly document: ScreenDocument;
  /** 预览阶段已迁移到当前 canonical；需要时用它上传，避免后端收到旧文档。 */
  readonly normalizedFile: File;
  readonly sourceCase: string;
  readonly screenName: string;
  readonly missingHostMaterials: readonly string[];
  readonly warnings: readonly string[];
}

export type ScreenBundlePreviewResult =
  | { readonly ok: true; readonly preview: ScreenBundlePreview }
  | {
      readonly ok: false;
      readonly message: string;
      readonly diagnostics?: readonly ScreenDiagnostic[];
    };

/**
 * 读取 zip 资产包并做预览级校验。
 *
 * 后端仍只做结构守卫；这里用 contracts 做 canonical 迁移/解析，迁移结果变化时重建 zip，
 * 保证真正上传的 document.json 与预览看到的一致。
 */
export async function previewScreenBundle(file: File): Promise<ScreenBundlePreviewResult> {
  if (file.size > MAX_BUNDLE_BYTES) {
    return { ok: false, message: '资产包不能超过 64 MB。' };
  }
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch {
    return { ok: false, message: '不是有效的 .bsasset.zip 文件。' };
  }
  const manifestBytes = entries['bundle.json'];
  const documentBytes = entries['document.json'];
  if (manifestBytes === undefined || documentBytes === undefined) {
    return { ok: false, message: '资产包缺少 bundle.json 或 document.json。' };
  }
  let manifest: ScreenBundleManifestShape;
  let rawDocument: unknown;
  try {
    manifest = JSON.parse(strFromU8(manifestBytes)) as ScreenBundleManifestShape;
    rawDocument = JSON.parse(strFromU8(documentBytes)) as unknown;
  } catch {
    return { ok: false, message: '资产包里的 JSON 无法解析。' };
  }
  if (manifest.format !== BUNDLE_FORMAT) {
    return { ok: false, message: '不是 Base Screen 资产包。' };
  }
  if (manifest.version !== BUNDLE_VERSION) {
    return { ok: false, message: `不支持的资产包版本：${String(manifest.version)}。` };
  }
  const migrated = migrateScreenDocument(rawDocument);
  if (!migrated.ok) {
    return {
      ok: false,
      message: '大屏文档迁移失败。',
      diagnostics: migrated.diagnostics,
    };
  }
  const parsed = parseScreenDocument(migrated.document);
  if (!parsed.ok) {
    return {
      ok: false,
      message: '大屏文档结构不合法。',
      diagnostics: parsed.diagnostics,
    };
  }
  const document = parsed.value;
  let normalizedFile = file;
  if (JSON.stringify(document) !== JSON.stringify(rawDocument)) {
    entries[manifest.documentFile] = strToU8(JSON.stringify(document, null, 2));
    const zip = zipSync(entries, { level: 6 });
    normalizedFile = new File([zip], file.name, { type: 'application/zip' });
  }

  const hostMaterials = manifest.hostMaterials.map((item) => item.type);
  const missingHostMaterials = await checkRequiredHostMaterials(hostMaterials);
  const warnings: string[] = [];
  for (const missing of manifest.missingAssets) {
    warnings.push(`源宿主缺少素材引用：${missing}`);
  }
  if (missingHostMaterials.length > 0) {
    warnings.push(`当前宿主可能缺少组件：${missingHostMaterials.join('、')}`);
  }
  return {
    ok: true,
    preview: {
      manifest,
      document,
      normalizedFile,
      sourceCase: manifest.source.hostCase,
      screenName: manifest.source.screenName,
      missingHostMaterials,
      warnings,
    },
  };
}

/** 导出下载：文件名与列表卡片展示保持一致。 */
export function downloadScreenBundle(blob: Blob, screenName: string): void {
  const stem =
    screenName
      .trim()
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
      .slice(0, 60) || 'screen';
  const stamp = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  const fileName = `${stem}-${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(
    stamp.getDate(),
  )}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}.bsasset.zip`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * 目标宿主是否真的提供这些物料类型。
 * 只列非在线包类型；在线包由后端安装，不需要 runtime catalog 预判。
 */
export async function checkRequiredHostMaterials(
  types: readonly string[],
): Promise<readonly string[]> {
  if (types.length === 0) return [];
  try {
    const runtime = await loadHostRuntime();
    const available = new Set(runtime.catalog.list().map((entry) => entry.manifest.type));
    return [...new Set(types.filter((type) => !available.has(type)))];
  } catch {
    return [];
  }
}
