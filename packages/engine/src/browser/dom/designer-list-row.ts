import { type DesignerIconName, designerIcon } from './designer-icons.js';

/**
 * 列表行视觉外壳的共享类名与构建原语：图层树、蓝图节点库、变量列表共用同一套行语言。
 * 各面板只在自己的样式里声明几何与交互差异，不再重复定义图标色块、文字层级与折叠按钮基色。
 */
export const DESIGNER_ROW_CLASS = {
  row: 'designer-list-row',
  glyph: 'designer-row-glyph',
  copy: 'designer-row-copy',
  name: 'designer-row-name',
  meta: 'designer-row-meta',
  type: 'designer-row-type',
  separator: 'designer-row-separator',
  detail: 'designer-row-detail',
  disclosure: 'designer-row-disclosure',
} as const;

export function designerRowClass(...values: readonly (string | undefined | false)[]): string {
  return values
    .filter((value): value is string => typeof value === 'string' && value !== '')
    .join(' ');
}

export interface DesignerRowGlyphOptions {
  readonly icon: DesignerIconName;
  readonly className?: string;
  readonly tip?: string;
}

export function createDesignerRowGlyph(
  ownerDocument: Document,
  options: DesignerRowGlyphOptions,
): HTMLSpanElement {
  const glyph = ownerDocument.createElement('span');
  glyph.className = designerRowClass(DESIGNER_ROW_CLASS.glyph, options.className);
  glyph.setAttribute('aria-hidden', 'true');
  if (options.tip !== undefined) glyph.setAttribute('data-tip', options.tip);
  glyph.innerHTML = designerIcon(options.icon);
  return glyph;
}

export function designerRowGlyphMarkup(
  icon: DesignerIconName,
  className?: string,
  tip?: string,
): string {
  const tipAttribute = tip === undefined ? '' : ` data-tip="${escapeRowAttribute(tip)}"`;
  return `<span class="${designerRowClass(DESIGNER_ROW_CLASS.glyph, className)}" aria-hidden="true"${tipAttribute}>${designerIcon(icon)}</span>`;
}

function escapeRowAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}
