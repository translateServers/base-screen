import {
  type AgentCatalog,
  type AgentCatalogMaterial,
  type JsonValue,
  pickAssetMaterial,
  pickSurfaceMaterial,
  pickTextMaterial,
} from './agent-catalog';
import type {
  AgentBlock,
  AgentBlockTable,
  AgentKpi,
  AgentKpiDelta,
  AgentScreenSpec,
} from './agent-spec';
import {
  DEFAULT_STYLE_PRESET,
  STYLE_PRESETS,
  type StylePalette,
  type StylePreset,
} from './agent-style';

const WIDTH = 1920;
const HEIGHT = 1080;
const MARGIN = 64;
const GAP = 24;

/** 四列栅格：块的 `span` 表示占几列。 */
const COLUMNS = 4;
const TITLE_Y = 44;
const TITLE_HEIGHT = 62;
const SUBTITLE_Y = 112;
const SUBTITLE_HEIGHT = 30;
const KPI_Y = 172;
const KPI_HEIGHT = 148;
const BLOCK_TOP = 344;
const FOOTER_Y = 1026;
const FOOTER_HEIGHT = 26;
const CONTENT_BOTTOM = 1010;

export interface ComposeDiagnostic {
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

export interface ComposeResult {
  readonly document: Record<string, unknown>;
  /** 用素材身份赋值的组件数。 */
  readonly imageCount: number;
  /** 实际落进文档的物料 type，按首次出现排序去重。 */
  readonly materials: readonly string[];
  /** 降级发生的块（例如列满足不了物料的绑定角色），屏仍然产出，但要如实说明。 */
  readonly warnings: readonly ComposeDiagnostic[];
  /** 组件 id → IR 路径（`title` / `kpis[1]` / `blocks[2]`；编译器自有内容为空串）。 */
  readonly sources: Readonly<Record<string, string>>;
}

/**
 * 版面骨架：整屏几何只由它决定——指标个数，以及每块占几列、是不是数据型。
 * 流式落稿时模型先给骨架，编译器据此一次算定全部位置；之后到达的内容只往格子里填。
 */
export interface AgentScreenLayout {
  readonly kpis: number;
  readonly blocks: readonly AgentLayoutSlot[];
}

export interface AgentLayoutSlot {
  readonly span: number;
  /** 数据型块（表格 / 数据集）行高权重更大。 */
  readonly data: boolean;
}

/** 流式落稿的一帧：按骨架排版，`kpis[i]` / `blocks[i]` 落进骨架第 i 格，缺的格子画占位。 */
export interface ComposeStreamFrame {
  readonly layout: AgentScreenLayout;
  readonly kpis: readonly (AgentKpi | undefined)[];
  readonly blocks: readonly (AgentBlock | undefined)[];
}

export type ComposeOutcome =
  | { readonly ok: true; readonly value: ComposeResult }
  | { readonly ok: false; readonly diagnostics: readonly ComposeDiagnostic[] };

interface Component {
  id: string;
  type: string;
  name: string;
  parentId: null;
  position: { x: number; y: number };
  size: { width: number; height: number };
  rotation: number;
  zIndex: number;
  status: { locked: boolean; hidden: boolean };
  props: Record<string, JsonValue>;
  style: Record<string, JsonValue>;
  dataSource: Record<string, unknown> | null;
  dataValue: Record<string, unknown> | null;
  dataBinding?: Record<string, unknown>;
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface TextToken {
  readonly fontSize?: number;
  readonly fontWeight?: string;
  readonly color?: string;
  readonly lineSpacing?: number;
}

interface Sink {
  /** 阻断性诊断：出现任意一条就整份失败。 */
  readonly diagnostics: ComposeDiagnostic[];
  /** 非阻断诊断：块降级但屏仍然产出。 */
  readonly warnings: ComposeDiagnostic[];
  readonly dataSources: Record<string, unknown>[];
}

/**
 * 目录驱动编译：模型挑组件与数据，编译器负责把它变成合法文档。
 *
 * 与升级前的三处根本变化：
 * 1. type 不再写死——一律来自 `catalog.materials`，目录里没有的 type 直接判整份 spec 失败；
 * 2. 样式不再猜——起点是物料 manifest 的 `defaultStyle`，只叠加一层设计令牌
 *    （字号 / 字重 / 文字色），且仅在物料声明过该键时才写，避免把不支持的样式塞给渲染器；
 * 3. 数据按物料声明的 `staticData.kind` 编——表格写 `dataValue: inline` + `dataBinding`
 *    （与迁移后的 canonical 形态一致，不再产出 legacy `dataSource`），
 *    素材写 `dataSources` 实例 + `data-source-field` 引用，文档里只留资源身份。
 */
export interface ComposeReferences {
  readonly assets: readonly { readonly id: string; readonly name: string }[];
  readonly datasets: readonly {
    readonly datasetId: string;
    readonly name: string;
    readonly columns: readonly { readonly id: string; readonly type: string }[];
    /** 查询参数定义（数据集 describe 的 `parameters`）：编译器据此写默认值、跳过缺必填参数的块。 */
    readonly parameters?: readonly {
      readonly name: string;
      readonly required: boolean;
      readonly defaultValue?: string | number | boolean;
      readonly allowedValues?: readonly (string | number | boolean)[];
    }[];
  }[];
}

export function composeScreenDocument(input: {
  readonly spec: AgentScreenSpec;
  readonly catalog: AgentCatalog;
  readonly references?: ComposeReferences;
  /** 风格预设；缺省为默认预设。颜色只从预设取，不接受任何自由色值。 */
  readonly style?: StylePreset;
  /**
   * 流式落稿的一帧：给了就按骨架排版，忽略 `spec.kpis` / `spec.blocks`。
   * 骨架与内容对不上时以骨架为准——几何从第一帧起不变；对不上的整屏差异由宿主比对后整屏替换。
   */
  readonly stream?: ComposeStreamFrame;
}): ComposeOutcome {
  const { spec, catalog, references } = input;
  const palette = (input.style ?? STYLE_PRESETS[DEFAULT_STYLE_PRESET]).palette;
  const sink: Sink = { diagnostics: [], warnings: [], dataSources: [] };
  const components: Component[] = [];
  // 来源表：组件 id → IR 路径。修复回环靠它把文档诊断翻译回模型能看懂的位置。
  const sources: Record<string, string> = {};
  let source = '';
  const setSource = (path: string): void => {
    source = path;
  };
  const used = new Set<string>();
  // 每个来源各自计数：id 与层级只由「属于 IR 的哪一处 + 在该处的第几个」决定。
  // 流式落稿时某一处先到、后到，都不会让别处组件的 id 或层级漂移。
  const counters = new Map<string, number>();
  let imageCount = 0;

  const textMaterial = pickTextMaterial(catalog);
  const surfaceMaterial = pickSurfaceMaterial(catalog);
  const assetMaterial = pickAssetMaterial(catalog);

  const push = (
    material: AgentCatalogMaterial,
    name: string,
    box: Box,
    extra: {
      props?: Record<string, JsonValue>;
      style?: Record<string, JsonValue>;
      dataValue?: Record<string, unknown> | null;
      dataBinding?: Record<string, unknown>;
      /** 流式落稿的占位框：内容到了就被移除，不占该来源的计数。 */
      pending?: boolean;
    } = {},
  ): void => {
    const local = extra.pending === true ? PENDING_LAYER : (counters.get(source) ?? 0);
    if (extra.pending !== true) counters.set(source, local + 1);
    const scope = scopeKey(source);
    const id = extra.pending === true ? `agent-${scope}-pending` : `agent-${scope}-${local}`;
    sources[id] = source;
    components.push({
      id,
      type: material.type,
      name,
      parentId: null,
      position: { x: Math.round(box.x), y: Math.round(box.y) },
      size: {
        width: Math.max(1, Math.round(box.width)),
        height: Math.max(1, Math.round(box.height)),
      },
      rotation: 0,
      zIndex: scopeLayer(source) + local,
      status: { locked: false, hidden: false },
      props: { ...material.defaults.props, ...extra.props },
      style: legibleStyle({ ...material.defaults.style, ...extra.style }),
      dataSource: null,
      dataValue: extra.dataValue ?? null,
      ...(extra.dataBinding === undefined ? {} : { dataBinding: extra.dataBinding }),
    });
    used.add(material.type);
  };

  const pushText = (
    name: string,
    value: string,
    box: Box,
    token: TextToken = {},
    sample = false,
  ): void => {
    if (textMaterial === undefined || value === '') return;
    // 未指定颜色的文字用预设主文字色；否则会落回目录物料的写死默认值，整屏文字色就不随风格变了。
    push(textMaterial, name, box, {
      style: tokenStyle(textMaterial, { color: palette.text, ...token }),
      dataValue: sample ? { kind: 'inline', value, sample: true } : { kind: 'inline', value },
    });
  };

  /**
   * 卡片底板：只给指标卡这类需要视觉承载的块用。
   *
   * 画布背景不铺组件——`canvas.backgroundColor` / `backgroundImage` 本身就是 canonical 配置
   * （设计器「画布 › 背景填充 / 背景图片」直接改它），再铺一块 1920×1080 的矩形等于同一件事
   * 做两遍：多一个挡在最底层、容易误选的假组件，导出体积也白涨。早期编译器铺这层是为了兜底
   * 各宿主的画布底色；画布背景进契约之后它就是纯冗余（也正是它把椭圆 bug 放大成了整屏）。
   */
  const pushSurface = (
    name: string,
    box: Box,
    style?: Record<string, JsonValue>,
    pending = false,
  ): void => {
    if (surfaceMaterial === undefined) return;
    // 卡片底色来自预设；目录物料的默认填充只是兜底的占位，不能盖过风格。
    push(surfaceMaterial, name, box, {
      style: { fill: palette.card, ...(style ?? {}) },
      ...(pending ? { pending: true } : {}),
    });
  };

  setSource('title');
  pushText(
    '标题',
    spec.title,
    { x: MARGIN, y: TITLE_Y, width: 1200, height: TITLE_HEIGHT },
    {
      fontSize: 46,
      fontWeight: '700',
    },
  );
  setSource('subtitle');
  pushText(
    '副标题',
    spec.subtitle,
    { x: MARGIN, y: SUBTITLE_Y, width: 1400, height: SUBTITLE_HEIGHT },
    { fontSize: 20, color: palette.muted },
  );

  const stream = input.stream;
  const kpiItems = stream?.kpis ?? spec.kpis.slice(0, 5);
  composeKpis(
    kpiItems,
    Math.min(5, stream?.layout.kpis ?? kpiItems.length),
    spec.mode,
    { pushSurface, pushText, setSource },
    palette,
    tintedSurfaceStyle(palette.card),
  );

  // 版面只由骨架决定：普通生成时骨架就是 spec 自己的块；流式落稿时是模型先给的 layout，
  // 内容按格子落位，还没到的格子画占位框。
  const slots: BlockSlot[] =
    stream === undefined
      ? (spec.blocks ?? []).map((block, index) => ({
          span: block.span,
          data: isDataCell(block),
          index,
          block,
        }))
      : stream.layout.blocks.map((slot, index) => ({
          span: slot.span,
          data: slot.data,
          index,
          block: stream.blocks[index],
        }));
  const rows = packRows(slots);
  if (rows.length > 0) {
    const columnWidth = Math.floor((WIDTH - MARGIN * 2 - GAP * (COLUMNS - 1)) / COLUMNS);
    // 行高不再平均切：数据块（表格/图表）比文本块更吃纵向空间，按内容权重分配总高。
    const heights = distributeRowHeights(
      rows,
      CONTENT_BOTTOM - BLOCK_TOP - GAP * (rows.length - 1),
    );
    let y = BLOCK_TOP;
    rows.forEach((row, rowIndex) => {
      // 行内 span 补齐到 4 列：单块独占一行时铺满整行，而不是只占半屏、右边留一片空。
      const spans = stretchSpans(row);
      const rowHeight = heights[rowIndex] ?? 240;
      let offset = 0;
      row.forEach((slot, blockIndex) => {
        const span = spans[blockIndex] ?? clamp(slot.span, 1, COLUMNS);
        const box: Box = {
          x: MARGIN + offset * (columnWidth + GAP),
          y,
          width: columnWidth * span + GAP * (span - 1),
          height: rowHeight,
        };
        setSource(`blocks[${slot.index}]`);
        if (slot.block === undefined) {
          pushSurface('占位', box, tintedSurfaceStyle(palette.card), true);
        } else {
          compileBlock(
            slot.block,
            box,
            { catalog, textMaterial, assetMaterial, push, pushText, references, palette },
            { sink, onAsset: () => (imageCount += 1) },
          );
        }
        offset += span;
      });
      y += rowHeight + GAP;
    });
  }

  const modeLabel =
    spec.mode === 'llm'
      ? '模型输出'
      : spec.mode === 'deterministic'
        ? '确定性兜底 · 未调用模型'
        : '';
  // 页脚是编译器自己的内容，不属于 IR 的任何位置。
  setSource('');
  pushText(
    '页脚',
    `生成自示例智能体${modeLabel === '' ? '' : ` · ${modeLabel}`} · 组件目录来自宿主设计器（${catalog.materials.length} 种可用物料）`,
    { x: MARGIN, y: FOOTER_Y, width: 1600, height: FOOTER_HEIGHT },
    // 1920 宽画布的可读下限是 16px（core `resolveScreenFontFloorPx`）；编译器自己写的字号不能低于它。
    { fontSize: 16, color: palette.footer },
  );

  if (sink.diagnostics.length > 0) return { ok: false, diagnostics: sink.diagnostics };
  if (components.length === 0) {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'AGENT_CATALOG_UNUSABLE',
          path: 'catalog',
          message: '目录里没有可用于排版的基础物料（文本 / 底板 / 素材）。',
        },
      ],
    };
  }

  return {
    ok: true,
    value: {
      imageCount,
      materials: [...used],
      warnings: sink.warnings,
      sources,
      document: {
        canvas: { width: WIDTH, height: HEIGHT, backgroundColor: palette.canvas },
        components,
        variables: [],
        ...(sink.dataSources.length === 0 ? {} : { dataSources: sink.dataSources }),
        blueprint: { nodes: [], edges: [] },
      },
    },
  };
}

function composeKpis(
  items: readonly (AgentKpi | undefined)[],
  count: number,
  mode: AgentScreenSpec['mode'],
  context: {
    pushSurface: (name: string, box: Box, style?: Record<string, JsonValue>) => void;
    pushText: (name: string, value: string, box: Box, token?: TextToken, sample?: boolean) => void;
    setSource: (path: string) => void;
  },
  palette: StylePalette,
  cardStyle: Record<string, JsonValue>,
): void {
  if (count === 0) return;
  const width = Math.floor((WIDTH - MARGIN * 2 - GAP * (count - 1)) / count);
  for (let index = 0; index < count; index += 1) {
    const kpi = items[index];
    const x = MARGIN + index * (width + GAP);
    context.setSource(`kpis[${index}]`);
    context.pushSurface('指标卡', { x, y: KPI_Y, width, height: KPI_HEIGHT }, cardStyle);
    // 流式落稿时这一项还没到：只画卡片底板。数值到了在同一张卡上填字，底板 id 与层级不变。
    if (kpi === undefined) continue;
    context.pushText(
      '指标名',
      kpi.label,
      { x: x + 20, y: KPI_Y + 18, width: width - 40, height: 26 },
      { fontSize: 18, color: palette.muted },
    );
    // 模型给的指标值是示例数据；兜底的占位（value 为 null）不是数，不打标记。
    context.pushText(
      '指标值',
      formatKpiValue(kpi),
      { x: x + 20, y: KPI_Y + 50, width: width - 40, height: 54 },
      { fontSize: 42, fontWeight: '700', color: palette.text },
      mode === 'llm' && kpi.value !== null,
    );
    if (kpi.delta !== undefined) {
      context.pushText(
        '同比',
        formatKpiDelta(kpi),
        { x: x + 20, y: KPI_Y + 108, width: width - 40, height: 24 },
        { fontSize: 16, color: deltaColor(kpi.delta, palette) },
      );
    }
  }
}

/** 没有数据时的占位。 */
const KPI_PENDING = '—';

/**
 * 指标数值的统一格式：万 / 亿折算、千分位、小数位、单位间距都在这里，
 * 模型只给数字。百分号紧贴数字，其余单位与数字之间留一个空格（「28.6 万件」「23.7 天」「92.5%」）。
 */
export function formatKpiValue(kpi: AgentKpi): string {
  if (kpi.value === null) return KPI_PENDING;
  const unit = kpi.unit ?? '';
  const magnitude = Math.abs(kpi.value);
  // 单位自己已经带数量级（「万元」「亿元」）时不再折算：否则会写成「28.6 万万元」。与 host-kit 同一规则。
  const [scaled, scale] =
    unit === '%' || /^(?:[万亿千]|[KMBk](?![a-z]))/.test(unit)
      ? [kpi.value, '']
      : magnitude >= 1e8
        ? [kpi.value / 1e8, '亿']
        : magnitude >= 1e4
          ? [kpi.value / 1e4, '万']
          : [kpi.value, ''];
  const digits =
    kpi.precision ??
    (scale !== '' ? 1 : Number.isInteger(scaled) ? 0 : Math.min(2, decimals(scaled)));
  const number = groupThousands(scaled.toFixed(digits));
  if (unit === '%') return `${number}%`;
  const suffix = `${scale}${unit}`;
  return suffix === '' ? number : `${number} ${suffix}`;
}

/** 增减量：带正负号；百分比紧贴「%」，百分点写「个百分点」，绝对值沿用指标单位。 */
export function formatKpiDelta(kpi: AgentKpi): string {
  const delta = kpi.delta;
  if (delta === undefined) return '';
  // 四舍五入后是零就不带符号，与 host-kit 同一规则。
  const zero = deltaIsZero(delta);
  const sign = zero ? '' : delta.value > 0 ? '+' : '-';
  const magnitude = Math.abs(delta.value);
  if (delta.unit === 'percent') return `${sign}${trimZeros(magnitude.toFixed(1))}%`;
  if (delta.unit === 'point') return `${sign}${trimZeros(magnitude.toFixed(1))} 个百分点`;
  const absolute = formatKpiValue({
    label: kpi.label,
    value: magnitude,
    ...(kpi.unit === undefined ? {} : { unit: kpi.unit }),
  });
  return `${sign}${absolute}`;
}

function deltaIsZero(delta: AgentKpiDelta): boolean {
  if (delta.value === 0) return true;
  return delta.unit === 'absolute' ? false : Number(Math.abs(delta.value).toFixed(1)) === 0;
}

/**
 * 增减量的颜色只取主题状态色位（`theme:<slot>`），不写固定色值：
 * 增为好且在增、减为好且在减 → success；反过来 → danger；neutral 或没变化 → 次要文字色。
 */
function deltaColor(delta: AgentKpiDelta, palette: StylePalette): string {
  if (delta.direction === 'neutral' || deltaIsZero(delta)) return palette.muted;
  const good = (delta.direction === 'up-good') === delta.value > 0;
  return good ? 'theme:success' : 'theme:danger';
}

function decimals(value: number): number {
  const text = String(value);
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}

function trimZeros(text: string): string {
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

function groupThousands(text: string): string {
  const [integer, fraction] = text.split('.');
  const grouped = (integer ?? '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

function compileBlock(
  block: AgentBlock,
  box: Box,
  context: {
    catalog: AgentCatalog;
    textMaterial: AgentCatalogMaterial | undefined;
    assetMaterial: AgentCatalogMaterial | undefined;
    references: ComposeReferences | undefined;
    palette: StylePalette;
    push: (
      material: AgentCatalogMaterial,
      name: string,
      box: Box,
      extra?: {
        props?: Record<string, JsonValue>;
        style?: Record<string, JsonValue>;
        dataValue?: Record<string, unknown> | null;
        dataBinding?: Record<string, unknown>;
      },
    ) => void;
    pushText: (name: string, value: string, box: Box, token?: TextToken) => void;
  },
  target: { sink: Sink; onAsset: () => void },
): void {
  const material = context.catalog.materials.find((item) => item.type === block.type);
  if (material === undefined) {
    target.sink.warnings.push({
      code: 'AGENT_MATERIAL_UNKNOWN',
      path: `blocks.${block.title}`,
      message: `目录里没有物料 ${block.type}。`,
    });
    return;
  }

  // 先算出这一块到底能不能产出内容，再决定要不要画标题——否则被跳过的块会在画布上
  // 留下一个只有标题的空洞。
  const payload = resolveBlockPayload(material, block, context, target);
  if (payload === null) return;

  const isTextBlock =
    context.textMaterial !== undefined && material.type === context.textMaterial.type;
  // 文本块只有在「标题就是正文」时才省略块标题（那是把一句话当块用）；
  // 标题与正文不同（例如「结论与建议」+ 三行结论）时必须留着，否则整块的信息层级就丢了。
  const textValue = (block.text ?? '').trim();
  const titleIsBody = isTextBlock && textValue !== '' && block.title.trim() === textValue;
  const hasTitle = block.title.trim() !== '' && !titleIsBody;
  const hasNote = hasTitle && (block.note ?? '').trim() !== '';
  const headerHeight = hasTitle ? (hasNote ? 64 : 36) : 0;

  if (hasTitle) {
    // 标题与卡片左边缘对齐（卡片由 inset 内缩 16，标题不再额外偏移），整列看起来是一条竖线。
    context.pushText(
      '块标题',
      block.title,
      { x: box.x, y: box.y, width: box.width, height: 28 },
      { fontSize: 21, fontWeight: '700' },
    );
    if (hasNote) {
      context.pushText(
        '块说明',
        block.note ?? '',
        { x: box.x, y: box.y + 30, width: box.width, height: 24 },
        { fontSize: 16, color: context.palette.muted },
      );
    }
  }

  const body: Box = {
    x: box.x,
    y: box.y + headerHeight,
    width: box.width,
    height: box.height - headerHeight,
  };
  const name = block.title.trim() === '' ? material.name : block.title;
  // 文本块也走同一内边距：同排的表格/图表卡片内容从 x+16 起，纯文字贴着块边会显得错位。
  const targetBox = inset(body);
  const style = { ...(payload.style ?? {}), ...fitRowHeight(material, block, targetBox.height) };
  context.push(material, name, targetBox, {
    props: sanitizeProps(material, block.props),
    ...payload,
    ...(Object.keys(style).length === 0 ? {} : { style }),
  });
}

interface BlockPayload {
  readonly style?: Record<string, JsonValue>;
  readonly dataValue?: Record<string, unknown> | null;
  readonly dataBinding?: Record<string, unknown>;
}

/**
 * 按物料声明的数据形态校验并构造这一块的数据：产不出来就返回 null（调用方据此整块跳过）。
 * 素材身份在这里落成 `dataSources` 实例，组件只留 `data-source-field` 引用。
 */
function resolveBlockPayload(
  material: AgentCatalogMaterial,
  block: AgentBlock,
  context: {
    catalog: AgentCatalog;
    textMaterial: AgentCatalogMaterial | undefined;
    references: ComposeReferences | undefined;
    palette: StylePalette;
  },
  target: { sink: Sink; onAsset: () => void },
): BlockPayload | null {
  if (material.data === 'tabular') {
    const datasetId = block.datasetId ?? '';
    if (datasetId !== '') {
      const dataset = context.references?.datasets.find((item) => item.datasetId === datasetId);
      if (dataset !== undefined) {
        // 与 host-kit `intent-dataset.ts` 同一规则（等价测试守着两份不漂）：
        // 默认值显式写进实例；必填又没有默认值的跳过该块；同数据集同参数共享一个实例。
        const params: Record<string, { kind: 'inline'; value: string | number | boolean }> = {};
        const missing: string[] = [];
        for (const parameter of dataset.parameters ?? []) {
          if (parameter.defaultValue !== undefined) {
            params[parameter.name] = { kind: 'inline', value: parameter.defaultValue };
          } else if (parameter.required) {
            missing.push(parameter.name);
          }
        }
        if (missing.length > 0) {
          target.sink.warnings.push({
            code: 'AGENT_DATASET_PARAM_REQUIRED',
            path: `blocks.${block.title}`,
            message: `数据集 ${datasetId} 需要参数 ${missing.join('、')}，本轮没有取值，该块已跳过。`,
          });
          return null;
        }
        const key = JSON.stringify(params);
        const shared = target.sink.dataSources.find((entry) => {
          const source = entry.source as { kind?: unknown; datasetId?: unknown } | undefined;
          return (
            source?.kind === 'dataset' &&
            source.datasetId === dataset.datasetId &&
            JSON.stringify(entry.params) === key
          );
        });
        let dataSourceId: string;
        if (shared !== undefined && typeof shared.id === 'string') {
          dataSourceId = shared.id;
        } else {
          dataSourceId = `agent-ds-${target.sink.dataSources.length + 1}`;
          target.sink.dataSources.push({
            id: dataSourceId,
            name: dataset.name,
            source: { kind: 'dataset', datasetId: dataset.datasetId },
            params,
          });
        }
        // 列类型来自数据集 describe，角色分配与表格走同一套算法，避免两条规则漂移。
        const binding = assignRoles(material, {
          columns: dataset.columns.map((column) => ({
            id: column.id,
            label: column.id,
            type: column.type === 'number' ? 'number' : 'string',
          })),
          rows: [],
        });
        return {
          dataValue: { kind: 'data-source-field', dataSourceId, path: [] },
          ...(binding === null ? {} : { dataBinding: { fields: binding } }),
        };
      }
      // 引用的数据集不在本次上下文里（已下架或宿主没解析出来）：如实记，再按 table 走。
      target.sink.warnings.push({
        code: 'AGENT_DATASET_UNKNOWN',
        path: `blocks.${block.title}`,
        message: `数据集 ${datasetId} 不在本轮引用里，该块改用示例数据。`,
      });
    }
    const table = block.table;
    if (table === undefined) {
      target.sink.warnings.push({
        code: 'AGENT_BLOCK_DATA_MISSING',
        path: `blocks.${block.title}`,
        message: `${material.type} 是数据型组件，但没有给 table。`,
      });
      return null;
    }
    const binding = assignRoles(material, table);
    if (binding === null) {
      // 列满足不了物料的绑定角色时不整屏失败：把这块退成「无数据」的组件，
      // 让物料自己渲染空态，同时把降级原因记进 warnings。
      target.sink.warnings.push({
        code: 'AGENT_BLOCK_BINDING_UNSATISFIED',
        path: `blocks.${block.title}`,
        message: `${material.type} 的绑定角色无法由这 ${table.columns.length} 列满足，该块已退化为无数据。`,
      });
      return {};
    }
    return {
      // 模型给的表格是示例数据，不是真实数据：带上标记，设计器显示徽标、发布前拦截。
      dataValue: { kind: 'inline', value: toDataSet(table), sample: true },
      dataBinding: { fields: binding },
    };
  }

  if (material.data === 'scalar') {
    const assetId = block.assetId ?? '';
    if (assetId !== '') {
      const asset = context.catalog.assets.find((item) => item.id === assetId);
      if (asset === undefined) {
        target.sink.warnings.push({
          code: 'AGENT_ASSET_UNKNOWN',
          path: `blocks.${block.title}`,
          message: `素材 ${assetId} 不在宿主素材清单里。`,
        });
        return null;
      }
      const dataSourceId = `agent-ds-${target.sink.dataSources.length + 1}`;
      target.sink.dataSources.push({
        id: dataSourceId,
        name: asset.name,
        source: { kind: 'host-resource', resourceType: 'host_image', resourceId: asset.id },
        params: {},
      });
      target.onAsset();
      return {
        // 配图要铺满它占的那块地方：manifest 默认 contain，整块配图会留一圈黑边。
        ...(typeof material.defaults.style.objectFit === 'string'
          ? { style: { objectFit: 'cover' } }
          : {}),
        dataValue: { kind: 'data-source-field', dataSourceId, path: [] },
      };
    }
    if (material.asset) {
      // 素材型物料只认素材身份。模型偶尔会写 text（"拣选作业现场"）——那会变成一个
      // 不是地址的字符串塞进 img.src，渲染器只能报"图片地址无效"。宁可少这一块。
      target.sink.warnings.push({
        code: 'AGENT_BLOCK_ASSET_REQUIRED',
        path: `blocks.${block.title}`,
        message: `${material.type} 需要 assetId，本次只给了 text，该块已跳过。`,
      });
      return null;
    }
    const text = block.text ?? '';
    if (text === '') {
      target.sink.warnings.push({
        code: 'AGENT_BLOCK_DATA_MISSING',
        path: `blocks.${block.title}`,
        message: `${material.type} 是值型组件，但没有给 text。`,
      });
      return null;
    }
    const isTextBlock =
      context.textMaterial !== undefined && material.type === context.textMaterial.type;
    return {
      ...(isTextBlock
        ? {
            style: tokenStyle(material, {
              fontSize: 18,
              color: context.palette.text,
              // 多行结论按单行紧排会糊成一片；单行不动，避免把一句标题撑开。
              lineSpacing: text.includes('\n') ? 8 : 0,
            }),
          }
        : {}),
      dataValue: { kind: 'inline', value: text },
    };
  }

  return {};
}

/** 排版只看的那部分：占几列、是不是数据型块。 */
interface LayoutCell {
  readonly span: number;
  readonly data?: boolean;
  readonly table?: unknown;
  readonly datasetId?: string;
}

/** 骨架里的一格：`index` 是它在 IR `blocks` 里的下标，`block` 为空表示内容还没到。 */
interface BlockSlot {
  readonly span: number;
  readonly data: boolean;
  readonly index: number;
  readonly block: AgentBlock | undefined;
}

function isDataCell(cell: LayoutCell): boolean {
  return cell.data === true || cell.table !== undefined || (cell.datasetId ?? '') !== '';
}

/** `span` 之和超过四列就换行，保持模型给的顺序。 */
export function packRows<T extends { readonly span: number }>(blocks: readonly T[]): T[][] {
  const rows: T[][] = [];
  let current: T[] = [];
  let used = 0;
  for (const block of blocks) {
    const span = clamp(block.span, 1, COLUMNS);
    if (used + span > COLUMNS && current.length > 0) {
      rows.push(current);
      current = [];
      used = 0;
    }
    current.push(block);
    used += span;
  }
  if (current.length > 0) rows.push(current);
  return rows;
}

/**
 * 行内 span 补齐到四列。
 *
 * 模型经常给「一块 span 2 独占一行」，按原样排就只占半屏、右侧留一大片空。
 * 补齐按 span 从大到小逐列分配：单块直接铺满，两块 1+1 变成 2+2，不改相对宽度关系。
 */
export function stretchSpans(row: readonly { readonly span: number }[]): number[] {
  const spans = row.map((block) => clamp(block.span, 1, COLUMNS));
  let remaining = COLUMNS - spans.reduce((sum, span) => sum + span, 0);
  if (remaining <= 0 || spans.length === 0) return spans;
  const order = spans
    .map((span, index) => ({ span, index }))
    .sort((left, right) => right.span - left.span || left.index - right.index)
    .map((item) => item.index);
  let cursor = 0;
  while (remaining > 0) {
    const index = order[cursor % order.length]!;
    spans[index] = (spans[index] ?? 1) + 1;
    remaining -= 1;
    cursor += 1;
  }
  return spans;
}

/**
 * 行高按内容权重分配：带 table / 数据集的块更吃纵向空间（表格要放下整表不滚动），
 * 纯文本与素材块让位。分配后再做最小高度兜底，超出总高时从最高的行里回收。
 */
export function distributeRowHeights(
  rows: readonly (readonly LayoutCell[])[],
  available: number,
): number[] {
  if (rows.length === 0) return [];
  const minHeight = Math.max(120, Math.min(200, Math.floor(available / rows.length)));
  const weights = rows.map((row) => (row.some(isDataCell) ? 1.35 : 1));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  const heights = weights.map((weight) =>
    Math.max(minHeight, Math.floor((available * weight) / totalWeight)),
  );
  let overflow = heights.reduce((sum, height) => sum + height, 0) - available;
  while (overflow > 0) {
    let tallest = 0;
    heights.forEach((height, index) => {
      if (height > (heights[tallest] ?? 0)) tallest = index;
    });
    const reducible = (heights[tallest] ?? 0) - minHeight;
    if (reducible <= 0) break;
    const cut = Math.min(reducible, overflow);
    heights[tallest] = (heights[tallest] ?? 0) - cut;
    overflow -= cut;
  }
  return heights;
}

/**
 * 把表格列分配到物料的绑定角色。
 *
 * 角色 id 与上下限来自目录（`dataBinding.roles`），这里只按列的值类型匹配：
 * - `columns`：全部列；
 * - `dimension`：第一个非数值列（没有就退回第一列）；
 * - `value` / `measures` / 其它：所有数值列。
 */
function assignRoles(
  material: AgentCatalogMaterial,
  table: AgentBlockTable,
): Record<string, string[]> | null {
  if (material.roles.length === 0) return null;
  const all = table.columns.map((column) => column.id);
  const numeric = table.columns
    .filter((column) => column.type === 'number')
    .map((column) => column.id);
  const nonNumeric = table.columns
    .filter((column) => column.type !== 'number')
    .map((column) => column.id);
  const binding: Record<string, string[]> = {};
  for (const role of material.roles) {
    const id = role.id.toLowerCase();
    let picked: string[];
    if (id === 'columns') picked = all;
    else if (id === 'dimension') picked = nonNumeric.length > 0 ? nonNumeric : all;
    else picked = numeric.length > 0 ? numeric : all;
    const bounded = picked.slice(0, role.max);
    if (bounded.length < role.min) return null;
    binding[role.id] = bounded;
  }
  return binding;
}

function toDataSet(table: AgentBlockTable): JsonValue {
  return {
    fields: table.columns.map((column) => ({
      id: column.id,
      label: column.label,
      valueType: column.type,
      nullable: false,
    })),
    rows: table.rows.map((row) => {
      const output: Record<string, JsonValue> = {};
      for (const column of table.columns) {
        output[column.id] = row[column.id] ?? null;
      }
      return output;
    }),
  };
}

/** 模型给的参数只保留目录声明过的键，并按声明类型收敛。 */
function sanitizeProps(
  material: AgentCatalogMaterial,
  props: Readonly<Record<string, string | number | boolean>> | undefined,
): Record<string, JsonValue> {
  if (props === undefined) return {};
  const output: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(props)) {
    const declared = material.props[key];
    if (declared === undefined) continue;
    if (declared.kind === 'enum') {
      if (typeof value === 'string' && declared.values?.includes(value) === true)
        output[key] = value;
      continue;
    }
    if (declared.kind === 'number') {
      if (typeof value === 'number' && Number.isFinite(value)) {
        const min = declared.min ?? Number.NEGATIVE_INFINITY;
        const max = declared.max ?? Number.POSITIVE_INFINITY;
        output[key] = Math.min(max, Math.max(min, value));
      }
      continue;
    }
    if (declared.kind === 'boolean') {
      if (typeof value === 'boolean') output[key] = value;
      continue;
    }
    if (typeof value === 'string') output[key] = value.slice(0, 160);
  }
  return output;
}

/** 令牌只写物料本来就有的样式键：没有 `fontSize` 的物料不会被塞进字号。 */
function tokenStyle(material: AgentCatalogMaterial, token: TextToken): Record<string, JsonValue> {
  const style = material.defaults.style;
  const output: Record<string, JsonValue> = {};
  if (token.fontSize !== undefined && 'fontSize' in style) output.fontSize = token.fontSize;
  if (token.fontWeight !== undefined && 'fontWeight' in style) output.fontWeight = token.fontWeight;
  if (token.color !== undefined && 'color' in style) output.color = token.color;
  if (token.lineSpacing !== undefined && 'lineSpacing' in style)
    output.lineSpacing = token.lineSpacing;
  return output;
}

/**
 * 表格行高按块高收紧。
 *
 * 物料默认行高（32px）是按「随手拖一个表格」定的；自动排版时块高由栅格决定，
 * 6 行数据 + 表头常常差几个像素就溢出成滚动条，右侧那条滚动条和半截行最显廉价。
 * 这里只在物料声明过 `rowHeight` 时按可用高度重算，且只缩不放，保持物料自己的上限。
 */
function fitRowHeight(
  material: AgentCatalogMaterial,
  block: AgentBlock,
  bodyHeight: number,
): Record<string, JsonValue> {
  if (!('rowHeight' in material.defaults.style)) return {};
  const rows = block.table?.rows.length ?? 0;
  if (rows === 0) return {};
  const declared = material.defaults.style.rowHeight;
  const max = typeof declared === 'number' && declared > 0 ? declared : 32;
  // 表头也占一行，再留 4px 余量，避免最后一行刚好被裁。
  const fitted = Math.floor((bodyHeight - 4) / (rows + 1));
  return { rowHeight: Math.min(max, Math.max(20, fitted)) };
}

/**
 * 指标卡的高饱和品牌色降成浅淡的品牌底。
 *
 * 四张纯品牌蓝卡铺在深色画布上会把整屏的视觉重量全抢走；降透明度后保留色相，
 * 又退回到「卡片」的层级。只对高饱和色生效：深灰底板、浅色卡片保持原样。
 */
function tintedSurfaceStyle(fill: string | undefined): Record<string, JsonValue> {
  const channels = fill === undefined ? null : parseHexColor(fill);
  if (channels === null) return {};
  const max = Math.max(...channels);
  const min = Math.min(...channels);
  if (max === 0) return {};
  const lightness = (max + min) / 510;
  const saturation = (max - min) / (max + min === 0 ? 1 : 255 - Math.abs(max + min - 255));
  if (saturation < 0.45 || lightness > 0.6) return {};
  return { opacity: 0.3 };
}

function parseHexColor(color: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (match === null) return null;
  const hex = match[1]!;
  const full = hex.length === 3 ? [...hex].map((char) => char + char).join('') : hex;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

/** 数据组件四周留 16px，避免贴到块标题与块边缘。 */
function inset(box: Box): Box {
  const padding = 16;
  return {
    x: box.x + padding,
    y: box.y + padding,
    width: Math.max(1, box.width - padding * 2),
    height: Math.max(1, box.height - padding * 2),
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** 1920 宽画布的可读字号下限（core `resolveScreenFontFloorPx`）。 */
const FONT_FLOOR_PX = 16;

/**
 * 字号兜底到可读下限：物料默认字号是「随手拖一个」的尺度（表格 13px），
 * 编译进 1920 宽的大屏就低于下限。模型不写样式，修复回环也修不了它，只能由编译器抬上来。
 */
function legibleStyle(style: Record<string, JsonValue>): Record<string, JsonValue> {
  const size = style.fontSize;
  return typeof size === 'number' && size < FONT_FLOOR_PX
    ? { ...style, fontSize: FONT_FLOOR_PX }
    : style;
}

/** 占位框的层级偏移：落在该块的层级区间末尾，不与块内组件冲突。 */
const PENDING_LAYER = 19;

/** IR 路径 → id 片段：`kpis[1]` → `kpi-1`，`blocks[2]` → `block-2`，编译器自有内容（页脚）→ `footer`。 */
function scopeKey(source: string): string {
  const match = /^(kpis|blocks)\[(\d+)\]$/.exec(source);
  if (match !== null) return `${match[1] === 'kpis' ? 'kpi' : 'block'}-${match[2]}`;
  return source === '' ? 'footer' : source;
}

/**
 * 每个来源的层级区间：标题 1、副标题 2、第 i 张指标卡 10+10i、第 i 块 100+20i、页脚 1000。
 * 区间内按该来源里的先后叠放；区间之间互不重叠，所以哪一处先到都不影响别处的层级。
 */
function scopeLayer(source: string): number {
  if (source === 'title') return 1;
  if (source === 'subtitle') return 2;
  const match = /^(kpis|blocks)\[(\d+)\]$/.exec(source);
  if (match !== null) {
    const index = Number(match[2]);
    return match[1] === 'kpis' ? 10 + index * 10 : 100 + index * 20;
  }
  return 1000;
}
