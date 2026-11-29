import type {
  BaseScreenPluginBlueprintActionContribution,
  BaseScreenRuntimeContributionIndex,
} from '@base-screen/plugin-core';
import { describe, expect, it, vi } from 'vitest';
import {
  hasDesignerBlueprintCapability,
  isDesignerBlueprintHostActionDeclared,
  listDesignerBlueprintHostActions,
} from '../../../../src/common/operations/blueprint/designer-blueprint-capabilities.js';

function index(
  overrides: Partial<BaseScreenRuntimeContributionIndex> = {},
): BaseScreenRuntimeContributionIndex {
  return {
    getResourceType: () => undefined,
    hasBlueprintCapability: () => false,
    ...overrides,
  };
}

const ACTION: BaseScreenPluginBlueprintActionContribution = {
  kind: 'blueprintAction',
  id: 'open-detail',
  name: '打开详情',
  payloadSchema: { kind: 'object', properties: {}, required: [] },
  requiredCapability: 'blueprint.action.open-detail',
};

describe('hasDesignerBlueprintCapability', () => {
  it('fails closed when the host has no runtime contribution index', () => {
    expect(hasDesignerBlueprintCapability(undefined, 'blueprint.workbench')).toBe(false);
  });

  it('forwards the capability id and reports the granted decision', () => {
    const hasBlueprintCapability = vi.fn((capability: string) => capability === 'granted');
    const contributions = index({ hasBlueprintCapability });
    expect(hasDesignerBlueprintCapability(contributions, 'granted')).toBe(true);
    expect(hasDesignerBlueprintCapability(contributions, 'denied')).toBe(false);
    expect(hasBlueprintCapability).toHaveBeenCalledWith('granted');
    expect(hasBlueprintCapability).toHaveBeenCalledWith('denied');
  });

  it('treats only a literal true as granted', () => {
    // 宿主若返回 truthy 的非布尔值（旧版实现或伪造索引），不得据此放行。
    const contributions = index({
      hasBlueprintCapability: () => 1 as unknown as boolean,
    });
    expect(hasDesignerBlueprintCapability(contributions, 'blueprint.workbench')).toBe(false);
  });

  it('fails closed when the index throws', () => {
    const contributions = index({
      hasBlueprintCapability: () => {
        throw new Error('index exploded');
      },
    });
    expect(hasDesignerBlueprintCapability(contributions, 'blueprint.workbench')).toBe(false);
  });
});

describe('listDesignerBlueprintHostActions', () => {
  it('returns an empty list when the index is missing or cannot enumerate actions', () => {
    expect(listDesignerBlueprintHostActions(undefined)).toEqual([]);
    expect(listDesignerBlueprintHostActions(index())).toEqual([]);
  });

  it('projects declared actions to the author-facing option shape', () => {
    expect(
      listDesignerBlueprintHostActions(index({ listBlueprintActions: () => [ACTION] })),
    ).toEqual([{ actionId: 'open-detail', name: '打开详情', available: true }]);
  });

  it('degrades to an empty list instead of breaking the author surface', () => {
    expect(
      listDesignerBlueprintHostActions(
        index({
          listBlueprintActions: () => {
            throw new Error('plugin index corrupted');
          },
        }),
      ),
    ).toEqual([]);
  });
});

describe('isDesignerBlueprintHostActionDeclared', () => {
  it('fails closed without an index or without the optional lookup', () => {
    expect(isDesignerBlueprintHostActionDeclared(undefined, 'open-detail')).toBe(false);
    expect(isDesignerBlueprintHostActionDeclared(index(), 'open-detail')).toBe(false);
  });

  it('reports declared and undeclared actions by lookup result', () => {
    const contributions = index({
      getBlueprintAction: (actionId) => (actionId === ACTION.id ? ACTION : undefined),
    });
    expect(isDesignerBlueprintHostActionDeclared(contributions, 'open-detail')).toBe(true);
    expect(isDesignerBlueprintHostActionDeclared(contributions, 'missing')).toBe(false);
  });

  it('fails closed when the lookup throws', () => {
    expect(
      isDesignerBlueprintHostActionDeclared(
        index({
          getBlueprintAction: () => {
            throw new Error('index exploded');
          },
        }),
        'open-detail',
      ),
    ).toBe(false);
  });
});
