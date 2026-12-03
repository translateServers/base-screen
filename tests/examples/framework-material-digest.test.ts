// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  compileVueFrameworkMaterialPackage,
  loadVueFrameworkMaterialEntry,
} from '../../examples/vue-host/src/screen/framework-materials';
import type { OnlineMaterialPackageShape } from '../../examples/vue-host/src/types';
import {
  type BaseScreenMaterialSpec,
  compileBaseScreenMaterialSpec,
} from '../../packages/plugin-sdk/src/index';

/**
 * ADR-0119 §3.4 digest 回读校验：加载时来源摘要必须与来源文本一致；
 * 只改摘要、不改正文的包也要被拒绝（规范重建通过，但 digest 校验失败）。
 */
const SPEC: BaseScreenMaterialSpec = {
  type: 'host.online.digest-test',
  name: '摘要测试',
  category: '测试',
  keywords: ['测试'],
  defaultSize: { width: 120, height: 80 },
  fields: [],
  data: { kind: 'none' },
};
const SOURCE = '<script setup>const x = 1</script><template><div>{{ x }}</div></template>';

describe('framework authoring digest read-back (ADR-0119 §3.4)', () => {
  it('rejects a package whose digest no longer matches the authoring source', async () => {
    const built = await compileVueFrameworkMaterialPackage(SPEC, SOURCE, { id: SPEC.type });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const manifest = compileBaseScreenMaterialSpec(SPEC, { tagName: 'host-online-digest-test-1' });
    expect(manifest.ok).toBe(true);
    if (!manifest.ok) return;
    const tampered = built.value.code.replace(
      /\/\*authoring-digest:begin\*\/"sha256:[0-9a-f]{64}"\/\*authoring-digest:end\*\//,
      `/*authoring-digest:begin*/"sha256:${'0'.repeat(64)}"/*authoring-digest:end*/`,
    );
    const pkg: OnlineMaterialPackageShape = {
      id: 'digest-test',
      type: SPEC.type,
      name: SPEC.name,
      code: tampered,
      manifest: manifest.value as unknown as Record<string, unknown>,
      revision: 1,
      createdAt: '',
      updatedAt: '',
    };
    const loaded = await loadVueFrameworkMaterialEntry(pkg);
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.diagnostics[0]?.message).toContain('摘要');
  });
});
