import { describe, expect, it } from 'vitest';
import {
  DESIGNER_SMART_GUIDE_THRESHOLD,
  DESIGNER_SNAP_REACH,
  type DesignerSelectionSnapBounds,
} from '../../../src/browser/viewport/designer-canvas-aids-types.js';
import { resolveDesignerSnapTuning } from '../../../src/browser/viewport/designer-snap-tuning.js';

// 基础邻近范围（180px）在 zoom=1 下的密度窗口半径：四周各扩 2 倍基础范围。
const WINDOW_RADIUS = DESIGNER_SNAP_REACH * 2;

function box(left: number, top: number, size = 100): DesignerSelectionSnapBounds {
  return { left, top, right: left + size, bottom: top + size };
}

/** 在焦点窗口内等距铺 `count` 个邻居（间距 16px，保证全部落在窗口内）。 */
function neighbours(count: number, size = 8): DesignerSelectionSnapBounds[] {
  return Array.from({ length: count }, (_, index) => box(index * 16, 200, size));
}

const focus = box(0, 0);

describe('resolveDesignerSnapTuning', () => {
  it('keeps the base threshold and reach when no drag geometry is known', () => {
    expect(resolveDesignerSnapTuning(neighbours(40), undefined, 1)).toEqual({
      threshold: DESIGNER_SMART_GUIDE_THRESHOLD,
      reach: DESIGNER_SNAP_REACH,
    });
  });

  it('returns the base values while the selection has at most four components', () => {
    const dense = neighbours(4);
    expect(resolveDesignerSnapTuning(dense, focus, 1)).toEqual({
      threshold: DESIGNER_SMART_GUIDE_THRESHOLD,
      reach: DESIGNER_SNAP_REACH,
    });
  });

  it('ignores components that sit outside the density window', () => {
    // 组件总数远超阈值，但全部落在窗口外（右边界之外），邻居计数仍为 0。
    const far = Array.from({ length: 30 }, (_, index) =>
      box(focus.right + WINDOW_RADIUS + 1 + index, 200, 4),
    );
    expect(resolveDesignerSnapTuning(far, focus, 1)).toEqual({
      threshold: DESIGNER_SMART_GUIDE_THRESHOLD,
      reach: DESIGNER_SNAP_REACH,
    });
  });

  it('counts a component that touches the window border as a neighbour', () => {
    // 5 个组件贴住左右边界（`right === focus.left - radius` / `left === focus.right + radius`），
    // 恰好把邻居数推到下一个档位；再加同样数量的窗外组件，确认它们不参与计数。
    const outside = Array.from({ length: 5 }, (_, index) =>
      box(focus.left - WINDOW_RADIUS - 10 - index, 200, 4),
    );
    const onBorder = Array.from({ length: 5 }, (_, index) =>
      index % 2 === 0
        ? box(focus.left - WINDOW_RADIUS, 200 + index * 16, 4)
        : box(focus.right + WINDOW_RADIUS - 4, 200 + index * 16, 4),
    );
    const sparse = resolveDesignerSnapTuning(outside, focus, 1);
    const touched = resolveDesignerSnapTuning([...outside, ...onBorder], focus, 1);
    expect(sparse).toEqual({
      threshold: DESIGNER_SMART_GUIDE_THRESHOLD,
      reach: DESIGNER_SNAP_REACH,
    });
    // 邻居刚过 CROWDING_START，密度只被平滑推进一小步，因此必然小于基础值。
    expect(touched.threshold).toBeLessThan(DESIGNER_SMART_GUIDE_THRESHOLD);
    expect(touched.reach).toBeLessThan(DESIGNER_SNAP_REACH);
  });

  it('hits the documented floors once fourteen neighbours fill the window', () => {
    const tuning = resolveDesignerSnapTuning(neighbours(14), focus, 1);
    expect(tuning.threshold).toBeCloseTo(3.6, 6);
    expect(tuning.reach).toBeCloseTo(81, 6);
  });

  it('never tightens past the floors no matter how crowded the canvas gets', () => {
    const packed = resolveDesignerSnapTuning(neighbours(60, 4), focus, 1);
    expect(packed.threshold).toBeCloseTo(3.6, 6);
    expect(packed.reach).toBeCloseTo(81, 6);
  });

  it('eases from the base values to the floors monotonically as density grows', () => {
    const samples = [5, 6, 8, 10, 12, 14].map((count) =>
      resolveDesignerSnapTuning(neighbours(count), focus, 1),
    );
    for (let index = 1; index < samples.length; index += 1) {
      expect(samples[index]!.threshold).toBeLessThanOrEqual(samples[index - 1]!.threshold);
      expect(samples[index]!.reach).toBeLessThanOrEqual(samples[index - 1]!.reach);
    }
    // 中点（neighbours = 9 → smoothstep(0.5) = 0.5）落在基础值与下限的正中间。
    expect(resolveDesignerSnapTuning(neighbours(9), focus, 1).threshold).toBeCloseTo(4.8, 6);
    expect(resolveDesignerSnapTuning(neighbours(9), focus, 1).reach).toBeCloseTo(130.5, 6);
  });

  it('converts the base parameters by zoom but keeps the density window in screen space', () => {
    // zoom = 2：基础阈值/范围减半，但窗口半径也按基础范围换算 → 仍是屏幕上的 360px。
    const densest = resolveDesignerSnapTuning(neighbours(14), focus, 2);
    expect(densest.threshold).toBeCloseTo(1.8, 6);
    expect(densest.reach).toBeCloseTo(40.5, 6);
    const sparse = resolveDesignerSnapTuning(neighbours(4), focus, 2);
    expect(sparse.threshold).toBeCloseTo(DESIGNER_SMART_GUIDE_THRESHOLD / 2, 6);
    expect(sparse.reach).toBeCloseTo(DESIGNER_SNAP_REACH / 2, 6);
    // 窗口按文档坐标收缩到 180：屏幕坐标 400 处的组件不再算邻居。
    const far = Array.from({ length: 10 }, (_, index) => box(400 + index * 8, 200, 4));
    const unaffected = resolveDesignerSnapTuning(far, focus, 2);
    expect(unaffected.threshold).toBeCloseTo(DESIGNER_SMART_GUIDE_THRESHOLD / 2, 6);
    expect(unaffected.reach).toBeCloseTo(DESIGNER_SNAP_REACH / 2, 6);
  });

  it('stays finite when zoom collapses to zero', () => {
    const tuning = resolveDesignerSnapTuning(neighbours(14), focus, 0);
    expect(Number.isFinite(tuning.threshold)).toBe(true);
    expect(Number.isFinite(tuning.reach)).toBe(true);
    expect(tuning.threshold).toBeGreaterThan(0);
  });
});
