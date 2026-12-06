import type { ScreenJsonValue } from '@base-screen/contracts';
import { parseCssColor, resolveScreenFontFloorPx } from '@base-screen/core';
import {
  type BlockTarget,
  type CompileSink,
  compileBlock,
  sanitizeBlockStyle,
  sanitizeProps,
  tokenStyle,
} from './intent-block.js';
import {
  type IntentCatalog,
  type IntentCatalogMaterial,
  pickShellMaterial,
  pickSurfaceMaterial,
  pickTextMaterial,
} from './intent-catalog.js';
import type {
  Box,
  CompiledComponent,
  CompiledScreenDocument,
  IntentCompileOutcome,
  IntentReferences,
  PushExtra,
} from './intent-compile-types.js';
import { parseIntentBlock, readIntentRoot } from './intent-parse.js';
import { resolveIntentStyle } from './intent-style.js';
import type {
  IntentBlock,
  IntentDiagnostic,
  IntentFreeform,
  IntentFreeformItem,
} from './intent-types.js';

/**
 * 参考图还原：绝对定位的自由版面。
 *
 * 模型读图后给出每个 item 的像素坐标、尺寸与颜色；这里负责把每一项收敛成合法组件：
 * 坐标夹进画布、样式只保留物料声明过的键、数据仍走与区域写法同一套绑定与校验。
 * 解析仍与区域写法共用 `parseIntentBlock`——目录校验、表格裁剪、数据集参数只有一份口径。
 */

const WIDTH = 1920;
const HEIGHT = 1080;
const MAX_ITEMS = 40;
/** 组件最小边长：小于它的项在画布上没有可读性。 */
const MIN_ITEM = 8;
/** `compileBlock` 会在内容盒四周内缩 16：非文字项把盒子向外放 16，内容就落回原位。 */
const BLOCK_INSET = 16;
/** 字号下限与区域编译器一致（1920 宽为 16px）。 */
const FONT_FLOOR_PX = resolveScreenFontFloorPx(WIDTH);

export interface FreeformParseOptions {
  readonly catalog: IntentCatalog;
}

export interface FreeformParseResult {
  /** 原文是不是自由版面写法（有 items 数组）；false 时交给区域解析。 */
  readonly matched: boolean;
  readonly intent: IntentFreeform | undefined;
  readonly diagnostics: readonly IntentDiagnostic[];
}

/** 模型原文 → 自由版面 IR。只做形状收敛，不因单项坏掉整份。 */
export function parseFreeformIntent(
  input: unknown,
  options: FreeformParseOptions,
): FreeformParseResult {
  const root = readIntentRoot(input);
  if (root === undefined || !Array.isArray(root.items)) {
    return { matched: false, intent: undefined, diagnostics: [] };
  }
  const diagnostics: IntentDiagnostic[] = [];
  const title = clamp(readString(root.title), 20) || '参考图大屏';
  const subtitle = clamp(readString(root.subtitle), 40) || '按参考图还原';
  const canvas = isRecord(root.canvas) ? root.canvas : {};
  const backgroundColor =
    typeof canvas.backgroundColor === 'string' ? canvas.backgroundColor.trim() : undefined;

  const rawItems = root.items;
  if (rawItems.length > MAX_ITEMS) {
    diagnostics.push({
      severity: 'warning',
      code: 'INTENT_ITEMS_TRIMMED',
      path: 'items',
      message: `Only the first ${MAX_ITEMS} items are kept.`,
    });
  }
  const items: IntentFreeformItem[] = [];
  for (const [index, raw] of rawItems.slice(0, MAX_ITEMS).entries()) {
    const path = `items[${index}]`;
    if (!isRecord(raw)) {
      diagnostics.push({
        severity: 'error',
        code: 'AGENT_BLOCK_INVALID',
        path,
        message: 'An item must be an object.',
      });
      continue;
    }
    const geometry = readGeometry(raw, path, diagnostics);
    if (geometry === undefined) continue;
    // 目录校验、表格裁剪、数据集参数、素材身份校验都复用块解析：两份口径迟早会漂移。
    const block = parseIntentBlock({ ...raw, span: 1 }, options.catalog, path, { grid: false });
    diagnostics.push(...block.diagnostics);
    if (block.value === undefined) continue;
    const style = readStyle(raw.style);
    items.push({
      type: block.value.type,
      ...geometry,
      bind: block.value.bind,
      ...(block.value.props === undefined ? {} : { props: block.value.props }),
      ...(block.value.title === '' ? {} : { title: block.value.title }),
      ...(block.value.note === undefined ? {} : { note: block.value.note }),
      ...(block.value.substituteFor === undefined
        ? {}
        : { substituteFor: block.value.substituteFor }),
      ...(style === undefined ? {} : { style }),
      origin: path,
    });
  }
  if (items.length === 0) {
    diagnostics.push({
      severity: 'error',
      code: 'AGENT_BLOCKS_ALL_INVALID',
      path: '',
      message: 'At least one usable item is required.',
    });
    return { matched: true, intent: undefined, diagnostics };
  }
  return {
    matched: true,
    intent: {
      kind: 'freeform',
      title,
      subtitle,
      canvas: { ...(backgroundColor === undefined ? {} : { backgroundColor }) },
      items,
    },
    diagnostics,
  };
}

export interface CompileFreeformIntentInput {
  readonly intent: IntentFreeform;
  readonly catalog: IntentCatalog;
  readonly references?: IntentReferences;
  readonly mode?: 'llm' | 'deterministic';
}

/** 流式落稿的头部：标题、副标题与画布底色；items 之后逐项到达。 */
export interface FreeformStreamHead {
  readonly title: string;
  readonly subtitle: string;
  readonly canvas?: { readonly backgroundColor?: string };
}

export interface FreeformStreamAssembler {
  readonly skeleton: (head: FreeformStreamHead) => void;
  /** 收一项已写完的 `items[i]`；路径不认识时返回 false。 */
  readonly item: (path: string, value: unknown) => boolean;
  /** 把当前已到达的元素编译成一帧；一项都没到或编译失败时返回 undefined。 */
  readonly frame: () => CompiledScreenDocument | undefined;
}

/**
 * 参考图还原的流式装配：模型每写完一个 item 就编一帧。
 *
 * 组件 id 由 item 下标决定、几何来自绝对坐标，所以新 item 只会追加组件，
 * 已落组件的几何与样式不变——宿主可以用同一套差量草案逐帧扩展。
 */
export function createFreeformStreamAssembler(input: {
  readonly catalog: IntentCatalog;
  readonly references?: IntentReferences;
}): FreeformStreamAssembler {
  let head: FreeformStreamHead | undefined;
  const items = new Map<number, unknown>();
  return {
    skeleton(next) {
      head = next;
    },
    item(path, value) {
      if (head === undefined) return false;
      const match = /^items\[(\d+)\]$/.exec(path);
      if (match === null) return false;
      items.set(Number(match[1]), value);
      return true;
    },
    frame() {
      if (head === undefined || items.size === 0) return undefined;
      const ordered = [...items.entries()]
        .sort(([left], [right]) => left - right)
        .map(([, value]) => value);
      const parsed = parseFreeformIntent(
        {
          title: head.title,
          subtitle: head.subtitle,
          ...(head.canvas === undefined ? {} : { canvas: head.canvas }),
          items: ordered,
        },
        { catalog: input.catalog },
      );
      if (parsed.intent === undefined) return undefined;
      const outcome = compileFreeformIntent({
        intent: parsed.intent,
        catalog: input.catalog,
        ...(input.references === undefined ? {} : { references: input.references }),
      });
      return outcome.ok ? outcome.value.document : undefined;
    },
  };
}

/** 自由版面 → 文档草稿。几何直接用模型给的坐标，不再经过布局求解器。 */
export function compileFreeformIntent(input: CompileFreeformIntentInput): IntentCompileOutcome {
  const { intent, catalog, references } = input;
  const palette = resolveIntentStyle(undefined).palette;
  const sink: CompileSink = { diagnostics: [], warnings: [], dataSources: [] };
  const components: CompiledComponent[] = [];
  const sources: Record<string, string> = {};
  const used = new Set<string>();
  const textMaterial = pickTextMaterial(catalog);
  const surfaceMaterial = pickSurfaceMaterial(catalog);
  const shellMaterial = pickShellMaterial(catalog);
  let imageCount = 0;
  let shellId: string | null = null;
  let currentIndex = 0;
  let currentZ = 0;
  let step = 0;

  const push = (
    material: IntentCatalogMaterial,
    name: string,
    box: Box,
    extra: PushExtra = {},
  ): string => {
    const id = `agent-free-${currentIndex}-${step}`;
    step += 1;
    sources[id] = intent.items[currentIndex]?.origin ?? '';
    components.push({
      id,
      type: material.type,
      name,
      parentId: extra.parentId === undefined ? shellId : extra.parentId,
      position: { x: Math.round(box.x), y: Math.round(box.y) },
      size: {
        width: Math.max(1, Math.round(box.width)),
        height: Math.max(1, Math.round(box.height)),
      },
      rotation: 0,
      zIndex: currentZ + step,
      status: { locked: false, hidden: false },
      props: { ...material.defaults.props, ...extra.props },
      // 必须从物料默认样式起步：不少物料的 styleSchema 把字号 / 字重 / 对齐列为必填，
      // 只写模型给的覆盖会因缺键被渲染器整份拒绝。
      style: legibleStyle({
        ...material.defaults.style,
        ...withDefaults(material, textMaterial, surfaceMaterial, palette, extra.style),
      }),
      dataSource: null,
      dataValue: extra.dataValue ?? null,
      ...(extra.dataBinding === undefined ? {} : { dataBinding: extra.dataBinding }),
    });
    used.add(material.type);
    return id;
  };

  const pushText = (
    name: string,
    value: string,
    box: Box,
    token: { fontSize?: number; fontWeight?: string; color?: string; lineSpacing?: number } = {},
  ): void => {
    if (textMaterial === undefined || value === '') return;
    push(textMaterial, name, box, {
      style: tokenStyle(textMaterial, { color: palette.text, ...token }),
      dataValue: { kind: 'inline', value },
    });
  };

  const beginShell = (name: string, box: Box): void => {
    if (shellMaterial === undefined) return;
    shellId = push(shellMaterial, name, box, { parentId: null });
  };
  const endShell = (): void => {
    shellId = null;
  };

  const context = {
    catalog,
    textMaterial,
    references,
    palette,
    push,
    pushText,
    beginShell,
    endShell,
  };
  const target: BlockTarget = { sink, onAsset: () => (imageCount += 1) };

  for (const [index, item] of intent.items.entries()) {
    currentIndex = index;
    currentZ = (item.z ?? index) * 10;
    step = 0;
    const material = catalog.materials.find((entry) => entry.type === item.type);
    if (material === undefined) continue;
    if (item.bind.kind === 'text') {
      // 纯文字与色块不需要外壳与内缩：坐标就是内容盒，读图的位置才不会被推移。
      push(material, item.title?.trim() || material.name, exactBox(item), {
        style: sanitizeBlockStyle(material, item.style),
        props: sanitizeProps(material, item.props),
        dataValue: { kind: 'inline', value: item.bind.text },
      });
      continue;
    }
    if (item.bind.kind === 'none' && material.data === 'none') {
      push(material, item.title?.trim() || material.name, exactBox(item), {
        style: sanitizeBlockStyle(material, item.style),
        props: sanitizeProps(material, item.props),
      });
      continue;
    }
    // 数据 / 素材型：交给块编译器落绑定；盒子向外放 16，块内缩之后内容回到 item 的坐标。
    const block: IntentBlock = {
      type: item.type,
      title: item.title ?? '',
      span: 1,
      bind: item.bind,
      ...(item.note === undefined ? {} : { note: item.note }),
      ...(item.props === undefined ? {} : { props: item.props }),
      ...(item.substituteFor === undefined ? {} : { substituteFor: item.substituteFor }),
      ...(item.style === undefined ? {} : { style: item.style }),
      origin: item.origin,
    };
    compileBlock(block, paddedBox(item), context, target);
  }

  const background = intent.canvas.backgroundColor;
  const validBackground =
    background !== undefined && parseCssColor(background) !== undefined
      ? background
      : palette.canvas;
  if (background !== undefined && parseCssColor(background) === undefined) {
    sink.warnings.push({
      severity: 'warning',
      code: 'INTENT_CANVAS_COLOR_INVALID',
      path: 'canvas.backgroundColor',
      message: `"${background}" is not a CSS color; the style palette background was used instead.`,
    });
  }
  if (components.length === 0) {
    return {
      ok: false,
      diagnostics: [
        {
          severity: 'error',
          code: 'AGENT_CATALOG_UNUSABLE',
          path: '',
          message: 'No item could be compiled into a component.',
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
      behaviors: [],
      document: {
        canvas: { width: WIDTH, height: HEIGHT, backgroundColor: validBackground },
        components,
        variables: [],
        ...(sink.dataSources.length === 0 ? {} : { dataSources: sink.dataSources }),
        blueprint: { nodes: [], edges: [] },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// 解析辅助
// ---------------------------------------------------------------------------

function readGeometry(
  raw: Record<string, unknown>,
  path: string,
  diagnostics: IntentDiagnostic[],
): { x: number; y: number; width: number; height: number; z?: number } | undefined {
  const x = numberValue(raw.x);
  const y = numberValue(raw.y);
  const width = numberValue(raw.w ?? raw.width);
  const height = numberValue(raw.h ?? raw.height);
  if (x === undefined || y === undefined || width === undefined || height === undefined) {
    diagnostics.push({
      severity: 'error',
      code: 'AGENT_ITEM_GEOMETRY_INVALID',
      path,
      message: 'An item needs numeric x, y, w and h in pixels.',
    });
    return undefined;
  }
  const left = clampNumber(Math.round(x), 0, WIDTH - MIN_ITEM);
  const top = clampNumber(Math.round(y), 0, HEIGHT - MIN_ITEM);
  const right = clampNumber(Math.round(width), MIN_ITEM, WIDTH - left);
  const bottom = clampNumber(Math.round(height), MIN_ITEM, HEIGHT - top);
  if (left !== Math.round(x) || top !== Math.round(y)) {
    diagnostics.push({
      severity: 'warning',
      code: 'INTENT_ITEM_CLAMPED',
      path,
      message: 'The item position was clamped into the canvas.',
    });
  }
  if (right !== Math.round(width) || bottom !== Math.round(height)) {
    diagnostics.push({
      severity: 'warning',
      code: 'INTENT_ITEM_CLAMPED',
      path,
      message: 'The item size was clamped to stay inside the canvas.',
    });
  }
  const z = numberValue(raw.z);
  return {
    x: left,
    y: top,
    width: right,
    height: bottom,
    ...(z === undefined ? {} : { z: clampNumber(Math.round(z), 0, 9999) }),
  };
}

function readStyle(raw: unknown): Readonly<Record<string, ScreenJsonValue>> | undefined {
  const style = isRecord(raw) ? raw : undefined;
  if (style === undefined) return undefined;
  const output: Record<string, ScreenJsonValue> = {};
  const fontSize = numberValue(style.fontSize);
  if (fontSize !== undefined) output.fontSize = fontSize;
  if (typeof style.fontWeight === 'string' || typeof style.fontWeight === 'number') {
    output.fontWeight = style.fontWeight;
  }
  for (const key of ['color', 'fill', 'backgroundColor', 'align', 'textAlign'] as const) {
    const value = style[key];
    if (typeof value === 'string' && value.trim() !== '') output[key] = value.trim();
  }
  const lineSpacing = numberValue(style.lineSpacing);
  if (lineSpacing !== undefined) output.lineSpacing = lineSpacing;
  return Object.keys(output).length === 0 ? undefined : output;
}

/** 文字色 / 底板填充的兜底：模型没写时才用预设，写了就照图。 */
function withDefaults(
  material: IntentCatalogMaterial,
  textMaterial: IntentCatalogMaterial | undefined,
  surfaceMaterial: IntentCatalogMaterial | undefined,
  palette: { readonly text: string; readonly card: string },
  style: Record<string, ScreenJsonValue> | undefined,
): Record<string, ScreenJsonValue> {
  const output = { ...style };
  if (
    material.type === textMaterial?.type &&
    output.color === undefined &&
    'color' in material.defaults.style
  ) {
    output.color = palette.text;
  }
  if (
    material.type === surfaceMaterial?.type &&
    output.fill === undefined &&
    'fill' in material.defaults.style
  ) {
    output.fill = palette.card;
  }
  return output;
}

/** 与区域编译器同一条可读性兜底：物料默认字号小于下限时抬上来。 */
function legibleStyle(style: Record<string, ScreenJsonValue>): Record<string, ScreenJsonValue> {
  const size = style.fontSize;
  return typeof size === 'number' && size < FONT_FLOOR_PX
    ? { ...style, fontSize: FONT_FLOOR_PX }
    : style;
}

function exactBox(item: IntentFreeformItem): Box {
  return { x: item.x, y: item.y, width: item.width, height: item.height };
}

/** 数据 / 素材块：把盒子向外放一圈，块编译器内缩 16 之后内容正好回到原位。 */
function paddedBox(item: IntentFreeformItem): Box {
  const x = Math.max(0, item.x - BLOCK_INSET);
  const y = Math.max(0, item.y - BLOCK_INSET);
  const right = Math.min(WIDTH, item.x + item.width + BLOCK_INSET);
  const bottom = Math.min(HEIGHT, item.y + item.height + BLOCK_INSET);
  return { x, y, width: Math.max(MIN_ITEM, right - x), height: Math.max(MIN_ITEM, bottom - y) };
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function clamp(text: string, max: number): string {
  return text.slice(0, max);
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
