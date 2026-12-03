import type { ScreenJsonObject, ScreenJsonValue, ScreenParseResult } from 'base-screen/contracts';
import { screenJsonEquals } from 'base-screen/contracts';
import {
  BASE_SCREEN_MATERIAL_EVENT,
  type BaseScreenMaterialCatalogEntry,
  type BaseScreenMaterialConstructor,
  type BaseScreenMaterialManifest,
  type BaseScreenMaterialModel,
  parseBaseScreenMaterialManifest,
} from 'base-screen/plugin-core';
import {
  type BaseScreenMaterialDefinition,
  type BaseScreenMaterialSpec,
  type BaseScreenMaterialSpecData,
  type BaseScreenMaterialSpecField,
  compileBaseScreenMaterialSpec,
  createBaseScreenMaterialEmptyView,
  createBaseScreenMaterialErrorView,
  createBaseScreenMaterialSpecDataAdapter,
  createBaseScreenMaterialStateView,
  createMaterialDefinition,
  normalizeBaseScreenMaterialSpecValue,
  parseBaseScreenMaterialSpec,
} from 'base-screen/plugins';
import * as React from 'react';
import * as ReactDOM from 'react-dom/client';
import type { OnlineMaterialPackageShape } from '../types';
import type { AtomicComponentSource } from './component-library';
import type { CompiledPreview, CompilePreviewResult } from './component-preview';
import {
  computeFrameworkAuthoringDigest,
  frameworkAuthoringSourceKindOf,
  readFrameworkMaterialModule,
  verifyCodeBearingAttestation,
} from './component-workshop';
import {
  METRIC_VALUE_CONTAINER_STYLE,
  METRIC_VALUE_MANIFEST,
  METRIC_VALUE_NUMBER_STYLE,
} from './metric-value';
import metricValueTsxSource from './metric-value-material.tsx?raw';
import { reactTsxAuthoringAdapter } from './online-authoring-adapter';

/**
 * F 级(框架源码)物料的挂载一次/响应式更新/正确卸载元素工厂——React 版(ADR-0119 §3.4a,
 * 2026-12-01 方向 A,S2)。与 Vue 版(examples/vue-host/src/screen/framework-materials.ts)同构,
 * 只是更新机制换成 React 自己的协调方式:不需要像 Vue 那样搭一个响应式 props 容器,只需要对同一个
 * root 反复调用 `root.render(React.createElement(Component, newProps))`——React 在同一个 root、
 * 同一个组件类型、同一个树位置上重渲染时天然保留 Fiber 状态(hooks 不会被重置),不会卸载重建组件
 * 实例;`root.unmount()` 才会真正触发 `useEffect` 的清理函数。
 */

export interface FrameworkComponentRuntime {
  readonly react: typeof React;
}

/** `create(runtime)` 的返回值:一个真实的 React 组件函数。 */
export type FrameworkComponentFactory = (runtime: FrameworkComponentRuntime) => unknown;

function failure(message: string): ScreenParseResult<never> {
  return {
    ok: false,
    diagnostics: [{ severity: 'error', code: 'PLUGIN_CORE_LIFECYCLE_INVALID', path: [], message }],
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 与 Vue 端同款清单门禁：包内 Manifest 必须等于按规格重新编译的结果。 */
function sameCompiledManifest(stored: unknown, compiled: BaseScreenMaterialManifest): boolean {
  const parsed = parseBaseScreenMaterialManifest(stored);
  if (!parsed.ok) return false;
  const comparable = (manifest: BaseScreenMaterialManifest): ScreenJsonValue => {
    const { libraryVisible: _visible, ...rest } = manifest;
    return (manifest.libraryVisible === false ? manifest : rest) as unknown as ScreenJsonValue;
  };
  return screenJsonEquals(comparable(parsed.value), comparable(compiled));
}

/**
 * 按标记原样读取,不执行;把编译产物文本单独 `import()` 一次,拿到 `create(runtime)`。
 * 用 `data:` URL 的理由与 Vue 适配器一致(见 vue-host 的同名函数注释):能被 Node 模块加载器解析,
 * 单测不需要额外 mock 就能真正执行编译产物。
 */
async function importCompiledComponentFactory(
  compiledComponent: string,
): Promise<ScreenParseResult<FrameworkComponentFactory>> {
  const url = `data:text/javascript;charset=utf-8,${encodeURIComponent(compiledComponent)}`;
  try {
    const imported: unknown = await import(/* @vite-ignore */ url);
    const create = (imported as { readonly create?: unknown }).create;
    if (typeof create !== 'function') {
      return failure('编译产物必须导出 create(runtime)。');
    }
    return { ok: true, value: create as FrameworkComponentFactory, diagnostics: [] };
  } catch (error) {
    return failure(`编译产物无法加载:${errorMessage(error)}`);
  }
}

const FRAME_STYLE =
  ':host{contain:content}.frame{position:relative;box-sizing:border-box;width:100%;height:100%;overflow:hidden}.frame>*{box-sizing:border-box;width:100%;height:100%}';

/**
 * 挂载一次、协调更新、正确卸载的 Custom Element 工厂(ADR-0119 §3.4a,React 版)。
 *
 * - 首次有 model 且已连接:`ReactDOM.createRoot(mountPoint)`,只创建一次 root。
 * - 每次 `set model`(含首次):`root.render(React.createElement(Component, props))`——同一个
 *   root、同一个组件类型、同一个树位置,React 自己的协调机制保留 Fiber 状态,不会卸载重建组件,
 *   因此内部 `useState`/`useEffect` 的状态与订阅都正确保留。
 * - `disconnectedCallback`:`root.unmount()`,触发 `useEffect` 的清理函数——一次性绘制模型做
 *   不到这一点(旧 root 只是被丢弃,从未被"卸载")。
 */
export function createReactMountedMaterialElement(options: {
  readonly manifest: BaseScreenMaterialManifest;
  readonly data: BaseScreenMaterialSpecData;
  readonly componentFactory: FrameworkComponentFactory;
}): BaseScreenMaterialConstructor {
  const ElementBase =
    (globalThis as { readonly HTMLElement?: typeof HTMLElement }).HTMLElement ??
    (class {} as unknown as typeof HTMLElement);

  class MountedReactMaterialElement extends ElementBase {
    #model: BaseScreenMaterialModel | undefined;
    #frame: HTMLElement | undefined;
    #root: ReactDOM.Root | undefined;
    #component: unknown;
    /**
     * F 级的事件出口(ADR-0120 §4.2):与 L1 的 `emit`、Vue 端的 `bsEmit` 同一套 DOM 事件名与
     * detail 形状。字段初始化一次即固定引用,作为 props 传入时不会因为每次重渲染而换成新函数,
     * 也就不会让消费它的 `useEffect` 依赖意外失效。
     */
    #emit = (name: string, payload?: ScreenJsonObject): void => {
      this.dispatchEvent(
        new CustomEvent(BASE_SCREEN_MATERIAL_EVENT, {
          bubbles: true,
          composed: true,
          detail: { name, payload: payload ?? null },
        }),
      );
    };

    get model(): BaseScreenMaterialModel {
      if (this.#model === undefined) throw new Error('Material model has not been set.');
      return this.#model;
    }

    set model(value: BaseScreenMaterialModel) {
      this.#model = value;
      this.setAttribute('data-base-screen-data-state', value.dataState.status);
      this.#sync();
    }

    connectedCallback(): void {
      this.#sync();
    }

    disconnectedCallback(): void {
      const root = this.#root;
      this.#root = undefined;
      this.#frame = undefined;
      if (root === undefined) return;
      // 元素可能是在 React 自己的提交阶段被移除的（发布热刷新、预览替换）；同步 unmount 会
      // 触发 “unmount while already rendering” 告警。推迟到当前任务结束再卸载，清理函数照常执行。
      queueMicrotask(() => {
        try {
          root.unmount();
        } catch {
          // React 已经卸载过（重复断开/根被丢弃）时忽略。
        }
      });
    }

    #ensureFrame(): HTMLElement {
      const shadow = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
      if (this.#frame === undefined) {
        const sheet = document.createElement('style');
        sheet.textContent = FRAME_STYLE;
        const frame = document.createElement('div');
        frame.className = 'frame';
        frame.setAttribute('part', 'frame');
        shadow.replaceChildren(sheet, frame);
        this.#frame = frame;
      }
      return this.#frame as HTMLElement;
    }

    #showStateView(view: HTMLElement): void {
      this.#ensureFrame().replaceChildren(view);
    }

    /**
     * rows 空态不能 `replaceChildren` 删掉 React root 的容器：root 仍在那个节点上，数据恢复后
     * `root.render()` 会渲染到已脱离文档的节点，画面再也回不来。这里叠一层空态视图并隐藏容器，
     * 恢复时撤掉空态，Fiber 与 useEffect 状态都不受影响。
     */
    #showRowsEmpty(): void {
      const frame = this.#ensureFrame();
      const root = frame.querySelector<HTMLElement>('[data-base-screen-material-root]');
      if (root !== undefined && root !== null) root.style.display = 'none';
      if (frame.querySelector('[data-base-screen-material-empty]') === null) {
        const view = createBaseScreenMaterialEmptyView(document);
        view.setAttribute('data-base-screen-material-empty', '');
        frame.append(view);
      }
    }

    #clearRowsEmpty(): void {
      const frame = this.#frame;
      if (frame === undefined) return;
      frame.querySelector('[data-base-screen-material-empty]')?.remove();
      const root = frame.querySelector<HTMLElement>('[data-base-screen-material-root]');
      if (root !== undefined && root !== null) root.style.display = '';
    }

    #sync(): void {
      const model = this.#model;
      if (model === undefined || !this.isConnected) return;
      if (options.data.kind === 'none') {
        this.#mountOrUpdate(model, null, []);
        return;
      }
      const state = model.dataState;
      if (state.status === 'ready') {
        const normalized = normalizeBaseScreenMaterialSpecValue(options.data, state.value);
        if (options.data.kind === 'rows' && normalized.rows.length === 0) {
          if (this.#root === undefined)
            this.#showStateView(createBaseScreenMaterialEmptyView(document));
          else this.#showRowsEmpty();
          return;
        }
        this.#clearRowsEmpty();
        this.#mountOrUpdate(model, normalized.value, normalized.rows);
        return;
      }
      // 还没就绪:挂载过就保持已挂载的画面不动(未就绪不是错误,不该把已渲染的组件卸了);
      // 没挂载过就显示状态视图。
      if (this.#root === undefined) {
        const view = createBaseScreenMaterialStateView(document, state);
        if (view !== undefined) this.#showStateView(view);
      }
    }

    #mountOrUpdate(
      model: BaseScreenMaterialModel,
      value: number | string | null,
      rows: readonly Record<string, unknown>[],
    ): void {
      const props = {
        bsProps: model.props,
        bsStyle: model.style,
        bsSize: model.size,
        bsMode: model.mode,
        bsValue: value,
        bsRows: rows,
        bsEmit: this.#emit,
      };
      if (this.#root === undefined) {
        try {
          this.#component = options.componentFactory({ react: React });
        } catch (error) {
          this.#showStateView(
            createBaseScreenMaterialErrorView(
              document,
              'HOST_DATASET_INVALID',
              `组件工厂执行失败:${errorMessage(error)}`,
            ),
          );
          return;
        }
        const frame = this.#ensureFrame();
        const mountPoint = document.createElement('div');
        mountPoint.setAttribute('data-base-screen-material-root', '');
        frame.replaceChildren(mountPoint);
        try {
          this.#root = ReactDOM.createRoot(mountPoint);
          this.#root.render(React.createElement(this.#component as React.ElementType, props));
        } catch (error) {
          this.#root = undefined;
          this.#showStateView(
            createBaseScreenMaterialErrorView(
              document,
              'HOST_DATASET_INVALID',
              `组件挂载失败:${errorMessage(error)}`,
            ),
          );
        }
        return;
      }
      // 不重新创建 root:对同一个 root、同一个组件类型、同一个树位置再次 render,React 的协调机制
      // 保留 Fiber 状态,不会卸载重建组件实例,内部 useState/useEffect 的状态与订阅都正确保留。
      this.#root.render(React.createElement(this.#component as React.ElementType, props));
    }
  }

  Object.defineProperty(MountedReactMaterialElement, 'manifest', {
    value: options.manifest,
    configurable: true,
  });
  const adapter = createBaseScreenMaterialSpecDataAdapter(options.data);
  if (adapter !== undefined) {
    Object.defineProperty(MountedReactMaterialElement, 'tabularDataAdapter', { value: adapter });
  }
  return MountedReactMaterialElement as unknown as BaseScreenMaterialConstructor;
}

/**
 * 规格 + 已编译的 React 组件工厂 → 物料定义(与 `createBaseScreenSpecMaterialDefinition` 平级,
 * 但走 §3.4a 的挂载一次元素,不走 L1/L2 的一次性绘制元素)。
 */
export function createReactFrameworkMaterialDefinition(options: {
  readonly spec: BaseScreenMaterialSpec;
  readonly componentFactory: FrameworkComponentFactory;
  readonly tagName: string;
}): ScreenParseResult<BaseScreenMaterialDefinition> {
  const spec = parseBaseScreenMaterialSpec(options.spec);
  if (!spec.ok) return spec;
  if (spec.value.isolated !== undefined || spec.value.template !== undefined) {
    return failure('F 级物料的规格不能带 isolated 或 template(与 L2/L3 互斥)。');
  }
  const manifest = compileBaseScreenMaterialSpec(spec.value, { tagName: options.tagName });
  if (!manifest.ok) return manifest;
  const element = createReactMountedMaterialElement({
    manifest: manifest.value,
    data: spec.value.data,
    componentFactory: options.componentFactory,
  });
  return createMaterialDefinition({ manifest: manifest.value, element });
}

/**
 * 宿主受控加载(ADR-0029 的同款纪律):按包的头部标记确认是 `react-tsx` 来源,读取编译产物文本,
 * 单独 `import()` 一次拿到 `create(runtime)`,用它构造挂载一次的元素并定义。
 * 跨案例误用(声明为 `vue-sfc` 的包)在这里被拒绝,不会走到任何执行步骤。
 */
export async function loadReactFrameworkMaterialEntry(
  pkg: OnlineMaterialPackageShape,
): Promise<ScreenParseResult<BaseScreenMaterialCatalogEntry>> {
  const kind = frameworkAuthoringSourceKindOf(pkg.code);
  if (kind === undefined) {
    return failure('这不是框架源码在线物料的包。');
  }
  if (kind !== 'react-tsx') {
    return failure(`React 宿主不能加载 ${kind} 来源的框架物料:请在对应框架的案例里加载。`);
  }
  const read = readFrameworkMaterialModule(pkg.code);
  if (read === undefined) {
    return failure('框架源码物料的包格式无法识别。');
  }
  if (!read.ok) return read;
  // digest 回读校验（ADR-0119 §3.4）。
  const actualDigest = await computeFrameworkAuthoringDigest(read.value.authoringSource);
  if (actualDigest !== read.value.authoringDigest) {
    return failure('框架源码物料的来源摘要与来源文本不一致（包可能被改动过）。');
  }
  // F 包写库时一律签名；缺签名/验签失败说明包没走发布链路，失败关闭。
  const verified = await verifyCodeBearingAttestation(pkg.code, pkg.attestation);
  if (!verified.ok) {
    return failure(`框架源码物料的发布签名校验未通过，拒绝加载：${verified.message}`);
  }
  if (read.value.spec.type !== pkg.type) {
    return failure('框架源码物料的规格类型与包的身份不一致。');
  }
  const stored = parseBaseScreenMaterialManifest(pkg.manifest);
  if (!stored.ok) return stored;
  const manifest = compileBaseScreenMaterialSpec(read.value.spec, {
    tagName: stored.value.tagName,
  });
  if (!manifest.ok) return manifest;
  if (!sameCompiledManifest(stored.value, manifest.value)) {
    return failure('框架源码物料的包内清单与规格编译结果不一致，拒绝加载。');
  }
  const factory = await importCompiledComponentFactory(read.value.compiledComponent);
  if (!factory.ok) return factory;
  const element = createReactMountedMaterialElement({
    manifest: manifest.value,
    data: read.value.spec.data,
    componentFactory: factory.value,
  });
  const definition = createMaterialDefinition({ manifest: manifest.value, element });
  if (!definition.ok) return definition;
  return definition.value.define();
}

/**
 * 作者侧的包文本构造辅助(测试/工具用):编译 React TSX、做 §3.3 的双编译确定性复核、算摘要、
 * 拼成待保存的在线包文本。设计页实时预览走 `compileReactFrameworkAuthoringSource`,发布走
 * `buildAtomicComponentModule`,不经过本函数。
 */
const COMPILE_CACHE_LIMIT = 64;
const compileCache = new Map<
  string,
  { readonly compiledComponent: string; readonly authoringDigest: string }
>();

export async function compileReactFrameworkAuthoringSource(
  authoringSource: string,
  options: { readonly id: string },
  compileOptions: { readonly cache?: boolean } = {},
): Promise<
  ScreenParseResult<{ readonly compiledComponent: string; readonly authoringDigest: string }>
> {
  const authoringDigest = await computeFrameworkAuthoringDigest(authoringSource);
  if (compileOptions.cache !== false) {
    const cached = compileCache.get(authoringDigest);
    if (cached !== undefined) return { ok: true, value: cached, diagnostics: [] };
  }
  const first = await reactTsxAuthoringAdapter.compile(authoringSource);
  if (!first.ok) return first;
  const second = await reactTsxAuthoringAdapter.compile(authoringSource);
  if (!second.ok) return second;
  if (first.value !== second.value) {
    return failure(
      '编译不确定:两次编译对同一份源码产出了不同结果,请检查组件代码里是否有时间戳/随机数/遍历顺序依赖。',
    );
  }
  const value = {
    compiledComponent: reactTsxAuthoringAdapter.toRenderModule(first.value).compiledComponent,
    authoringDigest,
  };
  if (compileOptions.cache !== false) {
    compileCache.set(authoringDigest, value);
    if (compileCache.size > COMPILE_CACHE_LIMIT) {
      const oldest = compileCache.keys().next().value;
      if (oldest !== undefined) compileCache.delete(oldest);
    }
  }
  void options;
  return { ok: true, value, diagnostics: [] };
}

/** 产物 ABI 校验（ADR-0119 §3.5）：create(runtime) 必须返回 React 组件函数。 */
export async function validateReactFrameworkComponentAbi(
  compiledComponent: string,
): Promise<ScreenParseResult<null>> {
  const factory = await importCompiledComponentFactory(compiledComponent);
  if (!factory.ok) return factory;
  try {
    const component = factory.value({ react: React });
    if (typeof component !== 'function') {
      return failure('编译产物的 create(runtime) 没有返回 React 组件函数。');
    }
    return { ok: true, value: null, diagnostics: [] };
  } catch (error) {
    return failure(`编译产物 ABI 校验失败：${errorMessage(error)}`);
  }
}

export async function compileReactFrameworkMaterialPackage(
  spec: BaseScreenMaterialSpec,
  authoringSource: string,
  options: { readonly id: string },
): Promise<ScreenParseResult<{ readonly code: string; readonly authoringDigest: string }>> {
  // 发布路径强制双编译，不读缓存（ADR-0119 §3.7）。
  const compiled = await compileReactFrameworkAuthoringSource(authoringSource, options, {
    cache: false,
  });
  if (!compiled.ok) return compiled;
  const { buildFrameworkMaterialModule } = await import('./component-workshop');
  const code = buildFrameworkMaterialModule(
    spec,
    'react-tsx',
    authoringSource,
    compiled.value.authoringDigest,
    compiled.value.compiledComponent,
  );
  return {
    ok: true,
    value: { code, authoringDigest: compiled.value.authoringDigest },
    diagnostics: [],
  };
}

/** 新建 React 框架组件的起步源码（ADR-0119 §3.5）：默认导出函数 + bsProps/bsStyle/bsEmit。 */
export const REACT_FRAMEWORK_STARTER_SOURCE = [
  'export default function ReactOnlineComponent({ bsProps, bsStyle, bsEmit }) {',
  '  return (',
  '    <div',
  '      style={{',
  "        color: String(bsStyle?.color ?? '#e2e8f0'),",
  "        font: '600 20px/1 system-ui, sans-serif',",
  '      }}',
  '    >',
  "      {String(bsProps?.content ?? '')}",
  '    </div>',
  '  );',
  '}',
].join('\n');

/**
 * 静态框架物料示例起点（ADR-0119 §3.5 S5）：读取构建期 `metric-value-material.tsx` 原文，
 * 抽出真实 MetricValue 组件函数体并内联它 import 的样式常量，作者起点随静态资产变化。
 */
function staticMetricReactAuthoringSource(raw: string): string | undefined {
  const matched = /export function MetricValue\([^)]*\): React\.ReactElement \{[\s\S]*?\n\}/.exec(
    raw,
  );
  if (matched === null) return undefined;
  const declaration = matched[0];
  if (!declaration.includes('METRIC_VALUE_CONTAINER_STYLE')) return undefined;
  const bodyStart = declaration.indexOf('{', declaration.indexOf('): React.ReactElement'));
  const body = declaration.slice(bodyStart + 1, declaration.lastIndexOf('}'));
  const styles = [
    `const METRIC_VALUE_CONTAINER_STYLE = ${JSON.stringify(METRIC_VALUE_CONTAINER_STYLE)};`,
    `const METRIC_VALUE_NUMBER_STYLE = ${JSON.stringify(METRIC_VALUE_NUMBER_STYLE)};`,
  ].join('\n');
  const aliases = [
    `  const unit = String(bsProps?.unit ?? '${String(METRIC_VALUE_MANIFEST.defaultProps?.unit ?? '')}')`,
    "  const value = typeof bsProps?.value === 'number' ? bsProps.value : null",
    '  void bsStyle',
    '  void bsEmit',
  ].join('\n');
  return [
    styles,
    'export default function MetricValueSample({ bsProps, bsStyle, bsEmit }) {',
    aliases,
    body,
    '}',
    '',
  ].join('\n');
}

function jsonRecord(value: ScreenJsonValue | undefined): Record<string, ScreenJsonValue> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  // ScreenJsonValue 的对象分支带 readonly 索引；这里只读，转成可变视图不修改原值。
  return value as Record<string, ScreenJsonValue>;
}

function jsonArray(value: ScreenJsonValue | undefined): readonly ScreenJsonValue[] {
  return Array.isArray(value) ? value : [];
}

/** 从静态物料 Manifest 推导规格（ADR-0119 §3.5 S5），不维护第二份硬编码副本。 */
function staticMetricSpec(type: string): BaseScreenMaterialSpec {
  const manifest = METRIC_VALUE_MANIFEST;
  const defaults = manifest.defaultProps ?? {};
  const schemaProperties =
    manifest.propsSchema?.kind === 'object' ? (manifest.propsSchema.properties ?? {}) : {};
  const fields: BaseScreenMaterialSpecField[] = [];
  for (const panel of manifest.propertyPanel ?? []) {
    const schema = schemaProperties[panel.prop];
    const kind =
      schema?.kind === 'number' ? 'number' : schema?.kind === 'boolean' ? 'boolean' : 'text';
    const value = defaults[panel.prop];
    fields.push({
      key: panel.prop,
      label: panel.label,
      section: 'structure',
      kind,
      default:
        typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean'
          ? value
          : kind === 'number'
            ? 0
            : kind === 'boolean'
              ? false
              : '',
    });
  }
  const roles = manifest.dataBinding?.roles ?? [];
  const defaultData = jsonRecord(manifest.defaultData);
  const dataFields = jsonArray(defaultData.fields).filter(
    (field): field is Record<string, ScreenJsonValue> =>
      typeof field === 'object' && field !== null && !Array.isArray(field),
  );
  const dataRows = jsonArray(defaultData.rows).filter(
    (row): row is Record<string, ScreenJsonValue> =>
      typeof row === 'object' && row !== null && !Array.isArray(row),
  );
  const labelOf = (id: string): string => {
    const field = dataFields.find((item) => item.id === id);
    return typeof field?.label === 'string' ? field.label : id;
  };
  const sampleRow = jsonRecord(dataRows[0]);
  for (const role of roles) {
    const raw = sampleRow[role.id];
    const kind = role.valueTypes.includes('number') ? 'number' : 'text';
    fields.push({
      key: role.id,
      label: labelOf(role.id),
      section: 'structure',
      kind,
      default:
        typeof raw === 'number' || typeof raw === 'string' ? raw : kind === 'number' ? 0 : '',
    });
  }
  const data: BaseScreenMaterialSpecData =
    roles.length === 0
      ? { kind: 'none' }
      : {
          kind: 'rows',
          roles: roles.map((role) => ({
            id: role.id,
            label: labelOf(role.id),
            valueType: role.valueTypes.includes('number') ? 'number' : 'string',
          })),
          sample: dataRows,
        };
  return {
    type,
    name: manifest.name,
    category: manifest.category,
    keywords: [...manifest.keywords],
    defaultSize: { ...manifest.defaultSize },
    fields,
    data,
  };
}

/**
 * 新建 React 框架组件（ADR-0119 §3.5）：规格 + 起步源码一起编译好。
 * 与 Vue 端同构；起步源码是固定的已知良好文本，正常不应编译失败。
 */
export async function createReactFrameworkDraftSource(
  type: string,
): Promise<
  | { readonly ok: true; readonly value: AtomicComponentSource }
  | { readonly ok: false; readonly message: string }
> {
  const spec: BaseScreenMaterialSpec = {
    type,
    name: '新建 React 组件',
    category: '在线组件',
    keywords: ['React'],
    defaultSize: { width: 240, height: 120 },
    fields: [
      {
        key: 'content',
        label: '显示内容',
        section: 'structure',
        kind: 'text',
        default: 'Hello React',
      },
      { key: 'color', label: '文字色', section: 'text', kind: 'color', default: '#e2e8f0' },
    ],
    data: { kind: 'none' },
  };
  const compiled = await compileReactFrameworkAuthoringSource(REACT_FRAMEWORK_STARTER_SOURCE, {
    id: type,
  });
  if (!compiled.ok) {
    return { ok: false, message: compiled.diagnostics[0]?.message ?? '起步组件编译失败。' };
  }
  return {
    ok: true,
    value: {
      spec,
      renderBody: '',
      framework: {
        kind: 'react-tsx',
        authoringSource: REACT_FRAMEWORK_STARTER_SOURCE,
        authoringDigest: compiled.value.authoringDigest,
        compiledComponent: compiled.value.compiledComponent,
      },
    },
  };
}

/** 从 MetricValue 静态物料示例开始（ADR-0119 §3.5 S5）。 */
export async function createReactFrameworkMetricDraftSource(
  type: string,
): Promise<
  | { readonly ok: true; readonly value: AtomicComponentSource }
  | { readonly ok: false; readonly message: string }
> {
  const authoringSource = staticMetricReactAuthoringSource(metricValueTsxSource);
  if (authoringSource === undefined) {
    return { ok: false, message: '静态 MetricValue 组件结构已变化，无法派生 F 级起点源码。' };
  }
  const spec = staticMetricSpec(type);
  const compiled = await compileReactFrameworkAuthoringSource(authoringSource, {
    id: type,
  });
  if (!compiled.ok) {
    return { ok: false, message: compiled.diagnostics[0]?.message ?? '示例组件编译失败。' };
  }
  return {
    ok: true,
    value: {
      spec,
      renderBody: '',
      framework: {
        kind: 'react-tsx',
        authoringSource,
        authoringDigest: compiled.value.authoringDigest,
        compiledComponent: compiled.value.compiledComponent,
      },
    },
  };
}

const reactFrameworkPreviewTagPrefix = 'host-online-react-framework-preview-';
let reactFrameworkPreviewTagCounter = 0;
const reactFrameworkPreviewDefinitions = new Map<
  string,
  Promise<
    ScreenParseResult<{ readonly tagName: string; readonly manifest: BaseScreenMaterialManifest }>
  >
>();

/** 预览用的挂载一次元素（与发布态元素同一套实现），缓存最近 32 份定义。 */
export async function createReactFrameworkPreviewElement(
  spec: BaseScreenMaterialSpec,
  compiledComponent: string,
): Promise<
  ScreenParseResult<{ readonly tagName: string; readonly manifest: BaseScreenMaterialManifest }>
> {
  const key = `${JSON.stringify(spec)}\n${compiledComponent}`;
  let pending = reactFrameworkPreviewDefinitions.get(key);
  if (pending === undefined) {
    pending = (async (): Promise<
      ScreenParseResult<{ readonly tagName: string; readonly manifest: BaseScreenMaterialManifest }>
    > => {
      const manifest = compileBaseScreenMaterialSpec(spec, {
        tagName: `${reactFrameworkPreviewTagPrefix}${++reactFrameworkPreviewTagCounter}`,
      });
      if (!manifest.ok) return manifest;
      const factory = await importCompiledComponentFactory(compiledComponent);
      if (!factory.ok) return factory;
      const element = createReactMountedMaterialElement({
        manifest: manifest.value,
        data: spec.data,
        componentFactory: factory.value,
      });
      const definition = createMaterialDefinition({ manifest: manifest.value, element });
      if (!definition.ok) return definition;
      const defined = definition.value.define();
      if (!defined.ok) return defined;
      return {
        ok: true,
        value: { tagName: manifest.value.tagName, manifest: manifest.value },
        diagnostics: [],
      };
    })();
    reactFrameworkPreviewDefinitions.set(key, pending);
    if (reactFrameworkPreviewDefinitions.size > 32) {
      reactFrameworkPreviewDefinitions.delete(
        reactFrameworkPreviewDefinitions.keys().next().value as string,
      );
    }
  }
  return pending;
}

/** 编辑器一次性拿到预览所需的一切（ADR-0119 §3.5）：双编译、digest、预览元素注册。 */
export async function compileReactFrameworkPreview(
  spec: BaseScreenMaterialSpec,
  authoringSource: string,
  options: { readonly id: string },
): Promise<
  ScreenParseResult<{
    readonly preview: CompiledPreview;
    readonly compiledComponent: string;
    readonly authoringDigest: string;
  }>
> {
  const parsedSpec = parseBaseScreenMaterialSpec(spec);
  if (!parsedSpec.ok) return parsedSpec;
  if (parsedSpec.value.isolated !== undefined || parsedSpec.value.template !== undefined) {
    return failure('F 级规格不能带 isolated 或 template（与 L2/L3 互斥）。');
  }
  const compiled = await compileReactFrameworkAuthoringSource(authoringSource, options);
  if (!compiled.ok) return compiled;
  const defined = await createReactFrameworkPreviewElement(
    parsedSpec.value,
    compiled.value.compiledComponent,
  );
  if (!defined.ok) return defined;
  return {
    ok: true,
    value: {
      preview: {
        spec: parsedSpec.value,
        manifest: defined.value.manifest,
        render: () => {},
        framework: { tagName: defined.value.tagName },
      },
      compiledComponent: compiled.value.compiledComponent,
      authoringDigest: compiled.value.authoringDigest,
    },
    diagnostics: [],
  };
}

/** 组件库卡片封面与编辑器预览共用同一条 compilePreview() 路径。 */
export async function compileReactFrameworkCoverPreview(
  source: AtomicComponentSource,
): Promise<CompilePreviewResult> {
  if (source.framework === undefined) {
    return { ok: false, stage: 'spec', message: '不是框架源码物料。' };
  }
  const compiled = await compileReactFrameworkPreview(
    source.spec,
    source.framework.authoringSource,
    { id: source.spec.type },
  );
  if (!compiled.ok) {
    return {
      ok: false,
      stage: 'code',
      message: compiled.diagnostics[0]?.message ?? 'React 组件编译失败。',
    };
  }
  return { ok: true, value: compiled.value.preview };
}
