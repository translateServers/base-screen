// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  type AtomicComponentSource,
  buildAtomicComponentModule,
  isFrameworkComponentSource,
  isIsolatedComponentSource,
  isTemplateComponentSource,
  readSource,
} from '../../examples/vanilla-host/src/screen/component-library';
import { computeFrameworkAuthoringDigest } from '../../examples/vanilla-host/src/screen/component-workshop';
import type { BaseScreenMaterialSpec } from '../../packages/plugin-sdk/src/index';

/**
 * S4a（ADR-0119 §3.4a 底座）：AtomicComponentSource 新增的 F 级（框架源码）变体 —— 类型、
 * 格式往返（build ⇄ read）与现有 L1/L2/L3 变体互不干扰。这是草稿保存/发布链路改走
 * buildAtomicComponentModule 之前的地基验证,UI 接入（S4b/S4c）尚未开始。
 */
const SPEC: BaseScreenMaterialSpec = {
  type: 'host.online.atomic-source-framework-test',
  name: '框架来源测试',
  category: '测试',
  keywords: ['测试'],
  defaultSize: { width: 160, height: 120 },
  fields: [],
  data: { kind: 'none' },
};

const AUTHORING_SOURCE = '<script setup></script><template><div /></template>';
const COMPILED_COMPONENT = 'export function create(runtime) { return {}; }';

async function frameworkSource(): Promise<AtomicComponentSource> {
  const authoringDigest = await computeFrameworkAuthoringDigest(AUTHORING_SOURCE);
  return {
    spec: SPEC,
    renderBody: '',
    framework: {
      kind: 'vue-sfc',
      authoringSource: AUTHORING_SOURCE,
      authoringDigest,
      compiledComponent: COMPILED_COMPONENT,
    },
  };
}

describe('AtomicComponentSource framework variant (ADR-0119 §3.4a, S4a)', () => {
  it('is recognized by isFrameworkComponentSource and not by the L2/L3 predicates', async () => {
    const source = await frameworkSource();
    expect(isFrameworkComponentSource(source)).toBe(true);
    expect(isTemplateComponentSource(source)).toBe(false);
    expect(isIsolatedComponentSource(source)).toBe(false);
  });

  it('round-trips through buildAtomicComponentModule and readSource', async () => {
    const source = await frameworkSource();
    const code = buildAtomicComponentModule(source);
    const read = readSource(code);
    expect(read).toBeDefined();
    if (read === undefined) return;
    expect(isFrameworkComponentSource(read)).toBe(true);
    expect(read.spec).toEqual(SPEC);
    expect(read.framework).toEqual(source.framework);
  });

  it('keeps L1 sources (no framework field) building and reading as before', () => {
    const source: AtomicComponentSource = {
      spec: SPEC,
      renderBody: "root.textContent = String(value ?? '');",
    };
    const code = buildAtomicComponentModule(source);
    expect(code).not.toContain('authoring-source');
    const read = readSource(code);
    expect(read).toBeDefined();
    if (read === undefined) return;
    expect(isFrameworkComponentSource(read)).toBe(false);
    expect(read.renderBody).toBe(source.renderBody);
  });

  it('fails to read back a framework module whose spec conflicts with isolated/template', async () => {
    const digest = await computeFrameworkAuthoringDigest(AUTHORING_SOURCE);
    const source: AtomicComponentSource = {
      spec: { ...SPEC, isolated: { libraries: [] } },
      renderBody: '',
      framework: {
        kind: 'vue-sfc',
        authoringSource: AUTHORING_SOURCE,
        authoringDigest: digest,
        compiledComponent: COMPILED_COMPONENT,
      },
    };
    const code = buildAtomicComponentModule(source);
    expect(readSource(code)).toBeUndefined();
  });
});
