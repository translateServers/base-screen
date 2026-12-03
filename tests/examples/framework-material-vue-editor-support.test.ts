// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  compileVueFrameworkAuthoringSource,
  createVueFrameworkDraftSource,
  createVueFrameworkPreviewElement,
  VUE_FRAMEWORK_STARTER_SOURCE,
} from '../../examples/vue-host/src/screen/framework-materials';

// 不从 component-library.ts 导入 isFrameworkComponentSource：那个文件经 host-runtime.ts /
// register.ts 间接引用 MetricValue.vue，根 vitest 配置没有 @vitejs/plugin-vue，会在 import
// 分析阶段直接失败。这里只测 framework-materials.ts 自己的导出，直接判字段即可，不借用那个谓词。

/**
 * S4b（ADR-0119 §3.5 新建入口 / 预览）：Vue 案例新增的编辑器支撑函数——起步源码能编译、新建草稿
 * 来源形状正确、预览元素能挂载并渲染出真实内容。这些是 ComponentAtomicEdit.vue 调用的底层函数，
 * 这里独立验证它们本身是对的；.vue 组件内的交互仍需浏览器点击验证（ADR 之外的工程纪律：此案例
 * 项目的验收以浏览器实际操作为主）。
 */
describe('Vue framework starter source (ADR-0119 §3.5, S4b)', () => {
  it('compiles cleanly and deterministically on its own', async () => {
    const compiled = await compileVueFrameworkAuthoringSource(VUE_FRAMEWORK_STARTER_SOURCE, {
      id: 'starter-check',
    });
    expect(compiled.ok).toBe(true);
  });

  it('createVueFrameworkDraftSource returns a ready-to-edit AtomicComponentSource', async () => {
    const result = await createVueFrameworkDraftSource('host.online.new-vue-test');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.framework).toBeDefined();
    expect(result.value.spec.type).toBe('host.online.new-vue-test');
    expect(result.value.framework?.kind).toBe('vue-sfc');
    expect(result.value.framework?.authoringSource).toBe(VUE_FRAMEWORK_STARTER_SOURCE);
  });
});

describe('createVueFrameworkPreviewElement (ADR-0119 §3.5 预览)', () => {
  it('mounts the starter component and renders the label prop', async () => {
    const draft = await createVueFrameworkDraftSource('host.online.preview-test');
    expect(draft.ok).toBe(true);
    if (!draft.ok) return;
    const compiledComponent = draft.value.framework?.compiledComponent;
    expect(compiledComponent).toBeDefined();
    if (compiledComponent === undefined) return;

    const defined = await createVueFrameworkPreviewElement(draft.value.spec, compiledComponent);
    expect(defined.ok).toBe(true);
    if (!defined.ok) return;

    const element = document.createElement(defined.value.tagName) as HTMLElement & {
      model: unknown;
    };
    document.body.append(element);
    element.model = {
      componentId: 'preview',
      mode: 'design',
      interactive: false,
      props: { content: 'Hello from preview' },
      style: { color: '#38bdf8' },
      size: { width: 240, height: 120 },
      dataState: { status: 'idle' },
    };
    await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
    expect(element.shadowRoot?.textContent).toContain('Hello from preview');

    // 同一份规格 + 编译产物第二次调用拿到同一个标签（缓存命中，不重复 define）。
    const definedAgain = await createVueFrameworkPreviewElement(
      draft.value.spec,
      compiledComponent,
    );
    expect(definedAgain.ok).toBe(true);
    if (definedAgain.ok) expect(definedAgain.value.tagName).toBe(defined.value.tagName);
  });
});

describe('MetricValue sample start (ADR-0119 §3.5 S5)', () => {
  it('creates a compilable framework draft from the static material sample', async () => {
    const { createVueFrameworkMetricDraftSource } = await import(
      '../../examples/vue-host/src/screen/framework-materials'
    );
    const result = await createVueFrameworkMetricDraftSource('host.online.metric-sample-test');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.framework?.kind).toBe('vue-sfc');
    expect(result.value.spec.name).toBe('指标读数');
    expect(result.value.spec.fields.some((field) => field.key === 'value')).toBe(true);
    // 起点必须来自真实静态资产，而不是 framework-materials.ts 里的第二份硬编码副本。
    expect(result.value.framework?.authoringSource).toContain('data-metric-value');
    expect(result.value.framework?.authoringSource).toContain('METRIC_VALUE_CONTAINER_STYLE');
  });
});
