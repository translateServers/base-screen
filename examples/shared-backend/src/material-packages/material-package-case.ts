import type { MaterialPackageCase } from './material-package.types';

/**
 * F 级框架源码物料的包头（2026-12-01）：authoring-source 声明来源种类，
 * 四个具名导出（spec/authoringSource/authoringDigest/compiledComponent）齐全才算是这类包。
 * 后端独立实现这份识别逻辑（不依赖前端 component-workshop.ts 的同名函数）——两处各自维护同一份
 * 格式契约，检测用，不解析正文。
 */
const FRAMEWORK_HEADER_PATTERN =
  /^\/\/ base-screen online material \(authoring-source: ([a-z][a-z0-9-]{0,31})\)\r?\n/;
const FRAMEWORK_REQUIRED_EXPORTS: readonly RegExp[] = [
  /\bexport\s+const\s+spec\s*=/,
  /\bexport\s+const\s+authoringSource\s*=/,
  /\bexport\s+const\s+authoringDigest\s*=/,
  /\bexport\s+const\s+compiledComponent\s*=/,
];

/** 不是 F 级框架源码模块时返回 undefined；是的话只读头部声明的来源种类，不解析正文。 */
export function frameworkAuthoringSourceKindOf(code: string): string | undefined {
  const match = FRAMEWORK_HEADER_PATTERN.exec(code);
  if (match === null) return undefined;
  if (!FRAMEWORK_REQUIRED_EXPORTS.every((pattern) => pattern.test(code))) return undefined;
  return match[1];
}

/** 只要出现框架包头就视为框架包（即使导出不完整），避免坏包漏进 vanilla 视图。 */
export function hasFrameworkHeader(code: string): boolean {
  return code.startsWith('// base-screen online material (authoring-source: ');
}

/**
 * 线上组件 → 案例视图（跨案例隔离）：
 * - vanilla：除框架包头以外的包（L1/L2/L3）；
 * - vue：vue-sfc 包 + 框架中立包；
 * - react：react-tsx 包 + 框架中立包。
 *
 * 中立包在三个案例里都给："历史已发布的 L1/L3 包在 Vue/React 工坊内仍可预览、
 * 可插入大屏"，隔离要拦的是"别人的框架产物"，不是历史资产。只读入口由前端按 legacy 判定处理。
 * 坏掉的框架包头（有 header、导出不全）不会漏进任何视图（失败关闭）。
 */
export function packageBelongsToCase(code: string, caseName: MaterialPackageCase): boolean {
  const kind = frameworkAuthoringSourceKindOf(code);
  if (kind === undefined) return !hasFrameworkHeader(code);
  if (caseName === 'vanilla') return false;
  if (caseName === 'vue') return kind === 'vue-sfc';
  return kind === 'react-tsx';
}
