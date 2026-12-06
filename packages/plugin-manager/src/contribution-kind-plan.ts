import type {
  BaseScreenPluginBlueprintActionContribution,
  BaseScreenPluginContribution,
  BaseScreenPluginContributionKind,
  BaseScreenPluginDataProcessorContribution,
  BaseScreenPluginDataResourceTypeContribution,
  BaseScreenPluginFragmentContribution,
} from '@base-screen/plugin-core';
import { contributionCapabilityField } from '@base-screen/plugin-core';

/**
 * 贡献类型的 manager 侧解释表。
 *
 * plugin-core 的贡献类型描述符声明「这个 kind 是什么」（字段白名单、身份、handler 字段）；
 * 本表声明「这个 kind 往哪去」——是否进入运行时贡献索引、进入哪个桶、进索引前是否必须先过授权。
 *
 * 键是 plugin-core 导出的 kind 联合类型，所以这张表是**穷尽式**的：新增一种贡献类型而漏了表项，
 * 这里会直接编译失败，而不是在运行期静默漏掉投影。
 */
export type ContributionOfKind<K extends BaseScreenPluginContributionKind> = Extract<
  BaseScreenPluginContribution,
  { readonly kind: K }
>;

export interface ContributionIndexBuckets {
  readonly resourceTypes: Map<string, BaseScreenPluginDataResourceTypeContribution>;
  readonly blueprintActions: Map<string, BaseScreenPluginBlueprintActionContribution>;
  readonly dataProcessors: Map<string, BaseScreenPluginDataProcessorContribution>;
  readonly blueprintCapabilities: Set<string>;
  readonly fragments: Map<string, BaseScreenPluginFragmentContribution>;
}

export interface ContributionKindPlanEntry<K extends BaseScreenPluginContributionKind> {
  /**
   * 该 kind 的贡献必须以声明的能力已获授权为前提才可见（声明 ∩ 批准 ∩ 支持）。
   * blueprintAction、dataProcessor 与 blueprintCapability 适用；dataResourceType 不适用。
   */
  readonly requiresGrant?: boolean;
  /** 不由贡献字段携带的固定能力，例如数据处理器统一要求 data.process。 */
  readonly requiredCapability?: string;
  /** 写入运行时贡献索引的哪个桶；缺省表示该 kind 不进入索引。 */
  readonly index?: (contribution: ContributionOfKind<K>, buckets: ContributionIndexBuckets) => void;
}

export type ContributionKindPlan = {
  readonly [K in BaseScreenPluginContributionKind]: ContributionKindPlanEntry<K>;
};

export const CONTRIBUTION_KIND_PLAN: ContributionKindPlan = {
  material: {},
  command: {},
  dataResourceType: {
    index(contribution, buckets) {
      buckets.resourceTypes.set(contribution.id, contribution);
    },
  },
  blueprintAction: {
    requiresGrant: true,
    index(contribution, buckets) {
      buckets.blueprintActions.set(contribution.id, contribution);
    },
  },
  dataProcessor: {
    requiresGrant: true,
    requiredCapability: 'data.process',
    index(contribution, buckets) {
      buckets.dataProcessors.set(contribution.id, contribution);
    },
  },
  blueprintCapability: {
    requiresGrant: true,
    index(contribution, buckets) {
      buckets.blueprintCapabilities.add(contribution.id);
    },
  },
  panel: {},
  inspectorControl: {},
  // 分片是纯数据、只在作者期展开，不需要能力授权；跨插件同 id 由清单身份冲突拦截。
  fragment: {
    index(contribution, buckets) {
      buckets.fragments.set(contribution.id, contribution);
    },
  },
};

/**
 * 分发到对应 kind 的表项。
 *
 * 唯一的类型断言点：per-kind 的 `index` 回调按各自的贡献类型收窄，而这里的调用方只有联合类型，
 * TypeScript 无法自行关联 `contribution.kind` 与 `CONTRIBUTION_KIND_PLAN[contribution.kind]`。
 * 表本身是穷尽的，所以运行期只可能命中已声明的 kind。
 */
export function planForContribution(
  contribution: BaseScreenPluginContribution,
): ContributionKindPlanEntry<BaseScreenPluginContributionKind> {
  return CONTRIBUTION_KIND_PLAN[
    contribution.kind
  ] as ContributionKindPlanEntry<BaseScreenPluginContributionKind>;
}

/** 返回某项贡献必须在插件清单中声明并由宿主授予的能力。 */
export function requiredCapabilityForContribution(
  contribution: BaseScreenPluginContribution,
): string | undefined {
  const plan = planForContribution(contribution);
  if (plan.requiredCapability !== undefined) return plan.requiredCapability;
  const capabilityField = contributionCapabilityField(contribution.kind);
  if (capabilityField !== undefined) {
    const required = (contribution as unknown as Record<string, unknown>)[capabilityField];
    if (typeof required === 'string') return required;
  }
  return contribution.kind === 'blueprintCapability' ? contribution.id : undefined;
}

/** 按计划表把一项贡献写入索引桶；未配置 `index` 的 kind 静默跳过（不参与投影）。 */
export function indexContribution(
  contribution: BaseScreenPluginContribution,
  grantedCapabilities: readonly string[],
  buckets: ContributionIndexBuckets,
): void {
  const plan = planForContribution(contribution);
  if (plan.index === undefined) return;
  if (plan.requiresGrant === true && !hasGrantedCapability(contribution, grantedCapabilities)) {
    return;
  }
  (plan.index as (c: BaseScreenPluginContribution, b: ContributionIndexBuckets) => void)(
    contribution,
    buckets,
  );
}

/** 该贡献所需能力必须已包含在插件的授权集合中。 */
function hasGrantedCapability(
  contribution: BaseScreenPluginContribution,
  grantedCapabilities: readonly string[],
): boolean {
  const required = requiredCapabilityForContribution(contribution);
  return required !== undefined && grantedCapabilities.includes(required);
}
