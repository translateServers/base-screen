// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  createEventPayloadKey,
  EVENT_KEY_PATTERN,
  fieldCompletionGroups,
  fieldInsertion,
  renameEventPayloadField,
  renameHighlightTexts,
  setEventPayloadType,
} from '../../examples/vanilla-host/src/screen/component-library';
import { buildSpecMaterialModule } from '../../examples/vanilla-host/src/screen/component-workshop';
import type { BaseScreenMaterialSpec } from '../../packages/plugin-sdk/src/index';

/**
 * ADR-0120 §4.3 的三条变量映射机制：补全带字段信息、新建字段自动插代码、
 * 改名后提示旧引用。这里锁纯逻辑；编辑器里的光标/高亮行为由浏览器实测覆盖。
 */
const SPEC: BaseScreenMaterialSpec = {
  type: 'host.online.mechanism-test',
  name: '机制测试',
  category: '测试',
  keywords: ['测试'],
  defaultSize: { width: 160, height: 120 },
  fields: [
    { key: 'speed', label: '转速', section: 'structure', kind: 'number', default: 12 },
    { key: 'color', label: '文字色', section: 'text', kind: 'color', default: '#e2e8f0' },
  ],
  data: { kind: 'none' },
};

describe('field completions (ADR-0120 §4.3 mechanism 3)', () => {
  it('uses the current trust-level prefix and carries key / label / default', () => {
    const render = fieldCompletionGroups('render', SPEC);
    expect(render.map((group) => group.prefix)).toEqual(['props.', 'style.']);
    expect(render[0]?.fields).toEqual([{ key: 'speed', label: '转速', defaultValue: '12' }]);
    const isolated = fieldCompletionGroups('isolated', SPEC);
    expect(isolated.map((group) => group.prefix)).toEqual(['env.props.', 'env.style.']);
    const vue = fieldCompletionGroups('framework', SPEC, 'vue');
    expect(vue.map((group) => group.prefix)).toEqual(['bsProps.', 'bsStyle.']);
    const react = fieldCompletionGroups('framework', SPEC, 'react');
    expect(react.map((group) => group.prefix)).toEqual([
      'bsProps.',
      'props.bsProps.',
      'bsStyle.',
      'props.bsStyle.',
    ]);
  });
});

describe('field insertion (ADR-0120 §4.3 mechanism 1)', () => {
  it('inserts the right access expression per mode', () => {
    expect(
      fieldInsertion('render', undefined, 'root.textContent = "";', 5, SPEC.fields[0]!, SPEC),
    ).toMatchObject({ position: 5, text: '\nvoid props.speed; // 新字段' });
    expect(
      fieldInsertion(
        'isolated',
        undefined,
        'export function create(env) {}',
        0,
        SPEC.fields[0]!,
        SPEC,
      ),
    ).toMatchObject({ text: '\nvoid env.props.speed; // 新字段' });
    const vueSource = '<template><div /></template>';
    expect(fieldInsertion('framework', 'vue', vueSource, 0, SPEC.fields[0]!, SPEC)).toMatchObject({
      position: vueSource.indexOf('</template>'),
      text: '{{ bsProps.speed }}',
    });
    const reactSource = 'export default function C({ bsProps }) { return <div />; }';
    const insertion = fieldInsertion('framework', 'react', reactSource, 0, SPEC.fields[0]!, SPEC);
    expect(insertion?.text).toContain('const speed = bsProps.speed;');
    expect(insertion?.position).toBe(reactSource.indexOf(') {') + 3);
  });

  it('never inserts an undestructured React binding', () => {
    const destructured = 'export default function C({ bsProps }) { return <div />; }';
    const styleInsertion = fieldInsertion(
      'framework',
      'react',
      destructured,
      0,
      SPEC.fields[1]!,
      SPEC,
    );
    expect(styleInsertion?.text).toContain('arguments[0]?.bsStyle?.color');
    expect(styleInsertion?.text).not.toContain('const color = bsStyle.color');

    const plain = 'export default function C(props) { return <div />; }';
    expect(fieldInsertion('framework', 'react', plain, 0, SPEC.fields[1]!, SPEC)?.text).toContain(
      'props.bsStyle.color',
    );
  });
});

describe('rename highlight (ADR-0120 §4.3 mechanism 2)', () => {
  it('tells the editor which old references to flash per mode', () => {
    expect(renameHighlightTexts('render', SPEC, SPEC.fields[0]!)).toEqual(['props.speed']);
    expect(renameHighlightTexts('isolated', SPEC, SPEC.fields[0]!)).toEqual(['env.props.speed']);
    expect(renameHighlightTexts('framework', SPEC, SPEC.fields[0]!, 'vue')).toEqual([
      'bsProps.speed',
    ]);
    expect(renameHighlightTexts('framework', SPEC, SPEC.fields[0]!, 'react')).toEqual([
      'props.bsProps.speed',
      'bsProps.speed',
    ]);
  });
});

describe('event declaration consistency (ADR-0120 §4.2)', () => {
  it('accepts only names the template validator also accepts', () => {
    expect(EVENT_KEY_PATTERN.test('valueClick')).toBe(true);
    expect(EVENT_KEY_PATTERN.test(`a${'b'.repeat(31)}`)).toBe(true);
    expect(EVENT_KEY_PATTERN.test(`a${'b'.repeat(32)}`)).toBe(false);
  });

  it('preserves the template expression when the payload type changes', () => {
    const event = {
      name: 'valueClick',
      label: '数值点击',
      payload: { value: { type: 'string' as const, value: 'props.speed' } },
    };
    expect(setEventPayloadType(event, 'value', 'number').payload?.value).toEqual({
      type: 'number',
      value: 'props.speed',
    });
  });

  it('never generates a payload key that already exists', () => {
    expect(createEventPayloadKey(new Set(['value1', 'value3']))).toBe('value2');
  });

  it('keeps payload fields in place when renaming one', () => {
    const event = {
      name: 'valueClick',
      label: '数值点击',
      payload: {
        a: { type: 'number' as const, value: '1' },
        b: { type: 'string' as const, value: 'two' },
      },
    };
    expect(Object.keys(renameEventPayloadField(event, 'a', 'x').payload ?? {})).toEqual(['x', 'b']);
  });
});

describe('L1 emit (ADR-0120 §4.2)', () => {
  it('destructures emit into the render body so the copied snippet works as-is', () => {
    const code = buildSpecMaterialModule(SPEC, "emit('ping');");
    expect(code).toContain('formatNumber, emit }');
    expect(code).toContain("emit('ping');");
  });
});
