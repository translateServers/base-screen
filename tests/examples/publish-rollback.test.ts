// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../examples/vanilla-host/src/lib/api';
import {
  publishAtomicComponent,
  registerFrameworkPublishCompiler,
} from '../../examples/vanilla-host/src/screen/component-library';
import { computeFrameworkAuthoringDigest } from '../../examples/vanilla-host/src/screen/component-workshop';
import * as hostRuntime from '../../examples/vanilla-host/src/screen/host-runtime';
import type { OnlineMaterialPackageShape } from '../../examples/vanilla-host/src/types';
import {
  type BaseScreenMaterialSpec,
  compileBaseScreenMaterialSpec,
} from '../../packages/plugin-sdk/src/index';

const SPEC: BaseScreenMaterialSpec = {
  type: 'host.online.publish-rollback-test',
  name: '发布回滚测试',
  category: '测试',
  keywords: ['测试'],
  defaultSize: { width: 160, height: 120 },
  fields: [],
  data: { kind: 'none' },
};
const SOURCE = '<script setup>const x = 1</script><template><div>{{ x }}</div></template>';
const APPLY_FAILURE = {
  ok: false as const,
  diagnostics: [
    {
      severity: 'error' as const,
      code: 'PLUGIN_CORE_LIFECYCLE_INVALID' as const,
      path: [],
      message: 'catalog 更新失败',
    },
  ],
};
const APPLY_OK = { ok: true as const, value: null, diagnostics: [] };

function makePackage(code: string, revision: number, tagName: string): OnlineMaterialPackageShape {
  const manifest = compileBaseScreenMaterialSpec(SPEC, { tagName });
  if (!manifest.ok) throw new Error(manifest.diagnostics[0]?.message ?? '清单编译失败');
  return {
    id: 'rollback-test',
    type: SPEC.type,
    name: SPEC.name,
    code,
    manifest: manifest.value as unknown as Record<string, unknown>,
    revision,
    createdAt: '',
    updatedAt: '',
  };
}

async function source() {
  return {
    spec: SPEC,
    renderBody: '',
    framework: {
      kind: 'vue-sfc' as const,
      authoringSource: SOURCE,
      authoringDigest: await computeFrameworkAuthoringDigest(SOURCE),
      compiledComponent: 'export function create(runtime) { return {}; }',
    },
  };
}

function mockRuntime(apply: ReturnType<typeof vi.fn>, remove: ReturnType<typeof vi.fn>): void {
  vi.spyOn(hostRuntime, 'loadHostRuntime').mockResolvedValue({
    applyOnlineMaterialPackage: apply,
    removeOnlineMaterialPackage: remove,
  } as never);
}

describe('publish rollback when catalog refresh fails (ADR-0119 §3.5)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('removes a newly created package so the database is not left ahead of the catalog', async () => {
    registerFrameworkPublishCompiler('vue-sfc', {
      compile: async (authoringSource) => ({
        ok: true,
        value: {
          compiledComponent: 'export function create(runtime) { return {}; }',
          authoringDigest: await computeFrameworkAuthoringDigest(authoringSource),
        },
        diagnostics: [],
      }),
      validateAbi: async () => ({ ok: true, value: null, diagnostics: [] }),
    });
    const saved = makePackage('new-code', 1, 'host-online-rollback-new');
    const create = vi
      .spyOn(api, 'createMaterialPackage')
      .mockResolvedValue({ ok: true, data: { package: saved } });
    const removed = vi
      .spyOn(api, 'deleteMaterialPackage')
      .mockResolvedValue({ ok: true, data: { deleted: true, id: saved.id } });
    const apply = vi.fn().mockResolvedValue(APPLY_FAILURE);
    const remove = vi.fn().mockResolvedValue(APPLY_OK);
    mockRuntime(apply, remove);

    const result = await publishAtomicComponent({
      type: SPEC.type,
      source: await source(),
      pkg: undefined,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('已回滚');
    expect(create).toHaveBeenCalledTimes(1);
    expect(removed).toHaveBeenCalledWith(saved.id);
    expect(remove).toHaveBeenCalledWith(SPEC.type);
  });

  it('restores the previous code and manifest when an update cannot be applied', async () => {
    registerFrameworkPublishCompiler('vue-sfc', {
      compile: async (authoringSource) => ({
        ok: true,
        value: {
          compiledComponent: 'export function create(runtime) { return {}; }',
          authoringDigest: await computeFrameworkAuthoringDigest(authoringSource),
        },
        diagnostics: [],
      }),
      validateAbi: async () => ({ ok: true, value: null, diagnostics: [] }),
    });
    const previous = makePackage('old-code', 3, 'host-online-rollback-old');
    const saved = makePackage('new-code', 4, 'host-online-rollback-new');
    const restored = makePackage('old-code', 5, 'host-online-rollback-old');
    const update = vi
      .spyOn(api, 'updateMaterialPackage')
      .mockResolvedValueOnce({ ok: true, data: { package: saved } })
      .mockResolvedValueOnce({ ok: true, data: { package: restored } });
    const apply = vi.fn().mockResolvedValueOnce(APPLY_FAILURE).mockResolvedValueOnce(APPLY_OK);
    const remove = vi.fn().mockResolvedValue(APPLY_OK);
    mockRuntime(apply, remove);

    const result = await publishAtomicComponent({
      type: SPEC.type,
      source: await source(),
      pkg: previous,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('已回滚');
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenNthCalledWith(
      2,
      previous.id,
      expect.objectContaining({ code: 'old-code', revision: saved.revision }),
    );
    expect(apply).toHaveBeenCalledTimes(2);
  });
});
