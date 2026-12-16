import { describe, expect, it } from 'vitest';
import {
  clientPointToDesignerCanvasPoint,
  designerCanvasPointToClientPoint,
} from '../../../src/browser/viewport/designer-canvas-coordinates.js';

describe('clientPointToDesignerCanvasPoint', () => {
  it('R3 converts client coordinates through the canvas bounds and zoom', () => {
    expect(
      clientPointToDesignerCanvasPoint({ clientX: 310, clientY: 170 }, { left: 110, top: 70 }, 2),
    ).toEqual({ x: 100, y: 50 });
  });

  it('R3 uses the scaled canvas content edge instead of the outer border edge', () => {
    expect(
      clientPointToDesignerCanvasPoint(
        { clientX: 312, clientY: 174 },
        { borderLeft: 1, borderTop: 2, left: 110, top: 70 },
        2,
      ),
    ).toEqual({ x: 100, y: 50 });
  });
});

describe('designerCanvasPointToClientPoint', () => {
  it('R3 round-trips with the inverse mapping at any zoom', () => {
    const bounds = { borderLeft: 1, borderTop: 2, left: 110, top: 70 };
    const client = designerCanvasPointToClientPoint({ x: 100, y: 50 }, bounds, 2);

    expect(client).toEqual({ clientX: 312, clientY: 174 });
    expect(clientPointToDesignerCanvasPoint(client, bounds, 2)).toEqual({ x: 100, y: 50 });
  });

  it('R3 trusts the transformed canvas rect and does not apply pan twice', () => {
    // 画布平移后 getBoundingClientRect 已左移 600：画布原点就在 clientX 100 处，
    // 不能再叠加 viewport offset，否则箭头会多偏 600px。
    const panned = { left: 100, top: 0 };
    expect(designerCanvasPointToClientPoint({ x: 0, y: 0 }, panned, 1)).toEqual({
      clientX: 100,
      clientY: 0,
    });
  });
});
