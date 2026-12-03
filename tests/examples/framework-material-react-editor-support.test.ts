// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  compileReactFrameworkPreview,
  createReactFrameworkDraftSource,
  createReactFrameworkPreviewElement,
  REACT_FRAMEWORK_STARTER_SOURCE,
} from '../../examples/react-host/src/screen/framework-materials';

/**
 * S4b（ADR-0119 §3.5）React 端：起步 TSX 能编译、新建草稿来源形状正确、
 * 预览元素能挂载并渲染出真实内容。编辑器内的交互由浏览器实测覆盖。
 */
describe('React framework starter source (ADR-0119 §3.5)', () => {
  it('creates a ready-to-edit AtomicComponentSource', async () => {
    const result = await createReactFrameworkDraftSource('host.online.new-react-test');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.framework?.kind).toBe('react-tsx');
    expect(result.value.framework?.authoringSource).toBe(REACT_FRAMEWORK_STARTER_SOURCE);
    expect(result.value.spec.type).toBe('host.online.new-react-test');
  });
});

describe('createReactFrameworkPreviewElement (ADR-0119 §3.5)', () => {
  it('mounts the starter component and renders the content prop', async () => {
    const draft = await createReactFrameworkDraftSource('host.online.react-preview-test');
    expect(draft.ok).toBe(true);
    if (!draft.ok) return;
    const compiledComponent = draft.value.framework?.compiledComponent;
    expect(compiledComponent).toBeDefined();
    if (compiledComponent === undefined) return;
    const preview = await compileReactFrameworkPreview(
      draft.value.spec,
      draft.value.framework?.authoringSource ?? '',
      { id: 'react-preview-test' },
    );
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const element = document.createElement(preview.value.preview.framework?.tagName ?? '');
    document.body.append(element);
    element.model = {
      componentId: 'preview',
      mode: 'design',
      interactive: false,
      props: { content: 'Hello from React preview' },
      style: { color: '#38bdf8' },
      size: { width: 240, height: 120 },
      dataState: { status: 'idle' },
    };
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(element.shadowRoot?.textContent).toContain('Hello from React preview');
    element.remove();
    // 同一份规格 + 编译产物第二次调用命中缓存，不重复 define 标签。
    const again = await createReactFrameworkPreviewElement(draft.value.spec, compiledComponent);
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.value.tagName).toBe(preview.value.preview.framework?.tagName);
  });
});

describe('MetricValue sample start (ADR-0119 §3.5 S5)', () => {
  it('creates a compilable framework draft from the static material sample', async () => {
    const { createReactFrameworkMetricDraftSource } = await import(
      '../../examples/react-host/src/screen/framework-materials'
    );
    const result = await createReactFrameworkMetricDraftSource('host.online.react-metric-sample');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.framework?.kind).toBe('react-tsx');
    expect(result.value.spec.name).toBe('指标读数');
    expect(result.value.spec.fields.some((field) => field.key === 'value')).toBe(true);
    expect(result.value.framework?.authoringSource).toContain('data-metric-value');
    expect(result.value.framework?.authoringSource).toContain('METRIC_VALUE_CONTAINER_STYLE');
  });
});
