import type { ScreenJsonObject, ScreenParseResult } from 'base-screen/contracts';
import {
  BASE_SCREEN_MATERIAL_EVENT,
  type BaseScreenMaterialCatalogEntry,
  type BaseScreenMaterialConstructor,
  type BaseScreenMaterialManifest,
  type BaseScreenMaterialModel,
} from 'base-screen/plugin-core';
import {
  type BaseScreenMaterialDefinition,
  type BaseScreenMaterialSpec,
  type BaseScreenMaterialSpecData,
  compileBaseScreenMaterialSpec,
  createBaseScreenMaterialEmptyView,
  createBaseScreenMaterialErrorView,
  createBaseScreenMaterialSpecDataAdapter,
  createBaseScreenMaterialStateView,
  createMaterialDefinition,
  normalizeBaseScreenMaterialSpecValue,
  parseBaseScreenMaterialSpec,
} from 'base-screen/plugins';
import * as Vue from 'vue';
import type { OnlineMaterialPackageShape } from '../types';
import type { AtomicComponentSource } from './component-library';
import type { CompilePreviewResult } from './component-preview';
import {
  computeFrameworkAuthoringDigest,
  frameworkAuthoringSourceKindOf,
  readFrameworkMaterialModule,
  verifyCodeBearingAttestation,
} from './component-workshop';
import { vueSfcAuthoringAdapter } from './online-authoring-adapter';

/**
 * F 级(框架源码)物料的挂载一次/响应式更新/正确卸载元素工厂(ADR-0119 §3.4a,2026-12-01 方向 A)。
 *
 * 只在 examples/vue-host 内使用:不进 `packages/plugin-sdk`,不复用那里的
 * `createBaseScreenRenderedMaterialElement`(L1/L2 共用的一次性绘制元素——每次数据/样式变化都新建
 * 一个空白 root、同步跑一次渲染函数、旧子树整体丢弃)。真实框架组件依赖"挂载一次、框架自己调度
 * 后续更新"的生命周期,硬塞进那套一次性绘制模型会导致 `onMounted` 重复触发、`onUnmounted` 永不
 * 触发、组件内部状态被反复清空。
 */

export interface FrameworkComponentRuntime {
  readonly vue: typeof Vue;
}

/** `create(runtime)` 的返回值:一个真实的 Vue 组件定义(options 对象或 `defineComponent` 结果)。 */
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

/**
 * 按标记原样读取,不执行;把编译产物文本单独 `import()` 一次,拿到 `create(runtime)`。
 * 用 `data:` URL 而不是 `URL.createObjectURL(new Blob(...))`——两者在真实浏览器里都能被动态
 * `import()` 解析,但 `data:` URL 同时也能被 Node 的模块加载器解析(单元测试用 vitest+jsdom 跑在
 * Node 上,不是真浏览器),不用额外 mock 就能让测试真正执行编译产物,而不是像 L1/L3 现有单测
 * 那样只能靠 mock `URL.createObjectURL` 绕过(那些测试因此从不验证编译产物本身的正确性,只在
 * Playwright browser-harness 里验证)。`data:` URL 不需要 `revokeObjectURL` 的生命周期记账,
 * 编译产物体量也在预算内(ADR-0119 §3.7 的体积预算),不存在真实浏览器容量问题。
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
 * 挂载一次、响应式更新、正确卸载的 Custom Element 工厂(ADR-0119 §3.4a)。
 *
 * - 首次有 model 且已连接:创建响应式 `propsState`,`createApp({ render(){ return h(Component,
 *   propsState) } }).mount(frame)`,只执行一次挂载。
 * - 后续 `set model`:不重新挂载,只 `Object.assign(propsState, 新 props)`——Vue 的协调机制只在
 *   props 变化时重渲染子树,不会卸载重建同一个组件实例,因此内部 `ref`/`watch`/`onMounted` 的
 *   状态与订阅都正确保留。
 * - `disconnectedCallback`:`app.unmount()`,触发 `onUnmounted` 的清理函数——一次性绘制模型做
 *   不到这一点(旧 root 只是被丢弃,从未被"卸载")。
 * - 数据状态机简化自 L1 的 `createBaseScreenRenderedMaterialPresenter`:未就绪时显示状态视图,
 *   不复用、不触碰 Vue 挂载点;首次就绪才挂载 Vue app,此后保持挂载直到断开连接。
 *   (与 L1 的差异:L1 在"已有画面、轮询刷新"时会冻结旧画面不重绘;这里是真实框架组件,props 变化
 *   本来就应该让组件自己决定要不要重渲染,所以只要是 ready 态就推送新 props,不做额外冻结。)
 */
export function createVueMountedMaterialElement(options: {
  readonly manifest: BaseScreenMaterialManifest;
  readonly data: BaseScreenMaterialSpecData;
  readonly componentFactory: FrameworkComponentFactory;
}): BaseScreenMaterialConstructor {
  const ElementBase =
    (globalThis as { readonly HTMLElement?: typeof HTMLElement }).HTMLElement ??
    (class {} as unknown as typeof HTMLElement);

  class MountedVueMaterialElement extends ElementBase {
    #model: BaseScreenMaterialModel | undefined;
    #frame: HTMLElement | undefined;
    #app: ReturnType<typeof Vue.createApp> | undefined;
    #propsState: Record<string, unknown> | undefined;
    #component: unknown;
    /**
     * F 级的事件出口(ADR-0120 §4.2):与 L1 的 `emit` 同一套 detail 形状与 DOM 事件名,
     * 只把派发点放在宿主元素自己身上。刻意保持引用稳定——放进 props 后每次 `Object.assign`
     * 都是同一个函数,不触发无谓的子树重渲染;函数也不会被 Vue 的响应式代理包裹。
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
      this.#app?.unmount();
      this.#app = undefined;
      this.#propsState = undefined;
      this.#frame = undefined;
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
      // #frame 在上面的分支里必然已赋值；私有字段的控制流收窄对部分 TS 版本不可靠，显式断言更稳。
      return this.#frame as HTMLElement;
    }

    #showStateView(view: HTMLElement): void {
      this.#ensureFrame().replaceChildren(view);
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
          this.#showStateView(createBaseScreenMaterialEmptyView(document));
          return;
        }
        this.#mountOrUpdate(model, normalized.value, normalized.rows);
        return;
      }
      // 还没就绪:挂载过就保持已挂载的 Vue 画面不动(未就绪不是错误,不该把已渲染的组件卸了);
      // 没挂载过就显示状态视图。
      if (this.#app === undefined) {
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
      if (this.#app === undefined) {
        try {
          this.#component = options.componentFactory({ vue: Vue });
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
        // SFC 的作用域/普通样式注入 shadow root（ADR-0119 §3.2）；不泄漏到页面。
        const styles = (this.#component as { readonly __bsStyles?: unknown }).__bsStyles;
        if (typeof styles === 'string' && styles.trim() !== '') {
          const sheet = document.createElement('style');
          sheet.setAttribute('data-base-screen-material-style', '');
          sheet.textContent = styles;
          frame.append(sheet);
        }
        this.#propsState = Vue.reactive({ ...props });
        const component = this.#component;
        const propsState = this.#propsState;
        this.#app = Vue.createApp({
          render: () => Vue.h(component as Parameters<typeof Vue.h>[0], propsState),
        });
        try {
          this.#app.mount(mountPoint);
        } catch (error) {
          this.#app = undefined;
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
      // 不重新挂载:只把新 props 写进响应式容器。Vue 的协调机制只在 props 变化时重渲染子树,
      // 不会卸载重建同一个组件实例,内部 ref/watch/onMounted 的状态与订阅都正确保留。
      Object.assign(this.#propsState as Record<string, unknown>, props);
    }
  }

  Object.defineProperty(MountedVueMaterialElement, 'manifest', {
    value: options.manifest,
    configurable: true,
  });
  const adapter = createBaseScreenMaterialSpecDataAdapter(options.data);
  if (adapter !== undefined) {
    Object.defineProperty(MountedVueMaterialElement, 'tabularDataAdapter', { value: adapter });
  }
  return MountedVueMaterialElement as unknown as BaseScreenMaterialConstructor;
}

/**
 * 规格 + 已编译的 Vue 组件工厂 → 物料定义(与 `createBaseScreenSpecMaterialDefinition` 平级,
 * 但走 §3.4a 的挂载一次元素,不走 L1/L2 的一次性绘制元素)。
 */
export function createVueFrameworkMaterialDefinition(options: {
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
  const element = createVueMountedMaterialElement({
    manifest: manifest.value,
    data: spec.value.data,
    componentFactory: options.componentFactory,
  });
  return createMaterialDefinition({ manifest: manifest.value, element });
}

/**
 * 宿主受控加载(ADR-0029 的同款纪律):按包的头部标记确认是 `vue-sfc` 来源,读取编译产物文本,
 * 单独 `import()` 一次拿到 `create(runtime)`,用它构造挂载一次的元素并定义。
 * 跨案例误用(声明为 `react-tsx` 的包)在这里被拒绝,不会走到任何执行步骤。
 */
export async function loadVueFrameworkMaterialEntry(
  pkg: OnlineMaterialPackageShape,
): Promise<ScreenParseResult<BaseScreenMaterialCatalogEntry>> {
  const kind = frameworkAuthoringSourceKindOf(pkg.code);
  if (kind === undefined) {
    return failure('这不是框架源码在线物料的包。');
  }
  if (kind !== 'vue-sfc') {
    return failure(`Vue 宿主不能加载 ${kind} 来源的框架物料:请在对应框架的案例里加载。`);
  }
  const read = readFrameworkMaterialModule(pkg.code);
  if (read === undefined) {
    return failure('框架源码物料的包格式无法识别。');
  }
  if (!read.ok) return read;
  // digest 回读校验（ADR-0119 §3.4）：重开/加载时核对来源摘要与来源文本是否一致。
  const actualDigest = await computeFrameworkAuthoringDigest(read.value.authoringSource);
  if (actualDigest !== read.value.authoringDigest) {
    return failure('框架源码物料的来源摘要与来源文本不一致（包可能被改动过）。');
  }
  // 发布签名（ADR-0119 §3.5）：有签名就必须验过；本地未签名的测试包不强制。
  if (pkg.attestation !== undefined) {
    const verified = await verifyCodeBearingAttestation(pkg.code, pkg.attestation);
    if (!verified.ok) {
      return failure(`框架源码物料的发布签名校验未通过，拒绝加载：${verified.message}`);
    }
  }
  if (read.value.spec.type !== pkg.type) {
    return failure('框架源码物料的规格类型与包的身份不一致。');
  }
  const factory = await importCompiledComponentFactory(read.value.compiledComponent);
  if (!factory.ok) return factory;
  const manifest = compileBaseScreenMaterialSpec(read.value.spec, {
    tagName: (pkg.manifest as { readonly tagName?: unknown }).tagName as string,
  });
  if (!manifest.ok) return manifest;
  const element = createVueMountedMaterialElement({
    manifest: manifest.value,
    data: read.value.spec.data,
    componentFactory: factory.value,
  });
  const definition = createMaterialDefinition({ manifest: manifest.value, element });
  if (!definition.ok) return definition;
  return definition.value.define();
}

/**
 * 作者侧的编译辅助(供后续 S4 设计页接入):编译 Vue SFC、做 §3.3 的双编译确定性复核、算摘要、
 * 拼成待保存的在线包文本。本切片暴露这个函数但尚未接入设计页 UI。
 */
export async function compileVueFrameworkMaterialPackage(
  spec: BaseScreenMaterialSpec,
  authoringSource: string,
  options: { readonly id: string },
): Promise<ScreenParseResult<{ readonly code: string; readonly authoringDigest: string }>> {
  // 发布路径不读缓存：缓存命中本身不能证明确定性，发布必须重新双编译比哈希（ADR-0119 §3.7）。
  const compiled = await compileVueFrameworkAuthoringSource(authoringSource, options, {
    cache: false,
  });
  if (!compiled.ok) return compiled;
  const { buildFrameworkMaterialModule } = await import('./component-workshop');
  const code = buildFrameworkMaterialModule(
    spec,
    'vue-sfc',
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

/**
 * 编译核心(ADR-0119 §3.3 双编译确定性复核 + 摘要),不打包成在线包文本——供编辑器实时预览/编译
 * 时直接拿到 compiledComponent 与 authoringDigest,写进 AtomicComponentSource.framework;
 * 真正打包发布走 buildAtomicComponentModule(S4a),不在这里重复格式逻辑。
 */
const COMPILE_CACHE_LIMIT = 64;
const compileCache = new Map<
  string,
  { readonly compiledComponent: string; readonly authoringDigest: string }
>();

export async function compileVueFrameworkAuthoringSource(
  authoringSource: string,
  options: { readonly id: string },
  compileOptions: { readonly cache?: boolean } = {},
): Promise<
  ScreenParseResult<{ readonly compiledComponent: string; readonly authoringDigest: string }>
> {
  const { computeFrameworkAuthoringDigest } = await import('./component-workshop');
  const authoringDigest = await computeFrameworkAuthoringDigest(authoringSource);
  if (compileOptions.cache !== false) {
    const cached = compileCache.get(authoringDigest);
    if (cached !== undefined) return { ok: true, value: cached, diagnostics: [] };
  }
  // 编译两次比哈希（ADR-0119 §3.3）：适配器的 compile 是确定性的纯函数，两次必须逐字相同。
  const first = await vueSfcAuthoringAdapter.compile(authoringSource);
  if (!first.ok) return first;
  const second = await vueSfcAuthoringAdapter.compile(authoringSource);
  if (!second.ok) return second;
  if (first.value !== second.value) {
    return failure(
      '编译不确定:两次编译对同一份源码产出了不同结果,请检查组件代码里是否有时间戳/随机数/遍历顺序依赖。',
    );
  }
  const value = { compiledComponent: first.value, authoringDigest };
  if (compileOptions.cache !== false) {
    compileCache.set(authoringDigest, value);
    if (compileCache.size > COMPILE_CACHE_LIMIT) {
      const oldest = compileCache.keys().next().value;
      if (oldest !== undefined) compileCache.delete(oldest);
    }
  }
  // options.id 保留在签名里供调用方与测试复用；编译产物的 __name 固定为 online-material，
  // 保证同一份源码在不同组件类型下也产出逐字相同的模块（ADR-0119 §6 跨会话确定性）。
  void options;
  return { ok: true, value, diagnostics: [] };
}

/**
 * 产物 ABI 校验（ADR-0119 §3.5）：编译产物必须导出 `create(runtime)`，且用宿主自己的 Vue
 * 调用后返回一个组件定义。发布链路在写包前执行这一步，失败即终止，不产生部分发布。
 */
export async function validateVueFrameworkComponentAbi(
  compiledComponent: string,
): Promise<ScreenParseResult<null>> {
  const factory = await importCompiledComponentFactory(compiledComponent);
  if (!factory.ok) return factory;
  try {
    const component = factory.value({ vue: Vue });
    if (component === null || (typeof component !== 'object' && typeof component !== 'function')) {
      return failure('编译产物的 create(runtime) 没有返回 Vue 组件定义。');
    }
    return { ok: true, value: null, diagnostics: [] };
  } catch (error) {
    return failure(`编译产物 ABI 校验失败：${errorMessage(error)}`);
  }
}

/** 新建 Vue 框架组件的起步源码(ADR-0119 §3.5 新建入口):作者打开后看到的最小可运行示例。 */
export const VUE_FRAMEWORK_STARTER_SOURCE = [
  '<script setup lang="ts">',
  'const props = defineProps<{',
  '  bsProps: Record<string, unknown>',
  '  bsStyle: Record<string, unknown>',
  '  bsEmit: (name: string, payload?: Record<string, unknown>) => void',
  '}>()',
  '</script>',
  '<template>',
  "  <div :style=\"{ color: String(bsStyle.color ?? '#e2e8f0'), font: '600 20px/1 system-ui, sans-serif' }\">",
  '    {{ bsProps.content }}',
  '  </div>',
  '</template>',
].join('\n');

/**
 * 静态框架物料示例起点（ADR-0119 §3.5 S5）：以 MetricValue.vue 的读数组件形态为蓝本，
 * 改写成自包含的 SFC（不引用宿主内部模块），作者从它开始新建在线物料。
 */
export const VUE_FRAMEWORK_METRIC_SOURCE = [
  '<script setup lang="ts">',
  'const props = defineProps<{',
  '  bsProps: Record<string, unknown>',
  '  bsStyle: Record<string, unknown>',
  '  bsEmit: (name: string, payload?: Record<string, unknown>) => void',
  '}>()',
  '</script>',
  '<template>',
  '  <div style="display: flex; align-items: center; width: 100%; height: 100%;">',
  '    <span',
  '      :style="{',
  "        color: String(bsStyle.color ?? '#e6f1ff'),",
  "        font: '600 40px/1 system-ui, sans-serif',",
  "        fontVariantNumeric: 'tabular-nums',",
  '      }"',
  '    >',
  "      {{ `${bsProps.value ?? '--'}${bsProps.suffix ?? ''}` }}",
  '    </span>',
  '  </div>',
  '</template>',
].join('\n');

const VUE_METRIC_SPEC = (type: string): BaseScreenMaterialSpec => ({
  type,
  name: 'MetricValue 示例',
  category: '在线组件',
  keywords: ['指标', '读数组件'],
  defaultSize: { width: 240, height: 80 },
  fields: [
    { key: 'value', label: '数值', section: 'structure', kind: 'number', default: 12846.5 },
    { key: 'suffix', label: '后缀', section: 'structure', kind: 'text', default: ' kW' },
    { key: 'color', label: '文字色', section: 'text', kind: 'color', default: '#e6f1ff' },
  ],
  data: { kind: 'scalar', valueType: 'number', sample: 12846.5 },
});

/**
 * 新建 Vue 框架组件(ADR-0119 §3.5):规格 + 起步源码一起编译好,直接返回可用于编辑器的
 * AtomicComponentSource(framework 字段已填)。起步源码是本文件内固定的已知良好文本,正常不应
 * 编译失败;仍以 LibraryResult 风格返回,不让"理论上不会发生"的失败变成未处理异常。
 */
export async function createVueFrameworkDraftSource(
  type: string,
): Promise<
  | { readonly ok: true; readonly value: AtomicComponentSource }
  | { readonly ok: false; readonly message: string }
> {
  const spec: BaseScreenMaterialSpec = {
    type,
    name: '新建 Vue 组件',
    category: '在线组件',
    keywords: ['Vue'],
    defaultSize: { width: 240, height: 120 },
    fields: [
      // 字段键不用 'label':plugin-sdk 的 material-spec-audit.ts 里把 'label' 列入
      // DESCRIPTIVE_KEYS(认为它是标题/说明类的装饰文案,和显示内容字段语义不同),用了会被 T4 规则执行
      // 拒发布,改用 'content'。'content' 是文本内容本身(要进入 defaultProps 以便 runtime.vue
      // 组件通过 bsProps.content 读到),给它 section:'structure'(target:'props');'color' 是样式(要进
      // defaultStyle,用 bsStyle.color 读取),给它 section:'text'(target:'style')——这两个 section 的
      // target 映射见 packages/plugin-sdk 的 BASE_SCREEN_MATERIAL_SPEC_SECTIONS,混用会导致该字段根本
      // 没有进入预期的 props/style,预览显示为空。
      {
        key: 'content',
        label: '显示内容',
        section: 'structure',
        kind: 'text',
        default: 'Hello Vue',
      },
      { key: 'color', label: '文字色', section: 'text', kind: 'color', default: '#e2e8f0' },
    ],
    data: { kind: 'none' },
  };
  const compiled = await compileVueFrameworkAuthoringSource(VUE_FRAMEWORK_STARTER_SOURCE, {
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
        kind: 'vue-sfc',
        authoringSource: VUE_FRAMEWORK_STARTER_SOURCE,
        authoringDigest: compiled.value.authoringDigest,
        compiledComponent: compiled.value.compiledComponent,
      },
    },
  };
}

/** 从 MetricValue 静态物料示例开始（ADR-0119 §3.5 S5），生成一个新的 F 级草稿来源。 */
export async function createVueFrameworkMetricDraftSource(
  type: string,
): Promise<
  | { readonly ok: true; readonly value: AtomicComponentSource }
  | { readonly ok: false; readonly message: string }
> {
  const spec = VUE_METRIC_SPEC(type);
  const compiled = await compileVueFrameworkAuthoringSource(VUE_FRAMEWORK_METRIC_SOURCE, {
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
        kind: 'vue-sfc',
        authoringSource: VUE_FRAMEWORK_METRIC_SOURCE,
        authoringDigest: compiled.value.authoringDigest,
        compiledComponent: compiled.value.compiledComponent,
      },
    },
  };
}

const framworkPreviewTagPrefix = 'host-online-framework-preview-';
let frameworkPreviewTagCounter = 0;
const frameworkPreviewDefinitions = new Map<
  string,
  Promise<
    ScreenParseResult<{ readonly tagName: string; readonly manifest: BaseScreenMaterialManifest }>
  >
>();

/**
 * 预览用的挂载一次元素（与 §3.4a 的发布态元素同一套实现）：直接收编译产物文本，自己完成
 * import() 与注册，调用方（编辑器）不需要接触 create(runtime) 这层机制。返回的 manifest 与实际注册用的是
 * 同一份（由本函数内部计算，不在调用方重新计算一份，避免两边脱挡），供调用方拼成 `CompiledPreview`。
 * 同一份规格 + 编译产物只注册一次标签（Custom Element 不能重定义），缓存只保留最近 32 份，和
 * L2/L3 的预览缓存策略一致。
 */
export async function createVueFrameworkPreviewElement(
  spec: BaseScreenMaterialSpec,
  compiledComponent: string,
): Promise<
  ScreenParseResult<{ readonly tagName: string; readonly manifest: BaseScreenMaterialManifest }>
> {
  const key = `${JSON.stringify(spec)}\n${compiledComponent}`;
  let pending = frameworkPreviewDefinitions.get(key);
  if (pending === undefined) {
    pending = (async (): Promise<
      ScreenParseResult<{ readonly tagName: string; readonly manifest: BaseScreenMaterialManifest }>
    > => {
      const manifest = compileBaseScreenMaterialSpec(spec, {
        tagName: `${framworkPreviewTagPrefix}${++frameworkPreviewTagCounter}`,
      });
      if (!manifest.ok) return manifest;
      const factory = await importCompiledComponentFactory(compiledComponent);
      if (!factory.ok) return factory;
      const element = createVueMountedMaterialElement({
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
    frameworkPreviewDefinitions.set(key, pending);
    if (frameworkPreviewDefinitions.size > 32) {
      frameworkPreviewDefinitions.delete(frameworkPreviewDefinitions.keys().next().value as string);
    }
  }
  return pending;
}

/**
 * 编辑器一次性拿到预览所需的一切（ADR-0119 §3.5）：解析规格、双编译确定性复核、挂载元素注册，
 * 拼成 `CompiledPreview` 形态（与 L1/L2/L3 共用的预览渲染路径同构）。返回的 compiledComponent/authoringDigest
 * 是最新的，调用方应在每次成功编译后写回 `AtomicComponentSource.framework`，保证保存/发布时与
 * 当前源码一致——不这样做的话，自动存草稿可能存下「旧编译产物 + 新源码」的错位对。
 */
export async function compileVueFrameworkPreview(
  spec: BaseScreenMaterialSpec,
  authoringSource: string,
  options: { readonly id: string },
): Promise<
  ScreenParseResult<{
    readonly preview: {
      readonly spec: BaseScreenMaterialSpec;
      readonly manifest: BaseScreenMaterialManifest;
      readonly render: () => void;
      readonly framework: { readonly tagName: string };
    };
    readonly compiledComponent: string;
    readonly authoringDigest: string;
  }>
> {
  const parsedSpec = parseBaseScreenMaterialSpec(spec);
  if (!parsedSpec.ok) return parsedSpec;
  if (parsedSpec.value.isolated !== undefined || parsedSpec.value.template !== undefined) {
    return failure('F 级规格不能带 isolated 或 template（与 L2/L3 互斥）。');
  }
  const compiled = await compileVueFrameworkAuthoringSource(authoringSource, options);
  if (!compiled.ok) return compiled;
  const defined = await createVueFrameworkPreviewElement(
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

/**
 * 封面/预览注册用的编译入口（ADR-0119 §3.5，配 component-preview.ts 的运行时注册表）：
 * 把 compileVueFrameworkPreview 的结果转成 CompilePreviewResult 形状，在 main.ts 里注册后，
 * 组件库卡片封面（ComponentCover.vue）和编辑器预览走的都是同一条 compilePreview() 路径。
 */
export async function compileVueFrameworkCoverPreview(
  source: AtomicComponentSource,
): Promise<CompilePreviewResult> {
  if (source.framework === undefined) {
    return { ok: false, stage: 'spec', message: '不是框架源码物料。' };
  }
  const compiled = await compileVueFrameworkPreview(source.spec, source.framework.authoringSource, {
    id: source.spec.type,
  });
  if (!compiled.ok) {
    return {
      ok: false,
      stage: 'code',
      message: compiled.diagnostics[0]?.message ?? 'Vue 组件编译失败。',
    };
  }
  return { ok: true, value: compiled.value.preview };
}
