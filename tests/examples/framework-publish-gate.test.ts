// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  type AtomicComponentSource,
  auditAtomicComponent,
  publishAtomicComponent,
  registerFrameworkPublishCompiler,
} from '../../examples/vanilla-host/src/screen/component-library';
import { computeFrameworkAuthoringDigest } from '../../examples/vanilla-host/src/screen/component-workshop';
import type { BaseScreenMaterialSpec } from '../../packages/plugin-sdk/src/index';

/**
 * ADR-0119 §3.5 发布链路：编译失败 / ABI 失败必须终止发布，不写包；摘要错位进体检错误。
 * 用注册表注入假编译器，验证门禁顺序，不触碰网络与后端。
 */
const SPEC: BaseScreenMaterialSpec = {
  type: 'host.online.publish-gate-test',
  name: '发布门禁测试',
  category: '测试',
  keywords: ['测试'],
  defaultSize: { width: 160, height: 120 },
  fields: [],
  data: { kind: 'none' },
};
const SOURCE = '<script setup>const x = 1</script><template><div /></template>';

async function frameworkSource(digestOverride?: string): Promise<AtomicComponentSource> {
  return {
    spec: SPEC,
    renderBody: '',
    framework: {
      kind: 'vue-sfc',
      authoringSource: SOURCE,
      authoringDigest: digestOverride ?? (await computeFrameworkAuthoringDigest(SOURCE)),
      compiledComponent: 'export function create(runtime) { return {}; }',
    },
  };
}

function failCompile(message: string): void {
  registerFrameworkPublishCompiler('vue-sfc', {
    compile: async () => ({
      ok: false,
      diagnostics: [
        { severity: 'error', code: 'PLUGIN_CORE_LIFECYCLE_INVALID', path: [], message },
      ],
    }),
    validateAbi: async () => ({ ok: true, value: null, diagnostics: [] }),
  });
}

describe('framework publish gate (ADR-0119 §3.5)', () => {
  it('rejects a source whose digest does not match the stored one', async () => {
    const findings = await auditAtomicComponent(await frameworkSource(`sha256:${'0'.repeat(64)}`));
    expect(findings.some((item) => item.rule === 'F1' && item.severity === 'error')).toBe(true);
  });

  it('aborts publish when compilation fails, before writing anything', async () => {
    failCompile('组件必须有 <template>。');
    const result = await publishAtomicComponent({
      type: SPEC.type,
      source: await frameworkSource(),
      pkg: undefined,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('编译失败');
      expect(result.findings?.some((item) => item.rule === 'F1')).toBe(true);
    }
  });

  it('aborts publish when the ABI check fails', async () => {
    registerFrameworkPublishCompiler('vue-sfc', {
      compile: async () => ({
        ok: true,
        value: {
          compiledComponent: 'export function create(runtime) { return {}; }',
          authoringDigest: await computeFrameworkAuthoringDigest(SOURCE),
        },
        diagnostics: [],
      }),
      validateAbi: async () => ({
        ok: false,
        diagnostics: [
          {
            severity: 'error',
            code: 'PLUGIN_CORE_LIFECYCLE_INVALID',
            path: [],
            message: 'no component',
          },
        ],
      }),
    });
    const result = await publishAtomicComponent({
      type: SPEC.type,
      source: await frameworkSource(),
      pkg: undefined,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('ABI 校验失败');
      expect(result.findings?.some((item) => item.rule === 'F1')).toBe(true);
    }
  });
});
