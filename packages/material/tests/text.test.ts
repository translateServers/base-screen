import type { BaseScreenMaterialModel } from '@base-screen/plugin-core';
import { parseBaseScreenMaterialManifest } from '@base-screen/plugin-core';
import { createMaterialDefinition } from '@base-screen/plugin-sdk';
import { describe, expect, it } from 'vitest';
import {
  BASE_SCREEN_TEXT_MATERIAL_MANIFEST,
  BASE_SCREEN_TEXT_TABULAR_DATA_ADAPTER,
  BaseScreenTextMaterialElement,
} from '../src/index.js';

/**
 * 文本物料排版能力：
 * - Manifest：水平/垂直对齐分离、字间距、行间距为可选 styleSchema 字段，defaultStyle 同步，
 *   外观字段顺序与标签正确，manifest 校验通过；增量补充：绝对行高 `lineHeight`
 *   与行间距并存（行高 = 绝对基准，行间距 = 叠加增量，缺省退回 字号 + 行间距 零回归）；
 * - 渲染：垂直对齐经内层 flex wrapper 实现（元素自身保持 display: block，与 renderer
 *   可见性契约兼容），letterSpacing、lineSpacing（增量：行高 = 字号 + 行间距）、
 *   lineHeight（绝对基准，与 lineSpacing 合成）与缺失字段回退；textAlign 与数据状态文本回归。
 */

type StubNode = {
  tagName: string;
  style: Record<string, string>;
  textContent: string;
  children: StubNode[];
  removed: boolean;
  setAttribute: (name: string, value: string) => void;
  attachShadow: () => { append: (...nodes: StubNode[]) => void };
  replaceChildren: (...nodes: StubNode[]) => void;
  remove: () => void;
};

type TextElementStub = {
  style: Record<string, string>;
  textContent: string;
  dataset: Record<string, string>;
  ariaBusy: string;
  isConnected: boolean;
  model: BaseScreenMaterialModel;
  children: StubNode[];
  appendChild: (node: StubNode) => void;
  replaceChildren: (...nodes: StubNode[]) => void;
  ownerDocument: { createElement: (tagName: string) => StubNode };
};

function createStubNode(tagName: string, children: StubNode[]): StubNode {
  let node: StubNode;
  node = {
    tagName,
    style: {},
    textContent: '',
    children: [],
    removed: false,
    setAttribute: () => {},
    attachShadow: () => ({ append: () => {} }),
    replaceChildren: (...nodes) => {
      node.children = nodes;
      node.textContent = nodes.map((child) => child.textContent).join('');
    },
    remove: () => {
      const index = children.indexOf(node);
      if (index !== -1) children.splice(index, 1);
      node.removed = true;
    },
  };
  return node;
}

function mountText(style: BaseScreenMaterialModel['style']): TextElementStub {
  const element = new BaseScreenTextMaterialElement() as unknown as TextElementStub & {
    addEventListener: () => void;
    removeEventListener: () => void;
  };
  element.style = {};
  element.textContent = '';
  element.dataset = {};
  element.ariaBusy = '';
  element.isConnected = true;
  element.children = [];
  element.appendChild = (node) => {
    element.children.push(node);
  };
  element.replaceChildren = (...nodes) => {
    element.children = nodes;
    element.textContent = nodes.map((node) => node.textContent).join('');
  };
  element.ownerDocument = {
    createElement: (tagName: string) => createStubNode(tagName, element.children),
  };
  element.addEventListener = () => {};
  element.removeEventListener = () => {};
  element.model = {
    componentId: 'c1',
    mode: 'viewer',
    interactive: false,
    props: {},
    style,
    size: { width: 320, height: 72 },
    dataState: { status: 'ready', value: '你好' },
  };
  return element;
}

function modelWithStyle(style: BaseScreenMaterialModel['style']): BaseScreenMaterialModel {
  return {
    componentId: 'c1',
    mode: 'viewer',
    interactive: false,
    props: {},
    style,
    size: { width: 320, height: 72 },
    dataState: { status: 'ready', value: '你好' },
  };
}

function textAppearanceFields() {
  return (BASE_SCREEN_TEXT_MATERIAL_MANIFEST.editorDescriptor?.appearance ?? []).flatMap(
    (section) => section.fields,
  );
}

describe('text material typography', () => {
  it('declares a single dataset value role for every canonical scalar field type', () => {
    expect(BASE_SCREEN_TEXT_MATERIAL_MANIFEST.dataBinding).toEqual({
      roles: [
        {
          id: 'value',
          minFields: 1,
          maxFields: 1,
          valueTypes: ['string', 'number', 'boolean', 'date'],
        },
      ],
    });
    expect(
      Object.getOwnPropertyDescriptor(BaseScreenTextMaterialElement, 'tabularDataAdapter')?.value,
    ).toBe(BASE_SCREEN_TEXT_TABULAR_DATA_ADAPTER);
  });

  it.each([
    ['label', '华北', '华北'],
    ['amount', 12.5, '12.5'],
    ['active', true, 'true'],
    ['day', '2026-09-01', '2026-09-01'],
  ] as const)('projects the first dataset row field %s to text', (fieldId, value, expected) => {
    const valueTypes = {
      label: 'string',
      amount: 'number',
      active: 'boolean',
      day: 'date',
    } as const;
    const field = { id: fieldId, label: fieldId, valueType: valueTypes[fieldId] };
    expect(
      BASE_SCREEN_TEXT_TABULAR_DATA_ADAPTER.adapt({
        dataset: { fields: [field], rows: [{ [fieldId]: value }, { [fieldId]: 'ignored' }] },
        fields: { value: [field] },
      }),
    ).toEqual({ ok: true, value: expected, diagnostics: [] });
  });

  it('projects empty or null dataset values to stable empty text', () => {
    const field = { id: 'label', label: '标签', valueType: 'string' as const };
    for (const rows of [[], [{ label: null }]] as const) {
      expect(
        BASE_SCREEN_TEXT_TABULAR_DATA_ADAPTER.adapt({
          dataset: { fields: [field], rows },
          fields: { value: [field] },
        }),
      ).toEqual({ ok: true, value: '', diagnostics: [] });
    }
  });

  it('rejects a missing dataset value binding without throwing', () => {
    expect(
      BASE_SCREEN_TEXT_TABULAR_DATA_ADAPTER.adapt({
        dataset: { fields: [], rows: [] },
        fields: {},
      }).ok,
    ).toBe(false);
  });

  it('keeps automatic width opt-in and restores numeric geometry when disabled', () => {
    expect(BASE_SCREEN_TEXT_MATERIAL_MANIFEST.propsSchema.required).not.toContain('autoWidth');
    expect(textAppearanceFields().find((field) => field.path[0] === 'autoWidth')).toMatchObject({
      target: 'props',
      label: '自适应宽度',
      control: 'boolean',
    });
    const element = mountText({ ...BASE_SCREEN_TEXT_MATERIAL_MANIFEST.defaultStyle });
    expect(element.style.width).toBe('320px');
    expect(element.style.whiteSpace).toBe('pre-wrap');
    element.model = {
      ...element.model,
      props: { autoWidth: true },
      dataState: { status: 'ready', value: '长行 text\n短行' },
    };
    expect(element.textContent).toBe('长行 text\n短行');
    expect(element.style).toMatchObject({
      width: 'max-content',
      minWidth: '1px',
      maxWidth: '1000000px',
      whiteSpace: 'pre',
    });
    element.model = {
      ...element.model,
      props: { autoWidth: false },
      size: { width: 175.5, height: 72 },
    };
    expect(element.style).toMatchObject({
      width: '175.5px',
      minWidth: '',
      maxWidth: '',
      whiteSpace: 'pre-wrap',
    });
    expect(element.textContent).toBe('长行 text\n短行');
  });

  it('preserves renderer visibility when automatic text data updates while hidden', () => {
    const element = mountText({ ...BASE_SCREEN_TEXT_MATERIAL_MANIFEST.defaultStyle });
    element.style.display = 'none';
    element.model = {
      ...element.model,
      props: { autoWidth: true },
      dataState: { status: 'ready', value: 'Updated hidden text' },
    };
    expect(element.style.display).toBe('none');
    expect(element.textContent).toBe('Updated hidden text');
  });

  it('declares optional verticalAlign/letterSpacing/lineHeight/lineSpacing with defaults and passes validation', () => {
    expect(parseBaseScreenMaterialManifest(BASE_SCREEN_TEXT_MATERIAL_MANIFEST).ok).toBe(true);
    expect(
      createMaterialDefinition({
        manifest: BASE_SCREEN_TEXT_MATERIAL_MANIFEST,
        element: BaseScreenTextMaterialElement,
      }).ok,
    ).toBe(true);
    expect(BASE_SCREEN_TEXT_MATERIAL_MANIFEST.styleSchema.properties).toMatchObject({
      textAlign: { kind: 'enum', values: ['left', 'center', 'right'] },
      verticalAlign: { kind: 'enum', values: ['top', 'middle', 'bottom'] },
      letterSpacing: { kind: 'number', minimum: 0, maximum: 100 },
      lineHeight: { kind: 'number', minimum: 1, maximum: 512 },
      lineSpacing: { kind: 'number', minimum: 0, maximum: 512 },
    });
    expect(BASE_SCREEN_TEXT_MATERIAL_MANIFEST.styleSchema.required).toEqual([
      'color',
      'fontSize',
      'fontWeight',
      'textAlign',
    ]);
    expect(BASE_SCREEN_TEXT_MATERIAL_MANIFEST.propsSchema.properties).toMatchObject({
      autoWidth: { kind: 'boolean' },
      affixes: {
        kind: 'array',
        maxItems: 16,
        items: {
          kind: 'object',
          required: ['side', 'text'],
          properties: {
            side: { kind: 'enum', values: ['prefix', 'suffix'] },
            text: { kind: 'string', maxLength: 64 },
            fontSize: { kind: 'number', minimum: 1, maximum: 512 },
            fontWeight: { kind: 'enum', values: ['400', '700'] },
            color: { kind: 'string' },
          },
        },
      },
    });
    expect(BASE_SCREEN_TEXT_MATERIAL_MANIFEST.defaultStyle).toEqual({
      color: '#ffffff',
      opacity: 1,
      flipX: false,
      flipY: false,
      fontSize: 32,
      fontWeight: '400',
      textAlign: 'left',
      verticalAlign: 'top',
      letterSpacing: 0,
      lineSpacing: 0,
    });
  });

  it('orders text fields and labels with horizontal/vertical alignment separated', () => {
    const fields = (
      BASE_SCREEN_TEXT_MATERIAL_MANIFEST.editorDescriptor?.appearance?.find(
        (section) => section.id === 'text',
      )?.fields ?? []
    ).filter((field) => field.target === 'style');
    expect(fields.map((field) => field.path[0])).toEqual([
      'color',
      'fontSize',
      'fontWeight',
      'textAlign',
      'verticalAlign',
      'letterSpacing',
      'lineHeight',
      'lineSpacing',
    ]);
    expect(fields.map((field) => field.label)).toEqual([
      '颜色',
      '字号',
      '字重',
      '水平对齐',
      '垂直对齐',
      '字间距',
      '行高',
      '行间距',
    ]);
    // 三档水平对齐是图标分段，其余枚举是下拉。
    expect(fields.map((field) => field.control)).toEqual([
      'color',
      'number',
      'select',
      'segmented',
      'select',
      'number',
      'number',
      'number',
    ]);
  });

  it('puts affixes in an advanced tag-array section with item fields', () => {
    const sections = BASE_SCREEN_TEXT_MATERIAL_MANIFEST.editorDescriptor?.appearance ?? [];
    const affix = sections.find((section) => section.id === 'affix');
    expect(affix).toMatchObject({ id: 'affix', label: '前后缀', advanced: true });
    expect(
      affix?.fields.map((field) => [field.target, field.path[0], field.label, field.control]),
    ).toEqual([['props', 'affixes', '前后缀', 'tag-array']]);
    expect(affix?.fields[0]?.itemLabel).toBe('前后缀');
    expect(
      affix?.fields[0]?.itemFields?.map((field) => [
        field.target,
        field.path[0],
        field.label,
        field.control,
      ]),
    ).toEqual([
      ['props', 'side', '类型', 'segmented'],
      ['props', 'text', '文案', 'text'],
      ['props', 'fontSize', '字号', 'number'],
      ['props', 'fontWeight', '字重', 'select'],
      ['props', 'color', '颜色', 'color'],
      ['props', 'spacing', '间距', 'number'],
    ]);
    // 标签行是摘要，草稿在悬浮窗里；数组项不按文案条件隐藏字段。
    expect(affix?.fields[0]?.when).toBeUndefined();
  });

  it('renders top/missing verticalAlign as block with direct text and applies letter/line spacing defaults', () => {
    const element = mountText({ ...BASE_SCREEN_TEXT_MATERIAL_MANIFEST.defaultStyle });
    expect(element.style.display).toBe('block');
    expect(element.children).toHaveLength(0);
    expect(element.textContent).toBe('你好');
    expect(element.style.textAlign).toBe('left');
    expect(element.style.letterSpacing).toBe('0px');
    expect(element.style.lineHeight).toBe('32px');
  });

  it('renders middle/bottom vertical alignment in an inner flex wrapper, keeping the element block', () => {
    const middle = mountText({ verticalAlign: 'middle' });
    expect(middle.style.display).toBe('block');
    expect(middle.children).toHaveLength(1);
    expect(middle.children[0]!.style.display).toBe('flex');
    expect(middle.children[0]!.style.alignItems).toBe('center');
    expect(middle.children[0]!.style.width).toBe('100%');
    expect(middle.children[0]!.style.height).toBe('100%');
    expect(middle.children[0]!.textContent).toBe('你好');
    const bottom = mountText({ verticalAlign: 'bottom' });
    expect(bottom.children[0]!.style.alignItems).toBe('flex-end');
  });

  it('renders multiple prefixes and suffixes as inline spans with independent typography', () => {
    const element = mountText({ ...BASE_SCREEN_TEXT_MATERIAL_MANIFEST.defaultStyle });
    element.model = {
      ...element.model,
      props: {
        affixes: [
          { side: 'prefix', text: '≈ ', fontSize: 16, fontWeight: '700', color: '#22c55e' },
          { side: 'prefix', text: '¥', fontSize: 14 },
          { side: 'suffix', text: ' 万', fontWeight: '400', color: '#94a3b8' },
          { side: 'suffix', text: '元' },
        ],
      },
      dataState: { status: 'ready', value: '12' },
    };
    expect(element.children).toHaveLength(5);
    const [firstPrefix, secondPrefix, value, firstSuffix, secondSuffix] = element.children;
    expect(firstPrefix!.tagName).toBe('span');
    expect(firstPrefix!.textContent).toBe('≈ ');
    expect(firstPrefix!.style).toMatchObject({
      fontSize: '16px',
      fontWeight: '700',
      color: '#22c55e',
      whiteSpace: 'pre',
    });
    expect(secondPrefix!.textContent).toBe('¥');
    expect(secondPrefix!.style.fontSize).toBe('14px');
    expect(secondPrefix!.style.color).toBeUndefined();
    expect(value!.textContent).toBe('12');
    expect(firstSuffix!.textContent).toBe(' 万');
    expect(firstSuffix!.style).toMatchObject({
      fontWeight: '400',
      color: '#94a3b8',
      whiteSpace: 'pre',
    });
    expect(secondSuffix!.textContent).toBe('元');
    expect(secondSuffix!.style.fontSize).toBeUndefined();
    expect(element.textContent).toBe('≈ ¥12 万元');
  });

  it('applies spacing to the side facing the value', () => {
    const element = mountText({ ...BASE_SCREEN_TEXT_MATERIAL_MANIFEST.defaultStyle });
    element.model = {
      ...element.model,
      props: {
        affixes: [
          { side: 'prefix', text: '¥', spacing: 6 },
          { side: 'suffix', text: '%', spacing: 2 },
        ],
      },
      dataState: { status: 'ready', value: '12' },
    };
    const [prefix, value, suffix] = element.children;
    expect(prefix!.style.marginRight).toBe('6px');
    expect(prefix!.style.marginLeft).toBeUndefined();
    expect(value!.textContent).toBe('12');
    expect(suffix!.style.marginLeft).toBe('2px');
    expect(suffix!.style.marginRight).toBeUndefined();
  });

  it('skips empty and malformed affix items without breaking the value', () => {
    const element = mountText({ ...BASE_SCREEN_TEXT_MATERIAL_MANIFEST.defaultStyle });
    element.model = {
      ...element.model,
      props: {
        affixes: [
          null,
          'bad',
          { side: 'middle', text: 'x' },
          { side: 'prefix', text: '' },
          { side: 'suffix', text: '%' },
        ],
      },
      dataState: { status: 'ready', value: '0.62' },
    };
    expect(element.children).toHaveLength(2);
    expect(element.children[0]!.textContent).toBe('0.62');
    expect(element.children[1]!.textContent).toBe('%');
    expect(element.textContent).toBe('0.62%');
  });

  it('keeps affixes inside the vertical-align wrapper', () => {
    const element = mountText({
      ...BASE_SCREEN_TEXT_MATERIAL_MANIFEST.defaultStyle,
      verticalAlign: 'middle',
    });
    element.model = {
      ...element.model,
      props: { affixes: [{ side: 'suffix', text: '%', fontSize: 14 }] },
      dataState: { status: 'ready', value: '0.62' },
    };
    expect(element.children).toHaveLength(1);
    const wrapper = element.children[0]!;
    expect(wrapper.children).toHaveLength(2);
    expect(wrapper.children[0]!.textContent).toBe('0.62');
    expect(wrapper.children[1]!.textContent).toBe('%');
    expect(wrapper.children[1]!.style.fontSize).toBe('14px');
    expect(wrapper.textContent).toBe('0.62%');
    // wrapper 路径不残留直接文本节点。
    expect(element.textContent).toBe('');
  });

  it('keeps the plain text DOM when the affix array is empty', () => {
    const element = mountText({ ...BASE_SCREEN_TEXT_MATERIAL_MANIFEST.defaultStyle });
    element.model = { ...element.model, props: { affixes: [] } };
    expect(element.children).toHaveLength(0);
    expect(element.textContent).toBe('你好');
  });

  it('keeps horizontal alignment and spacing on the element, inherited by the wrapper text', () => {
    const element = mountText({
      textAlign: 'center',
      verticalAlign: 'middle',
      letterSpacing: 4,
      lineSpacing: 8,
      fontSize: 24,
    });
    expect(element.style.textAlign).toBe('center');
    expect(element.style.letterSpacing).toBe('4px');
    expect(element.style.lineHeight).toBe('32px');
    // 水平对齐经 flex 主轴映射到 wrapper（否则单行文本在 flex 容器内贴左）。
    expect(element.children[0]!.style.justifyContent).toBe('center');
    expect(element.children[0]!.textContent).toBe('你好');
  });

  it('maps textAlign to the wrapper justify-content so horizontal alignment survives vertical centering', () => {
    const center = mountText({ textAlign: 'center', verticalAlign: 'middle' });
    expect(center.children[0]!.style.justifyContent).toBe('center');
    const right = mountText({ textAlign: 'right', verticalAlign: 'bottom' });
    expect(right.children[0]!.style.justifyContent).toBe('flex-end');
    const left = mountText({ textAlign: 'left', verticalAlign: 'middle' });
    expect(left.children[0]!.style.justifyContent).toBe('flex-start');
    const missing = mountText({ verticalAlign: 'middle' });
    expect(missing.children[0]!.style.justifyContent).toBe('flex-start');
    // top 路径不创建 wrapper：水平对齐仍走块级 text-align，行为不变。
    const top = mountText({ textAlign: 'right', verticalAlign: 'top' });
    expect(top.children).toHaveLength(0);
    expect(top.style.textAlign).toBe('right');
  });

  it('switches between wrapper and direct text when verticalAlign changes', () => {
    const element = mountText({ verticalAlign: 'middle' });
    expect(element.children).toHaveLength(1);
    expect(element.textContent).toBe('');
    element.model = {
      ...modelWithStyle({ verticalAlign: 'top' }),
      dataState: { status: 'ready', value: '标题' },
    };
    expect(element.children).toHaveLength(0);
    expect(element.textContent).toBe('标题');
    element.model = {
      ...modelWithStyle({ verticalAlign: 'bottom' }),
      dataState: { status: 'ready', value: '标题' },
    };
    expect(element.children).toHaveLength(1);
    expect(element.children[0]!.textContent).toBe('标题');
    // wrapper 路径不残留直接文本节点（否则文本节点会把 wrapper 挤到行高之后）。
    expect(element.textContent).toBe('');
  });

  it('rebuilds the vertical-align wrapper after a non-ready data state', () => {
    const element = mountText({ verticalAlign: 'middle' });
    element.model = {
      ...modelWithStyle({ verticalAlign: 'middle' }),
      dataState: { status: 'ready', value: '标题' },
    };
    expect(element.children).toHaveLength(1);
    expect(element.children[0]!.textContent).toBe('标题');

    // 共享状态视图用 replaceChildren 整份换掉子节点，垂直对齐的 wrapper 被一起摘掉。
    element.model = {
      ...modelWithStyle({ verticalAlign: 'middle' }),
      dataState: { status: 'loading' },
    };
    expect(element.children.some((child) => child.style.display === 'flex')).toBe(false);

    element.model = {
      ...modelWithStyle({ verticalAlign: 'middle' }),
      dataState: { status: 'ready', value: '标题' },
    };
    // 引用没清空时这里会复用游离节点：文本写进去了，画布上仍然什么都不剩。
    expect(element.children).toHaveLength(1);
    expect(element.children[0]!.textContent).toBe('标题');
  });

  it('applies letterSpacing as px and clears it when missing', () => {
    expect(mountText({ letterSpacing: 8 }).style.letterSpacing).toBe('8px');
    expect(mountText({ letterSpacing: 0 }).style.letterSpacing).toBe('0px');
    expect(mountText({}).style.letterSpacing).toBe('');
  });

  it('renders lineSpacing as line-height = fontSize + lineSpacing', () => {
    expect(mountText({ fontSize: 32, lineSpacing: 16 }).style.lineHeight).toBe('48px');
    expect(mountText({ fontSize: 20, lineSpacing: 0 }).style.lineHeight).toBe('20px');
  });

  it('clears line-height when fontSize or lineSpacing is missing', () => {
    expect(mountText({ lineSpacing: 16 }).style.lineHeight).toBe('');
    expect(mountText({ fontSize: 32 }).style.lineHeight).toBe('');
    expect(mountText({}).style.lineHeight).toBe('');
  });

  it('renders lineHeight as an absolute px baseline independent of fontSize', () => {
    expect(mountText({ lineHeight: 40 }).style.lineHeight).toBe('40px');
    expect(mountText({ fontSize: 20, lineHeight: 40 }).style.lineHeight).toBe('40px');
  });

  it('composes lineSpacing incrementally on top of the lineHeight baseline', () => {
    expect(mountText({ lineHeight: 40, lineSpacing: 16 }).style.lineHeight).toBe('56px');
    expect(mountText({ fontSize: 20, lineHeight: 40, lineSpacing: 8 }).style.lineHeight).toBe(
      '48px',
    );
  });

  it('renders gradient color strings through background-clip: text', () => {
    const gradient = 'linear-gradient(90deg, #ffd700 0%, #ff8c00 100%)';
    const element = mountText({ color: gradient });
    expect(element.style.color).toBe('transparent');
    expect(element.style.backgroundImage).toBe(gradient);
    expect(element.style.backgroundClip).toBe('text');
    expect(element.style.webkitBackgroundClip).toBe('text');
    expect(element.textContent).toBe('你好');
  });

  it('keeps solid colors on the color property and clears gradient styles', () => {
    const solid = mountText({ color: '#ffffff' });
    expect(solid.style.color).toBe('#ffffff');
    expect(solid.style.backgroundImage).toBe('');
    expect(solid.style.backgroundClip).toBe('');
    expect(solid.style.webkitBackgroundClip).toBe('');
    // 从渐变切回单色：background-clip 三件套必须清空，避免残留裁剪。
    const gradient = 'radial-gradient(circle at 50% 50%, #ffffff 0%, #000000 100%)';
    solid.model = { ...modelWithStyle({ color: gradient }) };
    expect(solid.style.color).toBe('transparent');
    expect(solid.style.backgroundImage).toBe(gradient);
    solid.model = { ...modelWithStyle({ color: '#000000' }) };
    expect(solid.style.color).toBe('#000000');
    expect(solid.style.backgroundImage).toBe('');
    expect(solid.style.backgroundClip).toBe('');
    expect(solid.style.webkitBackgroundClip).toBe('');
  });

  it('keeps data state text behavior for text material', () => {
    const element = new BaseScreenTextMaterialElement() as unknown as TextElementStub & {
      addEventListener: () => void;
      removeEventListener: () => void;
    };
    element.style = {};
    element.textContent = '';
    element.dataset = {};
    element.ariaBusy = '';
    element.isConnected = true;
    element.children = [];
    element.appendChild = (node) => {
      element.children.push(node);
    };
    element.replaceChildren = (...nodes) => {
      element.children = nodes;
      element.textContent = nodes.map((node) => node.textContent).join('');
    };
    const created: StubNode[] = [];
    element.ownerDocument = {
      createElement: (tagName: string) => {
        const node = createStubNode(tagName, created);
        created.push(node);
        return node;
      },
    };
    element.addEventListener = () => {};
    element.removeEventListener = () => {};
    // 非 ready 态一律交给共享状态视图：宿主自身不再写占位文案。
    element.model = { ...modelWithStyle({}), dataState: { status: 'loading' } };
    expect(element.textContent).toBe('');
    expect(created.length).toBeGreaterThan(0);
    created.length = 0;
    element.model = { ...modelWithStyle({}), dataState: { status: 'idle' } };
    // idle 是"还没发起请求"：占位但不给任何文案。
    expect(created.some((node) => node.tagName === 'div' && node.textContent === '')).toBe(true);
    created.length = 0;
    element.model = {
      ...modelWithStyle({ verticalAlign: 'middle' }),
      dataState: { status: 'error', code: 'HOST_RESOURCE_FAILED', message: 'failed' },
    };
    // 错误态直接呈现 contracts 侧已脱敏的 message。
    expect(created.some((node) => node.tagName === 'div' && node.textContent === 'failed')).toBe(
      true,
    );
  });
});
