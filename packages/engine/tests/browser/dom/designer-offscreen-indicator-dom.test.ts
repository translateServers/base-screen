import { describe, expect, it } from 'vitest';
import {
  DESIGNER_OFFSCREEN_INDICATOR_MARGIN,
  renderDesignerOffscreenIndicator,
  resolveDesignerOffscreenIndicatorPlacement,
} from '../../../src/browser/dom/designer-offscreen-indicator-dom.js';

const VIEWPORT = { width: 800, height: 600 };

class FakeArrow {
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, string> = {};
  ariaLabel = '';
  hidden = true;
}

describe('resolveDesignerOffscreenIndicatorPlacement', () => {
  it('places the arrow on the right edge pointing right for a target to the right', () => {
    const placement = resolveDesignerOffscreenIndicatorPlacement({ x: 2400, y: 300 }, VIEWPORT);

    expect(placement).toBeDefined();
    expect(placement?.x).toBeCloseTo(800 - DESIGNER_OFFSCREEN_INDICATOR_MARGIN, 5);
    expect(placement?.y).toBeCloseTo(300, 5);
    expect(placement?.angle).toBeCloseTo(90, 5);
  });

  it('places the arrow on the top edge pointing up for a target above', () => {
    const placement = resolveDesignerOffscreenIndicatorPlacement({ x: 400, y: -900 }, VIEWPORT);

    expect(placement?.x).toBeCloseTo(400, 5);
    expect(placement?.y).toBeCloseTo(DESIGNER_OFFSCREEN_INDICATOR_MARGIN, 5);
    expect(placement?.angle).toBeCloseTo(0, 5);
  });

  it('returns undefined without a direction or layout', () => {
    expect(
      resolveDesignerOffscreenIndicatorPlacement({ x: 400, y: 300 }, VIEWPORT),
    ).toBeUndefined();
    expect(
      resolveDesignerOffscreenIndicatorPlacement({ x: 900, y: 300 }, { width: 0, height: 0 }),
    ).toBeUndefined();
  });
});

describe('renderDesignerOffscreenIndicator', () => {
  it('shows a labelled, rotated arrow and hides it when the target is gone', () => {
    const arrow = new FakeArrow();

    renderDesignerOffscreenIndicator(arrow as unknown as HTMLButtonElement, {
      componentId: 'label-1',
      componentName: '标题',
      target: { x: 2400, y: 300 },
      viewport: VIEWPORT,
    });

    expect(arrow.hidden).toBe(false);
    expect(arrow.dataset.offscreenArrow).toBe('label-1');
    expect(arrow.ariaLabel).toContain('标题');
    expect(arrow.style.transform).toContain('rotate(90');

    renderDesignerOffscreenIndicator(arrow as unknown as HTMLButtonElement, undefined);

    expect(arrow.hidden).toBe(true);
    expect(arrow.dataset.offscreenArrow).toBeUndefined();
  });
});
