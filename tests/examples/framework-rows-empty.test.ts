// @vitest-environment jsdom
import type { BaseScreenMaterialModel } from 'base-screen/plugin-core';
import * as React from 'react';
import { describe, expect, it } from 'vitest';
import * as Vue from 'vue';
import { createReactMountedMaterialElement } from '../../examples/react-host/src/screen/framework-materials';
import { createVueMountedMaterialElement } from '../../examples/vue-host/src/screen/framework-materials';
import {
  type BaseScreenMaterialSpec,
  compileBaseScreenMaterialSpec,
} from '../../packages/plugin-sdk/src/index';

/**
 * ADR-0119 §3.4a：rows 非空 → 空 → 非空时，框架组件的挂载点必须一直活着。
 * 旧实现用 replaceChildren 画空态，把 app/root 的容器从 shadow root 里摘掉，数据回来后
 * 再 Object.assign / root.render 就画到游离节点上了。
 */

const ROWS_SPEC: BaseScreenMaterialSpec = {
  type: 'host.online.rows-empty-test',
  name: '空态恢复测试',
  category: '测试',
  keywords: ['测试'],
  defaultSize: { width: 160, height: 120 },
  fields: [],
  data: {
    kind: 'rows',
    roles: [{ id: 'value', label: '数值', valueType: 'number' }],
    sample: [{ value: 1 }],
  },
};

function model(rows: readonly number[]): BaseScreenMaterialModel {
  return {
    componentId: 'rows-empty-test',
    mode: 'preview',
    interactive: false,
    props: {},
    style: {},
    size: { width: 160, height: 120 },
    dataState: {
      status: 'ready',
      value: { rows: rows.map((value) => ({ value })) },
    },
  };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function defineElement(
  tagName: string,
  constructor: ReturnType<typeof createVueMountedMaterialElement>,
): HTMLElement {
  customElements.define(tagName, constructor);
  const element = document.createElement(tagName);
  document.body.append(element);
  return element;
}

function rowsText(element: HTMLElement): string | undefined {
  const mounted = element.shadowRoot?.querySelector('[data-testid="rows"]');
  return mounted?.textContent ?? undefined;
}

describe('F-level rows empty state keeps the framework mount point (ADR-0119 §3.4a)', () => {
  it('Vue restores the same mounted component after rows become empty again', async () => {
    const manifest = compileBaseScreenMaterialSpec(ROWS_SPEC, {
      tagName: 'host-online-rows-empty-vue',
    });
    expect(manifest.ok).toBe(true);
    if (!manifest.ok) return;
    const element = defineElement(
      'host-online-rows-empty-vue',
      createVueMountedMaterialElement({
        manifest: manifest.value,
        data: ROWS_SPEC.data,
        componentFactory: () => ({
          props: ['bsRows'],
          setup: (props: { readonly bsRows: readonly unknown[] }) => () =>
            Vue.h('div', { 'data-testid': 'rows' }, String(props.bsRows.length)),
        }),
      }),
    ) as HTMLElement & { model: BaseScreenMaterialModel };
    element.model = model([1]);
    await flush();
    expect(rowsText(element)).toBe('1');

    element.model = model([]);
    expect(element.shadowRoot?.querySelector('[data-base-screen-material-empty]')).not.toBeNull();
    expect(rowsText(element)).toBe('1');

    element.model = model([2, 3]);
    await flush();
    expect(element.shadowRoot?.querySelector('[data-base-screen-material-empty]')).toBeNull();
    expect(rowsText(element)).toBe('2');
    element.remove();
  });

  it('React restores the same root after rows become empty again', async () => {
    const manifest = compileBaseScreenMaterialSpec(ROWS_SPEC, {
      tagName: 'host-online-rows-empty-react',
    });
    expect(manifest.ok).toBe(true);
    if (!manifest.ok) return;
    const element = defineElement(
      'host-online-rows-empty-react',
      createReactMountedMaterialElement({
        manifest: manifest.value,
        data: ROWS_SPEC.data,
        componentFactory: () =>
          function RowsComponent(props: { readonly bsRows: readonly unknown[] }) {
            return React.createElement(
              'div',
              { 'data-testid': 'rows' },
              String(props.bsRows.length),
            );
          },
      }),
    ) as HTMLElement & { model: BaseScreenMaterialModel };
    element.model = model([1]);
    await flush();
    expect(rowsText(element)).toBe('1');

    element.model = model([]);
    expect(element.shadowRoot?.querySelector('[data-base-screen-material-empty]')).not.toBeNull();
    expect(rowsText(element)).toBe('1');

    element.model = model([2, 3]);
    await flush();
    expect(element.shadowRoot?.querySelector('[data-base-screen-material-empty]')).toBeNull();
    expect(rowsText(element)).toBe('2');
    element.remove();
  });
});
