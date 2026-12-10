import type { ScreenComponentNode, ScreenDocument } from '@base-screen/contracts';
import type {
  BaseScreenMaterialCatalog,
  BaseScreenMaterialObjectSchema,
} from '@base-screen/plugin-core';
import { describe, expect, it } from 'vitest';
import {
  createDescriptorArrayTransaction,
  createDescriptorFieldTransaction,
} from '../../../../src/browser/dom/descriptor/designer-descriptor-operations.js';

const propsSchema = {
  kind: 'object' as const,
  properties: {
    title: {
      kind: 'object' as const,
      properties: {
        show: { kind: 'boolean' as const },
        text: { kind: 'string' as const, maxLength: 64 },
      },
      required: [],
    },
    series: {
      kind: 'array' as const,
      items: {
        kind: 'object' as const,
        properties: {
          name: { kind: 'string' as const },
          type: { kind: 'enum' as const, values: ['line', 'bar'] },
          yAxisIndex: { kind: 'enum' as const, values: [0, 1] },
          color: { kind: 'string' as const },
        },
        required: [],
      },
      maxItems: 4,
    },
  },
  required: [],
};

const styleSchema = {
  kind: 'object' as const,
  properties: { color: { kind: 'string' as const } },
  required: [],
};

const document: ScreenDocument = {
  canvas: { width: 100, height: 100, backgroundColor: '#000000' },
  components: [
    {
      id: 'chart-1',
      type: 'fixture.chart',
      name: '图表',
      parentId: null,
      position: { x: 0, y: 0 },
      size: { width: 10, height: 10 },
      rotation: 0,
      zIndex: 0,
      status: { locked: false, hidden: false },
      props: {
        title: { show: true, text: '标题' },
        series: [
          { name: 'a', type: 'line', yAxisIndex: 0, color: '#fff' },
          { name: 'b', type: 'bar', yAxisIndex: 1, color: '#000' },
        ],
      },
      style: { color: '#000000' },
      dataSource: {
        type: 'dataset',
        datasetId: 'r1',
        params: { limit: { kind: 'literal', value: 10 } },
        binding: { fields: { dimension: ['region'] } },
      },
    },
  ],
  variables: [],
  blueprint: { nodes: [], edges: [] },
};

const interaction = { selectedComponentIds: ['chart-1'], focusedComponentId: 'chart-1' };

function catalog(schema: BaseScreenMaterialObjectSchema = propsSchema): BaseScreenMaterialCatalog {
  return {
    get: () => ({
      manifest: {
        propsSchema: schema,
        styleSchema,
        dataBinding: { roles: [{ id: 'dimension' }] },
      },
    }),
  } as unknown as BaseScreenMaterialCatalog;
}

class FakeControl {
  readonly dataset: Record<string, string> = {};
  value = '';
  checked = false;
  type = 'text';

  constructor(dataset: Record<string, string>, value = '', checked = false, type = 'text') {
    this.dataset = dataset;
    this.value = value;
    this.checked = checked;
    this.type = type;
  }
}

describe('AE-ED-C03 descriptor transactions write canonical paths', () => {
  it('writes a nested object path through props validation', () => {
    const control = new FakeControl(
      {
        descriptorFieldId: 'titleText',
        descriptorTarget: 'props',
        descriptorPath: JSON.stringify(['title', 'text']),
        descriptorControl: 'text',
      },
      '新标题',
    );
    const result = createDescriptorFieldTransaction(
      control as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(result?.ok).toBe(true);
    if (!result?.ok) return;
    const command = result.value.commands[0];
    expect(command?.type).toBe('update-components');
    if (command?.type === 'update-components') {
      expect((command.patch.props as { title: { text: string } }).title.text).toBe('新标题');
    }
  });

  it('preserves numeric enum values inside repeatable array items', () => {
    const control = new FakeControl(
      {
        descriptorFieldId: 'seriesYAxis',
        descriptorTarget: 'props',
        descriptorPath: JSON.stringify(['series', 0, 'yAxisIndex']),
        descriptorControl: 'select',
      },
      '1',
    );
    const result = createDescriptorFieldTransaction(
      control as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );

    expect(result?.ok).toBe(true);
    if (!result?.ok) return;
    const command = result.value.commands[0];
    if (command?.type === 'update-components') {
      const series = (command.patch.props as { series: Array<{ yAxisIndex: number }> }).series;
      expect(series[0]?.yAxisIndex).toBe(1);
      expect(typeof series[0]?.yAxisIndex).toBe('number');
    }
  });

  it('restores original enum scalar types for segmented controls', () => {
    // segmented 与 select 共用原生 select 作值载体（值恒为字符串），提交时必须走
    // 同一条 schema 枚举反序列化，否则数字/布尔枚举会以字符串写回而被事务拒绝。
    const segmentedSchema = {
      kind: 'object' as const,
      properties: {
        mode: { kind: 'enum' as const, values: ['compact', 'full'] },
        tier: { kind: 'enum' as const, values: [1, 2] },
        enabled: { kind: 'enum' as const, values: [true, false] },
      },
      required: [],
    };
    const segmentedDocument: ScreenDocument = {
      ...document,
      components: [
        {
          ...document.components[0]!,
          props: { mode: 'compact', tier: 1, enabled: true },
        },
      ],
    };
    const cases = [
      { id: 'mode', raw: 'full', expected: 'full', kind: 'string' },
      { id: 'tier', raw: '2', expected: 2, kind: 'number' },
      { id: 'enabled', raw: 'false', expected: false, kind: 'boolean' },
    ] as const;

    for (const item of cases) {
      const control = new FakeControl(
        {
          descriptorFieldId: item.id,
          descriptorTarget: 'props',
          descriptorPath: JSON.stringify([item.id]),
          descriptorControl: 'segmented',
        },
        item.raw,
      );
      const result = createDescriptorFieldTransaction(
        control as unknown as EventTarget,
        segmentedDocument,
        interaction,
        catalog(segmentedSchema),
      );
      expect(result?.ok, `segmented ${item.id} transaction`).toBe(true);
      if (!result?.ok) continue;
      const command = result.value.commands[0];
      expect(command?.type, `segmented ${item.id} command`).toBe('update-components');
      if (command?.type !== 'update-components') continue;
      const written = (command.patch.props as Record<string, unknown>)[item.id];
      expect(written, `segmented ${item.id} value`).toBe(item.expected);
      expect(typeof written, `segmented ${item.id} type`).toBe(item.kind);
    }
  });

  it('writes style and boolean fields with schema validation', () => {
    const booleanControl = new FakeControl(
      {
        descriptorFieldId: 'titleShow',
        descriptorTarget: 'props',
        descriptorPath: JSON.stringify(['title', 'show']),
        descriptorControl: 'boolean',
      },
      '',
      false,
    );
    const booleanResult = createDescriptorFieldTransaction(
      booleanControl as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(booleanResult?.ok).toBe(true);

    const styleControl = new FakeControl(
      {
        descriptorFieldId: 'color',
        descriptorTarget: 'style',
        descriptorPath: JSON.stringify(['color']),
        descriptorControl: 'color',
      },
      '#ff0000',
    );
    const styleResult = createDescriptorFieldTransaction(
      styleControl as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(styleResult?.ok).toBe(true);
    if (!styleResult?.ok) return;
    const styleCommand = styleResult.value.commands[0];
    expect(styleCommand?.type).toBe('update-components');
    if (styleCommand?.type === 'update-components') {
      expect(styleCommand.patch.style).toEqual({ color: '#ff0000' });
      expect(styleCommand.patch.props).toBeUndefined();
    }
  });

  it('rejects values that violate the schema fail closed', () => {
    const control = new FakeControl(
      {
        descriptorFieldId: 'titleText',
        descriptorTarget: 'props',
        descriptorPath: JSON.stringify(['title', 'text']),
        descriptorControl: 'text',
      },
      'x'.repeat(100),
    );
    const result = createDescriptorFieldTransaction(
      control as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(result?.ok).toBe(false);
  });

  it('writes data params and binding fields without a second state source', () => {
    const paramsControl = new FakeControl(
      {
        descriptorFieldId: 'limit',
        descriptorTarget: 'data',
        descriptorPath: JSON.stringify(['params', 'limit']),
        descriptorControl: 'number',
      },
      '25',
      false,
      'number',
    );
    const paramsResult = createDescriptorFieldTransaction(
      paramsControl as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(paramsResult?.ok).toBe(true);
    if (!paramsResult?.ok) return;
    const command = paramsResult.value.commands[0];
    if (command?.type === 'update-components') {
      const source = command.patch.dataSource as ScreenComponentNode['dataSource'];
      expect(source?.type).toBe('dataset');
      if (source?.type === 'dataset') {
        expect(source.params.limit).toEqual({ kind: 'literal', value: 25 });
      }
    }

    const bindingControl = new FakeControl(
      {
        descriptorFieldId: 'dimensionField',
        descriptorTarget: 'data',
        descriptorPath: JSON.stringify(['binding', 'fields', 'dimension', 0]),
        descriptorControl: 'field-selector',
      },
      'amount',
    );
    const bindingResult = createDescriptorFieldTransaction(
      bindingControl as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(bindingResult?.ok).toBe(true);
    if (!bindingResult?.ok) return;
    const bindingCommand = bindingResult.value.commands[0];
    if (bindingCommand?.type === 'update-components') {
      const source = bindingCommand.patch.dataSource as ScreenComponentNode['dataSource'];
      expect(source?.type).toBe('dataset');
      if (source?.type === 'dataset') {
        expect(source.binding).not.toBeNull();
        if (source.binding !== null) {
          expect(source.binding.fields.dimension).toEqual(['amount']);
          expect(source.binding.fields).not.toHaveProperty('fields');
        }
      }
    }
  });
});

describe('AE-ED-C03 array transactions', () => {
  it.each([
    { name: 'positive', bounds: { minimum: 40, maximum: 800 }, expected: 40 },
    { name: 'negative', bounds: { minimum: -800, maximum: -40 }, expected: -40 },
    { name: 'including zero', bounds: { minimum: -4, maximum: 4 }, expected: 0 },
    { name: 'fractional', bounds: { minimum: 0.5, maximum: 2.75 }, expected: 0.5 },
    { name: 'unbounded', bounds: {}, expected: 0 },
  ])(
    'adds a valid numeric item for $name bounds without changing the source',
    ({ bounds, expected }) => {
      const schema: BaseScreenMaterialObjectSchema = {
        kind: 'object',
        properties: {
          columns: {
            kind: 'array',
            items: {
              kind: 'object',
              properties: { width: { kind: 'number', ...bounds } },
              required: ['width'],
            },
            maxItems: 4,
          },
        },
        required: ['columns'],
      };
      const source: ScreenDocument = {
        ...document,
        components: [{ ...document.components[0]!, props: { columns: [] } }],
      };
      const original = structuredClone(source);
      const result = createDescriptorArrayTransaction(
        {
          dataset: {
            descriptorArrayPath: JSON.stringify(['columns']),
            descriptorArrayAction: 'add',
            descriptorArrayIndex: '0',
          },
        } as unknown as EventTarget,
        source,
        interaction,
        catalog(schema),
      );
      expect(result?.ok).toBe(true);
      if (!result?.ok) return;
      expect(result.value.commands).toEqual([
        {
          type: 'update-components',
          componentIds: ['chart-1'],
          patch: { props: { columns: [{ width: expected }] } },
        },
      ]);
      expect(source).toEqual(original);
    },
  );

  it('adds, removes and reorders repeatable array items with schema limits', () => {
    const add = createDescriptorArrayTransaction(
      {
        dataset: {
          descriptorArrayPath: JSON.stringify(['series']),
          descriptorArrayAction: 'add',
          descriptorArrayIndex: '1',
        },
      } as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(add?.ok).toBe(true);

    const remove = createDescriptorArrayTransaction(
      {
        dataset: {
          descriptorArrayPath: JSON.stringify(['series']),
          descriptorArrayAction: 'remove',
          descriptorArrayIndex: '0',
        },
      } as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(remove?.ok).toBe(true);
    if (!remove?.ok) return;
    const command = remove.value.commands[0];
    if (command?.type === 'update-components') {
      expect((command.patch.props as { series: unknown[] }).series).toHaveLength(1);
    }

    const moveUp = createDescriptorArrayTransaction(
      {
        dataset: {
          descriptorArrayPath: JSON.stringify(['series']),
          descriptorArrayAction: 'move-down',
          descriptorArrayIndex: '0',
        },
      } as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(moveUp?.ok).toBe(true);
  });

  it('sets and appends a whole array item from the tag-array draft payload', () => {
    const replace = createDescriptorArrayTransaction(
      {
        dataset: {
          descriptorArrayPath: JSON.stringify(['series']),
          descriptorArrayAction: 'set',
          descriptorArrayIndex: '1',
          descriptorArrayItem: JSON.stringify({
            name: 'c',
            type: 'bar',
            yAxisIndex: 0,
            color: '#123456',
          }),
        },
      } as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(replace?.ok).toBe(true);
    if (replace?.ok) {
      const command = replace.value.commands[0];
      if (command?.type === 'update-components') {
        const series = (command.patch.props as { series: Array<{ name: string }> }).series;
        expect(series).toHaveLength(2);
        expect(series[1]?.name).toBe('c');
      }
    }

    const append = createDescriptorArrayTransaction(
      {
        dataset: {
          descriptorArrayPath: JSON.stringify(['series']),
          descriptorArrayAction: 'set',
          descriptorArrayIndex: '2',
          descriptorArrayItem: JSON.stringify({ name: 'c', type: 'line' }),
        },
      } as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(append?.ok).toBe(true);
    if (append?.ok) {
      const command = append.value.commands[0];
      if (command?.type === 'update-components') {
        expect((command.patch.props as { series: unknown[] }).series).toHaveLength(3);
      }
    }
  });

  it('rejects tag-array writes with bad payloads, indexes or schema values', () => {
    for (const dataset of [
      {
        descriptorArrayPath: JSON.stringify(['series']),
        descriptorArrayAction: 'set',
        descriptorArrayIndex: '9',
        descriptorArrayItem: JSON.stringify({ name: 'c' }),
      },
      {
        descriptorArrayPath: JSON.stringify(['series']),
        descriptorArrayAction: 'set',
        descriptorArrayIndex: '0',
        descriptorArrayItem: '{',
      },
      {
        descriptorArrayPath: JSON.stringify(['series']),
        descriptorArrayAction: 'set',
        descriptorArrayIndex: '0',
        descriptorArrayItem: JSON.stringify({ name: 'c', yAxisIndex: 5 }),
      },
    ]) {
      const result = createDescriptorArrayTransaction(
        { dataset } as unknown as EventTarget,
        document,
        interaction,
        catalog(),
      );
      expect(result?.ok).toBe(false);
    }
  });

  it('rejects unknown array actions and out-of-range writes', () => {
    const unknown = createDescriptorArrayTransaction(
      {
        dataset: {
          descriptorArrayPath: JSON.stringify(['series']),
          descriptorArrayAction: 'explode',
          descriptorArrayIndex: '0',
        },
      } as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(unknown).toBeUndefined();

    const outOfRange = createDescriptorArrayTransaction(
      {
        dataset: {
          descriptorArrayPath: JSON.stringify(['series']),
          descriptorArrayAction: 'remove',
          descriptorArrayIndex: '99',
        },
      } as unknown as EventTarget,
      document,
      interaction,
      catalog(),
    );
    expect(outOfRange?.ok).toBe(false);
  });
});

describe('descriptor top-level fields share the flat panel commit semantics', () => {
  const boxStyleSchema = {
    kind: 'object' as const,
    properties: {
      borderColor: { kind: 'string' as const },
      borderWidth: { kind: 'number' as const, minimum: 0, maximum: 100 },
      lineHeight: { kind: 'number' as const, minimum: 1, maximum: 512 },
    },
    required: ['borderColor', 'borderWidth'],
  };
  const box: ScreenComponentNode = {
    ...document.components[0]!,
    style: { borderColor: '#000000', borderWidth: 0, lineHeight: 24 },
  };
  const boxDocument: ScreenDocument = { ...document, components: [box] };
  const boxCatalog = {
    get: () => ({
      manifest: {
        propsSchema,
        styleSchema: boxStyleSchema,
        stylePanel: [
          { style: 'borderColor', label: '边框颜色', control: 'color' },
          { style: 'borderWidth', label: '边框宽度', control: 'number' },
        ],
      },
    }),
  } as unknown as BaseScreenMaterialCatalog;

  function styleControl(key: string, control: string, value: string) {
    return new FakeControl(
      {
        descriptorFieldId: key,
        descriptorTarget: 'style',
        descriptorPath: JSON.stringify([key]),
        descriptorControl: control,
      },
      value,
    );
  }

  function patchedStyle(control: FakeControl) {
    const result = createDescriptorFieldTransaction(
      control as unknown as EventTarget,
      boxDocument,
      interaction,
      boxCatalog,
    );
    expect(result?.ok).toBe(true);
    if (!result?.ok) return undefined;
    const command = result.value.commands[0] as { patch: { style: Record<string, unknown> } };
    return command.patch.style;
  }

  it('removes an optional number when its reading is cleared', () => {
    const style = patchedStyle(styleControl('lineHeight', 'number', ''));
    expect(style).toBeDefined();
    expect(Object.hasOwn(style!, 'lineHeight')).toBe(false);
  });

  it('enables a zero-width border when the border color changes', () => {
    const style = patchedStyle(styleControl('borderColor', 'color', '#ff0000'));
    expect(style).toMatchObject({ borderColor: '#ff0000' });
    expect(style?.borderWidth).toBeGreaterThan(0);
  });
});
