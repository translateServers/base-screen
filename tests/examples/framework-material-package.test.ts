import { describe, expect, it } from 'vitest';
import {
  buildFrameworkMaterialModule,
  buildSpecMaterialModule,
  computeFrameworkAuthoringDigest,
  frameworkAuthoringSourceKindOf,
  readFrameworkMaterialModule,
  readIsolatedMaterialModule,
  readSpecMaterialModule,
  readTemplateMaterialModule,
} from '../../examples/vanilla-host/src/screen/component-workshop';
import type { BaseScreenMaterialSpec } from '../../packages/plugin-sdk/src/index';

/**
 * F 级框架源码在线物料的包格式（ADR-0119 §3.4,2026-12-01 修正为方向 A / S1)：产物不是渲染函数体,
 * 而是一段零裸导入的 ESM 模块文本（compiledComponent），导出 create(runtime)。这里只测试格式契约
 * 本身——真正的 Vue 编译器接入与挂载一次的运行时元素在 vue-sfc-compiler.ts / framework-materials.ts
 * 里（host-specific,不进共享文件),有自己的生命周期正确性测试。
 */
const SPEC: BaseScreenMaterialSpec = {
  type: 'host.online.framework-pkg-test',
  name: '框架源码包测试',
  category: '测试',
  keywords: ['测试'],
  defaultSize: { width: 160, height: 120 },
  fields: [{ key: 'color', label: '文字色', section: 'text', kind: 'color', default: '#e2e8f0' }],
  data: { kind: 'scalar', valueType: 'number', sample: 42 },
};

const AUTHORING_SOURCE = [
  '<script setup lang="ts">',
  'defineProps<{ color: string }>();',
  '</script>',
  '<template><div :style="{ color }">42</div></template>',
].join('\n');

// 刻意带上标记文本、换行与引号：回读不能被编译产物内容干扰。
const COMPILED_COMPONENT = [
  '// not executed here',
  'export function create(runtime) {',
  '  const { defineComponent, h } = runtime.vue;',
  '  return defineComponent({ render() { return h("div", "42"); } });',
  '}',
].join('\n');

async function buildModule(
  authoringSourceKind: 'vue-sfc' | 'react-tsx' = 'vue-sfc',
  authoringSource = AUTHORING_SOURCE,
  compiledComponent = COMPILED_COMPONENT,
): Promise<{ code: string; digest: string }> {
  const digest = await computeFrameworkAuthoringDigest(authoringSource);
  return {
    code: buildFrameworkMaterialModule(
      SPEC,
      authoringSourceKind,
      authoringSource,
      digest,
      compiledComponent,
    ),
    digest,
  };
}

describe('framework source material package format (ADR-0119)', () => {
  it('round-trips spec, authoring source, digest and compiled component without executing anything', async () => {
    const { code, digest } = await buildModule();
    const read = readFrameworkMaterialModule(code);
    expect(read?.ok).toBe(true);
    if (read?.ok !== true) return;
    expect(read.value.spec).toEqual(SPEC);
    expect(read.value.authoringSourceKind).toBe('vue-sfc');
    expect(read.value.authoringSource).toBe(AUTHORING_SOURCE);
    expect(read.value.authoringDigest).toBe(digest);
    expect(read.value.compiledComponent).toBe(COMPILED_COMPONENT);
    // 同 realm 的其它读取函数都不把它当成自己的包。
    expect(readIsolatedMaterialModule(code)).toBeUndefined();
    expect(readTemplateMaterialModule(code)).toBeUndefined();
    expect(readSpecMaterialModule(code)).toBeUndefined();
  });

  it('reports the declared authoring source kind without parsing the body', async () => {
    const vue = await buildModule('vue-sfc');
    const react = await buildModule('react-tsx', '<div>react</div>', 'export function create(){}');
    expect(frameworkAuthoringSourceKindOf(vue.code)).toBe('vue-sfc');
    expect(frameworkAuthoringSourceKindOf(react.code)).toBe('react-tsx');
    expect(
      frameworkAuthoringSourceKindOf(buildSpecMaterialModule(SPEC, 'root.textContent = "x";')),
    ).toBeUndefined();
    expect(frameworkAuthoringSourceKindOf('export default class X {}')).toBeUndefined();
  });

  it('computes a stable sha256: digest for the same authoring source', async () => {
    const first = await computeFrameworkAuthoringDigest(AUTHORING_SOURCE);
    const second = await computeFrameworkAuthoringDigest(AUTHORING_SOURCE);
    expect(first).toBe(second);
    expect(first).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(await computeFrameworkAuthoringDigest('different')).not.toBe(first);
  });

  it('is not a framework module when the header is absent, even with matching tail markers', () => {
    expect(
      readFrameworkMaterialModule(buildSpecMaterialModule(SPEC, 'root.textContent = "x";')),
    ).toBeUndefined();
  });

  it('fails closed when anything is appended, swapped or the digest format is wrong', async () => {
    const { code, digest } = await buildModule();
    const tampered = [
      `${code}export function extra() { return 1; }\n`,
      code.replace('export const authoringSource', 'export let authoringSource'),
      code.replace(
        /\/\*authoring-digest:begin\*\/[\s\S]*?\/\*authoring-digest:end\*\//,
        '/*authoring-digest:begin*/"not-a-digest"/*authoring-digest:end*/',
      ),
      code.slice(0, code.indexOf('export const authoringSource')),
    ];
    for (const item of tampered) {
      const read = readFrameworkMaterialModule(item);
      expect(read?.ok).toBe(false);
    }
    // 摘要格式本身合法，但换成别的来源摘要——格式校验不比对"摘要是否对得上来源"，只比对格式；
    // round-trip 校验也不会发现这个问题（因为它是用读出来的 digest 原样重建的）。这是预期行为：
    // "摘要是否对应来源"是编辑器重新打开草稿时才做的生产态校验，不是加载时的格式校验职责。
    const wrongDigest = buildFrameworkMaterialModule(
      SPEC,
      'vue-sfc',
      AUTHORING_SOURCE,
      await computeFrameworkAuthoringDigest('other source'),
      COMPILED_COMPONENT,
    );
    expect(readFrameworkMaterialModule(wrongDigest)?.ok).toBe(true);
    expect(digest).not.toBe(await computeFrameworkAuthoringDigest('other source'));
  });

  it('rejects a spec carrying isolated or template (F is mutually exclusive with L2/L3)', async () => {
    const digest = await computeFrameworkAuthoringDigest(AUTHORING_SOURCE);
    const withIsolated = buildFrameworkMaterialModule(
      { ...SPEC, isolated: { libraries: [] } },
      'vue-sfc',
      AUTHORING_SOURCE,
      digest,
      COMPILED_COMPONENT,
    );
    const read = readFrameworkMaterialModule(withIsolated);
    expect(read?.ok).toBe(false);
  });
});
