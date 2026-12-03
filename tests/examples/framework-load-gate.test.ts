// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as reactWorkshop from '../../examples/react-host/src/screen/component-workshop';
import {
  compileReactFrameworkMaterialPackage,
  loadReactFrameworkMaterialEntry,
} from '../../examples/react-host/src/screen/framework-materials';
import type { OnlineMaterialPackageShape as ReactPackage } from '../../examples/react-host/src/types';
import * as vueWorkshop from '../../examples/vue-host/src/screen/component-workshop';
import {
  compileVueFrameworkMaterialPackage,
  loadVueFrameworkMaterialEntry,
} from '../../examples/vue-host/src/screen/framework-materials';
import type { OnlineMaterialPackageShape as VuePackage } from '../../examples/vue-host/src/types';
import {
  type BaseScreenMaterialSpec,
  compileBaseScreenMaterialSpec,
} from '../../packages/plugin-sdk/src/index';

/**
 * ADR-0119 §3.4/§3.5 加载门禁：F 包必须走过发布签名；存储的 Manifest 必须与包内规格重编译的
 * 结果一致。两道门禁都在 import() 编译产物之前执行，坏包不会被求值。
 */

const VUE_SOURCE = '<script setup>const x = 1</script><template><div>{{ x }}</div></template>';
const REACT_SOURCE = 'export default function Sample() { return <div>ok</div>; }';

function spec(type: string): BaseScreenMaterialSpec {
  return {
    type,
    name: '加载门禁测试',
    category: '测试',
    keywords: ['测试'],
    defaultSize: { width: 120, height: 80 },
    fields: [],
    data: { kind: 'none' },
  };
}

function manifestOf(input: BaseScreenMaterialSpec, tagName: string) {
  const manifest = compileBaseScreenMaterialSpec(input, { tagName });
  if (!manifest.ok) throw new Error(manifest.diagnostics[0]?.message ?? '清单编译失败');
  return manifest.value;
}

describe('framework material load gate (ADR-0119 §3.4/§3.5)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('refuses a Vue package without a valid publish attestation', async () => {
    const built = spec('host.online.load-gate-vue-unsigned');
    const code = await compileVueFrameworkMaterialPackage(built, VUE_SOURCE, { id: built.type });
    expect(code.ok).toBe(true);
    if (!code.ok) return;
    vi.spyOn(vueWorkshop, 'verifyCodeBearingAttestation').mockResolvedValue({
      ok: false,
      message: '没有有效的发布签名',
    });
    const pkg: VuePackage = {
      id: 'vue-unsigned',
      type: built.type,
      name: built.name,
      code: code.value.code,
      manifest: manifestOf(built, 'host-online-load-gate-vue-unsigned') as unknown as Record<
        string,
        unknown
      >,
      revision: 1,
      createdAt: '',
      updatedAt: '',
    };
    const loaded = await loadVueFrameworkMaterialEntry(pkg);
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.diagnostics[0]?.message).toContain('发布签名');
  });

  it('refuses a React package whose stored manifest disagrees with its spec', async () => {
    const built = spec('host.online.load-gate-react-manifest');
    const code = await compileReactFrameworkMaterialPackage(built, REACT_SOURCE, {
      id: built.type,
    });
    expect(code.ok).toBe(true);
    if (!code.ok) return;
    vi.spyOn(reactWorkshop, 'verifyCodeBearingAttestation').mockResolvedValue({ ok: true });
    const stored = {
      ...manifestOf(built, 'host-online-load-gate-react-manifest'),
      name: '被改过的清单',
    };
    const pkg: ReactPackage = {
      id: 'react-manifest-mismatch',
      type: built.type,
      name: built.name,
      code: code.value.code,
      manifest: stored as unknown as Record<string, unknown>,
      revision: 1,
      createdAt: '',
      updatedAt: '',
    };
    const loaded = await loadReactFrameworkMaterialEntry(pkg);
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.diagnostics[0]?.message).toContain('清单');
  });
});
