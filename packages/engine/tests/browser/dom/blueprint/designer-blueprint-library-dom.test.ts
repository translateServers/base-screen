import { describe, expect, it } from 'vitest';
import { renderDesignerBlueprintLibrary } from '../../../../src/browser/dom/blueprint/designer-blueprint-library-dom.js';
import type { DesignerBlueprintLibraryEntry } from '../../../../src/common/operations/blueprint/designer-blueprint-model.js';
import type { BaseScreenBlueprintCanvasGraph } from '../../../../src/common/operations/blueprint/designer-blueprint-protocol.js';

const graph = { nodes: [], edges: [] } as unknown as BaseScreenBlueprintCanvasGraph;

function entry(
  entityId: string,
  depth: number,
  childCount: number,
  name = entityId,
  materialName?: string,
): DesignerBlueprintLibraryEntry {
  return {
    kind: 'component',
    entityId,
    name,
    subtitle: 'base.text',
    depth,
    childCount,
    ...(materialName === undefined ? {} : { materialName, materialCategory: '基础' }),
    eventCount: 0,
  };
}

const components: readonly DesignerBlueprintLibraryEntry[] = [
  entry('group', 0, 2, '容器', '容器'),
  entry('child-a', 1, 0, '子项 A', '文本'),
  entry('child-b', 1, 0, '子项 B'),
  entry('standalone', 0, 0, '独立项'),
];

function render(options: {
  readonly query?: string;
  readonly collapsed?: ReadonlySet<string>;
}): string {
  const container = { innerHTML: '' } as unknown as HTMLElement;
  renderDesignerBlueprintLibrary(container, {
    document: undefined,
    graph,
    components,
    variables: [],
    selection: { nodes: [], edges: [] },
    query: options.query ?? '',
    ...(options.collapsed === undefined ? {} : { collapsed: options.collapsed }),
    activeTab: 'components',
    groups: undefined,
  });
  return container.innerHTML;
}

describe('renderDesignerBlueprintLibrary component tree', () => {
  it('renders grouped components with a collapse control and nested rows', () => {
    const html = render({ collapsed: new Set() });
    expect(html).toContain('data-blueprint-collapse="group"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('data-blueprint-nested="true"');
    expect(html).toContain('--bp-depth: 1');
    expect(html).toContain('--row-hue:');
    expect(html).toContain('designer-row-glyph');
    expect(html).toMatch(/class="designer-row-glyph blueprint-palette-glyph"[^>]*data-tip=/s);
    expect(html).toContain('blueprint-palette-type');
    expect(html).toContain('文本');
    expect(html.indexOf('容器')).toBeLessThan(html.indexOf('子项 A'));
    expect(html.indexOf('子项 A')).toBeLessThan(html.indexOf('独立项'));
  });

  it('hides descendants of a collapsed group while keeping the group row', () => {
    const html = render({ collapsed: new Set(['group']) });
    expect(html).toContain('data-blueprint-collapse="group"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('容器');
    expect(html).toContain('独立项');
    expect(html).not.toContain('子项 A');
    expect(html).not.toContain('子项 B');
  });

  it('includes matching hierarchy context during search', () => {
    const html = render({ query: '子项', collapsed: new Set() });
    expect(html).toContain('容器');
    expect(html).toContain('子项 A');
    expect(html).toContain('子项 B');
    expect(html).not.toContain('独立项');
  });

  it('applies collapse state to filtered search results too', () => {
    const html = render({ query: '子项', collapsed: new Set(['group']) });
    expect(html).toContain('data-blueprint-collapse="group"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('容器');
    expect(html).not.toContain('子项 A');
    expect(html).not.toContain('子项 B');
  });

  it('keeps drag attributes on the primary button so the collapse control is not draggable', () => {
    const html = render({ collapsed: new Set() });
    expect(html).toMatch(/<button[^>]*class="blueprint-palette-primary"[^>]*draggable="true"/s);
    expect(html).not.toMatch(/blueprint-palette-collapse"[^>]*draggable/s);
    expect(html).not.toMatch(
      /<div[^>]*class="designer-list-row blueprint-palette-item"[^>]*draggable/s,
    );
    // 列表行已有可见名称与副行，悬停再弹 tooltip 会遮挡相邻行，故只保留 aria-label。
    expect(html).not.toMatch(/class="blueprint-palette-primary"[^>]*data-tip=/s);
  });
});
