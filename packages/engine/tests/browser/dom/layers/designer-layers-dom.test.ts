import type { ScreenComponentNode, ScreenDocument } from '@base-screen/contracts';
import { describe, expect, it } from 'vitest';
import {
  createDesignerLayerView,
  DESIGNER_LAYER_PAGE_SIZE,
  filterDesignerLayerItems,
  getDesignerLayerSelectionTarget,
  renderDesignerLayers,
  resolveDesignerLayerBranchAction,
} from '../../../../src/browser/dom/layers/designer-layers-dom.js';

class FakeElement {
  readonly attributes: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, string> & {
    setProperty?: (name: string, value: string) => void;
  } = {};
  ariaCurrent = '';
  ariaExpanded = '';
  ariaLabel = '';
  ariaLevel = '';
  ariaPressed = '';
  ariaSelected = '';
  className = '';
  disabled = false;
  draggable = false;
  placeholder = '';
  textContent = '';
  type = '';
  value = '';

  constructor(readonly ownerDocument: FakeDocument) {
    this.style.setProperty = (name: string, value: string) => {
      this.style[name] = value;
    };
  }

  appendChild(child: FakeElement): FakeElement {
    this.children.push(child);
    return child;
  }

  replaceChildren(...children: FakeElement[]): void {
    this.children.splice(0, this.children.length, ...children);
  }

  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }
}

class FakeDocument {
  createElement(): FakeElement {
    return new FakeElement(this);
  }
}

/** 外壳顺序固定为「标题 → 层级操作条 → 搜索 → 树」；按标记取，避免测试跟着下标漂移。 */
function layerChrome(layers: FakeElement, find: (element: FakeElement) => boolean): FakeElement {
  const found = layers.children.find(find);
  if (found === undefined) throw new Error('layer chrome child missing');
  return found;
}

function layerTree(layers: FakeElement): FakeElement {
  return layerChrome(layers, (element) => element.dataset.layerRoot === 'true');
}

function component(
  id: string,
  parentId: string | null,
  zIndex: number,
  hidden = false,
  locked = false,
): ScreenComponentNode {
  return {
    id,
    parentId,
    zIndex,
    type: `${id}.material`,
    name: id,
    position: { x: 0, y: 0 },
    size: { width: 10, height: 10 },
    rotation: 0,
    status: { hidden, locked },
    props: {},
    style: {},
    dataSource: null,
  };
}

function document(components: readonly ScreenComponentNode[]): ScreenDocument {
  return {
    canvas: { width: 100, height: 100, backgroundColor: '#000000' },
    components,
    variables: [],
    blueprint: { nodes: [], edges: [] },
  };
}

function toolbarState() {
  return {
    arrange: { front: false, up: false, down: false, back: false },
    group: false,
    ungroup: false,
  } as const;
}

describe('designer layers view', () => {
  it('resolves selection steps from the complete visual tree and skips only hidden layers', () => {
    const view = createDesignerLayerView(
      document([
        component('back', null, 0),
        component('group', null, 2),
        component('child-back', 'group', 0),
        component('child-front', 'group', 1, false, true),
        component('hidden', null, 3, true),
        component('same-z-first', null, 1),
        component('same-z-last', null, 1),
      ]),
      undefined,
    );

    expect(view.items.map((item) => item.id)).toEqual([
      'hidden',
      'group',
      'child-front',
      'child-back',
      'same-z-last',
      'same-z-first',
      'back',
    ]);
    expect(
      getDesignerLayerSelectionTarget(
        view,
        { selectedComponentIds: [], focusedComponentId: null },
        'up',
      ),
    ).toBe('group');
    expect(
      getDesignerLayerSelectionTarget(
        view,
        { selectedComponentIds: [], focusedComponentId: null },
        'down',
      ),
    ).toBe('group');
    expect(
      getDesignerLayerSelectionTarget(
        view,
        { selectedComponentIds: ['group'], focusedComponentId: 'group' },
        'down',
      ),
    ).toBe('child-front');
    expect(
      getDesignerLayerSelectionTarget(
        view,
        { selectedComponentIds: ['child-back'], focusedComponentId: 'child-back' },
        'up',
      ),
    ).toBe('child-front');
  });

  it('uses focused multi-selection anchors, falls back visually, and never wraps', () => {
    const view = createDesignerLayerView(
      document([
        component('back', null, 0),
        component('middle', null, 1),
        component('front', null, 2),
      ]),
      undefined,
    );

    expect(
      getDesignerLayerSelectionTarget(
        view,
        { selectedComponentIds: ['front', 'back'], focusedComponentId: 'back' },
        'up',
      ),
    ).toBe('middle');
    expect(
      getDesignerLayerSelectionTarget(
        view,
        { selectedComponentIds: ['back', 'front'], focusedComponentId: 'missing' },
        'down',
      ),
    ).toBe('middle');
    expect(
      getDesignerLayerSelectionTarget(
        view,
        { selectedComponentIds: ['front'], focusedComponentId: 'front' },
        'up',
      ),
    ).toBeUndefined();
    expect(
      getDesignerLayerSelectionTarget(
        view,
        { selectedComponentIds: ['back'], focusedComponentId: 'back' },
        'down',
      ),
    ).toBeUndefined();
    expect(
      getDesignerLayerSelectionTarget(
        view,
        { selectedComponentIds: ['missing'], focusedComponentId: 'missing' },
        'down',
      ),
    ).toBe('front');
  });

  it('handles single and empty selectable sequences at their boundaries', () => {
    const single = createDesignerLayerView(document([component('only', null, 0)]), undefined);
    const hiddenOnly = createDesignerLayerView(
      document([component('hidden', null, 0, true)]),
      undefined,
    );

    expect(
      getDesignerLayerSelectionTarget(
        single,
        { selectedComponentIds: [], focusedComponentId: null },
        'down',
      ),
    ).toBe('only');
    expect(
      getDesignerLayerSelectionTarget(
        single,
        { selectedComponentIds: ['only'], focusedComponentId: 'only' },
        'up',
      ),
    ).toBeUndefined();
    expect(
      getDesignerLayerSelectionTarget(
        hiddenOnly,
        { selectedComponentIds: [], focusedComponentId: null },
        'down',
      ),
    ).toBeUndefined();
  });

  it('uses canonical painter order and preserves missing-material nodes with diagnostics', () => {
    const view = createDesignerLayerView(
      document([
        component('root', null, 1, true),
        component('child', 'root', 0),
        component('back', null, 0),
      ]),
      undefined,
    );

    expect(view.items.map((item) => [item.id, item.depth, item.hidden])).toEqual([
      ['root', 0, true],
      ['child', 1, true],
      ['back', 0, false],
    ]);
    expect(view.items).toHaveLength(3);
    expect(view.diagnostics).toHaveLength(3);
  });

  it('R6 filters through collapsed branches and searches with canonical ancestor context', () => {
    const view = createDesignerLayerView(
      document([
        component('back', null, 0),
        component('container', null, 1),
        component('target', 'container', 0),
        component('grandchild', 'target', 0),
      ]),
      undefined,
    );

    expect(
      filterDesignerLayerItems(view.items, '', new Set(['container'])).map((item) => item.id),
    ).toEqual(['container', 'back']);
    expect(
      filterDesignerLayerItems(view.items, 'target', new Set(['container'])).map((item) => item.id),
    ).toEqual(['container', 'target', 'grandchild']);
    expect(view.items.map((item) => item.id)).toEqual([
      'container',
      'target',
      'grandchild',
      'back',
    ]);
  });

  it('R8 exposes selected, focused, hidden, locked, and drop-target states beyond color', () => {
    const ownerDocument = new FakeDocument();
    const layers = new FakeElement(ownerDocument);
    const view = createDesignerLayerView(
      document([component('container', null, 0, true), component('child', 'container', 0)]),
      undefined,
    );
    const lockedView = {
      ...view,
      items: view.items.map((item) => (item.id === 'container' ? { ...item, locked: true } : item)),
    };

    renderDesignerLayers(layers as unknown as HTMLElement, lockedView, {
      interaction: { selectedComponentIds: ['container'], focusedComponentId: 'container' },
      search: '',
      collapsed: new Set(),
      dropIndicator: { rowId: 'container', edge: 'inside' },
      renameDrafts: new Map([['container', '本地草稿']]),
      renamingId: 'container',
      renderLimit: DESIGNER_LAYER_PAGE_SIZE,
      toolbarState: toolbarState(),
      canMove: () => true,
    });

    const tree = layerTree(layers);
    const row = tree.children[0]!;
    expect(row.ariaSelected).toBe('true');
    expect(row.ariaCurrent).toBe('true');
    // 分组行的展开态落在 treeitem 自己身上；折叠按钮的 aria-expanded 只描述按钮。
    expect(row.ariaExpanded).toBe('true');
    expect(row.attributes['aria-description']).toBe('已隐藏，已锁定，已选中，当前焦点，放置目标');
    expect(row.dataset.renaming).toBe('true');
    expect(row.dataset.layerSelectable).toBeUndefined();
    // 隐藏行不参与拖拽（row.draggable 只在可选中且未锁定时为 true）。
    expect(row.draggable).toBe(false);
    // 有子项的行首列是折叠按钮；叶子行不再渲染拖拽抓手（整行即把手）。
    expect(
      row.children.find((child) => child.className.includes('layer-collapse'))?.dataset
        .layerCollapse,
    ).toBe('container');
    // 不渲染可见状态芯片：隐藏/锁定由常驻的警示色开关图标表达（aria-pressed），
    // 完整状态在 aria-description 中（见上方断言）。
    expect(row.children.find((child) => child.className === 'layer-state')).toBeUndefined();
    // 行级状态开关直接落在行网格里（锁 / 眼），不再挂在悬停展开的操作簇上。
    expect(row.children.find((child) => child.dataset.layerToggle === 'locked')?.ariaPressed).toBe(
      'true',
    );
    expect(row.children.find((child) => child.dataset.layerToggle === 'hidden')?.ariaPressed).toBe(
      'true',
    );
    expect(row.children.find((child) => child.dataset.layerSelect === 'container')?.disabled).toBe(
      true,
    );
    // 外壳：标题（分区说明）→ 层级操作条 → 搜索 → 树。操作条常驻，不随选中态重建。
    expect(layers.children[0]!.className).toBe('list-heading');
    const toolbar = layerChrome(layers, (element) => element.dataset.layerToolbar === 'true');
    expect(toolbar.attributes['role']).toBe('toolbar');
    const arrange = toolbar.children.filter((child) => child.dataset.layerArrange !== undefined);
    expect(arrange.map((control) => control.dataset.layerArrange)).toEqual([
      'front',
      'up',
      'down',
      'back',
    ]);
    // 无选中项时四个层级操作全部不可执行：按钮留在原位，只压暗。
    expect(arrange.every((control) => control.disabled)).toBe(true);
    const groupActions = toolbar.children.filter(
      (child) => child.dataset.layerGroupAction !== undefined,
    );
    expect(groupActions.map((control) => control.dataset.layerGroupAction)).toEqual([
      'group',
      'ungroup',
    ]);
    expect(
      layerChrome(layers, (element) => element.className === 'layer-search').children[1]!.dataset
        .layerSearch,
    ).toBe('true');
    expect(row.children.find((child) => child.dataset.layerRename === 'container')?.value).toBe(
      '本地草稿',
    );
  });

  it('R8 renders the rename input only while renaming and hides the name button in that mode', () => {
    const ownerDocument = new FakeDocument();
    const layers = new FakeElement(ownerDocument);
    const view = createDesignerLayerView(document([component('container', null, 0)]), undefined);

    renderDesignerLayers(layers as unknown as HTMLElement, view, {
      interaction: { selectedComponentIds: [], focusedComponentId: null },
      search: '',
      collapsed: new Set(),
      dropIndicator: undefined,
      renameDrafts: new Map(),
      renamingId: undefined,
      renderLimit: DESIGNER_LAYER_PAGE_SIZE,
      toolbarState: toolbarState(),
      canMove: () => true,
    });

    const idleRow = layerTree(layers).children[0]!;
    expect(idleRow.dataset.renaming).toBeUndefined();
    expect(idleRow.dataset.layerSelectable).toBe('true');
    expect(idleRow.children.find((child) => child.dataset.layerRename)).toBeUndefined();
    const idleSelect = idleRow.children.find((child) => child.dataset.layerSelect !== undefined);
    const hasClass = (child: FakeElement | undefined, name: string): boolean =>
      child?.className.split(' ').includes(name) ?? false;
    const idleCopy = idleSelect?.children.find((child) => hasClass(child, 'layer-copy'));
    expect(idleCopy?.children.find((child) => hasClass(child, 'layer-name'))?.textContent).toBe(
      'container',
    );
    // 副行拆成「类型 · 尺寸」两段：类型可截断，尺寸读数始终保持完整。
    const idleMeta = idleCopy?.children.find((child) => hasClass(child, 'layer-meta'));
    expect(
      idleMeta?.children
        .map((child) => child.textContent)
        .join('')
        .trim(),
    ).toBe('container.material · 10 × 10');
    expect(idleMeta?.children.find((child) => hasClass(child, 'layer-size'))?.textContent).toBe(
      '10 × 10',
    );

    renderDesignerLayers(layers as unknown as HTMLElement, view, {
      interaction: { selectedComponentIds: [], focusedComponentId: null },
      search: '',
      collapsed: new Set(),
      dropIndicator: undefined,
      renameDrafts: new Map(),
      renamingId: 'container',
      renderLimit: DESIGNER_LAYER_PAGE_SIZE,
      toolbarState: toolbarState(),
      canMove: () => true,
    });

    const renamingRow = layerTree(layers).children[0]!;
    expect(renamingRow.dataset.renaming).toBe('true');
    expect(
      renamingRow.children.find((child) => child.dataset.layerRename === 'container')?.value,
    ).toBe('container');
  });

  it('keeps locked layers selectable while disabling drag and rename affordances', () => {
    const ownerDocument = new FakeDocument();
    const layers = new FakeElement(ownerDocument);
    const view = createDesignerLayerView(document([component('locked', null, 0)]), undefined);
    const lockedView = {
      ...view,
      items: view.items.map((item) => ({ ...item, locked: true })),
    };

    renderDesignerLayers(layers as unknown as HTMLElement, lockedView, {
      interaction: { selectedComponentIds: [], focusedComponentId: null },
      search: '',
      collapsed: new Set(),
      dropIndicator: undefined,
      renameDrafts: new Map(),
      renamingId: undefined,
      renderLimit: DESIGNER_LAYER_PAGE_SIZE,
      toolbarState: toolbarState(),
      canMove: () => false,
    });

    const row = layerTree(layers).children[0]!;
    const select = row.children.find((child) => child.dataset.layerSelect === 'locked');
    // 锁定行仍可选中（否则无从解锁），但整行不可拖：锁定项不得被拖动改层级。
    expect(row.dataset.layerSelectable).toBe('true');
    expect(row.draggable).toBe(false);
    expect(select?.disabled).toBe(false);
  });

  it('R6 renders large layer trees in stable pages with an explicit continuation control', () => {
    const ownerDocument = new FakeDocument();
    const layers = new FakeElement(ownerDocument);
    const view = createDesignerLayerView(
      document(
        Array.from({ length: DESIGNER_LAYER_PAGE_SIZE + 1 }, (_, index) =>
          component(`layer-${index}`, null, index),
        ),
      ),
      undefined,
    );

    renderDesignerLayers(layers as unknown as HTMLElement, view, {
      interaction: { selectedComponentIds: [], focusedComponentId: null },
      search: '',
      collapsed: new Set(),
      dropIndicator: undefined,
      renameDrafts: new Map(),
      renamingId: undefined,
      renderLimit: DESIGNER_LAYER_PAGE_SIZE,
      toolbarState: toolbarState(),
      canMove: () => true,
    });

    const tree = layerTree(layers);
    expect(tree.children).toHaveLength(DESIGNER_LAYER_PAGE_SIZE + 1);
    expect(tree.children.at(-1)?.dataset.layerShowMore).toBe('true');

    // 分页渲染只把前 N 项放进 DOM，「显示更多」意味着集合尚未完整。
    // 因此每行都要带 aria-posinset / aria-setsize，读屏才能报出真实位置与总数。
    const rows = tree.children.filter((child) => child.attributes.role === 'treeitem');
    expect(rows).toHaveLength(DESIGNER_LAYER_PAGE_SIZE);
    expect(rows[0]?.attributes['aria-posinset']).toBe('1');
    expect(rows[0]?.attributes['aria-setsize']).toBe(String(DESIGNER_LAYER_PAGE_SIZE + 1));
    expect(rows.at(-1)?.attributes['aria-posinset']).toBe(String(DESIGNER_LAYER_PAGE_SIZE));
  });

  it('keeps one resident toolbar node and only flips its availability', () => {
    const ownerDocument = new FakeDocument();
    const layers = new FakeElement(ownerDocument);
    const view = createDesignerLayerView(
      document([component('back', null, 0), component('front', null, 1)]),
      undefined,
    );
    const render = (
      selectedComponentIds: readonly string[],
      arrange: { front: boolean; up: boolean; down: boolean; back: boolean },
      group: boolean,
    ): void => {
      renderDesignerLayers(layers as unknown as HTMLElement, view, {
        interaction: { selectedComponentIds, focusedComponentId: selectedComponentIds[0] ?? null },
        search: '',
        collapsed: new Set(),
        dropIndicator: undefined,
        renameDrafts: new Map(),
        renamingId: undefined,
        renderLimit: DESIGNER_LAYER_PAGE_SIZE,
        toolbarState: { arrange, group, ungroup: false },
        canMove: () => true,
      });
    };
    const control = (toolbar: FakeElement, action: string): FakeElement | undefined =>
      toolbar.children.find((child) => child.dataset.layerArrange === action);

    render(['front'], { front: true, up: true, down: false, back: true }, true);
    const toolbar = layerChrome(layers, (element) => element.dataset.layerToolbar === 'true');
    expect(control(toolbar, 'up')?.disabled).toBe(false);
    expect(control(toolbar, 'down')?.disabled).toBe(true);
    expect(
      toolbar.children.find((child) => child.dataset.layerGroupAction === 'group')?.disabled,
    ).toBe(false);

    // 再次渲染沿用同一个操作条节点：按钮不会在点击后消失，焦点与悬停态得以保住。
    render([], { front: false, up: false, down: false, back: false }, false);
    expect(layerChrome(layers, (element) => element.dataset.layerToolbar === 'true')).toBe(toolbar);
    expect(control(toolbar, 'up')?.disabled).toBe(true);
    expect(
      toolbar.children.find((child) => child.dataset.layerGroupAction === 'group')?.disabled,
    ).toBe(true);
    // 外形不随可用性变化：按钮数量恒定（4 个层级操作 + 2 个成组操作 + 1 条分隔线）。
    expect(toolbar.children).toHaveLength(7);
  });

  it('R4 resolves left/right branch navigation from hierarchy state', () => {
    const resolve = (
      input: Omit<Parameters<typeof resolveDesignerLayerBranchAction>[0], 'searchActive'>,
    ) => resolveDesignerLayerBranchAction({ ...input, searchActive: false });
    const group = { id: 'group', isGroup: true, parentId: null as string | null };
    expect(
      resolve({ ...group, direction: 'right', expanded: false, firstChildId: 'child' }),
    ).toEqual({ type: 'expand', id: 'group' });
    expect(
      resolve({ ...group, direction: 'right', expanded: true, firstChildId: 'child' }),
    ).toEqual({ type: 'focus', id: 'child' });
    expect(resolve({ ...group, direction: 'left', expanded: true, firstChildId: 'child' })).toEqual(
      {
        type: 'collapse',
        id: 'group',
      },
    );

    const leaf = {
      id: 'child',
      isGroup: false,
      expanded: false,
      parentId: 'group' as string | null,
      firstChildId: null,
    };
    expect(resolve({ ...leaf, direction: 'left' })).toEqual({ type: 'focus', id: 'group' });
    // 叶子行右键没有子级可进，也不该把按键让给页面横向滚动。
    expect(resolve({ ...leaf, direction: 'right' })).toBeUndefined();
    expect(resolve({ ...leaf, direction: 'left', parentId: null })).toBeUndefined();

    // 搜索态：可见性由查询决定，折叠集合不生效，左右键只做层级移动。
    expect(
      resolveDesignerLayerBranchAction({
        ...group,
        direction: 'left',
        expanded: true,
        firstChildId: 'child',
        searchActive: true,
      }),
    ).toBeUndefined();
    expect(
      resolveDesignerLayerBranchAction({
        ...group,
        direction: 'right',
        expanded: false,
        firstChildId: 'child',
        searchActive: true,
      }),
    ).toEqual({ type: 'focus', id: 'child' });
  });
});
