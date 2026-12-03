import { describe, expect, it } from 'vitest';
import { compileReactTsxToModule } from '../../examples/react-host/src/screen/react-tsx-compiler';
import { compileVueSfcToModule } from '../../examples/vue-host/src/screen/vue-sfc-compiler';

/**
 * F 级编译器与 L1 的危险 API 扫描对齐（ADR-0119 §3.6：编译产物复用 L1 的同一套检测）。
 * 覆盖此前两份实现都漏掉的两类：动态 `import()`（`\bimport\s` 匹配不到 `import(`）与 `sendBeacon`。
 */
const REACT_OK = 'export default function Card(){ return null }';

function vueSource(script: string): string {
  return `<script setup lang="ts">\n${script}\n</script>\n<template><div /></template>\n`;
}

describe('F-level compiler dangerous patterns (ADR-0119 §3.6)', () => {
  it('compiles a plain React component', () => {
    expect(compileReactTsxToModule(REACT_OK, { id: 'ok' }).ok).toBe(true);
  });

  it('rejects dynamic import() in React TSX', () => {
    const result = compileReactTsxToModule(
      "export default function Card(){ return import('evil-module') }",
      { id: 'dyn' },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics[0]?.message).toMatch(/动态 import/);
  });

  it('rejects sendBeacon in React TSX', () => {
    const result = compileReactTsxToModule(
      "export default function Card(){ navigator.sendBeacon('/steal', 'x'); return null }",
      { id: 'beacon' },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics[0]?.message).toMatch(/网络请求/);
  });

  it('rejects dynamic import() in a Vue SFC', () => {
    const result = compileVueSfcToModule(vueSource("void import('evil-module');"), { id: 'dyn' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics[0]?.message).toMatch(/动态 import/);
  });

  it('rejects sendBeacon in a Vue SFC', () => {
    const result = compileVueSfcToModule(vueSource("navigator.sendBeacon('/steal', 'x');"), {
      id: 'beacon',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostics[0]?.message).toMatch(/网络请求/);
  });
});
