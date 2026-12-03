// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as workshop from '../../examples/react-host/src/screen/component-workshop';
import {
  compileReactFrameworkMaterialPackage,
  loadReactFrameworkMaterialEntry,
} from '../../examples/react-host/src/screen/framework-materials';
import { compileReactTsxToModule } from '../../examples/react-host/src/screen/react-tsx-compiler';
import type { OnlineMaterialPackageShape } from '../../examples/react-host/src/types';
import type { BaseScreenMaterialSpec } from '../../packages/plugin-sdk/src/index';
import { compileBaseScreenMaterialSpec } from '../../packages/plugin-sdk/src/index';

/**
 * F 级框架源码物料的运行时生命周期正确性 —— React 版（ADR-0119 §3.4a / §4 S2 验收门槛，
 * 2026-12-01 方向 A)。与 vue-host 的同名测试（framework-material-vue-lifecycle.test.ts）同构，
 * 证明 createRoot + 对同一个 root 反复 render 的更新机制同样不会导致 useState 被重置、
 * useEffect 重复触发，且 root.unmount() 真正触发清理函数。
 */

const TSX_SOURCE = `
import { useState, useEffect } from 'react'

export default function LifecycleTest(props) {
  const [count, setCount] = useState(0)
  const [mountCount, setMountCount] = useState(0)
  useEffect(() => {
    setMountCount((value) => value + 1)
    return () => {
      window.__lifecycleTestUnmounted = true
    }
  }, [])
  return (
    <div>
      <button data-testid="inc" onClick={() => setCount(count + 1)}>+</button>
      <span data-testid="count">{count}</span>
      <span data-testid="mounts">{mountCount}</span>
      <span data-testid="label">{props.bsProps && props.bsProps.label}</span>
    </div>
  )
}
`;

const SPEC: BaseScreenMaterialSpec = {
  type: 'host.online.react-lifecycle-test',
  name: 'React 生命周期测试组件',
  category: '测试',
  keywords: ['测试'],
  defaultSize: { width: 160, height: 120 },
  fields: [],
  data: { kind: 'none' },
};

describe('react tsx compiler (ADR-0119 §3.2)', () => {
  it('compiles a real TSX component to a zero-bare-import module', () => {
    const compiled = compileReactTsxToModule(TSX_SOURCE, { id: 'lifecycle-test' });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    expect(compiled.value).toContain('export function create(runtime)');
    expect(compiled.value).toContain('runtime.react');
    expect(compiled.value).toContain('return LifecycleTest;');
    expect(compiled.value).not.toMatch(/^\s*import\s/m);
  });

  it('is deterministic: compiling the same source twice yields identical output', () => {
    const first = compileReactTsxToModule(TSX_SOURCE, { id: 'determinism-test' });
    const second = compileReactTsxToModule(TSX_SOURCE, { id: 'determinism-test' });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.value).toBe(second.value);
  });

  it('rejects a default export that is not a function declaration', () => {
    const arrow = `
const Component = (props) => <div>{props.bsProps.label}</div>
export default Component
`;
    const result = compileReactTsxToModule(arrow, { id: 'arrow-export' });
    expect(result.ok).toBe(false);
  });

  it('rejects any import not from "react"', () => {
    const malicious = `
import { evil } from 'some-other-package'
export default function Evil(props) { return <div>{evil}</div> }
`;
    const result = compileReactTsxToModule(malicious, { id: 'malicious' });
    expect(result.ok).toBe(false);
  });

  it('supports an anonymous default export function', () => {
    const anonymous = `
export default function (props) { return <div>{props.bsProps && props.bsProps.label}</div> }
`;
    const result = compileReactTsxToModule(anonymous, { id: 'anonymous-export' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toContain('return __FrameworkComponent;');
  });
});

describe('mount-once React material element lifecycle (ADR-0119 §3.4a)', () => {
  // 验签由加载门禁用例覆盖，这里只验证挂载/更新/卸载语义。
  beforeEach(() => {
    vi.spyOn(workshop, 'verifyCodeBearingAttestation').mockResolvedValue({ ok: true });
  });
  afterEach(() => vi.restoreAllMocks());

  it('mounts once, preserves internal state across externally pushed prop updates, and unmounts cleanly on disconnect', async () => {
    (window as unknown as { __lifecycleTestUnmounted?: boolean }).__lifecycleTestUnmounted = false;

    // React 的 scheduler 可能经过多跳（MessageChannel / setTimeout 回退）才真正跑完一次 commit 后
    // 的 effect，单次固定延迟不保证够。轮询等待，而不是猜测固定延迟。
    const waitFor = async (predicate: () => boolean, timeoutMs = 2000): Promise<void> => {
      const deadline = Date.now() + timeoutMs;
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error('waitFor timed out');
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    };

    const built = await compileReactFrameworkMaterialPackage(SPEC, TSX_SOURCE, {
      id: 'react-lifecycle-test',
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const manifest = compileBaseScreenMaterialSpec(SPEC, {
      tagName: 'host-online-react-lifecycle-test-1',
    });
    expect(manifest.ok).toBe(true);
    if (!manifest.ok) return;

    const pkg: OnlineMaterialPackageShape = {
      id: 'react-lifecycle-test',
      type: SPEC.type,
      name: SPEC.name,
      code: built.value.code,
      manifest: manifest.value as unknown as Record<string, unknown>,
      revision: 1,
      createdAt: '',
      updatedAt: '',
    };

    const entry = await loadReactFrameworkMaterialEntry(pkg);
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
    const shadow = element.shadowRoot;
    expect(shadow).not.toBeNull();
    const mountsText = () => shadow?.querySelector('[data-testid="mounts"]')?.textContent;
    const countText = () => shadow?.querySelector('[data-testid="count"]')?.textContent;
    const labelText = () => shadow?.querySelector('[data-testid="label"]')?.textContent;

    await waitFor(() => mountsText() === '1');
    expect(labelText()).toBe('first');

    // 点击内部按钮，让组件自己的 useState 状态发生变化（不是外部驱动的）。
    const button = shadow?.querySelector<HTMLButtonElement>('[data-testid="inc"]');
    button?.click();
    await waitFor(() => countText() === '1');

    // 外部再推送一次新的 props（模拟宿主数据/样式变化触发的 model 更新）。
    element.model = { ...baseModel, props: { label: 'second' } };
    await waitFor(() => labelText() === 'second');

    // 核心断言：这是整个方案要修正的 bug 本身——
    // 1) 没有重新挂载：mounts 仍是 1，不是 2（useEffect 的挂载 effect 没有重复触发）；
    // 2) 内部状态被保留：count 仍是 1，不是被清空重置为 0;
    // 3) 新 props 已经生效：label 变成了 'second'。
    expect(mountsText()).toBe('1');
    expect(countText()).toBe('1');
    expect(labelText()).toBe('second');

    // 断开连接：真实框架卸载必须被调用，触发 useEffect 的清理函数——
    // 一次性绘制模型做不到这一点（旧 root 只是被丢弃，从未被“卸载”）。
    element.remove();
    await waitFor(
      () =>
        (window as unknown as { __lifecycleTestUnmounted?: boolean }).__lifecycleTestUnmounted ===
        true,
    );
    expect(
      (window as unknown as { __lifecycleTestUnmounted?: boolean }).__lifecycleTestUnmounted,
    ).toBe(true);
  });
});

describe('react danger scan parity (ADR-0119 §3.6)', () => {
  it('rejects browser storage and direct page messaging', () => {
    const storage = compileReactTsxToModule(
      'export default function C() { localStorage.setItem("x", "1"); return <div />; }',
      { id: 'storage' },
    );
    expect(storage.ok).toBe(false);
    const messaging = compileReactTsxToModule(
      'export default function C() { window.parent.postMessage("x", "*"); return <div />; }',
      { id: 'messaging' },
    );
    expect(messaging.ok).toBe(false);
  });
});
