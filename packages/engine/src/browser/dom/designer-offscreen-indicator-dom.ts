import { DESIGNER_UI_TEXT } from '../../common/ui-text/designer-ui-text.js';

/** 箭头中心与视窗边缘的最小间距（px），避免半颗按钮压在画布与面板交界上。 */
export const DESIGNER_OFFSCREEN_INDICATOR_MARGIN = 28;

export interface DesignerOffscreenIndicatorInput {
  readonly componentId: string;
  readonly componentName: string;
  /** 目标中心相对视口内边距盒的坐标（px）。 */
  readonly target: { readonly x: number; readonly y: number };
  readonly viewport: { readonly width: number; readonly height: number };
}

export interface DesignerOffscreenIndicatorPlacement {
  readonly x: number;
  readonly y: number;
  /** 0 表示朝上，顺时针为正；用于旋转向上箭头图标。 */
  readonly angle: number;
}

/**
 * 视野外的目标到视窗边缘的落点：从视窗中心沿目标方向射线，夹到内缩后的矩形边界。
 * 视窗未布局或目标恰好与中心重合时返回 undefined（没有可靠方向）。
 */
export function resolveDesignerOffscreenIndicatorPlacement(
  target: { readonly x: number; readonly y: number },
  viewport: { readonly width: number; readonly height: number },
): DesignerOffscreenIndicatorPlacement | undefined {
  const { width, height } = viewport;
  if (!(width > 0 && height > 0)) return undefined;
  const centerX = width / 2;
  const centerY = height / 2;
  const dx = target.x - centerX;
  const dy = target.y - centerY;
  if (Math.abs(dx) < Number.EPSILON && Math.abs(dy) < Number.EPSILON) return undefined;
  const halfWidth = Math.max(1, centerX - DESIGNER_OFFSCREEN_INDICATOR_MARGIN);
  const halfHeight = Math.max(1, centerY - DESIGNER_OFFSCREEN_INDICATOR_MARGIN);
  // 分量为零的轴不会限制射线，用 Infinity 让 min 只由另一轴决定。
  const scaleX = dx === 0 ? Number.POSITIVE_INFINITY : halfWidth / Math.abs(dx);
  const scaleY = dy === 0 ? Number.POSITIVE_INFINITY : halfHeight / Math.abs(dy);
  const scale = Math.min(scaleX, scaleY);
  return {
    x: centerX + dx * scale,
    y: centerY + dy * scale,
    angle: (Math.atan2(dx, -dy) * 180) / Math.PI,
  };
}

export function renderDesignerOffscreenIndicator(
  indicator: HTMLButtonElement | undefined,
  input: DesignerOffscreenIndicatorInput | undefined,
): void {
  if (indicator === undefined) return;
  const placement =
    input === undefined
      ? undefined
      : resolveDesignerOffscreenIndicatorPlacement(input.target, input.viewport);
  if (input === undefined || placement === undefined) {
    if (!indicator.hidden) indicator.hidden = true;
    delete indicator.dataset.offscreenArrow;
    delete indicator.dataset.tip;
    return;
  }
  const label = DESIGNER_UI_TEXT.offscreenTarget(input.componentName);
  indicator.dataset.offscreenArrow = input.componentId;
  indicator.dataset.tip = label;
  indicator.ariaLabel = label;
  indicator.style.left = `${placement.x}px`;
  indicator.style.top = `${placement.y}px`;
  indicator.style.transform = `translate(-50%, -50%) rotate(${placement.angle}deg)`;
  indicator.hidden = false;
}
