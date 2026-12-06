// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  type AtomicComponentSource,
  applyReferenceRewrites,
  COMPONENT_STATE_TONE_DOTS,
  COMPONENT_STATE_TONES,
  countReferenceMatches,
  countRoleReferences,
  createEventPayloadKey,
  describeSpecCondition,
  EVENT_KEY_PATTERN,
  eventCallRewrites,
  fieldCompletionGroups,
  fieldInsertion,
  fieldReferenceRewrites,
  isNativeRenderSource,
  renameEventPayloadField,
  renameHighlightTexts,
  rewriteSampleRoleId,
  rewriteTemplateEventName,
  setEventPayloadType,
  specDataShapeLabel,
} from '../../examples/vanilla-host/src/screen/component-library';
import { buildSpecMaterialModule } from '../../examples/vanilla-host/src/screen/component-workshop';
import type { BaseScreenMaterialSpec } from '../../packages/plugin-sdk/src/index';

/**
 * 三条变量映射机制：补全带字段信息、新建字段自动插代码、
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

describe('field completions', () => {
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

describe('field insertion', () => {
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

describe('rename highlight', () => {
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

describe('event declaration consistency', () => {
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

describe('L1 emit', () => {
  it('destructures emit into the render body so the copied snippet works as-is', () => {
    const code = buildSpecMaterialModule(SPEC, "emit('ping');");
    expect(code).toContain('formatNumber, emit }');
    expect(code).toContain("emit('ping');");
  });
});

describe('reference rewrites', () => {
  const speed = SPEC.fields[0]!;
  const color = SPEC.fields[1]!;

  it('lists old → new access points for a rename and for a section move', () => {
    expect(
      fieldReferenceRewrites('render', SPEC, speed, { key: 'rpm', section: speed.section }),
    ).toEqual([{ from: 'props.speed', to: 'props.rpm' }]);
    // 换分组会翻转访问前缀：结构（props）→ 文字（style）。
    expect(
      fieldReferenceRewrites('render', SPEC, speed, { key: 'speed', section: 'text' }),
    ).toEqual([{ from: 'props.speed', to: 'style.speed' }]);
    expect(
      fieldReferenceRewrites('isolated', SPEC, speed, { key: 'speed', section: 'text' }),
    ).toEqual([{ from: 'env.props.speed', to: 'env.style.speed' }]);
    expect(
      fieldReferenceRewrites('framework', SPEC, speed, { key: 'speed', section: 'text' }, 'vue'),
    ).toEqual([{ from: 'bsProps.speed', to: 'bsStyle.speed' }]);
    // React 两种写法都在清单里，位置一一对应。
    expect(
      fieldReferenceRewrites('framework', SPEC, speed, { key: 'speed', section: 'text' }, 'react'),
    ).toEqual([
      { from: 'props.bsProps.speed', to: 'props.bsStyle.speed' },
      { from: 'bsProps.speed', to: 'bsStyle.speed' },
    ]);
    // L2 模板的绑定表达式与 L1 同形。
    expect(
      fieldReferenceRewrites('template', SPEC, color, { key: 'color', section: 'structure' }),
    ).toEqual([{ from: 'style.color', to: 'props.color' }]);
    // 名字与落点都没变：没有需要同步的引用。
    expect(fieldReferenceRewrites('render', SPEC, speed, speed)).toEqual([]);
  });

  it('rewrites only whole access points, in one pass, longest form first', () => {
    const source = [
      'const a = props.speed;',
      'const b = other.props.speed;', // 前面是 `.`：不是同一个访问点
      'const c = props.speedX;', // 后面还有标识符字符
      'const d = props.speed + props.speed;',
    ].join('\n');
    const rewrites = fieldReferenceRewrites('render', SPEC, speed, {
      key: 'rpm',
      section: speed.section,
    });
    expect(countReferenceMatches(source, rewrites)).toBe(3);
    const applied = applyReferenceRewrites(source, rewrites);
    expect(applied.count).toBe(3);
    expect(applied.text).toContain('const a = props.rpm;');
    expect(applied.text).toContain('const b = other.props.speed;');
    expect(applied.text).toContain('const c = props.speedX;');
    expect(applied.text).toContain('const d = props.rpm + props.rpm;');
  });

  it('never lets the short React form rewrite inside the long one', () => {
    const source = 'return props.bsProps.speed + bsProps.speed;';
    const rewrites = fieldReferenceRewrites(
      'framework',
      SPEC,
      speed,
      { key: 'speed', section: 'text' },
      'react',
    );
    const applied = applyReferenceRewrites(source, rewrites);
    expect(applied.count).toBe(2);
    expect(applied.text).toBe('return props.bsStyle.speed + bsStyle.speed;');
  });

  it('rewrites event trigger calls for both quote styles', () => {
    const rewrites = eventCallRewrites('render', 'ping', 'pong');
    const source = `emit('ping'); emit("ping"); env.emit('ping');`;
    expect(countReferenceMatches(source, rewrites)).toBe(2);
    expect(applyReferenceRewrites(source, rewrites).text).toBe(
      `emit('pong'); emit("pong"); env.emit('ping');`,
    );
    expect(eventCallRewrites('isolated', 'ping', 'pong')[0]).toEqual({
      from: "env.emit('ping'",
      to: "env.emit('pong'",
    });
    expect(eventCallRewrites('framework', 'ping', 'pong')[0]).toEqual({
      from: "bsEmit('ping'",
      to: "bsEmit('pong'",
    });
  });

  it('counts role reads without rewriting them', () => {
    const source = 'rows.map((row) => row.name + rows[0].name + name + row.nameX);';
    expect(countRoleReferences(source, 'name')).toBe(2);
    expect(countRoleReferences('', 'name')).toBe(0);
  });

  it('renames sample row keys deterministically', () => {
    const sample = [{ name: '华东', value: 1 }, { value: 2 }];
    const renamed = rewriteSampleRoleId(sample, 'name', 'label');
    expect(renamed.count).toBe(1);
    expect(renamed.sample).toEqual([{ label: '华东', value: 1 }, { value: 2 }]);
  });

  it('renames template event bindings by structure, not by text', () => {
    const text = JSON.stringify(
      {
        viewBox: [0, 0, 10, 10],
        nodes: [
          { kind: 'rect', id: 'bg', on: 'valueClick' },
          { kind: 'text', id: 't', content: 'valueClick' },
        ],
      },
      null,
      2,
    );
    const renamed = rewriteTemplateEventName(text, 'valueClick', 'readoutClick');
    expect(renamed.count).toBe(1);
    const parsed = JSON.parse(renamed.text) as { nodes: { on?: string; content?: string }[] };
    expect(parsed.nodes[0]?.on).toBe('readoutClick');
    // 正文里同名的字符串不是绑定，不能动。
    expect(parsed.nodes[1]?.content).toBe('valueClick');
    // 模板不是合法 JSON 时原样返回，交给体检报错。
    expect(rewriteTemplateEventName('{ not json', 'a', 'b')).toEqual({
      text: '{ not json',
      count: 0,
    });
  });
});

describe('condition wording', () => {
  const fields = [
    {
      key: 'showValue',
      label: '显示读数',
      section: 'format',
      kind: 'boolean' as const,
      default: true,
    },
    {
      key: 'mode',
      label: '模式',
      section: 'structure',
      kind: 'choice' as const,
      default: 'a',
      options: ['a', 'b'],
    },
  ];

  it('reads a condition as one sentence in author wording', () => {
    expect(describeSpecCondition(undefined, fields)).toBeUndefined();
    expect(describeSpecCondition({ key: 'showValue', equals: true }, fields)).toBe(
      '当「显示读数」等于 打开 时显示',
    );
    expect(describeSpecCondition({ key: 'showValue', equals: false }, fields)).toBe(
      '当「显示读数」等于 关闭 时显示',
    );
    expect(describeSpecCondition({ key: 'mode', operator: 'neq', value: 'b' }, fields)).toBe(
      '当「模式」不等于 b 时显示',
    );
    expect(describeSpecCondition({ key: 'mode', operator: 'in', value: ['a', 'b'] }, fields)).toBe(
      '当「模式」属于 a、b 时显示',
    );
    expect(describeSpecCondition({ key: 'mode', operator: 'not-in', value: [] }, fields)).toBe(
      '当「模式」不属于 （未选） 时显示',
    );
    expect(describeSpecCondition({ key: 'showValue', operator: 'exists' }, fields)).toBe(
      '当「显示读数」已设置时显示',
    );
    expect(describeSpecCondition({ key: 'showValue', operator: 'not-exists' }, fields)).toBe(
      '当「显示读数」未设置时显示',
    );
    // 依赖字段不在候选里时退回代码名，取值原样输出。
    expect(describeSpecCondition({ key: 'ghost', equals: true }, fields)).toBe(
      '当「ghost」等于 true 时显示',
    );
  });

  it('labels the data shape and maps state tones to dots', () => {
    expect(specDataShapeLabel({ kind: 'none' })).toBe('无');
    expect(specDataShapeLabel({ kind: 'scalar', valueType: 'number', sample: 1 })).toBe('单值');
    expect(
      specDataShapeLabel({
        kind: 'rows',
        roles: [{ id: 'name', label: '名称', valueType: 'string' }],
        sample: [],
      }),
    ).toBe('多行');
    expect(COMPONENT_STATE_TONES.map((tone) => tone.id)).toEqual([
      'danger',
      'warning',
      'info',
      'success',
    ]);
    expect(COMPONENT_STATE_TONE_DOTS).toEqual({
      danger: 'error',
      warning: 'warning',
      info: 'busy',
      success: 'ok',
    });
  });
});

describe('native render source', () => {
  const base = { spec: SPEC, renderBody: 'root.textContent = "";' };

  it('only treats host-realm render code as native', () => {
    expect(isNativeRenderSource(base)).toBe(true);
    expect(isNativeRenderSource(undefined)).toBe(false);
    const template: AtomicComponentSource = {
      spec: { ...SPEC, template: { viewBox: [0, 0, 10, 10], nodes: [] } },
      renderBody: '',
    };
    expect(isNativeRenderSource(template)).toBe(false);
    const isolated: AtomicComponentSource = {
      spec: { ...SPEC, isolated: { libraries: [] } },
      renderBody: 'export function create(env) {}',
    };
    expect(isNativeRenderSource(isolated)).toBe(false);
    const framework: AtomicComponentSource = {
      spec: SPEC,
      renderBody: '',
      framework: {
        kind: 'vue-sfc',
        authoringSource: '<template><div /></template>',
        authoringDigest: `sha256:${'0'.repeat(64)}`,
        compiledComponent: 'export default {}',
      },
    };
    expect(isNativeRenderSource(framework)).toBe(false);
  });
});
