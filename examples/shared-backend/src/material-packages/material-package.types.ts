/** 在线物料包（ADR-0090）。代码与 Manifest 都由宿主生成/审核，后端只持久化。 */
export interface MaterialPackageShape {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  readonly code: string;
  readonly manifest: Readonly<Record<string, unknown>>;
  /** L3 隔离代码物料的发布签名（ADR-0117 D11）；非 L3 物料为 undefined。 */
  readonly attestation?: Readonly<Record<string, unknown>>;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface MaterialPackageReference {
  readonly id: string;
  readonly name: string;
}

import type { HostCase } from '../common/host-case';

/**
 * 三个案例宿主各自的线上组件视图（ADR-0119 跨案例隔离）：
 * - `vanilla`：非框架源码包（L1/L2/L3，框架中立）；
 * - `vue`：`vue-sfc` 来源的包 + 框架中立的历史包；
 * - `react`：`react-tsx` 来源的包 + 框架中立的历史包。
 * 永远不返回其他案例的框架包；中立包在三端都可见（ADR-0119 §6：历史 L1/L3 包在 Vue/React
 * 工坊内只读可预览、可插入大屏）。
 */
export type MaterialPackageCase = HostCase;

export const ONLINE_MATERIAL_TYPE_PREFIX = 'host.online.';
export const MAX_MATERIAL_CODE_BYTES = 200 * 1024;
export const MAX_MATERIAL_MANIFEST_BYTES = 64 * 1024;
