// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as workshop from '../../examples/vue-host/src/screen/component-workshop';
import {
  compileVueFrameworkMaterialPackage,
  loadVueFrameworkMaterialEntry,
} from '../../examples/vue-host/src/screen/framework-materials';
import { compileVueSfcToModule } from '../../examples/vue-host/src/screen/vue-sfc-compiler';
import type { OnlineMaterialPackageShape } from '../../examples/vue-host/src/types';
import type { BaseScreenMaterialSpec } from '../../packages/plugin-sdk/src/index';
import { compileBaseScreenMaterialSpec } from '../../packages/plugin-sdk/src/index';

/**
 * F 级框架源码物料的运行时生命周期正确性（ADR-0119 §3.4a / §4 S1 验收门槛，2026-12-01 方向 A)。
 *
 * 这是修正整个方案的根本证据：最初设计假设"编译产物可以直接复用 L1 的一次性绘制 ABI"，
 * material-rendered-element.ts 的真实调用方式（每次重绘新建空白 root、同步跑一次渲染、旧子树
 * 整体丢弃）会让 Vue 组件的 onMounted 重复触发、onUnmounted 永不触发、内部状态被反复清空。
 * 这里用真实的 @vue/compiler-sfc 编译、真实的 Vue 运行时挂载（jsdom 环境），证明新的挂载一次/
 * 响应式更新/正确卸载元素工厂没有这个问题。
 */

const SFC_SOURCE = `
<script setup>
import { ref, onMounted, onUnmounted } from 'vue'
defineProps(['bsProps', 'bsStyle', 'bsSize', 'bsMode', 'bsValue', 'bsRows'])
const count = ref(0)
const mountCount = ref(0)
onMounted(() => { mountCount.value++ })
onUnmounted(() => { window.__lifecycleTestUnmounted = true })
function increment() { count.value++ }
</script>
<template>
  <div>
    <button data-testid="inc" @click="increment">+</button>
    <span data-testid="count">{{ count }}</span>
    <span data-testid="mounts">{{ mountCount }}</span>
    <span data-testid="label">{{ bsProps && bsProps.label }}</span>
  </div>
</template>
`;

const SPEC: BaseScreenMaterialSpec = {
  type: 'host.online.lifecycle-test',
  name: '生命周期测试组件',
  category: '测试',
  keywords: ['测试'],
  defaultSize: { width: 160, height: 120 },
  fields: [],
  data: { kind: 'none' },
};

describe('vue sfc compiler (ADR-0119 §3.2)', () => {
  it('compiles a real <script setup> + <template> component to a zero-bare-import module', async () => {
    const compiled = compileVueSfcToModule(SFC_SOURCE, { id: 'lifecycle-test' });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.value).toContain('export function create(runtime)');
    expect(compiled.value).toContain('runtime.vue');
    expect(compiled.value).not.toMatch(/^\s*import\s/m);
  });

  it('is deterministic: compiling the same source twice yields identical output', () => {
    const first = compileVueSfcToModule(SFC_SOURCE, { id: 'determinism-test' });
    const second = compileVueSfcToModule(SFC_SOURCE, { id: 'determinism-test' });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.value).toBe(second.value);
  });

  it('rejects a component without <script setup>', () => {
    const result = compileVueSfcToModule('<template><div>no script</div></template>', {
      id: 'no-script',
    });
    expect(result.ok).toBe(false);
  });

  it('rejects any import not from "vue"', () => {
    const malicious = `
<script setup>
import { evil } from 'some-other-package'
</script>
<template><div>{{ evil }}</div></template>
`;
    const result = compileVueSfcToModule(malicious, { id: 'malicious' });
    expect(result.ok).toBe(false);
  });
});

// 本文件只验证挂载/样式语义；验签由专门的加载门禁用例覆盖。
beforeEach(() => {
  vi.spyOn(workshop, 'verifyCodeBearingAttestation').mockResolvedValue({ ok: true });
});
afterEach(() => vi.restoreAllMocks());

describe('mount-once Vue material element lifecycle (ADR-0119 §3.4a)', () => {
  it('mounts once, preserves internal state across externally pushed prop updates, and unmounts cleanly on disconnect', async () => {
    (window as unknown as { __lifecycleTestUnmounted?: boolean }).__lifecycleTestUnmounted = false;

    const built = await compileVueFrameworkMaterialPackage(SPEC, SFC_SOURCE, {
      id: 'lifecycle-test',
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const manifest = compileBaseScreenMaterialSpec(SPEC, {
      tagName: 'host-online-lifecycle-test-1',
    });
    expect(manifest.ok).toBe(true);
    if (!manifest.ok) return;

    const pkg: OnlineMaterialPackageShape = {
      id: 'lifecycle-test',
      type: SPEC.type,
      name: SPEC.name,
      code: built.value.code,
      manifest: manifest.value as unknown as Record<string, unknown>,
      revision: 1,
      createdAt: '',
      updatedAt: '',
    };

    const entry = await loadVueFrameworkMaterialEntry(pkg);
    expect(entry.ok).toBe(true);
    if (!entry.ok) return;

    const tagName = entry.value.manifest.tagName;
    const element = document.createElement(tagName) as HTMLElement & {
      model: {
        componentId: string;
        mode: 'design' | 'preview' | 'viewer';
        interactive: boolean;
        props: Record<string, unknown>;
        style: Record<string, unknown>;
        size: { width: number; height: number };
        dataState: { status: 'idle' | 'loading' | 'ready' | 'error' };
      };
    };
    document.body.append(element);

    const baseModel = {
      componentId: 'c1',
      mode: 'preview' as const,
      interactive: false,
      style: {},
      size: { width: 160, height: 120 },
      dataState: { status: 'idle' as const },
    };

    // 首次挂载。
    element.model = { ...baseModel, props: { label: 'first' } };
    // Vue 的 onMounted 经调度队列在微任务里触发，不是在 app.mount() 同步返回时就跑完。
    await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
    const shadow = element.shadowRoot;
    expect(shadow).not.toBeNull();
    const mountsText = () => shadow?.querySelector('[data-testid="mounts"]')?.textContent;
    const countText = () => shadow?.querySelector('[data-testid="count"]')?.textContent;
    const labelText = () => shadow?.querySelector('[data-testid="label"]')?.textContent;

    expect(mountsText()).toBe('1');
    expect(labelText()).toBe('first');

    // 点击内部按钮，让组件自己的 ref 状态发生变化（不是外部驱动的）。
    const button = shadow?.querySelector<HTMLButtonElement>('[data-testid="inc"]');
    button?.click();
    await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
    expect(countText()).toBe('1');

    // 外部再推送一次新的 props（模拟宿主数据/样式变化触发的 model 更新）。
    element.model = { ...baseModel, props: { label: 'second' } };
    await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));

    // 核心断言：这是整个方案要修正的 bug 本身——
    // 1) 没有重新挂载：mounts 仍是 1，不是 2（onMounted 没有重复触发）；
    // 2) 内部状态被保留：count 仍是 1，不是被清空重置为 0;
    // 3) 新 props 已经生效：label 变成了 'second'。
    expect(mountsText()).toBe('1');
    expect(countText()).toBe('1');
    expect(labelText()).toBe('second');

    // 断开连接：真实框架卸载必须被调用，触发 onUnmounted 的清理函数——
    // 一次性绘制模型做不到这一点（旧 root 只是被丢弃，从未被"卸载"）。
    element.remove();
    expect(
      (window as unknown as { __lifecycleTestUnmounted?: boolean }).__lifecycleTestUnmounted,
    ).toBe(true);
  });
});

describe('vue scoped styles (ADR-0119 §3.2)', () => {
  const SFC_WITH_STYLE = `
<script setup>
const label = 'styled'
</script>
<template>
  <div class="box">{{ label }}</div>
</template>
<style scoped>
.box { color: red; }
</style>
`;

  it('compiles <style scoped> into scoped CSS and injects it into the shadow root', async () => {
    const compiled = compileVueSfcToModule(SFC_WITH_STYLE, { id: 'style-test' });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.value).toContain('__bsStyles');
    expect(compiled.value).toContain('data-v-style-test');
    expect(compiled.value).toContain('.box[data-v-style-test]');

    const built = await compileVueFrameworkMaterialPackage(SPEC, SFC_WITH_STYLE, {
      id: 'style-package-test',
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const manifest = compileBaseScreenMaterialSpec(SPEC, {
      tagName: 'host-online-style-package-test-1',
    });
    expect(manifest.ok).toBe(true);
    if (!manifest.ok) return;
    const pkg: OnlineMaterialPackageShape = {
      id: 'style-package-test',
      type: SPEC.type,
      name: SPEC.name,
      code: built.value.code,
      manifest: manifest.value as unknown as Record<string, unknown>,
      revision: 1,
      createdAt: '',
      updatedAt: '',
    };
    const entry = await loadVueFrameworkMaterialEntry(pkg);
    expect(entry.ok).toBe(true);
    if (!entry.ok) return;
    const element = document.createElement(entry.value.manifest.tagName) as HTMLElement & {
      model: unknown;
    };
    document.body.append(element);
    element.model = {
      componentId: 'c1',
      mode: 'preview',
      interactive: false,
      props: {},
      style: {},
      size: { width: 120, height: 80 },
      dataState: { status: 'idle' },
    };
    await new Promise((resolve) => queueMicrotask(() => resolve(undefined)));
    const shadow = element.shadowRoot;
    expect(shadow?.querySelector('[data-base-screen-material-style]')?.textContent).toContain(
      '.box[data-v-online-material]',
    );
    expect(shadow?.querySelector('.box')?.hasAttribute('data-v-online-material')).toBe(true);
    element.remove();
  });
});

describe('vue danger scan parity (ADR-0119 §3.6)', () => {
  it('rejects browser storage and direct page messaging', () => {
    const storage = compileVueSfcToModule(
      '<script setup>localStorage.setItem("x", "1")</script><template><div /></template>',
      { id: 'storage' },
    );
    expect(storage.ok).toBe(false);
    const messaging = compileVueSfcToModule(
      '<script setup>window.parent.postMessage("x", "*")</script><template><div /></template>',
      { id: 'messaging' },
    );
    expect(messaging.ok).toBe(false);
  });
});
