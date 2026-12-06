import { describe, expect, it } from 'vitest';
import { createFreeformStreamAssembler, prepareIntent } from '../../src/index.js';
import { COMPILE_CATALOG } from './fixtures.js';

/** 参考图还原：模型给绝对坐标与颜色，宿主按 items 编译成文档草稿。 */
const ITEMS_OUTPUT = JSON.stringify({
  title: '销售数据监控',
  subtitle: '按参考图还原',
  canvas: { backgroundColor: '#0b1f3a' },
  items: [
    {
      type: 'base.text',
      x: 64,
      y: 40,
      w: 800,
      h: 60,
      text: 'XX地产公司销售数据监控',
      style: { fontSize: 44, fontWeight: '700', color: '#e8f1ff' },
    },
    {
      type: 'base.rectangle',
      x: 48,
      y: 140,
      w: 440,
      h: 240,
      style: { fill: '#0f2a44' },
    },
    {
      type: 'base.chart',
      x: 64,
      y: 188,
      w: 408,
      h: 180,
      table: {
        columns: [
          { id: 'city', label: '城市', type: 'string' },
          { id: 'amount', label: '销售额', type: 'number' },
        ],
        rows: [
          { city: '华东', amount: 128 },
          { city: '华南', amount: 96 },
        ],
      },
      props: { seriesType: 'bar' },
    },
  ],
});

describe('freeform intent', () => {
  it('compiles items at the absolute coordinates from the model', () => {
    const prepared = prepareIntent({ output: ITEMS_OUTPUT, catalog: COMPILE_CATALOG, mode: 'llm' });
    expect(prepared.freeform).toBeDefined();
    expect(prepared.intent).toBeUndefined();
    expect(prepared.issues).toEqual([]);
    const document = prepared.compiled?.document;
    expect(document).toBeDefined();
    if (document === undefined) return;

    expect(document.canvas).toMatchObject({
      width: 1920,
      height: 1080,
      backgroundColor: '#0b1f3a',
    });

    const text = document.components.find((component) => component.type === 'base.text');
    expect(text).toMatchObject({ position: { x: 64, y: 40 }, size: { width: 800, height: 60 } });
    expect(text?.style).toMatchObject({ color: '#e8f1ff', fontSize: 44, fontWeight: '700' });

    const card = document.components.find((component) => component.type === 'base.rectangle');
    expect(card).toMatchObject({ position: { x: 48, y: 140 }, size: { width: 440, height: 240 } });
    expect(card?.style).toMatchObject({ fill: '#0f2a44' });

    // 图表走块编译器：外层盒子放 16、内部再缩 16，内容仍落在模型给的坐标上。
    const chart = document.components.find((component) => component.type === 'base.chart');
    expect(chart).toMatchObject({ position: { x: 64, y: 188 }, size: { width: 408, height: 180 } });
    expect(chart?.dataBinding).toEqual({ fields: { dimension: ['city'], measures: ['amount'] } });

    expect(prepared.compiled?.sources[text?.id ?? '']).toBe('items[0]');
    expect(prepared.compiled?.sources[card?.id ?? '']).toBe('items[1]');
    expect(prepared.compiled?.sources[chart?.id ?? '']).toBe('items[2]');
  });

  it('drops an item without geometry and clamps the rest into the canvas', () => {
    const output = JSON.stringify({
      items: [
        { type: 'base.text', x: 10, y: 10, w: 100, text: '缺高度' },
        { type: 'base.text', x: -20, y: 10, w: 4000, h: 100, text: '越界' },
      ],
    });
    const prepared = prepareIntent({ output, catalog: COMPILE_CATALOG, mode: 'llm' });
    expect(prepared.issues.some((issue) => issue.code === 'AGENT_ITEM_GEOMETRY_INVALID')).toBe(
      true,
    );
    expect(prepared.warnings.some((item) => item.code === 'INTENT_ITEM_CLAMPED')).toBe(true);
    expect(prepared.deliverable).toBe(true);

    const text = prepared.compiled?.document.components.find(
      (component) => component.type === 'base.text',
    );
    expect(text).toMatchObject({ position: { x: 0, y: 10 }, size: { width: 1920, height: 100 } });
  });

  it('assembles stable frames while items stream in', () => {
    const assembler = createFreeformStreamAssembler({ catalog: COMPILE_CATALOG });
    assembler.skeleton({
      title: '销售监控',
      subtitle: '按参考图还原',
      canvas: { backgroundColor: '#0b1f3a' },
    });
    expect(assembler.frame()).toBeUndefined();

    expect(
      assembler.item('items[0]', {
        type: 'base.text',
        x: 64,
        y: 40,
        w: 800,
        h: 60,
        text: '标题',
        style: { fontSize: 44, color: '#ffffff' },
      }),
    ).toBe(true);
    const first = assembler.frame();
    expect(first?.canvas.backgroundColor).toBe('#0b1f3a');
    const firstText = first?.components.find((component) => component.type === 'base.text');
    expect(firstText?.position).toEqual({ x: 64, y: 40 });

    expect(
      assembler.item('items[1]', {
        type: 'base.rectangle',
        x: 48,
        y: 140,
        w: 440,
        h: 240,
        style: { fill: '#0f2a44' },
      }),
    ).toBe(true);
    const second = assembler.frame();
    expect(second?.components.length).toBe((first?.components.length ?? 0) + 1);
    // 已落组件必须逐字不变，流式差量才能接得上。
    expect(second?.components.find((component) => component.type === 'base.text')).toEqual(
      firstText,
    );
    expect(
      second?.components.find((component) => component.type === 'base.rectangle')?.position,
    ).toEqual({ x: 48, y: 140 });
  });

  it('falls back to the palette background when the color is invalid', () => {
    const output = JSON.stringify({
      canvas: { backgroundColor: 'not-a-color' },
      items: [{ type: 'base.text', x: 0, y: 0, w: 200, h: 40, text: '标题' }],
    });
    const prepared = prepareIntent({ output, catalog: COMPILE_CATALOG, mode: 'llm' });
    expect(prepared.warnings.some((item) => item.code === 'INTENT_CANVAS_COLOR_INVALID')).toBe(
      true,
    );
    expect(prepared.compiled?.document.canvas.backgroundColor).not.toBe('not-a-color');
  });
});
