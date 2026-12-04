/**
 * 三个案例宿主（ADR-0119 跨案例隔离）。
 *
 * 线上物料包、大屏文档与组件库数据（草稿 / 组合）都按它隔离：每个宿主只读写自己这一份，
 * 避免在 A 端创建、引用了 A 端独有物料的大屏出现在 B 端而因物料缺失渲染失败。
 */
export const HOST_CASES = ['vanilla', 'vue', 'react'] as const;

export type HostCase = (typeof HOST_CASES)[number];

/** 缺省归属：历史接口未带 case 时按 vanilla 处理，行为与改造前最接近。 */
export const DEFAULT_HOST_CASE: HostCase = 'vanilla';

export function isHostCase(value: unknown): value is HostCase {
  return typeof value === 'string' && (HOST_CASES as readonly string[]).includes(value);
}

/** 把可选值归一为稳定 case：非法或缺失都回落默认端，由上层决定是否需要失败关闭。 */
export function resolveHostCase(value: unknown): HostCase {
  return isHostCase(value) ? value : DEFAULT_HOST_CASE;
}
