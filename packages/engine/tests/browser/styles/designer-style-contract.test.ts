import { describe, expect, it } from 'vitest';
import {
  baseCss,
  contrastRatio,
  controlsCss,
  parseThemeFallback,
  themeBlocks,
  tokensCss,
  workbenchCss,
} from './designer-style-fixture.js';

/**
 * 样式契约测试只保留「改了就会坏产品行为」的规则：无障碍对比度、状态覆盖、
 * 稳定滚动轨道、令牌同源、交互不改变布局。
 *
 * 具体像素、栅格行列、类名拼接等实现文本不再断言——它们改样式就红、却不代表渲染错误，
 * 真实外观由 `/system.html`（`pnpm verify:system` 按计算样式校验）把关。
 */

describe('designer style contract', () => {
  it('R2 built-in dark/light text, focus and semantic pairs meet documented contrast', () => {
    const { dark, light } = themeBlocks();
    const surfaceTokens = [
      'surface-workspace',
      'surface-panel',
      'surface-raised',
      'surface-control',
      'surface-overlay',
    ];
    for (const [themeName, block] of Object.entries({ dark, light })) {
      const surface = (name: string): string => parseThemeFallback(block, name) ?? '';
      const surfaces = surfaceTokens.map(surface);
      const atLeast = (value: number, minimum: number): void => {
        expect(value, themeName).toBeGreaterThanOrEqual(minimum);
      };

      // 普通正文：primary/secondary 在全部 surface 上达到 WCAG AA 4.5:1。
      const primary = surface('text-primary');
      const secondary = surface('text-secondary');
      for (const background of surfaces) {
        atLeast(contrastRatio(primary, background) ?? -1, 4.5);
        atLeast(contrastRatio(secondary, background) ?? -1, 4.5);
      }

      // 标签/辅助文字只落在 panel 与 overlay 上，仍按正文 4.5:1 校验。
      const muted = surface('text-muted');
      atLeast(contrastRatio(muted, surface('surface-panel')) ?? -1, 4.5);
      atLeast(contrastRatio(muted, surface('surface-overlay')) ?? -1, 4.5);

      // focus ring 是非文本界面指示，对常见 surface 至少 3:1。
      const focus = surface('focus-ring');
      for (const background of [
        surface('surface-workspace'),
        surface('surface-panel'),
        surface('surface-control'),
        surface('surface-overlay'),
      ]) {
        atLeast(contrastRatio(focus, background) ?? -1, 3);
      }

      // 语义角色与其低强调 surface 至少 3:1（非文本/较大文本）。
      for (const token of ['accent', 'success', 'warning', 'danger']) {
        const foreground = surface(token);
        const background = surface(`${token}-surface`);
        atLeast(contrastRatio(foreground, background) ?? -1, 3);
      }
    }
  });

  it('reserves stable scrollbar tracks on panels that scroll', () => {
    // AGENTS：`overflow: auto/scroll` 容器预留稳定轨道，出现滚动条不得让内容横跳。
    expect(workbenchCss).toMatch(/\.material-grid\s*\{[^}]*scrollbar-gutter: stable;/s);
    expect(workbenchCss).toMatch(
      /\.properties \.designer-inspector-data-flow-content\s*\{[^}]*scrollbar-gutter: stable;/s,
    );
    expect(workbenchCss).toMatch(/\.error-console-list\s*\{[^}]*scrollbar-gutter:\s*stable;/s);
  });

  it('paints selection once with neutral surfaces instead of the accent color', () => {
    // 图层树、蓝图库与通用列表行共用同一条选中规则——面板不得各自再画一份。
    expect(workbenchCss).toMatch(
      /\.layer-row\[aria-selected="true"\],\s*\.blueprint-palette-item\[data-selected="true"\],\s*\.designer-list-row\[aria-selected="true"\]\s*\{/s,
    );
    // 选中是定位语义，不是「可执行」：不得借强调色表达。
    expect(workbenchCss).not.toMatch(
      /\.layer-row\[aria-selected="true"\]\s*\{[^}]*--layer-row-surface: var\(--designer-accent-surface\)/s,
    );
    expect(workbenchCss).not.toMatch(
      /\.layer-row\[aria-selected="true"\]\s*\.layer-glyph\s*\{[^}]*var\(--designer-accent\)/s,
    );
  });

  it('keeps interaction feedback out of layout flow', () => {
    // hover/按下只换绘制，不做位移与缩放：任何尺寸变化都会让密集列表抖动。
    expect(controlsCss).not.toContain('transform: scale(0.96);');
    expect(controlsCss).not.toContain('transform: scale(0.985);');
    const materialCardsCss = workbenchCss.slice(
      workbenchCss.indexOf('.material-grid {'),
      workbenchCss.indexOf('.designer-asset-section {'),
    );
    expect(materialCardsCss).not.toContain('translateY(');
  });

  it('covers reduced motion and forced colors across the shared sheets', () => {
    expect(baseCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(baseCss).toContain('@media (forced-colors: active)');
    expect(workbenchCss).toContain('@media (forced-colors: active)');
    // 无效态的高对比配色随控件层走，仍在 forced-colors 分支内。
    expect(controlsCss).toMatch(
      /@media \(forced-colors: active\)[\s\S]*\.designer-control\[aria-invalid="true"\]/,
    );
    expect(workbenchCss).toContain('background: Highlight;');
  });

  it('keeps card thumb geometry on the shared token', () => {
    // 物料卡与宿主素材卡共用「图墙卡片几何」令牌：比例只在令牌里出现一次。
    expect(tokensCss).toContain('--designer-card-thumb-aspect: 16 / 10;');
    expect(tokensCss).toContain('--designer-card-min-width: 112px;');
    expect(workbenchCss).toContain('aspect-ratio: var(--designer-card-thumb-aspect);');
  });

  it('keeps inspector focus scrolling free of scroll-padding nudges', () => {
    // scroll-padding 会让 mousedown 聚焦 checkbox/select 时把面板滚动位置拖向控件。
    const paneRule = workbenchCss.match(/\.properties \.inspector-pane\s*\{([^}]*)\}/s);
    expect(paneRule).not.toBeNull();
    expect(paneRule?.[1]).not.toContain('scroll-padding');
  });
});
