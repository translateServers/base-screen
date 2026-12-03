import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { MaterialPackage as MaterialPackageRecord } from '../generated/prisma-client';
import { PrismaService } from '../prisma/prisma.service';
import type { SaveMaterialPackageDto, UpdateMaterialPackageDto } from './dto/material-package.dto';
import { ONLINE_MATERIAL_TYPE_PATTERN } from './dto/material-package.dto';
import type { MaterialAttestation } from './material-attestation.service';
import { MaterialAttestationService } from './material-attestation.service';
import {
  MAX_MATERIAL_CODE_BYTES,
  MAX_MATERIAL_MANIFEST_BYTES,
  type MaterialPackageCase,
  type MaterialPackageReference,
  type MaterialPackageShape,
  ONLINE_MATERIAL_TYPE_PREFIX,
} from './material-package.types';

const TAG_NAME_PATTERN = /^[a-z][a-z0-9._-]*-[a-z0-9._-]+$/;
/** L3 隔离代码物料的包代码里有这一行（ADR-0117 §3.6）；检测用，不解析规格。 */
const ISOLATED_SOURCE_EXPORT = /\bexport\s+const\s+source\s*=/;
/**
 * F 级框架源码物料的包头（ADR-0119 §3.4，2026-12-01 方向 A）：authoring-source 声明来源种类，
 * 四个具名导出（spec/authoringSource/authoringDigest/compiledComponent）齐全才算是这类包。
 * 后端独立实现这份识别逻辑（不依赖前端 component-workshop.ts 的同名函数）——两处各自维护同一份
 * 格式契约，检测用，不解析正文，与仓库现有对 ISOLATED_SOURCE_EXPORT / SPEC_MODULE_HEADER 的处理方式一致。
 */
const FRAMEWORK_HEADER_PATTERN =
  /^\/\/ base-screen online material \(authoring-source: ([a-z][a-z0-9-]{0,31})\)\r?\n/;
const FRAMEWORK_REQUIRED_EXPORTS: readonly RegExp[] = [
  /\bexport\s+const\s+spec\s*=/,
  /\bexport\s+const\s+authoringSource\s*=/,
  /\bexport\s+const\s+authoringDigest\s*=/,
  /\bexport\s+const\s+compiledComponent\s*=/,
];
const SPEC_BEGIN = '/*spec:begin*/';
const SPEC_END = '/*spec:end*/';
const AUTHORING_SOURCE_BEGIN = '/*authoring-source:begin*/';
const AUTHORING_SOURCE_END = '/*authoring-source:end*/';
const AUTHORING_DIGEST_BEGIN = '/*authoring-digest:begin*/';
const AUTHORING_DIGEST_END = '/*authoring-digest:end*/';
const COMPILED_COMPONENT_BEGIN = '/*compiled-component:begin*/';
const COMPILED_COMPONENT_END = '/*compiled-component:end*/';
const AUTHORING_DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;
/**
 * 发布审计记录里的编译器身份（ADR-0119 §3.6）。与各案例 `package.json` 的锁定版本保持一致；
 * 升级编译器时同步这里（这是审计事实，不是包格式里的版本字段）。
 */
/**
 * 发布审计记录里的编译器身份（ADR-0119 §3.6）。与各案例 `package.json` 的锁定版本保持一致；
 * 升级编译器时同步这里（这是审计事实，不是包格式里的版本字段）。包格式本身对来源种类开放，
 * 新增适配器只需在这里登记自己的编译器身份，不需要改包头解析。
 */
const FRAMEWORK_TOOLCHAINS: ReadonlyMap<string, string> = new Map([
  ['vue-sfc', '@vue/compiler-sfc@3.5.40'],
  ['react-tsx', 'typescript@5.9.3'],
]);
/**
 * compiledComponent 在宿主 realm 同步执行（F 与 L1 同一信任级别，ADR-0119 §3.1），不像 L3 那样有
 * 沙箱兜底；前端编译器已经拒绝这些模式（ADR-0119 §3.2），但后端不能只信任前端——直接 POST 绕开
 * 编译器也能把危险代码写进 compiledComponent，所以这里独立复核，命中即拒绝发布，不是仅警告。
 */
const FRAMEWORK_DANGEROUS_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/\bimport\s/, '裸 import 语句'],
  [/\bimport\s*\(/, '动态 import()'],
  [/\brequire\s*\(/, 'require'],
  [/\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(/, 'eval / Function'],
  [/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/, '网络请求'],
  [/\b(?:localStorage|sessionStorage|indexedDB)\b|document\.cookie/, '浏览器存储读写'],
  [/\bpostMessage\s*\(|\bwindow\.(?:parent|top)\b/, '直接向页面发消息'],
];
/**
 * 组件工坊的规格模块（ADR-0105 / ADR-0116）：首行是固定标记，导出 `spec`（代码物料另导出 `render`，
 * L2 模板物料只有 `spec`）。宿主按规格加载，没有 default export。标记与宿主 `component-workshop.ts` 一致。
 */
const SPEC_MODULE_HEADER = '// base-screen spec material module (ADR-0105)';
const MAX_NAME_LENGTH = 80;

/** 不是 F 级框架源码模块时返回 undefined；是的话只读头部声明的来源种类，不解析正文。 */
function frameworkAuthoringSourceKindOf(code: string): string | undefined {
  const match = FRAMEWORK_HEADER_PATTERN.exec(code);
  if (match === null) return undefined;
  if (!FRAMEWORK_REQUIRED_EXPORTS.every((pattern) => pattern.test(code))) return undefined;
  return match[1];
}

/** 只要出现框架包头就视为框架包（即使导出不完整），避免坏包漏进 vanilla 视图。 */
function hasFrameworkHeader(code: string): boolean {
  return code.startsWith('// base-screen online material (authoring-source: ');
}

/**
 * 线上组件 → 案例视图（ADR-0119 跨案例隔离）：
 * - vanilla：除框架包头以外的包（L1/L2/L3）；
 * - vue：vue-sfc 包 + 框架中立包；
 * - react：react-tsx 包 + 框架中立包。
 *
 * 中立包在三个案例里都给：ADR-0119 §6 要求"历史已发布的 L1/L3 包在 Vue/React 工坊内仍可预览、
 * 可插入大屏"，隔离要拦的是"别人的框架产物"，不是历史资产。只读入口由前端按 legacy 判定处理。
 * 坏掉的框架包头（有 header、导出不全）不会漏进任何视图（失败关闭）。
 */
function packageBelongsToCase(code: string, caseName: MaterialPackageCase): boolean {
  const kind = frameworkAuthoringSourceKindOf(code);
  if (kind === undefined) return !hasFrameworkHeader(code);
  if (caseName === 'vanilla') return false;
  if (caseName === 'vue') return kind === 'vue-sfc';
  return kind === 'react-tsx';
}

/** 按标记原样取出一个 JSON 字符串段，不执行；取不出或不是字符串时返回 undefined。 */
function extractFrameworkJsonString(code: string, begin: string, end: string): string | undefined {
  const start = code.indexOf(begin);
  const endIndex = start < 0 ? -1 : code.lastIndexOf(end);
  if (start < 0 || endIndex < start) return undefined;
  try {
    const value: unknown = JSON.parse(code.slice(start + begin.length, endIndex));
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * F 级包的规范重建校验（ADR-0119 §3.4）：按标记切段、原样拼装，重建结果必须与原文逐字相同
 * （任何夹带都拒绝），并核对 `authoringDigest === sha256(authoringSource)`。全程不执行包里任何内容。
 */
function verifyFrameworkPackage(
  code: string,
  kind: string,
): { readonly compiledComponent: string } | { readonly message: string } {
  const specStart = code.indexOf(SPEC_BEGIN);
  const specEnd = code.lastIndexOf(SPEC_END);
  if (specStart < 0 || specEnd < specStart)
    return { message: '框架源码物料的包里没有可读的规格段。' };
  let parsedSpec: unknown;
  try {
    parsedSpec = JSON.parse(code.slice(specStart + SPEC_BEGIN.length, specEnd));
  } catch {
    return { message: '框架源码物料的规格段不是合法 JSON。' };
  }
  const authoringSource = extractFrameworkJsonString(
    code,
    AUTHORING_SOURCE_BEGIN,
    AUTHORING_SOURCE_END,
  );
  const authoringDigest = extractFrameworkJsonString(
    code,
    AUTHORING_DIGEST_BEGIN,
    AUTHORING_DIGEST_END,
  );
  const compiledComponent = extractFrameworkJsonString(
    code,
    COMPILED_COMPONENT_BEGIN,
    COMPILED_COMPONENT_END,
  );
  if (authoringSource === undefined || authoringSource.trim() === '') {
    return { message: '框架源码物料缺少可读的来源文本。' };
  }
  if (authoringDigest === undefined || !AUTHORING_DIGEST_PATTERN.test(authoringDigest)) {
    return { message: '框架源码物料的摘要格式不合法（应为 sha256:<64 位十六进制>）。' };
  }
  if (compiledComponent === undefined || compiledComponent.trim() === '') {
    return { message: '框架源码物料缺少可读的编译产物文本。' };
  }
  const actualDigest = `sha256:${createHash('sha256').update(authoringSource, 'utf8').digest('hex')}`;
  if (actualDigest !== authoringDigest) {
    return { message: '框架源码物料的来源摘要与来源文本不一致。' };
  }
  const rebuilt =
    `// base-screen online material (authoring-source: ${kind})\n` +
    `export const spec = ${SPEC_BEGIN}${JSON.stringify(parsedSpec)}${SPEC_END};\n` +
    `export const authoringSource = ${AUTHORING_SOURCE_BEGIN}${JSON.stringify(authoringSource)}${AUTHORING_SOURCE_END};\n` +
    `export const authoringDigest = ${AUTHORING_DIGEST_BEGIN}${JSON.stringify(authoringDigest)}${AUTHORING_DIGEST_END};\n` +
    `export const compiledComponent = ${COMPILED_COMPONENT_BEGIN}${JSON.stringify(compiledComponent)}${COMPILED_COMPONENT_END};\n`;
  if (rebuilt !== code) {
    return { message: '框架源码物料的包不是规范格式（可能被改动或夹带额外代码）。' };
  }
  return { compiledComponent };
}

/** 命中即返回触发原因（中文标签）；未命中任何危险模式时返回 undefined。 */
function scanFrameworkCompiledComponent(compiledComponent: string): string | undefined {
  for (const [pattern, label] of FRAMEWORK_DANGEROUS_PATTERNS) {
    if (pattern.test(compiledComponent)) return label;
  }
  return undefined;
}

@Injectable()
export class MaterialPackagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attestation: MaterialAttestationService,
  ) {}

  /**
   * 按案例宿主过滤线上组件（ADR-0119 跨案例隔离）：框架包只回到自己的案例，框架中立的
   * L1/L2/L3 三个案例都可见（历史资产在 Vue/React 里只读可预览、可插入）。
   */
  async listCase(caseName: MaterialPackageCase): Promise<readonly MaterialPackageShape[]> {
    const rows = await this.prisma.materialPackage.findMany({ orderBy: { updatedAt: 'desc' } });
    return rows.filter((row) => packageBelongsToCase(row.code, caseName)).map(toShape);
  }

  async create(dto: SaveMaterialPackageDto): Promise<MaterialPackageShape> {
    const manifest = normalizeManifest(dto);
    const existing = await this.prisma.materialPackage.findUnique({ where: { type: dto.type } });
    if (existing !== null) {
      throw new ConflictException({
        error: 'MATERIAL_TYPE_EXISTS',
        message: '该物料类型已存在；请编辑已有机型或换一个类型。',
      });
    }
    const attestation = this.signIfCodeBearing(dto.code, dto.attestationMeta);
    const row = await this.prisma.materialPackage.create({
      data: {
        type: dto.type,
        name: dto.name.trim(),
        code: dto.code,
        manifest: JSON.stringify(manifest),
        attestation: attestation === undefined ? null : JSON.stringify(attestation),
      },
    });
    return toShape(row);
  }

  async update(id: string, dto: UpdateMaterialPackageDto): Promise<MaterialPackageShape> {
    const row = await this.findRow(id);
    if (dto.type !== row.type) {
      throw new BadRequestException({
        error: 'MATERIAL_TYPE_IMMUTABLE',
        message: '物料类型是文档身份，创建后不可修改。',
      });
    }
    if (dto.revision !== row.revision) {
      throw new ConflictException({
        error: 'REVISION_CONFLICT',
        message: '该物料包已被其他人更新，请刷新后重试。',
      });
    }
    const manifest = normalizeManifest(dto);
    const attestation = this.signIfCodeBearing(dto.code, dto.attestationMeta);
    const updated = await this.prisma.materialPackage.update({
      where: { id },
      data: {
        name: dto.name.trim(),
        code: dto.code,
        manifest: JSON.stringify(manifest),
        attestation: attestation === undefined ? null : JSON.stringify(attestation),
        revision: { increment: 1 },
      },
    });
    return toShape(updated);
  }

  async setVisibility(id: string, visible: boolean): Promise<MaterialPackageShape> {
    const row = await this.findRow(id);
    const manifest = readManifest(row);
    const updated = await this.prisma.materialPackage.update({
      where: { id },
      data: {
        manifest: JSON.stringify({ ...manifest, libraryVisible: visible }),
        revision: { increment: 1 },
      },
    });
    return toShape(updated);
  }

  async remove(id: string): Promise<{ readonly deleted: true; readonly id: string }> {
    const row = await this.findRow(id);
    const references = await this.screenReferences(row.type);
    if (references.length > 0) {
      throw new ConflictException({
        error: 'MATERIAL_IN_USE',
        message: '该物料仍被大屏引用，建议先下架（libraryVisible: false）而不是删除。',
        refScreens: references,
      });
    }
    await this.prisma.materialPackage.delete({ where: { id } });
    return { deleted: true, id };
  }

  /** 供 `GET /material-packages/public-key` 转发，不单独开路由到签名服务。 */
  publicKeyJwk(): Record<string, unknown> {
    return this.attestation.publicKeyJwk();
  }

  /** 文档里的 `component.type` 是物料引用的唯一依据。 */
  async screenReferences(materialType: string): Promise<readonly MaterialPackageReference[]> {
    const screens = await this.prisma.screen.findMany({
      select: { id: true, name: true, document: true },
    });
    const references: MaterialPackageReference[] = [];
    for (const screen of screens) {
      let document: unknown;
      try {
        document = JSON.parse(screen.document);
      } catch {
        continue;
      }
      if (documentReferencesType(document, materialType)) {
        references.push({ id: screen.id, name: screen.name });
      }
    }
    return references;
  }

  /**
   * 对 L3 隔离代码物料与 F 级框架源码物料签名（ADR-0117 D11；ADR-0119 §3.5 扩展）——两者都是
   * 「代码以文本形式存在包里，需要留痕」的物料；L2 规格物料和手写 L1 渲染函数不签（没有独立的
   * 源码文本可留痕）。发布一律人工点按钮，所以审核人固定为 `component-workshop`，模型/提示哈希
   * 只在「让智能体起草」后发布时由前端带上（S5；F 级不接受智能体起草，ADR-0119 §3.1，这里永远为空）。
   */
  private signIfCodeBearing(
    code: string,
    meta: { readonly model?: string; readonly promptHash?: string } | undefined,
  ): MaterialAttestation | undefined {
    const frameworkKind = frameworkAuthoringSourceKindOf(code);
    if (!ISOLATED_SOURCE_EXPORT.test(code) && frameworkKind === undefined) {
      return undefined;
    }
    // 编译器身份只对 F 级记录（L3 没有编译步骤）；未登记的新适配器不编造身份。
    const toolchain =
      frameworkKind === undefined ? undefined : FRAMEWORK_TOOLCHAINS.get(frameworkKind);
    return this.attestation.sign({
      code,
      reviewer: 'component-workshop',
      ...(meta?.model === undefined ? {} : { model: meta.model }),
      ...(meta?.promptHash === undefined ? {} : { promptHash: meta.promptHash }),
      ...(toolchain === undefined ? {} : { toolchain }),
    });
  }

  private async findRow(id: string): Promise<MaterialPackageRecord> {
    const row = await this.prisma.materialPackage.findUnique({ where: { id } });
    if (row === null) {
      throw new NotFoundException({
        error: 'MATERIAL_PACKAGE_NOT_FOUND',
        message: '在线物料包不存在或已被删除。',
      });
    }
    return row;
  }
}

function normalizeManifest(dto: SaveMaterialPackageDto): Readonly<Record<string, unknown>> {
  if (
    !ONLINE_MATERIAL_TYPE_PATTERN.test(dto.type) ||
    !dto.type.startsWith(ONLINE_MATERIAL_TYPE_PREFIX)
  ) {
    throw new BadRequestException({
      error: 'MATERIAL_TYPE_RESERVED',
      message: '在线物料类型必须使用 host.online.* 命名空间。',
    });
  }
  if (dto.name.trim().length === 0 || dto.name.trim().length > MAX_NAME_LENGTH) {
    throw new BadRequestException({
      error: 'MATERIAL_MANIFEST_INVALID',
      message: `物料名称必须为 1..${MAX_NAME_LENGTH} 个字符。`,
    });
  }
  const manifest = dto.manifest;
  if (
    manifest.type !== dto.type ||
    manifest.name !== dto.name.trim() ||
    typeof manifest.tagName !== 'string' ||
    !TAG_NAME_PATTERN.test(manifest.tagName)
  ) {
    throw new BadRequestException({
      error: 'MATERIAL_MANIFEST_INVALID',
      message: 'Manifest 的 type / name / tagName 与物料包不一致或格式非法。',
    });
  }
  const manifestText = JSON.stringify(manifest);
  if (Buffer.byteLength(manifestText, 'utf8') > MAX_MATERIAL_MANIFEST_BYTES) {
    throw new BadRequestException({
      error: 'MATERIAL_MANIFEST_TOO_LARGE',
      message: 'Manifest 超过 64 KiB。',
    });
  }
  if (Buffer.byteLength(dto.code, 'utf8') > MAX_MATERIAL_CODE_BYTES) {
    throw new BadRequestException({
      error: 'MATERIAL_CODE_TOO_LARGE',
      message: 'ESM 代码超过 200 KiB。',
    });
  }
  const frameworkKind = frameworkAuthoringSourceKindOf(dto.code);
  if (
    !isSpecMaterialModule(dto.code) &&
    frameworkKind === undefined &&
    !/\bexport\s+default\b/.test(dto.code)
  ) {
    throw new BadRequestException({
      error: 'MATERIAL_CODE_INVALID',
      message:
        'ESM 代码必须 default export Custom Element 构造器，或是组件工坊的规格模块（导出 spec），' +
        '或是框架源码物料的包（导出 spec/authoringSource/authoringDigest/compiledComponent）。',
    });
  }
  if (frameworkKind !== undefined) {
    const verified = verifyFrameworkPackage(dto.code, frameworkKind);
    if ('message' in verified) {
      throw new BadRequestException({
        error: 'MATERIAL_CODE_INVALID',
        message: verified.message,
      });
    }
    const dangerous = scanFrameworkCompiledComponent(verified.compiledComponent);
    if (dangerous !== undefined) {
      throw new BadRequestException({
        error: 'MATERIAL_CODE_DANGEROUS',
        message: `框架源码物料的编译产物包含危险调用（${dangerous}），拒绝发布（ADR-0119 §3.6）。`,
      });
    }
  }
  return { ...manifest, libraryVisible: manifest.libraryVisible !== false };
}

function readManifest(row: MaterialPackageRecord): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(row.manifest);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function readAttestation(row: MaterialPackageRecord): Record<string, unknown> | undefined {
  if (row.attestation === null || row.attestation === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(row.attestation);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function documentReferencesType(value: unknown, materialType: string): boolean {
  if (Array.isArray(value)) return value.some((item) => documentReferencesType(item, materialType));
  if (value === null || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (record.type === materialType) return true;
  return Object.values(record).some((child) => documentReferencesType(child, materialType));
}

function toShape(row: MaterialPackageRecord): MaterialPackageShape {
  const attestation = readAttestation(row);
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    code: row.code,
    manifest: readManifest(row),
    revision: row.revision,
    ...(attestation === undefined ? {} : { attestation }),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function isSpecMaterialModule(code: string): boolean {
  return code.startsWith(SPEC_MODULE_HEADER) && /\bexport\s+const\s+spec\s*=/.test(code);
}
