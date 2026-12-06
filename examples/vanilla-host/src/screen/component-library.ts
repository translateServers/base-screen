import type {
  ScreenJsonObject,
  ScreenJsonValue,
  ScreenLevelTone,
  ScreenParseResult,
  ScreenSize,
} from 'base-screen/contracts';
import {
  type BaseScreenFragmentDefinition,
  parseBaseScreenFragmentDefinition,
} from 'base-screen/plugin-core';
import {
  auditBaseScreenMaterialSpec,
  BASE_SCREEN_MATERIAL_SPEC_SECTIONS,
  type BaseScreenAuthoringFinding,
  type BaseScreenMaterialCustomSection,
  type BaseScreenMaterialSpec,
  type BaseScreenMaterialSpecData,
  type BaseScreenMaterialSpecEvent,
  type BaseScreenMaterialSpecField,
  type BaseScreenMaterialSpecNumberFormat,
  type BaseScreenMaterialSpecVisibleWhen,
  compileBaseScreenMaterialSpec,
  hasBaseScreenAuthoringErrors,
  parseBaseScreenMaterialSpec,
  resolveBaseScreenMaterialSectionTarget,
} from 'base-screen/plugins';
import { api } from '../lib/api';
import type {
  ComponentDraftShape,
  ComponentScreenReferenceShape,
  OnlineMaterialPackageShape,
} from '../types';
import {
  buildFrameworkMaterialModule,
  buildSpecMaterialModule,
  computeFrameworkAuthoringDigest,
  draftIsolatedMaterialWithAgent,
  draftTemplateMaterialWithAgent,
  frameworkAuthoringSourceKindOf,
  type IsolatedMaterialDraftAgentOutcome,
  type IsolatedTrialResult,
  importSpecMaterialModule,
  isSpecMaterialModule,
  type MaterialDraftAgentOutcome,
  readFrameworkMaterialModule,
  readIsolatedMaterialModule,
  readSpecMaterialModule,
  readTemplateText,
  scanIsolatedSource,
  trialRunIsolatedMaterial,
} from './component-workshop';
import { loadHostRuntime } from './host-runtime';
import { METRIC_CARD_FRAGMENT } from './metric-value';

/**
 * 组件库的宿主侧模型：把后端的三份数据——已发布的在线物料包（`MaterialPackage`）、
 * 原子组件草稿（`ComponentDraft`）、组合（`ComponentFragment`）——汇成作者看到的一张组件列表，
 * 并提供发布 / 草稿 / 上下架 / 删除这几条流程。
 *
 * 规格、渲染骨架与体检全部来自 SDK；这里只做宿主编排与作者用语。
 * 页面（`views/component-*.ts`）只消费这里的函数，不直接拼接口。
 */

export const ONLINE_COMPONENT_TYPE_PREFIX = 'host.online.';
const TAG_PREFIX = 'host-online';
const FRAGMENT_ID_PREFIX = 'host-app.fragment';

// ———————————————————————————— 作者用语 ————————————————————————————

export interface ComponentSectionOption {
  readonly id: BaseScreenMaterialSpecField['section'];
  readonly label: string;
  readonly target: 'props' | 'style';
  readonly collapsed?: true;
  readonly advanced?: true;
  readonly custom?: true;
}

/** 内置 6 项分区，不含作者自定义分组：仅用于「这是不是内置分区」之类的判断。 */
export const BUILTIN_COMPONENT_SECTION_IDS: ReadonlySet<string> = new Set(
  BASE_SCREEN_MATERIAL_SPEC_SECTIONS.map((section) => section.id),
);

export const MAX_CUSTOM_SECTIONS = 4;

/**
 * 检查器分组（规格 `section`）的作者用语与顺序：内置 6 项固定在前，
 * 当前规格声明的自定义分组按声明顺序排在后面。每次渲染检查器都要按当前 spec 重新算一遍，
 * 不能像原来一样是一份静态常量。
 */
export function componentSectionOptions(
  spec: Pick<BaseScreenMaterialSpec, 'customSections'>,
): readonly ComponentSectionOption[] {
  return [
    ...BASE_SCREEN_MATERIAL_SPEC_SECTIONS.map((section) => ({
      id: section.id,
      label: section.label,
      target: section.target,
      ...(section.collapsed === true ? { collapsed: true as const } : {}),
      ...(section.advanced === true ? { advanced: true as const } : {}),
    })),
    ...(spec.customSections ?? []).map((section) => ({
      id: section.id,
      label: section.label,
      target: section.target,
      ...(section.advanced === true ? { advanced: true as const } : {}),
      custom: true as const,
    })),
  ];
}

export const COMPONENT_FIELD_KIND_OPTIONS: readonly {
  readonly id: BaseScreenMaterialSpecField['kind'];
  readonly label: string;
  readonly glyph: string;
}[] = [
  { id: 'number', label: '数字', glyph: '#' },
  { id: 'text', label: '文本', glyph: 'T' },
  { id: 'boolean', label: '开关', glyph: '◐' },
  { id: 'color', label: '颜色', glyph: '●' },
  { id: 'choice', label: '选项', glyph: '≡' },
];

export const COMPONENT_DATA_OPTIONS: readonly {
  readonly id: BaseScreenMaterialSpec['data']['kind'];
  readonly label: string;
  readonly hint: string;
}[] = [
  { id: 'none', label: '不需要数据', hint: '装饰或纯配置驱动的组件' },
  { id: 'scalar', label: '一个数值或文字', hint: '读数、百分比、状态文字' },
  { id: 'rows', label: '一张表', hint: '排行、列表、多系列' },
];

// ———————————————————————————— 模板 ————————————————————————————

export interface AtomicComponentSource {
  /**
   * 规格（作者编辑中可能暂时不合法；发布前由 SDK 解析与体检把关）。
   * 带 `template` 的是 L2 模板物料：没有渲染代码，`renderBody` 为空串。
   */
  readonly spec: BaseScreenMaterialSpec;
  readonly renderBody: string;
  /**
   * F 级：框架源码（2026-12-01）。有它时 `renderBody` 为空串、被忽略——
   * 与 L1 的 `renderBody`、L3 的 `isolated` 都是互斥关系。`compiledComponent` 已经是其体（宿主框架案例）
   * 阶段经过双编译确定性复核的产物，这里的通用层代码不重新编译、只拼装。
   */
  readonly framework?: {
    /** 包头声明的来源种类；解析器对任意合法种类开放，案例栈按自己注册的种类筛选。 */
    readonly kind: string;
    readonly authoringSource: string;
    readonly authoringDigest: string;
    readonly compiledComponent: string;
  };
}

/** 是否 L2 模板物料：编辑器据此把代码面板换成模板面板。 */
export function isTemplateComponentSource(source: AtomicComponentSource): boolean {
  return source.spec.template !== undefined;
}

/**
 * 是否 L3 隔离代码组件（规格带 `isolated`）：`renderBody` 是组件代码全文（导出 `create(env)`），
 * 只在沙箱 iframe 里运行；预览、试运行、画布都走 SDK 的隔离运行时。
 */
export function isIsolatedComponentSource(source: AtomicComponentSource): boolean {
  return source.spec.isolated !== undefined;
}

/**
 * 是否 F 级框架源码组件（2026-12-01）：作者层面写的是 `.vue`/`.tsx`，落地产物是挂载一次的
 * 真实框架组件，不走 L1/L2 的一次性绘制元素。框架专属的编辑器、编译器与挂载元素在各案例自己的
 * `framework-materials.ts`里（vanilla 案例没有，因为 vanilla 不提供 F 级新建入口，这里只是格式层面的通用支持）。
 */
export function isFrameworkComponentSource(source: AtomicComponentSource): boolean {
  return source.framework !== undefined;
}

/**
 * 历史 L1/L3：Vue/React 案例里这两类组件只读可预览，
 * 原生实现回 vanilla 案例继续编辑。L2 无代码模板不在此列（仍可编辑）。
 */
/**
 * 当前案例支持的 F 级来源种类（跨案例误用）：由各宿主在 `main.ts` 注册。
 * 组件库据此把其它框架来源的包/草稿挡在编辑入口之外，并给出可读诊断。
 */
const supportedFrameworkKinds = new Set<string>();

export function registerSupportedFrameworkKind(kind: string): void {
  supportedFrameworkKinds.add(kind);
}

export function isLegacyAtomicSource(source: AtomicComponentSource | undefined): boolean {
  return (
    source !== undefined && source.framework === undefined && !isTemplateComponentSource(source)
  );
}

/**
 * L1 原生渲染代码来源：代码在宿主页面同源执行，只有提供原生编辑入口的案例（vanilla）能编辑。
 * L2 模板、L3 隔离代码（沙箱运行）与 F 级框架源码都与框架无关，不在此列。
 *
 * 与 `isLegacyAtomicSource` 的区别：后者把 L3 也算进来（历史口径：Vue/React 案例整类只读）。
 * 新增的编辑入口按来源能力判定，用这一条；`isLegacyAtomicSource` 保持原语义给尚未迁移的界面用。
 */
export function isNativeRenderSource(source: AtomicComponentSource | undefined): boolean {
  return (
    source !== undefined &&
    source.framework === undefined &&
    !isTemplateComponentSource(source) &&
    !isIsolatedComponentSource(source)
  );
}

/**
 * 规格 + 源 → 待保存/待发布的在线包模块文本：F 级走 `buildFrameworkMaterialModule`，其余（L1/L2/L3）仍走现有
 * `buildSpecMaterialModule`。草稿保存与发布共用这一份，保证存进去的包与加载器的规范格式校验一致。
 */
export function buildAtomicComponentModule(source: AtomicComponentSource): string {
  if (source.framework !== undefined) {
    return buildFrameworkMaterialModule(
      source.spec,
      source.framework.kind,
      source.framework.authoringSource,
      source.framework.authoringDigest,
      source.framework.compiledComponent,
    );
  }
  return buildSpecMaterialModule(source.spec, source.renderBody);
}

export interface AtomicComponentTemplate {
  readonly id: string;
  readonly name: string;
  readonly hint: string;
  build(type: string): AtomicComponentSource;
}

const METRIC_RENDER = `// 只在 root 里绘制；数据就绪时才会调用，加载 / 空态 / 出错由 SDK 统一呈现。
const align = { 靠左: 'flex-start', 居中: 'center', 靠右: 'flex-end' }[props.align] ?? 'flex-start';
root.style.cssText = \`display:flex;align-items:center;justify-content:\${align}\`;
const reading = document.createElement('span');
reading.textContent = formatNumber(value);
reading.style.cssText = \`color:\${style.color};font:600 \${style.fontSize}px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap\`;
root.append(reading);`;

const RING_RENDER = `const percent = Math.max(0, Math.min(100, Number(value) || 0));
const box = Math.min(size.width, size.height);
const stroke = Math.min(Number(style.strokeWidth) || 12, box / 3);
const radius = (box - stroke) / 2;
const length = 2 * Math.PI * radius;
const ns = 'http://www.w3.org/2000/svg';
const svg = document.createElementNS(ns, 'svg');
svg.setAttribute('viewBox', \`0 0 \${box} \${box}\`);
svg.style.cssText = 'display:block;width:100%;height:100%';
const ring = (color, dash) => {
  const circle = document.createElementNS(ns, 'circle');
  circle.setAttribute('cx', String(box / 2));
  circle.setAttribute('cy', String(box / 2));
  circle.setAttribute('r', String(radius));
  circle.setAttribute('fill', 'none');
  circle.setAttribute('stroke', String(color));
  circle.setAttribute('stroke-width', String(stroke));
  if (dash !== undefined) {
    circle.setAttribute('stroke-dasharray', \`\${dash} \${length}\`);
    circle.setAttribute('stroke-linecap', 'round');
    circle.setAttribute('transform', \`rotate(-90 \${box / 2} \${box / 2})\`);
  }
  return circle;
};
svg.append(ring(style.trackColor), ring(style.fillColor, (percent / 100) * length));
root.style.cssText = 'display:grid;place-items:center;position:relative';
root.append(svg);
if (props.showValue) {
  const reading = document.createElement('span');
  reading.textContent = formatNumber(value);
  reading.style.cssText = \`position:absolute;color:\${style.color};font:600 \${style.fontSize}px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums\`;
  root.append(reading);
}`;

const DELTA_RENDER = `const delta = Number(value);
const up = delta > 0;
const flat = !Number.isFinite(delta) || delta === 0;
const better = props.higherIsBetter ? up : !up;
const color = flat ? style.color : better ? style.positiveColor : style.negativeColor;
root.style.cssText = 'display:flex;align-items:center;gap:6px';
const arrow = document.createElement('span');
arrow.textContent = flat ? '—' : up ? '▲' : '▼';
arrow.style.cssText = \`color:\${color};font-size:\${Math.round(Number(style.fontSize) * 0.6)}px\`;
const reading = document.createElement('span');
reading.textContent = formatNumber(Number.isFinite(delta) ? Math.abs(delta) : value);
reading.style.cssText = \`color:\${color};font:600 \${style.fontSize}px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums\`;
root.append(arrow, reading);`;

const RANK_RENDER = `const limit = Math.max(1, Number(props.limit) || 5);
const sorted = [...rows]
  .filter((row) => typeof row.value === 'number')
  .sort((a, b) => b.value - a.value)
  .slice(0, limit);
const max = Math.max(...sorted.map((row) => row.value), 1);
root.style.cssText = 'display:flex;flex-direction:column;justify-content:space-around;gap:6px';
for (const row of sorted) {
  const line = document.createElement('div');
  line.style.cssText = \`display:grid;grid-template-columns:5em 1fr auto;align-items:center;gap:8px;color:\${style.color};font:\${style.fontSize}px/1.2 system-ui,sans-serif\`;
  const name = document.createElement('span');
  name.textContent = String(row.name ?? '');
  name.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
  const track = document.createElement('span');
  track.style.cssText = \`height:8px;border-radius:4px;background:\${style.trackColor};overflow:hidden\`;
  const bar = document.createElement('span');
  bar.style.cssText = \`display:block;height:100%;width:\${(row.value / max) * 100}%;background:\${style.fillColor}\`;
  track.append(bar);
  const reading = document.createElement('span');
  reading.textContent = formatNumber(row.value);
  reading.style.cssText = 'font-variant-numeric:tabular-nums';
  line.append(name, track, reading);
  root.append(line);
}`;

const LAMP_RENDER = `const states = {
  运行: style.runningColor,
  待机: style.standbyColor,
  故障: style.faultColor,
  离线: style.offlineColor,
};
const text = String(value ?? '');
const color = states[text] ?? style.unknownColor;
root.style.cssText = 'display:flex;align-items:center;gap:8px';
const dot = document.createElement('span');
const box = Math.max(6, Math.min(size.height, 18));
dot.style.cssText = \`flex:none;width:\${box}px;height:\${box}px;border-radius:50%;background:\${color}\`;
root.append(dot);
if (props.showText) {
  const label = document.createElement('span');
  label.textContent = text || '--';
  label.style.cssText = \`color:\${style.color};font:500 \${style.fontSize}px/1 system-ui,sans-serif\`;
  root.append(label);
}`;

const BLANK_RENDER = `// 在 root 里绘制。可用：document、root、props、style、size、mode、value、rows、formatNumber。
root.style.cssText = \`display:grid;place-items:center;background:\${style.fill}\`;`;

const ISO_CANVAS_SOURCE = `// 隔离代码组件：只在沙箱 iframe 里运行，不能联网、不能碰页面。
// 宿主每帧调一次 frame(now)；画了返回 true，画面就交给页面显示。
export function create(env) {
  const canvas = env.canvas;
  const context = canvas.getContext('2d');
  let s = env;
  let shown = typeof env.value === 'number' ? env.value : 0;
  return {
    update(next) {
      s = next;
    },
    frame(now) {
      const target = typeof s.value === 'number' ? s.value : 0;
      shown += (target - shown) * 0.12;
      const { width, height } = canvas;
      const k = s.dpr;
      const radius = Math.min(width, height) / 2 - 16 * k;
      const cx = width / 2;
      const cy = height / 2;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.fillStyle = s.style.backgroundColor;
      context.fillRect(0, 0, width, height);
      context.lineCap = 'round';
      context.lineWidth = 14 * k;
      context.strokeStyle = s.style.trackColor;
      context.beginPath();
      context.arc(cx, cy, radius, 0.75 * Math.PI, 2.25 * Math.PI);
      context.stroke();
      const span = s.props.max - s.props.min || 1;
      const ratio = Math.max(0, Math.min(1, (shown - s.props.min) / span));
      context.strokeStyle = shown >= s.props.warnAt ? s.style.warningColor : s.style.fillColor;
      context.beginPath();
      context.arc(cx, cy, radius, 0.75 * Math.PI, (0.75 + 1.5 * ratio) * Math.PI);
      context.stroke();
      if (s.mode !== 'design') {
        // 扫描亮点：只在预览 / 查看时转（设计态画面静止）。
        const angle = (now / 1000) * Math.PI;
        context.fillStyle = s.style.color;
        context.beginPath();
        context.arc(cx + Math.cos(angle) * (radius - 26 * k), cy + Math.sin(angle) * (radius - 26 * k), 3 * k, 0, 2 * Math.PI);
        context.fill();
      }
      context.fillStyle = s.style.color;
      context.font = \`700 \${Math.round(s.style.fontSize * k)}px system-ui, sans-serif\`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(env.formatNumber(Math.round(shown)), cx, cy);
      return true;
    },
    click() {
      env.emit('valueClick', { value: s.value });
    },
  };
}`;

const ISO_ECHARTS_SOURCE = `// 隔离代码组件：用宿主预置的 echarts，在沙箱里画、只在画面变化时交给页面。
export function create(env) {
  const echarts = env.libraries.echarts;
  const container = env.createContainer();
  let s = env;
  const chart = echarts.init(container, null, {
    renderer: 'canvas',
    width: s.size.width,
    height: s.size.height,
    devicePixelRatio: s.dpr,
  });
  let dirty = true;
  chart.getZr().on('rendered', () => {
    dirty = true;
  });
  const option = () => ({
    animation: s.mode !== 'design',
    backgroundColor: s.style.backgroundColor,
    grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
    xAxis: {
      type: 'category',
      data: s.rows.map((row) => row.name),
      axisLabel: { color: s.style.color, fontSize: s.style.fontSize },
      axisLine: { lineStyle: { color: s.style.trackColor } },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: s.style.color, fontSize: s.style.fontSize, formatter: (v) => env.formatNumber(v) },
      splitLine: { lineStyle: { color: s.style.trackColor } },
    },
    series: [
      {
        type: 'bar',
        data: s.rows.map((row) => row.value),
        itemStyle: { color: s.style.fillColor, borderRadius: [4, 4, 0, 0] },
        barMaxWidth: 28,
      },
    ],
  });
  chart.setOption(option());
  return {
    update(next) {
      const resized =
        next.size.width !== s.size.width || next.size.height !== s.size.height || next.dpr !== s.dpr;
      s = next;
      if (resized) chart.resize({ width: s.size.width, height: s.size.height, devicePixelRatio: s.dpr });
      chart.setOption(option(), true);
    },
    frame() {
      const painted = dirty;
      dirty = false;
      return painted;
    },
    surface() {
      return container.querySelector('canvas');
    },
    click(x, y) {
      // 沙箱不收指针事件：页面把点击换成组件坐标转进来，这里换算成第几根柱子。
      const point = chart.convertFromPixel({ seriesIndex: 0 }, [x, y]);
      const index = Math.round(Array.isArray(point) ? point[0] : Number.NaN);
      const row = s.rows[index];
      if (row !== undefined) env.emit('barClick', { name: String(row.name), value: Number(row.value) });
    },
    dispose() {
      chart.dispose();
    },
  };
}`;

const baseSpec = (
  type: string,
  input: Omit<BaseScreenMaterialSpec, 'type' | 'category' | 'keywords'> & {
    readonly keywords?: readonly string[];
  },
): BaseScreenMaterialSpec => ({
  type,
  category: '在线组件',
  keywords: input.keywords ?? [],
  name: input.name,
  defaultSize: input.defaultSize,
  ...(input.rotate === undefined ? {} : { rotate: input.rotate }),
  ...(input.numberFormat === undefined ? {} : { numberFormat: input.numberFormat }),
  fields: input.fields,
  data: input.data,
});

/** 新建原子组件的起点：都范式写好，体检零错误。 */
export const ATOMIC_COMPONENT_TEMPLATES: readonly AtomicComponentTemplate[] = [
  {
    id: 'metric',
    name: '单值读数',
    hint: '一个数字 + 读数格式，最常用的 KPI 读数',
    build: (type) => ({
      spec: baseSpec(type, {
        name: '单值读数',
        keywords: ['读数', 'KPI'],
        defaultSize: { width: 220, height: 64 },
        numberFormat: { decimals: 1, unit: true, thousandsSeparator: true },
        fields: [
          {
            key: 'align',
            label: '对齐',
            section: 'structure',
            kind: 'choice',
            default: '靠左',
            options: ['靠左', '居中', '靠右'],
          },
          { key: 'color', label: '读数色', section: 'text', kind: 'color', default: '#e6f1ff' },
          {
            key: 'fontSize',
            label: '字号',
            section: 'text',
            kind: 'number',
            default: 40,
            min: 10,
            max: 160,
            unit: 'px',
          },
        ],
        data: { kind: 'scalar', valueType: 'number', sample: 12846.5 },
      }),
      renderBody: METRIC_RENDER,
    }),
  },
  {
    id: 'ring',
    name: '进度环',
    hint: '百分比进度，读数格式跟随「显示读数」开关',
    build: (type) => ({
      spec: baseSpec(type, {
        name: '进度环',
        keywords: ['进度', '百分比'],
        defaultSize: { width: 160, height: 160 },
        numberFormat: {
          decimals: 1,
          unit: '%',
          visibleWhen: { key: 'showValue', equals: true },
        },
        fields: [
          {
            key: 'showValue',
            label: '显示读数',
            section: 'format',
            kind: 'boolean',
            default: true,
          },
          {
            key: 'color',
            label: '读数色',
            section: 'text',
            kind: 'color',
            default: '#e6f1ff',
            visibleWhen: { key: 'showValue', equals: true },
          },
          {
            key: 'fontSize',
            label: '读数字号',
            section: 'text',
            kind: 'number',
            default: 26,
            min: 10,
            max: 72,
            unit: 'px',
            visibleWhen: { key: 'showValue', equals: true },
          },
          {
            key: 'trackColor',
            label: '轨道色',
            section: 'surface',
            kind: 'color',
            default: '#132f4c',
          },
          {
            key: 'fillColor',
            label: '填充色',
            section: 'surface',
            kind: 'color',
            default: '#38bdf8',
          },
          {
            key: 'strokeWidth',
            label: '线宽',
            section: 'surface',
            kind: 'number',
            default: 12,
            min: 2,
            max: 40,
            unit: 'px',
          },
        ],
        data: { kind: 'scalar', valueType: 'number', sample: 72.4 },
      }),
      renderBody: RING_RENDER,
    }),
  },
  {
    id: 'delta',
    name: '同比变化',
    hint: '箭头与颜色双重编码涨跌，「越高越好」决定哪一侧算改善',
    build: (type) => ({
      spec: baseSpec(type, {
        name: '同比变化',
        keywords: ['同比', '环比', '涨跌'],
        defaultSize: { width: 140, height: 40 },
        numberFormat: { decimals: 1, unit: '%' },
        fields: [
          {
            key: 'higherIsBetter',
            label: '越高越好',
            section: 'structure',
            kind: 'boolean',
            default: true,
          },
          { key: 'color', label: '持平色', section: 'text', kind: 'color', default: '#7fa6c4' },
          {
            key: 'fontSize',
            label: '字号',
            section: 'text',
            kind: 'number',
            default: 22,
            min: 10,
            max: 96,
            unit: 'px',
          },
          {
            key: 'positiveColor',
            label: '改善色',
            section: 'semantic',
            kind: 'color',
            default: '#34d399',
          },
          {
            key: 'negativeColor',
            label: '恶化色',
            section: 'semantic',
            kind: 'color',
            default: '#f87171',
          },
        ],
        data: { kind: 'scalar', valueType: 'number', sample: 12.6 },
      }),
      renderBody: DELTA_RENDER,
    }),
  },
  {
    id: 'rank',
    name: '排名条',
    hint: '一张「名称 + 数值」的表，按数值降序取前 N',
    build: (type) => ({
      spec: baseSpec(type, {
        name: '排名条',
        keywords: ['排名', '排行', 'TopN'],
        defaultSize: { width: 320, height: 200 },
        numberFormat: { decimals: 0, thousandsSeparator: true },
        fields: [
          {
            key: 'limit',
            label: '显示条数',
            section: 'structure',
            kind: 'number',
            default: 5,
            min: 1,
            max: 20,
            step: 1,
          },
          { key: 'color', label: '文字色', section: 'text', kind: 'color', default: '#e6f1ff' },
          {
            key: 'fontSize',
            label: '字号',
            section: 'text',
            kind: 'number',
            default: 13,
            min: 10,
            max: 32,
            unit: 'px',
          },
          {
            key: 'trackColor',
            label: '轨道色',
            section: 'surface',
            kind: 'color',
            default: '#132f4c',
          },
          {
            key: 'fillColor',
            label: '填充色',
            section: 'surface',
            kind: 'color',
            default: '#38bdf8',
          },
        ],
        data: {
          kind: 'rows',
          roles: [
            { id: 'name', label: '名称', valueType: 'string' },
            { id: 'value', label: '数值', valueType: 'number' },
          ],
          sample: [
            { name: '华东', value: 4820 },
            { name: '华南', value: 3960 },
            { name: '华北', value: 3410 },
            { name: '西南', value: 2280 },
            { name: '西北', value: 1240 },
          ],
        },
      }),
      renderBody: RANK_RENDER,
    }),
  },
  {
    id: 'lamp',
    name: '状态灯',
    hint: '运行 / 待机 / 故障 / 离线四态，正常低饱和、异常高亮',
    build: (type) => ({
      spec: baseSpec(type, {
        name: '状态灯',
        keywords: ['状态', '设备'],
        defaultSize: { width: 120, height: 28 },
        fields: [
          {
            key: 'showText',
            label: '显示状态文字',
            section: 'structure',
            kind: 'boolean',
            default: true,
          },
          {
            key: 'color',
            label: '文字色',
            section: 'text',
            kind: 'color',
            default: '#e6f1ff',
            visibleWhen: { key: 'showText', equals: true },
          },
          {
            key: 'fontSize',
            label: '字号',
            section: 'text',
            kind: 'number',
            default: 14,
            min: 10,
            max: 48,
            unit: 'px',
            visibleWhen: { key: 'showText', equals: true },
          },
          {
            key: 'runningColor',
            label: '运行',
            section: 'semantic',
            kind: 'color',
            default: '#2f9e6f',
          },
          {
            key: 'standbyColor',
            label: '待机',
            section: 'semantic',
            kind: 'color',
            default: '#5b7a99',
          },
          {
            key: 'faultColor',
            label: '故障',
            section: 'semantic',
            kind: 'color',
            default: '#f05252',
          },
          {
            key: 'offlineColor',
            label: '离线',
            section: 'semantic',
            kind: 'color',
            default: '#4b5563',
          },
          {
            key: 'unknownColor',
            label: '未知',
            section: 'semantic',
            kind: 'color',
            default: '#9ca3af',
          },
        ],
        data: { kind: 'scalar', valueType: 'string', sample: '运行' },
      }),
      renderBody: LAMP_RENDER,
    }),
  },
  {
    // L2 模板物料：没有渲染代码，外观由受限 SVG 图元模板描述。
    id: 'gauge-template',
    name: '环形仪表（无代码）',
    hint: '模板物料：图元 + 绑定表达式描述外观，在线包里没有代码',
    build: (type) => ({
      spec: {
        type,
        name: '环形仪表',
        category: '在线组件',
        keywords: ['仪表盘', '环形', '进度'],
        defaultSize: { width: 220, height: 220 },
        numberFormat: { decimals: 0, unit: '%' },
        fields: [
          { key: 'min', label: '最小值', section: 'structure', kind: 'number', default: 0 },
          { key: 'max', label: '最大值', section: 'structure', kind: 'number', default: 100 },
          { key: 'warnAt', label: '告警线', section: 'structure', kind: 'number', default: 80 },
          { key: 'color', label: '文字色', section: 'text', kind: 'color', default: '#e2e8f0' },
          {
            key: 'fontSize',
            label: '字号',
            section: 'text',
            kind: 'number',
            default: 36,
            min: 16,
            max: 72,
            unit: 'px',
          },
          {
            key: 'backgroundColor',
            label: '背景色',
            section: 'surface',
            kind: 'color',
            default: '#0b1220',
          },
          {
            key: 'trackColor',
            label: '轨道色',
            section: 'surface',
            kind: 'color',
            default: '#1e293b',
          },
          {
            key: 'fillColor',
            label: '主色',
            section: 'semantic',
            kind: 'color',
            default: '#22d3ee',
          },
          {
            key: 'warningColor',
            label: '告警色',
            section: 'semantic',
            kind: 'color',
            default: '#f87171',
          },
        ],
        statePresetKeys: ['fillColor'],
        data: { kind: 'scalar', valueType: 'number', sample: 72 },
        events: [
          {
            name: 'valueClick',
            label: '点击读数',
            payload: { value: { type: 'number', value: 'value' } },
          },
        ],
        template: {
          viewBox: [0, 0, 220, 220],
          nodes: [
            {
              kind: 'rect',
              id: 'bg',
              x: 0,
              y: 0,
              width: 220,
              height: 220,
              fill: 'style.backgroundColor',
            },
            {
              kind: 'arc',
              id: 'track',
              cx: 110,
              cy: 116,
              r: 88,
              thickness: 14,
              start: -135,
              end: 135,
              stroke: 'style.trackColor',
            },
            {
              kind: 'arc',
              id: 'fill',
              cx: 110,
              cy: 116,
              r: 88,
              thickness: 14,
              start: -135,
              end: '-135 + pct(value, props.min, props.max) * 270',
              stroke: 'value >= props.warnAt ? style.warningColor : style.fillColor',
              on: 'valueClick',
            },
            {
              kind: 'text',
              id: 'reading',
              x: 110,
              y: 116,
              fontSize: 'style.fontSize',
              fontWeight: 700,
              anchor: 'middle',
              baseline: 'middle',
              content: 'format(value)',
              fill: 'style.color',
              backdrop: 'bg',
            },
          ],
          animations: [{ kind: 'change', target: 'fill', attributes: ['end'], duration: 700 }],
        },
      },
      renderBody: '',
    }),
  },
  // L3 隔离代码组件：代码只在沙箱 iframe 里运行，能做逐帧动画、用宿主预置的 echarts。
  {
    id: 'iso-canvas',
    name: '动画仪表（隔离代码）',
    hint: '代码在沙箱里画 canvas，能逐帧动画；不能联网、不能碰页面',
    build: (type) => ({
      spec: {
        type,
        name: '动画仪表',
        category: '在线组件',
        keywords: ['仪表盘', '环形', '动画', '隔离'],
        defaultSize: { width: 220, height: 220 },
        numberFormat: { decimals: 0, unit: '%' },
        fields: [
          { key: 'min', label: '最小值', section: 'structure', kind: 'number', default: 0 },
          { key: 'max', label: '最大值', section: 'structure', kind: 'number', default: 100 },
          { key: 'warnAt', label: '告警线', section: 'structure', kind: 'number', default: 80 },
          { key: 'color', label: '文字色', section: 'text', kind: 'color', default: '#e2e8f0' },
          {
            key: 'fontSize',
            label: '字号',
            section: 'text',
            kind: 'number',
            default: 36,
            min: 12,
            max: 72,
            unit: 'px',
          },
          {
            key: 'backgroundColor',
            label: '背景色',
            section: 'surface',
            kind: 'color',
            default: '#0b1220',
          },
          {
            key: 'trackColor',
            label: '轨道色',
            section: 'surface',
            kind: 'color',
            default: '#1e293b',
          },
          {
            key: 'fillColor',
            label: '主色',
            section: 'semantic',
            kind: 'color',
            default: '#22d3ee',
          },
          {
            key: 'warningColor',
            label: '告警色',
            section: 'semantic',
            kind: 'color',
            default: '#f97316',
          },
        ],
        statePresetKeys: ['fillColor'],
        data: { kind: 'scalar', valueType: 'number', sample: 72 },
        events: [
          {
            name: 'valueClick',
            label: '点击读数',
            payload: { value: { type: 'number', value: 'value' } },
          },
        ],
        isolated: { libraries: [] },
      },
      renderBody: ISO_CANVAS_SOURCE,
    }),
  },
  {
    id: 'iso-echarts',
    name: 'ECharts 柱状图（隔离代码）',
    hint: '用宿主预置的 echarts 6，在沙箱里渲染一张「名称 + 数值」的表',
    build: (type) => ({
      spec: {
        type,
        name: '柱状图',
        category: '在线组件',
        keywords: ['柱状图', '图表', 'echarts', '隔离'],
        defaultSize: { width: 360, height: 220 },
        numberFormat: { decimals: 0, thousandsSeparator: true },
        fields: [
          { key: 'color', label: '文字色', section: 'text', kind: 'color', default: '#94a3b8' },
          {
            key: 'fontSize',
            label: '字号',
            section: 'text',
            kind: 'number',
            default: 12,
            min: 10,
            max: 24,
            unit: 'px',
          },
          {
            key: 'backgroundColor',
            label: '背景色',
            section: 'surface',
            kind: 'color',
            default: '#0b1220',
          },
          {
            key: 'trackColor',
            label: '网格色',
            section: 'surface',
            kind: 'color',
            default: '#1e293b',
          },
          {
            key: 'fillColor',
            label: '柱色',
            section: 'surface',
            kind: 'color',
            default: '#38bdf8',
          },
        ],
        data: {
          kind: 'rows',
          roles: [
            { id: 'name', label: '名称', valueType: 'string' },
            { id: 'value', label: '数值', valueType: 'number' },
          ],
          sample: [
            { name: '华东', value: 4820 },
            { name: '华南', value: 3960 },
            { name: '华北', value: 3410 },
            { name: '西南', value: 2280 },
            { name: '西北', value: 1240 },
          ],
        },
        events: [
          {
            name: 'barClick',
            label: '点击柱子',
            payload: {
              name: { type: 'string', value: 'name' },
              value: { type: 'number', value: 'value' },
            },
          },
        ],
        isolated: { libraries: ['echarts'] },
      },
      renderBody: ISO_ECHARTS_SOURCE,
    }),
  },
  {
    id: 'blank',
    name: '空白',
    hint: '从零开始：一个填充色，其余自己加',
    build: (type) => ({
      spec: baseSpec(type, {
        name: '新组件',
        defaultSize: { width: 240, height: 120 },
        fields: [
          { key: 'fill', label: '填充色', section: 'surface', kind: 'color', default: '#0f2438' },
        ],
        data: { kind: 'none' },
      }),
      renderBody: BLANK_RENDER,
    }),
  },
];

/** 渲染代码里可用的变量（代码编辑器的补全与悬停说明）。 */
export const RENDER_CONTEXT_COMPLETIONS: readonly {
  readonly label: string;
  readonly detail: string;
}[] = [
  { label: 'root', detail: '绘制容器（满盒）。只在这里面画' },
  { label: 'props', detail: '结构类可调项的当前值' },
  { label: 'style', detail: '外观类可调项的当前值' },
  { label: 'size', detail: '组件尺寸 { width, height }' },
  { label: 'mode', detail: "'design' 编辑中 / 'preview' / 'runtime'" },
  { label: 'value', detail: '一个数值或文字（数据为单值时）' },
  { label: 'rows', detail: '表格的行，键为列 id（数据为一张表时）' },
  { label: 'formatNumber', detail: '按读数格式（小数位 / 单位 / 千分位）格式化' },
  { label: 'emit', detail: "触发规格里声明过的事件：emit('refresh', { id: 1 })" },
  { label: 'document', detail: '用来创建元素：document.createElement(...)' },
];

/** F 级框架源码组件里可用的 props（代码编辑器的补全与悬停说明）。 */
export const FRAMEWORK_CONTEXT_COMPLETIONS: readonly {
  readonly label: string;
  readonly detail: string;
}[] = [
  { label: 'bsProps', detail: '结构类可调项的当前值' },
  { label: 'bsStyle', detail: '外观类可调项的当前值' },
  { label: 'bsSize', detail: '组件尺寸 { width, height }' },
  { label: 'bsMode', detail: "'design' 编辑中 / 'preview' / 'runtime'" },
  { label: 'bsValue', detail: '一个数值或文字（数据为单值时）' },
  { label: 'bsRows', detail: '表格的行，键为列 id（数据为一张表时）' },
  { label: 'bsEmit', detail: "触发规格里声明过的事件：bsEmit('refresh', { id: 1 })" },
];

/** L3 组件代码里 `env` 上可用的东西（代码编辑器的补全与悬停说明）。 */
export const ISOLATED_CONTEXT_COMPLETIONS: readonly {
  readonly label: string;
  readonly detail: string;
}[] = [
  { label: 'env', detail: 'create(env) 收到的环境：只读，下面这些字段' },
  { label: 'canvas', detail: 'env.canvas：要画的 OffscreenCanvas，像素尺寸 = size × dpr' },
  { label: 'size', detail: 'env.size：组件尺寸 { width, height }（CSS 像素）' },
  { label: 'dpr', detail: 'env.dpr：像素比（已含画布缩放），画字号、线宽时乘它' },
  { label: 'props', detail: 'env.props：结构类可调项的当前值' },
  { label: 'style', detail: 'env.style：外观类可调项的当前值' },
  { label: 'mode', detail: "env.mode：'design' 编辑中（画面静止）/ 'preview' / 'viewer'" },
  { label: 'value', detail: 'env.value：一个数值或文字（数据为单值时）' },
  { label: 'rows', detail: 'env.rows：表格的行，键为列 id（数据为一张表时）' },
  { label: 'formatNumber', detail: 'env.formatNumber(v)：按读数格式格式化' },
  { label: 'emit', detail: "env.emit(name, payload)：派发组件声明过的事件（如 'valueClick'）" },
  { label: 'libraries', detail: 'env.libraries：勾选的宿主预置库（如 env.libraries.echarts）' },
  {
    label: 'createContainer',
    detail: 'env.createContainer()：沙箱里的离屏容器（echarts 这类库要 DOM 时用）',
  },
  { label: 'update', detail: 'update(next)：可调项、尺寸、数据变了；next 与 env 同形' },
  { label: 'frame', detail: 'frame(now)：每帧调用；画了返回 true，没变化返回 false' },
  { label: 'surface', detail: 'surface()：可选，返回要交给页面的画布（默认 env.canvas）' },
  { label: 'click', detail: 'click(x, y)：可选，预览 / 查看时被点击（组件坐标）' },
  { label: 'dispose', detail: 'dispose()：可选，组件移除时清理' },
];

/** 代码行的最小差异（审核视图用）：同一行 / 新增 / 删除。超过 2000 行时只给整段替换。 */
export function diffSourceLines(
  before: string,
  after: string,
): readonly { readonly kind: 'same' | 'add' | 'remove'; readonly text: string }[] {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');
  if (a.length + b.length > 2000) {
    return [
      ...a.map((text) => ({ kind: 'remove' as const, text })),
      ...b.map((text) => ({ kind: 'add' as const, text })),
    ];
  }
  const table: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      (table[i] as number[])[j] =
        a[i] === b[j]
          ? ((table[i + 1] as number[])[j + 1] as number) + 1
          : Math.max(
              (table[i + 1] as number[])[j] as number,
              (table[i] as number[])[j + 1] as number,
            );
    }
  }
  const out: { kind: 'same' | 'add' | 'remove'; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i] as string });
      i++;
      j++;
    } else if (
      ((table[i + 1] as number[])[j] as number) >= ((table[i] as number[])[j + 1] as number)
    ) {
      out.push({ kind: 'remove', text: a[i] as string });
      i++;
    } else {
      out.push({ kind: 'add', text: b[j] as string });
      j++;
    }
  }
  while (i < a.length) out.push({ kind: 'remove', text: a[i++] as string });
  while (j < b.length) out.push({ kind: 'add', text: b[j++] as string });
  return out;
}

// ———————————————————————————— 组件列表 ————————————————————————————

export type AtomicComponentStatus = 'unpublished' | 'listed' | 'unlisted';

export interface AtomicComponentItem {
  readonly kind: 'atomic';
  readonly type: string;
  readonly name: string;
  readonly category: string;
  readonly keywords: readonly string[];
  readonly status: AtomicComponentStatus;
  /** 有未发布的改动（草稿存在）。从未发布的组件也算。 */
  readonly hasDraft: boolean;
  readonly pkg: OnlineMaterialPackageShape | undefined;
  readonly draft: ComponentDraftShape | undefined;
  readonly references: readonly ComponentScreenReferenceShape[];
  readonly updatedAt: string;
  /** 作者当前要编辑的版本：有草稿取草稿，否则取已发布版本。读不出时为 undefined。 */
  readonly working: AtomicComponentSource | undefined;
  /** 已发布版本（未发布时为 undefined）。 */
  readonly published: AtomicComponentSource | undefined;
}

export interface FragmentComponentItem {
  readonly kind: 'fragment';
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly keywords: readonly string[];
  readonly definition: BaseScreenFragmentDefinition;
  /** 宿主预置组合只读；后端组合可编辑。 */
  readonly preset: boolean;
  readonly revision: number;
  readonly updatedAt: string;
}

export type ComponentItem = AtomicComponentItem | FragmentComponentItem;

export interface ComponentLibrarySnapshot {
  readonly atomic: readonly AtomicComponentItem[];
  readonly fragments: readonly FragmentComponentItem[];
  /** 读不出来的条目：不阻断列表，逐条告诉作者。 */
  readonly warnings: readonly string[];
}

export async function loadComponentLibrary(
  signal?: AbortSignal,
): Promise<ScreenParseResult<ComponentLibrarySnapshot>> {
  const [packages, drafts, fragments, references] = await Promise.all([
    api.listMaterialPackages(signal),
    api.listComponentDrafts(signal),
    api.listComponentFragments(signal),
    api.listComponentReferences(signal),
  ]);
  const failed = [packages, drafts, fragments].find((result) => !result.ok);
  if (failed !== undefined && !failed.ok) return libraryFailure(failed.error.message);
  if (!packages.ok || !drafts.ok || !fragments.ok) return libraryFailure('组件库读取失败。');
  const warnings: string[] = [];
  const refs: Readonly<Record<string, readonly ComponentScreenReferenceShape[]>> = references.ok
    ? references.data.references
    : {};
  if (!references.ok) warnings.push(`引用统计读取失败：${references.error.message}`);

  const packageByType = new Map(
    packages.data.packages
      .filter((pkg) => pkg.type.startsWith(ONLINE_COMPONENT_TYPE_PREFIX))
      .map((pkg) => [pkg.type, pkg] as const),
  );
  const draftByType = new Map(drafts.data.drafts.map((draft) => [draft.type, draft] as const));
  const types = new Set([...packageByType.keys(), ...draftByType.keys()]);
  const atomic: AtomicComponentItem[] = [];
  for (const type of types) {
    const pkg = packageByType.get(type);
    const draft = draftByType.get(type);
    const pkgFrameworkKind =
      pkg === undefined ? undefined : frameworkAuthoringSourceKindOf(pkg.code);
    const draftFrameworkKind =
      draft === undefined ? undefined : frameworkAuthoringSourceKindOf(draft.source);
    const unsupportedKind =
      (pkgFrameworkKind !== undefined && !supportedFrameworkKinds.has(pkgFrameworkKind)
        ? pkgFrameworkKind
        : undefined) ??
      (draftFrameworkKind !== undefined && !supportedFrameworkKinds.has(draftFrameworkKind)
        ? draftFrameworkKind
        : undefined);
    if (unsupportedKind !== undefined) {
      // 跨案例误用：不在本案例编辑，给出可读诊断，不走到任何加载/执行步骤。
      warnings.push(
        `「${draft?.name ?? pkg?.name ?? type}」是 ${unsupportedKind} 来源的框架物料，请在对应框架的案例中编辑。`,
      );
      continue;
    }
    if (
      pkg !== undefined &&
      !isSpecMaterialModule(pkg.code) &&
      frameworkAuthoringSourceKindOf(pkg.code) === undefined
    ) {
      // 旧模板生成的在线物料（初版）照常在物料库里工作，只是不能在组件库里编辑。
      // F 级框架源码包不是 `isSpecMaterialModule` 的规格模块，但同样要列出并可编辑。
      warnings.push(`「${pkg.name}」是旧版在线物料，组件库不提供编辑。`);
      continue;
    }
    const published = pkg === undefined ? undefined : readSource(pkg.code);
    const working = draft === undefined ? published : readSource(draft.source);
    if (working === undefined) {
      warnings.push(`「${draft?.name ?? pkg?.name ?? type}」的源码无法读取。`);
    }
    const spec = working?.spec;
    const keywords = spec !== undefined && Array.isArray(spec.keywords) ? spec.keywords : [];
    atomic.push({
      kind: 'atomic',
      type,
      name: draft?.name ?? spec?.name ?? pkg?.name ?? type,
      category: typeof spec?.category === 'string' ? spec.category : '在线组件',
      keywords,
      status:
        pkg === undefined
          ? 'unpublished'
          : pkg.manifest.libraryVisible === false
            ? 'unlisted'
            : 'listed',
      hasDraft: draft !== undefined,
      pkg,
      draft,
      references: refs[type] ?? [],
      updatedAt: latest(draft?.updatedAt, pkg?.updatedAt),
      working,
      published,
    });
  }
  atomic.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

  const fragmentItems: FragmentComponentItem[] = [presetFragmentItem(METRIC_CARD_FRAGMENT)];
  for (const row of fragments.data.fragments) {
    const parsed = parseBaseScreenFragmentDefinition(row.definition);
    if (!parsed.ok) {
      warnings.push(`组合「${row.name}」的定义无效：${parsed.diagnostics[0]?.message ?? ''}`);
      continue;
    }
    fragmentItems.push({
      kind: 'fragment',
      id: row.id,
      name: parsed.value.name,
      category: parsed.value.category,
      keywords: parsed.value.keywords,
      definition: parsed.value,
      preset: false,
      revision: row.revision,
      updatedAt: row.updatedAt,
    });
  }
  return { ok: true, value: { atomic, fragments: fragmentItems, warnings }, diagnostics: [] };
}

/** 编辑页物料库要用的组合：宿主预置 + 后端保存的（解析失败的跳过）。 */
export async function loadHostFragmentDefinitions(): Promise<
  readonly BaseScreenFragmentDefinition[]
> {
  const result = await api.listComponentFragments();
  const saved = result.ok
    ? result.data.fragments.flatMap((row) => {
        const parsed = parseBaseScreenFragmentDefinition(row.definition);
        return parsed.ok ? [parsed.value] : [];
      })
    : [];
  return [METRIC_CARD_FRAGMENT, ...saved];
}

function presetFragmentItem(definition: BaseScreenFragmentDefinition): FragmentComponentItem {
  return {
    kind: 'fragment',
    id: definition.id,
    name: definition.name,
    category: definition.category,
    keywords: definition.keywords,
    definition,
    preset: true,
    revision: 0,
    updatedAt: '',
  };
}

export function readSource(code: string): AtomicComponentSource | undefined {
  const framework = readFrameworkMaterialModule(code);
  if (framework !== undefined) {
    return framework.ok
      ? {
          spec: framework.value.spec,
          renderBody: '',
          framework: {
            kind: framework.value.authoringSourceKind,
            authoringSource: framework.value.authoringSource,
            authoringDigest: framework.value.authoringDigest,
            compiledComponent: framework.value.compiledComponent,
          },
        }
      : undefined;
  }
  const isolated = readIsolatedMaterialModule(code);
  if (isolated !== undefined) {
    return isolated.ok
      ? { spec: isolated.value.spec, renderBody: isolated.value.source }
      : undefined;
  }
  const read = readSpecMaterialModule(code);
  if (read === undefined || read.spec === null || typeof read.spec !== 'object') return undefined;
  return { spec: read.spec as BaseScreenMaterialSpec, renderBody: read.renderBody };
}

function latest(...values: readonly (string | undefined)[]): string {
  const sorted = values.filter((value): value is string => value !== undefined).sort();
  return sorted[sorted.length - 1] ?? '';
}

function libraryFailure(message: string): ScreenParseResult<never> {
  return {
    ok: false,
    diagnostics: [{ severity: 'error', code: 'HOST_RESOURCE_UNAVAILABLE', path: [], message }],
  };
}

// ———————————————————————————— 体检 ————————————————————————————

/** 体检结论定位到哪里：一个可调项、数据、读数格式、代码，或整体。 */
export type FindingTarget =
  | { readonly kind: 'field'; readonly index: number }
  | { readonly kind: 'data' }
  | { readonly kind: 'format' }
  | { readonly kind: 'code' }
  | { readonly kind: 'general' };

export function findingTarget(finding: BaseScreenAuthoringFinding): FindingTarget {
  // 渲染代码与 L2 模板共用底部面板：TPL 规则指向模板。
  if (finding.rule === 'RENDER' || /^TPL\d+$/.test(finding.rule)) return { kind: 'code' };
  // L3：代码检查、沙箱试运行与预览运行时的结论都指向组件代码面板。
  if (finding.rule === 'SOURCE' || finding.rule === 'L3SCAN' || finding.rule === 'SANDBOX')
    return { kind: 'code' };
  if (finding.path?.[0] === 'template') return { kind: 'code' };
  const [head, index] = finding.path ?? [];
  if (head === 'fields' && typeof index === 'number') return { kind: 'field', index };
  if (head === 'data') return { kind: 'data' };
  if (head === 'numberFormat') return { kind: 'format' };
  return { kind: 'general' };
}

/**
 * 一次完整体检：规格与渲染代码的静态检查（SDK），再真的加载一次模块——语法错误只有加载才知道。
 */
export async function auditAtomicComponent(
  source: AtomicComponentSource,
): Promise<readonly BaseScreenAuthoringFinding[]> {
  if (source.framework !== undefined) {
    // F 级：规格体检 + 来源摘要回读校验。编译正确性、双编译与 ABI 校验
    // 在发布链路里由宿主注册的编译器完成；这里把「来源与摘要不一致」变成可见的体检错误，
    // 防止草稿里出现「新源码 + 旧产物/旧摘要」的错位对还被当成可发布。
    const findings = [...auditBaseScreenMaterialSpec(source.spec)];
    if (source.framework.compiledComponent.trim() === '') {
      findings.unshift({
        rule: 'F1',
        severity: 'error',
        message: '框架源码物料缺少编译产物，请重新编译后再发布。',
      });
    }
    const actualDigest = await computeFrameworkAuthoringDigest(source.framework.authoringSource);
    if (actualDigest !== source.framework.authoringDigest) {
      findings.unshift({
        rule: 'F1',
        severity: 'error',
        message: '来源摘要与来源文本不一致：草稿里可能是新源码配旧产物，请重新编译后再发布。',
      });
    }
    return findings;
  }
  if (isIsolatedComponentSource(source)) {
    // L3：规格体检 + 代码词法检查（只报告）。代码不在宿主页面加载；沙箱试运行在发布时做，
    // 编辑时由预览本身（同一套隔离运行时）实时呈现。
    return [...auditBaseScreenMaterialSpec(source.spec), ...scanIsolatedSource(source.renderBody)];
  }
  const findings = [
    ...auditBaseScreenMaterialSpec(source.spec, { renderSource: source.renderBody }),
  ];
  if (hasBaseScreenAuthoringErrors(findings)) return findings;
  const parsed = parseBaseScreenMaterialSpec(source.spec);
  if (!parsed.ok) return findings;
  const imported = await importSpecMaterialModule(
    buildSpecMaterialModule(parsed.value, source.renderBody),
  );
  if (!imported.ok) {
    findings.unshift({
      rule: 'RENDER',
      severity: 'error',
      message: imported.diagnostics[0]?.message ?? '渲染代码无法加载。',
    });
  }
  return findings;
}

// ———————————————————————————— 草稿与发布 ————————————————————————————

export type LibraryResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly message: string;
      readonly code?: string;
      readonly findings?: readonly BaseScreenAuthoringFinding[];
      readonly references?: readonly ComponentScreenReferenceShape[];
    };

export function createAtomicComponentType(name: string): string {
  const slug = slugify(name);
  return `${ONLINE_COMPONENT_TYPE_PREFIX}${/^[a-z]/.test(slug) ? slug : `c-${slug}`}-${randomToken(4)}`;
}

/**
 * 让智能体起草一个原子组件：后端调模型，宿主前端解析 + 体检 + 最多 2 轮修复，
 * 通过后**只存成草稿**（新类型，不发布、不热刷新），作者在编辑器里看过、改过再发布。
 * 修不好如实返回体检结论，不存半成品。
 */
export async function draftAtomicComponentWithAgent(input: {
  readonly instruction: string;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: {
    readonly phase: 'drafting' | 'repairing';
    readonly round: number;
  }) => void;
}): Promise<
  | { readonly ok: true; readonly type: string; readonly outcome: MaterialDraftAgentOutcome }
  | { readonly ok: false; readonly message: string; readonly outcome?: MaterialDraftAgentOutcome }
> {
  const type = createAtomicComponentType('draft');
  const outcome = await draftTemplateMaterialWithAgent({
    instruction: input.instruction,
    type,
    category: '在线组件',
    ...(input.onProgress === undefined ? {} : { onProgress: input.onProgress }),
    request: async (body) => {
      const result = await api.draftMaterial(body.instruction, body.repair, input.signal);
      return result.ok
        ? { ok: true, output: result.data.output }
        : { ok: false, message: result.error.message };
    },
  });
  if (!outcome.ok) return { ok: false, message: outcome.message, outcome };
  const saved = await saveAtomicDraft({
    type,
    source: { spec: outcome.spec, renderBody: '' },
    revision: 0,
  });
  if (!saved.ok)
    return { ok: false, message: `起草成功，但保存草稿失败：${saved.message}`, outcome };
  return { ok: true, type, outcome };
}

/**
 * 让智能体起草一个「代码组件（隔离）」：与 L2 的起草入口并列。通过后只存成草稿
 * （新类型，不发布、不热刷新），作者在编辑器里看过、改过再发布——沙箱试运行门禁与审核视图照旧。
 */
export async function draftIsolatedAtomicComponentWithAgent(input: {
  readonly instruction: string;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: {
    readonly phase: 'drafting' | 'repairing' | 'trial';
    readonly round: number;
  }) => void;
}): Promise<
  | {
      readonly ok: true;
      readonly type: string;
      readonly outcome: IsolatedMaterialDraftAgentOutcome;
    }
  | {
      readonly ok: false;
      readonly message: string;
      readonly outcome?: IsolatedMaterialDraftAgentOutcome;
    }
> {
  const type = createAtomicComponentType('draft');
  const outcome = await draftIsolatedMaterialWithAgent({
    instruction: input.instruction,
    type,
    category: '在线组件',
    ...(input.onProgress === undefined ? {} : { onProgress: input.onProgress }),
    request: async (body) => {
      const result = await api.draftMaterialIsolated(body.instruction, body.repair, input.signal);
      return result.ok
        ? { ok: true, output: result.data.output }
        : { ok: false, message: result.error.message };
    },
  });
  if (!outcome.ok) return { ok: false, message: outcome.message, outcome };
  const saved = await saveAtomicDraft({
    type,
    source: { spec: outcome.spec, renderBody: outcome.source },
    revision: 0,
  });
  if (!saved.ok)
    return { ok: false, message: `起草成功，但保存草稿失败：${saved.message}`, outcome };
  return { ok: true, type, outcome };
}

/** 保存草稿：不影响已发布版本与正在使用的大屏。 */
export async function saveAtomicDraft(input: {
  readonly type: string;
  readonly source: AtomicComponentSource;
  readonly revision: number;
}): Promise<LibraryResult<ComponentDraftShape>> {
  const name =
    typeof input.source.spec.name === 'string' && input.source.spec.name.trim() !== ''
      ? input.source.spec.name.trim()
      : '未命名组件';
  const result = await api.saveComponentDraft(input.type, {
    name: name.slice(0, 80),
    source: buildAtomicComponentModule(input.source),
    revision: input.revision,
  });
  return result.ok
    ? { ok: true, value: result.data.draft }
    : { ok: false, message: result.error.message, code: result.error.code };
}

export async function discardAtomicDraft(type: string): Promise<LibraryResult<null>> {
  const result = await api.deleteComponentDraft(type);
  return result.ok ? { ok: true, value: null } : { ok: false, message: result.error.message };
}

/**
 * 发布：体检 → 编译 Manifest（新 tagName）→ 写在线物料包 → 热刷新 catalog → 清草稿。
 * 体检有错误时不写任何东西。
 */
/**
 * F 级发布编译器：发布前重新编译并做双编译复核 + ABI 校验。
 * 由各案例宿主在 `main.ts` 注册（Vue/React 各自注入自己的适配器），共享层不依赖任何框架。
 * 发布路径强制不读编译缓存：缓存命中不能证明确定性。
 */
export interface FrameworkPublishCompiler {
  compile(
    authoringSource: string,
    id: string,
  ): Promise<
    ScreenParseResult<{ readonly compiledComponent: string; readonly authoringDigest: string }>
  >;
  validateAbi(compiledComponent: string): Promise<ScreenParseResult<null>>;
}

const frameworkPublishCompilers = new Map<string, FrameworkPublishCompiler>();

export function registerFrameworkPublishCompiler(
  kind: string,
  compiler: FrameworkPublishCompiler,
): void {
  frameworkPublishCompilers.set(kind, compiler);
}

export async function publishAtomicComponent(input: {
  readonly type: string;
  readonly source: AtomicComponentSource;
  readonly pkg: OnlineMaterialPackageShape | undefined;
  /**
   * L3：作者在审核视图里看过的那次试运行结果。省略时这里再跑一次；
   * 有 error 一律不发布。
   */
  readonly trial?: IsolatedTrialResult;
}): Promise<LibraryResult<OnlineMaterialPackageShape>> {
  const findings = await auditAtomicComponent(input.source);
  if (hasBaseScreenAuthoringErrors(findings)) {
    return { ok: false, message: '体检有错误，修正后再发布。', findings };
  }
  if (isIsolatedComponentSource(input.source)) {
    const trial =
      input.trial ?? (await trialRunIsolatedMaterial(input.source.spec, input.source.renderBody));
    if (hasBaseScreenAuthoringErrors(trial.findings)) {
      return {
        ok: false,
        message: '沙箱试运行没有通过，修正后再发布。',
        findings: [...findings, ...trial.findings],
      };
    }
  }
  // F 级发布链路：规格体检 → 源码编译（双编译）→ ABI 一致性 → 写包。
  // 任一步失败立即终止，不产生「部分发布」；不用预览阶段的缓存产物，避免新源码配旧产物。
  let publishSource = input.source;
  if (publishSource.framework !== undefined) {
    const compiler = frameworkPublishCompilers.get(publishSource.framework.kind);
    if (compiler === undefined) {
      return {
        ok: false,
        message: `当前案例不支持发布 ${publishSource.framework.kind} 来源的框架组件。`,
        findings,
      };
    }
    const compiled = await compiler.compile(publishSource.framework.authoringSource, input.type);
    if (!compiled.ok) {
      const message = compiled.diagnostics[0]?.message ?? '框架组件编译失败。';
      return {
        ok: false,
        message: `编译失败，已终止发布：${message}`,
        findings: [...findings, { rule: 'F1', severity: 'error', message }],
      };
    }
    const abi = await compiler.validateAbi(compiled.value.compiledComponent);
    if (!abi.ok) {
      const message = abi.diagnostics[0]?.message ?? '编译产物与规格的 ABI 不一致。';
      return {
        ok: false,
        message: `ABI 校验失败，已终止发布：${message}`,
        findings: [...findings, { rule: 'F1', severity: 'error', message }],
      };
    }
    publishSource = {
      ...publishSource,
      framework: {
        ...publishSource.framework,
        compiledComponent: compiled.value.compiledComponent,
        authoringDigest: compiled.value.authoringDigest,
      },
    };
  }
  const parsed = parseBaseScreenMaterialSpec(publishSource.spec);
  if (!parsed.ok) return { ok: false, message: '组件定义不完整。', findings };
  const visible = input.pkg?.manifest.libraryVisible !== false;
  const manifest = compileBaseScreenMaterialSpec(parsed.value, {
    tagName: `${TAG_PREFIX}-${slugify(input.type.slice(ONLINE_COMPONENT_TYPE_PREFIX.length))}-${randomToken(8)}`,
    ...(visible ? {} : { libraryVisible: false }),
  });
  if (!manifest.ok) {
    return { ok: false, message: manifest.diagnostics[0]?.message ?? '清单编译失败。' };
  }
  const body = {
    type: input.type,
    name: parsed.value.name.slice(0, 80),
    manifest: manifest.value as unknown as Record<string, unknown>,
    code: buildAtomicComponentModule({ ...publishSource, spec: parsed.value }),
  };
  const saved =
    input.pkg === undefined
      ? await api.createMaterialPackage(body)
      : await api.updateMaterialPackage(input.pkg.id, { ...body, revision: input.pkg.revision });
  if (!saved.ok) return { ok: false, message: saved.error.message, code: saved.error.code };
  const runtime = await loadHostRuntime();
  const applied = await runtime.applyOnlineMaterialPackage(saved.data.package, 'code');
  if (!applied.ok) {
    // 写库已经成功：这里不能只报错返回，否则后端是新包、catalog 还是旧包，刷新前后不一致。
    // 回滚到发布前的包（新建则删除包），并把旧包重新装进 catalog。回滚失败必须如实告知。
    const reason = applied.diagnostics[0]?.message ?? '未知错误';
    const rolledBack = await rollbackFailedPublish(input, saved.data.package, runtime);
    return {
      ok: false,
      message: rolledBack
        ? `装载进物料库失败，已回滚到发布前版本：${reason}`
        : `装载进物料库失败，且回滚未成功，请立即检查物料包：${reason}`,
    };
  }
  // 发布即「草稿 = 已发布」：删掉草稿，组件库据此显示「已发布、无改动」。失败只影响徽标。
  await api.deleteComponentDraft(input.type);
  return { ok: true, value: saved.data.package };
}

/**
 * 发布写库成功但热刷新 catalog 失败时的回滚（「任一步失败即终止，不产生部分发布」）。
 * 新建包直接删掉并从 catalog 摘除；更新包用发布前的代码/清单写回（revision 取刚写进去的那个，
 * 让并发检查继续有效），再重新装载。catalog 若从未提交新包，摘除是空操作。
 */
async function rollbackFailedPublish(
  input: { readonly type: string; readonly pkg: OnlineMaterialPackageShape | undefined },
  saved: OnlineMaterialPackageShape,
  runtime: Awaited<ReturnType<typeof loadHostRuntime>>,
): Promise<boolean> {
  if (input.pkg === undefined) {
    const removed = await api.deleteMaterialPackage(saved.id);
    await runtime.removeOnlineMaterialPackage(input.type);
    return removed.ok;
  }
  const previous = input.pkg;
  const restored = await api.updateMaterialPackage(previous.id, {
    type: previous.type,
    name: previous.name,
    manifest: previous.manifest as Record<string, unknown>,
    code: previous.code,
    revision: saved.revision,
  });
  if (!restored.ok) return false;
  const reapplied = await runtime.applyOnlineMaterialPackage(restored.data.package, 'code');
  return reapplied.ok;
}

export async function setAtomicVisibility(
  pkg: OnlineMaterialPackageShape,
  visible: boolean,
): Promise<LibraryResult<OnlineMaterialPackageShape>> {
  const result = await api.setMaterialPackageVisibility(pkg.id, visible);
  if (!result.ok) return { ok: false, message: result.error.message };
  const runtime = await loadHostRuntime();
  const applied = await runtime.applyOnlineMaterialPackage(result.data.package, 'manifest');
  if (!applied.ok) {
    return { ok: false, message: applied.diagnostics[0]?.message ?? '物料库刷新失败。' };
  }
  return { ok: true, value: result.data.package };
}

/** 删除：被大屏引用的已发布组件由后端阻断（返回引用列表），建议改为下架。 */
export async function deleteAtomicComponent(
  item: AtomicComponentItem,
): Promise<LibraryResult<null>> {
  if (item.pkg !== undefined) {
    const removed = await api.deleteMaterialPackage(item.pkg.id);
    if (!removed.ok) {
      const refScreens = removed.error.payload?.refScreens;
      return {
        ok: false,
        message: removed.error.message,
        code: removed.error.code,
        references: Array.isArray(refScreens)
          ? (refScreens as ComponentScreenReferenceShape[])
          : item.references,
      };
    }
    const runtime = await loadHostRuntime();
    await runtime.removeOnlineMaterialPackage(item.type);
  }
  return discardAtomicDraft(item.type);
}

// ———————————————————————————— 组合 ————————————————————————————

export function createFragmentId(): string {
  return `${FRAGMENT_ID_PREFIX}-${Date.now().toString(36)}-${randomToken(4)}`;
}

export async function saveFragmentDefinition(input: {
  readonly definition: BaseScreenFragmentDefinition;
  readonly revision: number | undefined;
}): Promise<LibraryResult<{ readonly revision: number }>> {
  const parsed = parseBaseScreenFragmentDefinition(input.definition);
  if (!parsed.ok) {
    return { ok: false, message: parsed.diagnostics[0]?.message ?? '组合定义无效。' };
  }
  const definition = parsed.value as unknown as Record<string, unknown>;
  const result =
    input.revision === undefined
      ? await api.createComponentFragment(definition)
      : await api.updateComponentFragment(parsed.value.id, definition, input.revision);
  return result.ok
    ? { ok: true, value: { revision: result.data.fragment.revision } }
    : { ok: false, message: result.error.message, code: result.error.code };
}

export async function deleteFragment(id: string): Promise<LibraryResult<null>> {
  const result = await api.deleteComponentFragment(id);
  return result.ok ? { ok: true, value: null } : { ok: false, message: result.error.message };
}

// ———————————————————————————— 编辑页往返 ————————————————————————————

const RETURN_KEY = 'base-screen.host.component-return';

/** 与 `asset-return.ts` 同形：只记住 `#/screens/<id>/edit`，组件库据此显示「返回大屏」。 */
export function rememberComponentReturn(href: string): void {
  try {
    sessionStorage.setItem(RETURN_KEY, href);
  } catch {
    // 存储不可用时只是少了返回入口。
  }
}

export function readComponentReturn(): { readonly href: string } | null {
  try {
    const href = sessionStorage.getItem(RETURN_KEY);
    return href !== null && /^#\/screens\/[^/]+\/edit$/.test(href) ? { href } : null;
  } catch {
    return null;
  }
}

export function clearComponentReturn(): void {
  try {
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
    // 同上。
  }
}

// ———————————————————————————— 小工具 ————————————————————————————

export function slugify(value: string): string {
  const slug = value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return slug.length > 0 ? slug : 'component';
}

export function randomToken(length: number): string {
  const source =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replaceAll('-', '')
      : Math.random().toString(36).slice(2);
  return source.slice(0, length);
}

// ———————————————————————————— 规格编辑小工具（纯函数，三端界面共用） ————————————————————————————

/**
 * 可调项按检查器分组排序：内置 6 项固定顺序在前，自定义分组按规格里的
 * 声明顺序排在后面；同一分组内保持作者顺序。
 */
// ———————————————————————————— 变量映射三机制 ————————————————————————————

export interface FieldCompletionGroup {
  readonly prefix: string;
  readonly fields: readonly {
    readonly key: string;
    readonly label: string;
    readonly defaultValue: string;
  }[];
}

export interface FieldInsertion {
  readonly position: number;
  readonly text: string;
}

function targetOf(
  spec: Pick<BaseScreenMaterialSpec, 'customSections'>,
  section: string,
): 'props' | 'style' {
  return resolveBaseScreenMaterialSectionTarget(spec, section);
}

function accessOf(
  mode: 'render' | 'isolated' | 'framework',
  framework: 'vue' | 'react' | undefined,
  target: 'props' | 'style',
  key: string,
): string {
  if (mode === 'isolated') return `env.${target}.${key}`;
  if (mode === 'framework') {
    const name = target === 'props' ? 'bsProps' : 'bsStyle';
    // React 标准签名是 props 入参，起步源码同时提供解构；两种写法都提示。
    return framework === 'react' ? `props.${name}.${key}` : `${name}.${key}`;
  }
  return `${target}.${key}`;
}

/**
 * 当前编辑形态的前缀 + 当前规格字段。
 * 补全项带 key / 中文标签 / 默认值，写代码的动作本身完成教学。
 */
export function fieldCompletionGroups(
  mode: 'render' | 'isolated' | 'framework',
  spec: Pick<BaseScreenMaterialSpec, 'fields' | 'customSections'>,
  framework?: 'vue' | 'react',
): readonly FieldCompletionGroup[] {
  const groups: FieldCompletionGroup[] = [];
  for (const target of ['props', 'style'] as const) {
    const fields = spec.fields
      .filter((field) => targetOf(spec, field.section) === target)
      .map((field) => ({
        key: field.key,
        label: field.label,
        defaultValue: String(field.default),
      }));
    if (fields.length === 0) continue;
    if (mode === 'isolated') {
      groups.push({ prefix: `env.${target}.`, fields });
    } else if (mode === 'framework') {
      const name = target === 'props' ? 'bsProps' : 'bsStyle';
      groups.push({ prefix: `${name}.`, fields });
      if (framework === 'react') groups.push({ prefix: `props.${name}.`, fields });
    } else {
      groups.push({ prefix: `${target}.`, fields });
    }
  }
  return groups;
}

/** 改名字段后，源码里需要温和提示的旧引用。 */
export function renameHighlightTexts(
  mode: 'render' | 'isolated' | 'framework',
  spec: Pick<BaseScreenMaterialSpec, 'customSections'>,
  field: Pick<BaseScreenMaterialSpecField, 'key' | 'section'>,
  framework?: 'vue' | 'react',
): readonly string[] {
  const target = targetOf(spec, field.section);
  const texts = [accessOf(mode, framework, target, field.key)];
  if (mode === 'framework') {
    // React 两种写法都提示；Vue 只提示模板里的 bsProps/bsStyle。
    const short = `${target === 'props' ? 'bsProps' : 'bsStyle'}.${field.key}`;
    const long = `props.${short}`;
    if (!texts.includes(short)) texts.push(short);
    if (framework === 'react' && !texts.includes(long)) texts.push(long);
  }
  return texts;
}

/**
 * React 起步源码有两种形参写法：解构 `{ bsProps, bsStyle }` 或直接接住整个 `props`。
 * 只看「函数签名里有没有出现过 bsProps」会误判：签名解构了 bsProps 时，给 style 字段插码
 * 会写出未定义的 `bsStyle.key`。这里按目标名字逐个判断，解构里没有该名字时退回函数声明
 * 里一定可用的 `arguments[0]`（编译产物固定是 `export default function`，不是箭头函数）。
 */
function reactFieldAccess(parameter: string, name: 'bsProps' | 'bsStyle', key: string): string {
  if (parameter.startsWith('{')) {
    const bound = new RegExp(`(^|[{,])\\s*${name}\\s*([,}]|$)`).test(parameter);
    return bound ? `${name}.${key}` : `arguments[0]?.${name}?.${key}`;
  }
  if (/^[A-Za-z_$][\w$]*$/.test(parameter)) return `${parameter}.${name}.${key}`;
  return `arguments[0]?.${name}?.${key}`;
}

/**
 * 新增字段时在代码里长出对应的访问点。
 * - L1：在光标处插入一条读取字段的最小语句；
 * - L3：在光标处插入 env.props/key 的读取；
 * - F-Vue：插入模板插值（光标在 template 内就插在光标，否则插在 </template> 前）；
 * - F-React：在组件函数体开头插入 `const key = bsProps.key;`（未解构时用 props.bsProps）。
 */
export function fieldInsertion(
  mode: 'render' | 'isolated' | 'framework',
  framework: 'vue' | 'react' | undefined,
  source: string,
  cursor: number,
  field: Pick<BaseScreenMaterialSpecField, 'key' | 'section'>,
  spec: Pick<BaseScreenMaterialSpec, 'customSections'>,
): FieldInsertion | undefined {
  const target = targetOf(spec, field.section);
  const access = accessOf(mode, framework, target, field.key);
  if (mode === 'render' || mode === 'isolated') {
    return {
      position: Math.max(0, Math.min(cursor, source.length)),
      text: `\nvoid ${access}; // 新字段`,
    };
  }
  if (framework === 'vue') {
    const start = source.indexOf('<template>');
    const end = source.lastIndexOf('</template>');
    if (start < 0 || end < start) return undefined;
    const inside = cursor > start && cursor < end;
    const interpolation = `{{ ${target === 'props' ? 'bsProps' : 'bsStyle'}.${field.key} }}`;
    return { position: inside ? cursor : end, text: interpolation };
  }
  if (framework === 'react') {
    const matched = /export\s+default\s+function\s*\w*\s*\(([^)]*)\)\s*\{/.exec(source);
    if (matched === null) return undefined;
    const name = target === 'props' ? 'bsProps' : 'bsStyle';
    const parameter = matched[1] ?? '';
    return {
      position: matched.index + matched[0].length,
      text: `\n  const ${field.key} = ${reactFieldAccess(parameter.trim(), name, field.key)}; // 新字段`,
    };
  }
  return undefined;
}

// ———————————————————————————— 引用同步 ————————————————————————————

/**
 * 改名 / 换分组 / 改事件名之后，源码里的旧引用怎么办。
 *
 * 机制一（补全）、机制二（改名高亮）、机制三（新建插码）只解决「写得出、看得见」；
 * 这一组函数解决「改了名字之后代码还能跑」：算出旧访问点 → 新访问点的改写清单，
 * 并在**作者确认后**才改写源码。解构写法（`const { key } = props`）与动态访问（`props[name]`）
 * 无法从文本判定，因此永远不改写、只提示——不能猜作者的意思。
 */

/** 一次引用改写：源码里的旧访问点 → 新访问点。 */
export interface ReferenceRewrite {
  readonly from: string;
  readonly to: string;
}

/** 编辑形态；L2 模板的绑定表达式与 L1 同形（`props.名字` / `style.名字`）。 */
export type ReferenceMode = 'render' | 'isolated' | 'framework' | 'template';

/**
 * 字段改名或换分组后的改写清单：按当前形态的前缀（`props.` / `style.` / `env.` / `bsProps.` …）。
 * 清单为空表示这次改动不影响任何访问点（名字与落点都没变）。
 */
export function fieldReferenceRewrites(
  mode: ReferenceMode,
  spec: Pick<BaseScreenMaterialSpec, 'customSections'>,
  previous: Pick<BaseScreenMaterialSpecField, 'key' | 'section'>,
  next: Pick<BaseScreenMaterialSpecField, 'key' | 'section'>,
  framework?: 'vue' | 'react',
): readonly ReferenceRewrite[] {
  if (previous.key === next.key && previous.section === next.section) return [];
  const accessMode = mode === 'template' ? 'render' : mode;
  const from = renameHighlightTexts(accessMode, spec, previous, framework);
  const to = renameHighlightTexts(accessMode, spec, next, framework);
  // 两个清单按同一形态生成、位置一一对应；长度不一致时只取公共前缀（保守，不猜）。
  const rewrites: ReferenceRewrite[] = [];
  for (let index = 0; index < Math.min(from.length, to.length); index += 1) {
    const before = from[index] as string;
    const after = to[index] as string;
    if (before !== after) rewrites.push({ from: before, to: after });
  }
  return rewrites;
}

/** 事件改名后的触发调用改写：`emit('old'` / `env.emit('old'` / `bsEmit('old'`，单双引号各一条。 */
export function eventCallRewrites(
  mode: 'render' | 'isolated' | 'framework',
  from: string,
  to: string,
): readonly ReferenceRewrite[] {
  const call = mode === 'framework' ? 'bsEmit' : mode === 'isolated' ? 'env.emit' : 'emit';
  return [
    { from: `${call}('${from}'`, to: `${call}('${to}'` },
    { from: `${call}("${from}"`, to: `${call}("${to}"` },
  ];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 改写用的单趟匹配：长的写法优先（`props.bsProps.x` 先于 `bsProps.x`），
 * 前一个字符不能是标识符字符或 `.`（`x.props.a` 不是 `props.a`），后一个字符不能是标识符字符。
 * 单趟替换避免「改写结果又被下一条规则命中」。
 */
function referencePattern(rewrites: readonly ReferenceRewrite[]): RegExp | undefined {
  const alternatives = [...new Set(rewrites.map((item) => item.from))]
    .sort((left, right) => right.length - left.length)
    .map(escapeRegExp);
  if (alternatives.length === 0) return undefined;
  return new RegExp(`(^|[^\\w$.])(${alternatives.join('|')})(?![\\w$])`, 'g');
}

/** 源码里命中改写清单的位置数（不改写）：用于先问作者「有 N 处引用」。 */
export function countReferenceMatches(
  source: string,
  rewrites: readonly ReferenceRewrite[],
): number {
  const pattern = referencePattern(rewrites);
  if (pattern === undefined || source === '') return 0;
  return [...source.matchAll(pattern)].length;
}

/** 按改写清单改写源码，返回新文本与实际改写处数。 */
export function applyReferenceRewrites(
  source: string,
  rewrites: readonly ReferenceRewrite[],
): { readonly text: string; readonly count: number } {
  const pattern = referencePattern(rewrites);
  if (pattern === undefined || source === '') return { text: source, count: 0 };
  const target = new Map(rewrites.map((item) => [item.from, item.to]));
  let count = 0;
  const text = source.replace(pattern, (match, lead: string, hit: string) => {
    const to = target.get(hit);
    if (to === undefined) return match;
    count += 1;
    return `${lead}${to}`;
  });
  return { text, count };
}

/**
 * 代码里读取某个数据角色的位置数（`.<id>` 形态，如 `row.name` / `rows[0].name`）。
 * 只用于提示：`.` 前面的对象不一定是行数据，无法安全改写，因此不改写、只高亮 + 告知。
 */
export function countRoleReferences(source: string, roleId: string): number {
  if (source === '' || roleId === '') return 0;
  return [...source.matchAll(new RegExp(`\\.${escapeRegExp(roleId)}(?![\\w$])`, 'g'))].length;
}

/** 数据角色 id 改名后同步示例行的键：示例行是数据、不是源码，改写是确定性的。 */
export function rewriteSampleRoleId(
  sample: readonly ScreenJsonObject[],
  from: string,
  to: string,
): { readonly sample: readonly ScreenJsonObject[]; readonly count: number } {
  let count = 0;
  const next = sample.map((row) => {
    if (typeof row !== 'object' || row === null || Array.isArray(row) || !(from in row)) {
      return row;
    }
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      if (key !== from) {
        out[key] = value;
        continue;
      }
      count += 1;
      out[to] = value;
    }
    return out as ScreenJsonObject;
  });
  return { sample: next, count };
}

/**
 * L2 模板里 `on` 绑定的事件名同步：模板是 JSON，按结构改比按文本改安全。
 * 模板不是合法 JSON 时原样返回（体检会如实报「template 不是对象」）。
 */
export function rewriteTemplateEventName(
  templateText: string,
  from: string,
  to: string,
): { readonly text: string; readonly count: number } {
  const parsed = readTemplateText(templateText);
  if (parsed.error !== undefined) return { text: templateText, count: 0 };
  let count = 0;
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (typeof node !== 'object' || node === null) return node;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === 'on' && value === from) {
        count += 1;
        out[key] = to;
        continue;
      }
      out[key] = walk(value);
    }
    return out;
  };
  const next = walk(parsed.value);
  return count === 0
    ? { text: templateText, count: 0 }
    : { text: JSON.stringify(next, null, 2), count };
}

export function sortSpecFieldsBySection(
  fields: readonly BaseScreenMaterialSpecField[],
  customSections: readonly BaseScreenMaterialCustomSection[] = [],
): BaseScreenMaterialSpecField[] {
  const order = new Map(
    [...BASE_SCREEN_MATERIAL_SPEC_SECTIONS, ...customSections].map((section, index) => [
      section.id,
      index,
    ]),
  );
  return fields
    .map((field, index) => ({ field, index }))
    .sort(
      (left, right) =>
        (order.get(left.field.section) ?? Number.MAX_SAFE_INTEGER) -
          (order.get(right.field.section) ?? Number.MAX_SAFE_INTEGER) || left.index - right.index,
    )
    .map((item) => item.field);
}

/** 新建一个自定义分组：id 复用字段 key 同款唯一生成逻辑，不与现有分组冲突。 */
export function createCustomSection(
  label: string,
  target: 'props' | 'style',
  existingIds: ReadonlySet<string>,
  advanced = false,
): BaseScreenMaterialCustomSection {
  return advanced
    ? { id: createUniqueFieldKey('section', existingIds), label, target, advanced: true }
    : { id: createUniqueFieldKey('section', existingIds), label, target };
}

/**
 * 删除一个自定义分组后，把挂在它下面的字段批量移回内置默认分组：
 * props 落点默认移到「结构」，style 落点默认移到「文字」，不留下指向不存在分组的悬空引用。
 */
export function reassignFieldsAfterCustomSectionRemoval(
  fields: readonly BaseScreenMaterialSpecField[],
  removedSectionId: string,
  target: 'props' | 'style',
): BaseScreenMaterialSpecField[] {
  const fallback = target === 'props' ? 'structure' : 'text';
  return fields.map((field) =>
    field.section === removedSectionId ? { ...field, section: fallback } : field,
  );
}

// ———————————————————————————————————— 事件编辑 ————————————————————————————————————

export const EVENT_PAYLOAD_KIND_OPTIONS: readonly {
  readonly id: 'number' | 'string' | 'boolean';
  readonly label: string;
}[] = [
  { id: 'number', label: '数字' },
  { id: 'string', label: '文字' },
  { id: 'boolean', label: '开关' },
];

export const MAX_EVENT_PAYLOAD_KEYS = 6;

export interface EventPayloadFieldView {
  readonly key: string;
  readonly type: 'number' | 'string' | 'boolean';
}

/**
 * 事件负载的编辑视图：规格里 `payload[key].value` 是模板表达式字符串，只有
 * L2 模板节点绑定事件触发时才会被 `material-template.ts` 读取；本编辑面板面向 L1/F/L3（作者手写
 * 代码调用 emit 时提供真实求值），不涉及模板绑定，所以这里只暴露 key/type，不暴露/编辑 `value`。
 */
export function eventPayloadFields(
  event: BaseScreenMaterialSpecEvent,
): readonly EventPayloadFieldView[] {
  return Object.entries(event.payload ?? {}).map(([key, item]) => ({ key, type: item.type }));
}

/** 新建一条事件声明，`name` 走字段 key 同款生成逻辑，避免与现有事件重名。 */
export function createSpecEvent(
  label: string,
  existingNames: ReadonlySet<string>,
): BaseScreenMaterialSpecEvent {
  return { name: createUniqueFieldKey('event', existingNames), label };
}

/**
 * 往一条事件的 payload 里加一个字段。`value` 写空字符串占位（既有发现：这个字段只在
 * L2 模板绑定时被读取，对本面板面向的 L1/F/L3 没有语义意义，但格式校验要求它是字符串）。
 */
export function addEventPayloadField(
  event: BaseScreenMaterialSpecEvent,
  key: string,
  type: 'number' | 'string' | 'boolean',
): BaseScreenMaterialSpecEvent {
  return { ...event, payload: { ...event.payload, [key]: { type, value: '' } } };
}

/** 改已有负载项的类型时必须保留 `value`：L2 模板绑定把它当表达式，清空即静默丢配置。 */
export function setEventPayloadType(
  event: BaseScreenMaterialSpecEvent,
  key: string,
  type: 'number' | 'string' | 'boolean',
): BaseScreenMaterialSpecEvent {
  const current = event.payload?.[key];
  if (current === undefined || current.type === type) return event;
  return { ...event, payload: { ...event.payload, [key]: { ...current, type } } };
}

/** 新增负载键时取第一个未占用的 `valueN`，不能按数量猜（删除中间键后会碰撞覆盖）。 */
export function createEventPayloadKey(existing: ReadonlySet<string>): string {
  for (let index = 1; ; index += 1) {
    const key = `value${index}`;
    if (!existing.has(key)) return key;
  }
}

export function removeEventPayloadField(
  event: BaseScreenMaterialSpecEvent,
  key: string,
): BaseScreenMaterialSpecEvent {
  const { [key]: _drop, ...rest } = event.payload ?? {};
  return Object.keys(rest).length === 0
    ? { name: event.name, label: event.label }
    : { ...event, payload: rest };
}

/**
 * 事件名与负载键的合法形态：小写字母开头、仅字母数字、最多 32 个字符。上限与 plugin-sdk 的
 * `material-template.ts` 事件校验一致——UI 不能允许作者写出体检/模板编译会拒绝的名字。
 */
export const EVENT_KEY_PATTERN = /^[a-z][A-Za-z0-9]{0,31}$/;

/** 重命名事件（`{ name, label, payload? }`）：改名不改变声明顺序，也不动 label/payload。 */
export function renameSpecEvent(
  events: readonly BaseScreenMaterialSpecEvent[],
  from: string,
  to: string,
): readonly BaseScreenMaterialSpecEvent[] {
  if (from === to) return events;
  return events.map((event) => (event.name === from ? { ...event, name: to } : event));
}

/** 重命名负载字段：保持原有顺序；调用方负责校验新键合法且不与已有键冲突。 */
export function renameEventPayloadField(
  event: BaseScreenMaterialSpecEvent,
  from: string,
  to: string,
): BaseScreenMaterialSpecEvent {
  const payload = event.payload;
  if (payload === undefined || from === to || !(from in payload) || to in payload) return event;
  // 用 entries 保序：从原位置改名，不能把该项挪到对象末尾（后面新增同名键会覆盖旧值）。
  const renamed: Record<
    string,
    { readonly type: 'number' | 'string' | 'boolean'; readonly value: string }
  > = Object.fromEntries(
    Object.entries(payload).map(([key, field]) => [key === from ? to : key, field]),
  );
  return { ...event, payload: renamed };
}

/**
 * 按当前编辑形态生成「复制触发代码」的片段：F 级用 `bsEmit`，L3 用
 * `env.emit`，其余（L1）用 `emit`——三者 detail 形状一致，各自文档见运行时小节。
 */
export function eventTriggerSnippet(
  event: BaseScreenMaterialSpecEvent,
  codeMode: 'render' | 'isolated' | 'framework',
): string {
  const payload = eventPayloadFields(event);
  const sample =
    payload.length === 0
      ? ''
      : `, { ${payload.map((field) => `${field.key}: ${sampleValueLiteral(field.type)}`).join(', ')} }`;
  const fn = codeMode === 'framework' ? 'bsEmit' : codeMode === 'isolated' ? 'env.emit' : 'emit';
  return `${fn}('${event.name}'${sample});`;
}

function sampleValueLiteral(type: 'number' | 'string' | 'boolean'): string {
  switch (type) {
    case 'number':
      return '0';
    case 'boolean':
      return 'false';
    case 'string':
      return "''";
  }
}

/** 设置或去掉读数格式的前缀 / 单位（`undefined` 去掉，`true` 只提供字段，字符串同时是默认值）。 */
export function setNumberFormatAffix(
  format: BaseScreenMaterialSpecNumberFormat,
  key: 'prefix' | 'unit',
  value: boolean | string | undefined,
): BaseScreenMaterialSpecNumberFormat {
  const { prefix, unit, ...rest } = format;
  const nextPrefix = key === 'prefix' ? value : prefix;
  const nextUnit = key === 'unit' ? value : unit;
  return {
    ...rest,
    ...(nextPrefix === undefined ? {} : { prefix: nextPrefix }),
    ...(nextUnit === undefined ? {} : { unit: nextUnit }),
  };
}

/** 设置或去掉数字可调项的最小值 / 最大值 / 步长。 */
export function setSpecFieldBound(
  field: BaseScreenMaterialSpecField,
  key: 'min' | 'max' | 'step',
  value: number | undefined,
): BaseScreenMaterialSpecField {
  const { min, max, step, ...rest } = field;
  const next = {
    min: key === 'min' ? value : min,
    max: key === 'max' ? value : max,
    step: key === 'step' ? value : step,
  };
  return {
    ...rest,
    ...(next.min === undefined ? {} : { min: next.min }),
    ...(next.max === undefined ? {} : { max: next.max }),
    ...(next.step === undefined ? {} : { step: next.step }),
  };
}

export function withoutVisibleWhen(
  field: BaseScreenMaterialSpecField,
): BaseScreenMaterialSpecField {
  const { visibleWhen: _drop, ...rest } = field;
  return rest as BaseScreenMaterialSpecField;
}

// ———————————————————————————— 显示条件 ————————————————————————————

export type ComponentConditionOperator = 'eq' | 'neq' | 'in' | 'not-in' | 'exists' | 'not-exists';

/** 显示条件的操作符（作者用语）：与规格 `visibleWhen` 的写法一一对应。 */
export const COMPONENT_CONDITION_OPERATORS: readonly {
  readonly id: ComponentConditionOperator;
  readonly label: string;
  /** 需要取值（存在性操作符不需要）。 */
  readonly valued: boolean;
  /** 多选取值（in / not-in）。 */
  readonly multiple: boolean;
}[] = [
  { id: 'eq', label: '等于', valued: true, multiple: false },
  { id: 'neq', label: '不等于', valued: true, multiple: false },
  { id: 'in', label: '属于', valued: true, multiple: true },
  { id: 'not-in', label: '不属于', valued: true, multiple: true },
  { id: 'exists', label: '已设置', valued: false, multiple: false },
  { id: 'not-exists', label: '未设置', valued: false, multiple: false },
];

/** 条件的可编辑形状：依赖字段 + 操作符 + 取值（取值用字符串表示，写回时按依赖字段的类型还原）。 */
export interface ComponentConditionDraft {
  readonly key: string;
  readonly operator: ComponentConditionOperator;
  readonly values: readonly string[];
}

/** 规格条件 → 可编辑形状；`{ key, equals }` 即「等于」。 */
export function readSpecCondition(
  condition: BaseScreenMaterialSpecVisibleWhen | undefined,
): ComponentConditionDraft | undefined {
  if (condition === undefined) return undefined;
  if ('equals' in condition) {
    return { key: condition.key, operator: 'eq', values: [String(condition.equals)] };
  }
  switch (condition.operator) {
    case 'exists':
    case 'not-exists':
      return { key: condition.key, operator: condition.operator, values: [] };
    case 'neq':
      return { key: condition.key, operator: 'neq', values: [String(condition.value)] };
    case 'in':
    case 'not-in':
      return {
        key: condition.key,
        operator: condition.operator,
        values: condition.value.map((item) => String(item)),
      };
  }
}

/** 可编辑形状 → 规格条件：取值按依赖字段的类型还原（开关还原成布尔）。 */
export function writeSpecCondition(
  dependency: BaseScreenMaterialSpecField,
  draft: ComponentConditionDraft,
): BaseScreenMaterialSpecVisibleWhen {
  const restore = (value: string): string | number | boolean =>
    dependency.kind === 'boolean' ? value === 'true' : value;
  switch (draft.operator) {
    case 'exists':
    case 'not-exists':
      return { key: dependency.key, operator: draft.operator };
    case 'eq':
      return { key: dependency.key, equals: restore(draft.values[0] ?? '') };
    case 'neq':
      return { key: dependency.key, operator: 'neq', value: restore(draft.values[0] ?? '') };
    case 'in':
    case 'not-in':
      return { key: dependency.key, operator: draft.operator, value: draft.values.map(restore) };
  }
}

/**
 * 依赖字段的候选：带取值的操作符只认开关 / 选项字段；存在性操作符可以依赖任意更早的字段。
 * `before` 是被编辑字段在 `fields` 里的位置（条件只能引用更早声明的字段）。
 */
export function conditionDependencyFields(
  fields: readonly BaseScreenMaterialSpecField[],
  before: number,
  operator: ComponentConditionOperator,
): readonly BaseScreenMaterialSpecField[] {
  const earlier = fields.slice(0, before);
  return operator === 'exists' || operator === 'not-exists'
    ? earlier
    : earlier.filter((field) => field.kind === 'boolean' || field.kind === 'choice');
}

/** 依赖字段的合法取值（作者用语）：开关是「打开 / 关闭」，选项是它的选项。 */
export function conditionValueOptions(
  dependency: BaseScreenMaterialSpecField,
): readonly { readonly value: string; readonly label: string }[] {
  if (dependency.kind === 'boolean') {
    return [
      { value: 'true', label: '打开' },
      { value: 'false', label: '关闭' },
    ];
  }
  return (dependency.options ?? []).map((option) => ({ value: option, label: option }));
}

/** 依赖字段改名后把条件指向新名字：操作符与取值原样保留。 */
export function retargetVisibleWhen(
  condition: BaseScreenMaterialSpecVisibleWhen,
  key: string,
): BaseScreenMaterialSpecVisibleWhen {
  if ('equals' in condition) return { key, equals: condition.equals };
  switch (condition.operator) {
    case 'exists':
    case 'not-exists':
      return { key, operator: condition.operator };
    case 'neq':
      return { key, operator: 'neq', value: condition.value };
    case 'in':
    case 'not-in':
      return { key, operator: condition.operator, value: [...condition.value] };
  }
}

/** 条件的作者用语摘要（如「当『显示读数』等于 打开 时显示」）；没有条件时返回 undefined。 */
export function describeSpecCondition(
  condition: BaseScreenMaterialSpecVisibleWhen | undefined,
  fields: readonly BaseScreenMaterialSpecField[],
): string | undefined {
  const draft = readSpecCondition(condition);
  if (draft === undefined) return undefined;
  const dependency = fields.find((field) => field.key === draft.key);
  const label = dependency === undefined ? draft.key : dependency.label;
  const optionLabel = (value: string): string =>
    dependency === undefined
      ? value
      : (conditionValueOptions(dependency).find((option) => option.value === value)?.label ??
        value);
  const picked = draft.values.map(optionLabel).join('、');
  switch (draft.operator) {
    case 'exists':
      return `当「${label}」已设置时显示`;
    case 'not-exists':
      return `当「${label}」未设置时显示`;
    case 'eq':
      return `当「${label}」等于 ${optionLabel(draft.values[0] ?? '')} 时显示`;
    case 'neq':
      return `当「${label}」不等于 ${optionLabel(draft.values[0] ?? '')} 时显示`;
    case 'in':
      return `当「${label}」属于 ${picked === '' ? '（未选）' : picked} 时显示`;
    case 'not-in':
      return `当「${label}」不属于 ${picked === '' ? '（未选）' : picked} 时显示`;
  }
}

// ———————————————————————————— 状态外观 ————————————————————————————

/** 状态外观预置会改写的样式键上限（与 SDK 规格解析一致）。 */
export const MAX_STATE_PRESET_KEYS = 8;

/** 状态外观预览的分级：与文档级状态的等级同一套色调。 */
export const COMPONENT_STATE_TONES: readonly {
  readonly id: ScreenLevelTone;
  readonly label: string;
}[] = [
  { id: 'danger', label: '危险' },
  { id: 'warning', label: '警告' },
  { id: 'info', label: '提示' },
  { id: 'success', label: '正常' },
];

/** 分级 → 状态点色调：图例与舞台预览用同一套颜色，不另写色值。 */
export const COMPONENT_STATE_TONE_DOTS: Readonly<
  Record<ScreenLevelTone, 'error' | 'warning' | 'busy' | 'ok'>
> = {
  danger: 'error',
  warning: 'warning',
  info: 'busy',
  success: 'ok',
};

/** 数据形状的作者用语（规格摘要条用）。 */
export function specDataShapeLabel(data: BaseScreenMaterialSpecData): string {
  return data.kind === 'none' ? '无' : data.kind === 'scalar' ? '单值' : '多行';
}

/**
 * 能参与状态外观的字段：样式分区里的颜色 / 文本 / 开关
 * （清单只认样式里的字符串键与布尔键；数字与选项不参与）。
 */
export function statePresetCandidateFields(
  spec: Pick<BaseScreenMaterialSpec, 'fields' | 'customSections'>,
): readonly BaseScreenMaterialSpecField[] {
  return spec.fields.filter(
    (field) =>
      resolveBaseScreenMaterialSectionTarget(spec, field.section) === 'style' &&
      (field.kind === 'color' || field.kind === 'text' || field.kind === 'boolean'),
  );
}

/** 勾选 / 取消一个样式键参与状态外观；不是候选、重复或超出上限时原样返回。 */
export function setStatePresetKey(
  spec: BaseScreenMaterialSpec,
  key: string,
  enabled: boolean,
): BaseScreenMaterialSpec {
  const current = spec.statePresetKeys ?? [];
  if (enabled) {
    if (
      current.includes(key) ||
      current.length >= MAX_STATE_PRESET_KEYS ||
      !statePresetCandidateFields(spec).some((field) => field.key === key)
    ) {
      return spec;
    }
    return { ...spec, statePresetKeys: [...current, key] };
  }
  if (!current.includes(key)) return spec;
  const { statePresetKeys: _drop, ...rest } = spec;
  const next = current.filter((item) => item !== key);
  return next.length === 0 ? rest : { ...rest, statePresetKeys: next };
}

/**
 * 字段增删改之后让状态外观键与当前字段对齐：改名的跟着改名，
 * 不再是候选（删掉、换到 props 分区、换成数字 / 选项）的去掉。
 */
export function alignStatePresetKeys(
  spec: BaseScreenMaterialSpec,
  rename?: { readonly from: string; readonly to: string },
): BaseScreenMaterialSpec {
  const current = spec.statePresetKeys;
  if (current === undefined || current.length === 0) return spec;
  const candidates = new Set(statePresetCandidateFields(spec).map((field) => field.key));
  const next = current
    .map((key) => (rename !== undefined && key === rename.from ? rename.to : key))
    .filter((key, index, all) => candidates.has(key) && all.indexOf(key) === index);
  if (next.length === current.length && next.every((key, index) => key === current[index])) {
    return spec;
  }
  const { statePresetKeys: _drop, ...rest } = spec;
  return next.length === 0 ? rest : { ...rest, statePresetKeys: next };
}

/** 换控件类型：只保留各类型共有的定义，默认值换成该类型的合理初值；颜色只能落在外观类分组。 */
export function retypeSpecField(
  field: BaseScreenMaterialSpecField,
  kind: BaseScreenMaterialSpecField['kind'],
  customSections: readonly BaseScreenMaterialCustomSection[] = [],
): BaseScreenMaterialSpecField {
  const currentTarget = resolveBaseScreenMaterialSectionTarget({ customSections }, field.section);
  const base = {
    key: field.key,
    label: field.label,
    section: kind === 'color' && currentTarget === 'props' ? ('surface' as const) : field.section,
    ...(field.help === undefined ? {} : { help: field.help }),
    ...(field.visibleWhen === undefined ? {} : { visibleWhen: field.visibleWhen }),
  };
  switch (kind) {
    case 'number':
      return { ...base, kind, default: typeof field.default === 'number' ? field.default : 0 };
    case 'boolean':
      return { ...base, kind, default: field.default === true };
    case 'color':
      return {
        ...base,
        kind,
        default:
          typeof field.default === 'string' && field.default.startsWith('#')
            ? field.default
            : '#38bdf8',
      };
    case 'choice':
      return { ...base, kind, options: ['选项一', '选项二'], default: '选项一' };
    default:
      return {
        ...base,
        kind: 'text',
        default: typeof field.default === 'string' ? field.default : '',
      };
  }
}

export function createDefaultSpecData(
  kind: BaseScreenMaterialSpecData['kind'],
): BaseScreenMaterialSpecData {
  switch (kind) {
    case 'scalar':
      return { kind: 'scalar', valueType: 'number', sample: 42 };
    case 'rows':
      return {
        kind: 'rows',
        roles: [
          { id: 'name', label: '名称', valueType: 'string' },
          { id: 'value', label: '数值', valueType: 'number' },
        ],
        sample: [
          { name: '甲', value: 120 },
          { name: '乙', value: 80 },
        ],
      };
    default:
      return { kind: 'none' };
  }
}

export function summarizeSpecFieldDefault(field: BaseScreenMaterialSpecField): string {
  if (field.kind === 'boolean') return field.default === true ? '开' : '关';
  const text = String(field.default);
  return `${text.length > 12 ? `${text.slice(0, 12)}…` : text}${field.kind === 'number' && field.unit !== undefined ? field.unit : ''}`;
}

export function createUniqueFieldKey(base: string, existing: ReadonlySet<string>): string {
  for (let index = 1; ; index += 1) {
    const key = `${base}${index}`;
    if (!existing.has(key)) return key;
  }
}

/**
 * 描述符字段的显示条件是否成立：与引擎检查器同一套判定
 * （`eq / neq / in / not-in / exists / not-exists`），条件可以显式读另一侧（`target`）。
 */
export function descriptorFieldVisible(
  field: {
    readonly when?: readonly {
      readonly target?: 'props' | 'style';
      readonly path: readonly (string | number)[];
      readonly operator: string;
      readonly value?: unknown;
    }[];
  },
  defaults: { readonly props: ScreenJsonObject; readonly style: ScreenJsonObject },
): boolean {
  const read = (record: ScreenJsonObject, key: string): ScreenJsonValue | undefined =>
    Object.hasOwn(record, key) ? record[key] : undefined;
  for (const condition of field.when ?? []) {
    const key = String(condition.path[0] ?? '');
    const value =
      condition.target === 'props'
        ? read(defaults.props, key)
        : condition.target === 'style'
          ? read(defaults.style, key)
          : Object.hasOwn(defaults.props, key)
            ? defaults.props[key]
            : read(defaults.style, key);
    const exists = value !== undefined;
    switch (condition.operator) {
      case 'eq':
        if (!exists || !Object.is(condition.value, value)) return false;
        break;
      case 'neq':
        if (exists && Object.is(condition.value, value)) return false;
        break;
      case 'in':
        if (
          !exists ||
          !Array.isArray(condition.value) ||
          !condition.value.some((item) => Object.is(item, value))
        ) {
          return false;
        }
        break;
      case 'not-in':
        if (
          exists &&
          Array.isArray(condition.value) &&
          condition.value.some((item) => Object.is(item, value))
        ) {
          return false;
        }
        break;
      case 'exists':
        if (!exists) return false;
        break;
      case 'not-exists':
        if (exists) return false;
        break;
      default:
        // 未知操作符不隐藏字段：描述符校验不会放行未知操作符，这里只是预览的兜底。
        break;
    }
  }
  return true;
}

export function isScreenSize(value: unknown): value is ScreenSize {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as ScreenSize).width === 'number' &&
    typeof (value as ScreenSize).height === 'number'
  );
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
