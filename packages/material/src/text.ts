import type { ScreenParseResult } from '@base-screen/contracts';
import type {
  BaseScreenMaterialCatalogEntry,
  BaseScreenMaterialConstructor,
  BaseScreenMaterialManifest,
  BaseScreenMaterialTabularDataAdapter,
} from '@base-screen/plugin-core';
import { createMaterialDefinition } from '@base-screen/plugin-sdk';
import { BaseScreenOfficialMaterialElement, isGradientColorValue } from './base-material.js';
import { propField, styleField, withOfficialEditorDescriptor } from './editor-descriptor.js';

/**
 * 前后缀是数组项，文案与样式都落在同一个 item 上：
 * 每一项可独立设置字号、字重、颜色与间距，缺省时渲染回退到正文样式；
 * 间距落在朝向正文的一侧（前缀右、后缀左），用于拉开符号与读数的距离。
 */
const AFFIX_ITEM_SCHEMA = {
  kind: 'object' as const,
  properties: {
    side: { kind: 'enum' as const, values: ['prefix', 'suffix'] },
    text: { kind: 'string' as const, maxLength: 64 },
    fontSize: { kind: 'number' as const, minimum: 1, maximum: 512 },
    fontWeight: { kind: 'enum' as const, values: ['400', '700'] },
    color: { kind: 'string' as const },
    spacing: { kind: 'number' as const, minimum: 0, maximum: 100 },
  },
  required: ['side', 'text'],
};

export const BASE_SCREEN_TEXT_MATERIAL_MANIFEST: BaseScreenMaterialManifest =
  withOfficialEditorDescriptor(
    {
      type: 'base.text',
      tagName: 'base-screen-text',
      name: '文本',
      category: '基础',
      keywords: ['文本', '标签'],
      defaultSize: { width: 320, height: 72 },
      defaultProps: { autoWidth: false },
      defaultData: '文本',
      staticData: { kind: 'scalar', valueType: 'string', multiline: true },
      defaultStyle: {
        color: '#ffffff',
        fontSize: 32,
        fontWeight: '400',
        textAlign: 'left',
        verticalAlign: 'top',
        letterSpacing: 0,
        lineSpacing: 0,
        opacity: 1,
        flipX: false,
        flipY: false,
      },
      styleSchema: {
        kind: 'object',
        properties: {
          color: { kind: 'string' },
          fontSize: { kind: 'number', minimum: 1, maximum: 512 },
          fontWeight: { kind: 'enum', values: ['400', '700'] },
          textAlign: { kind: 'enum', values: ['left', 'center', 'right'] },
          verticalAlign: { kind: 'enum', values: ['top', 'middle', 'bottom'] },
          letterSpacing: { kind: 'number', minimum: 0, maximum: 100 },
          lineHeight: { kind: 'number', minimum: 1, maximum: 512 },
          lineSpacing: { kind: 'number', minimum: 0, maximum: 512 },
          opacity: { kind: 'number', minimum: 0, maximum: 1 },
          flipX: { kind: 'boolean' },
          flipY: { kind: 'boolean' },
        },
        required: ['color', 'fontSize', 'fontWeight', 'textAlign'],
      },
      stylePanel: [],
      propsSchema: {
        kind: 'object',
        properties: {
          autoWidth: { kind: 'boolean' },
          affixes: {
            kind: 'array',
            items: AFFIX_ITEM_SCHEMA,
            maxItems: 16,
          },
        },
        required: [],
      },
      propertyPanel: [],
      events: ['valueClick'],
      // 读数文本可直接读宿主资源（推送 / 拉取指标）；不开放宿主资源选择入口，选择入口仍只给图片。
      dataCapabilities: ['static', 'dataset', 'variable', 'host-resource'],
      dataBinding: {
        roles: [
          {
            id: 'value',
            minFields: 1,
            maxFields: 1,
            valueTypes: ['string', 'number', 'boolean', 'date'],
          },
        ],
      },
      designCapabilities: { resize: true, rotate: true, children: false },
    },
    {
      appearance: [
        {
          id: 'structure',
          label: '结构',
          fields: [propField('autoWidth', '自适应宽度', 'boolean')],
        },
        {
          id: 'text',
          label: '文字',
          fields: [
            styleField('color', '颜色', 'color', { allowGradient: true }),
            styleField('fontSize', '字号', 'number'),
            styleField('fontWeight', '字重', 'select'),
            styleField('textAlign', '水平对齐', 'segmented'),
            styleField('verticalAlign', '垂直对齐', 'select'),
            styleField('letterSpacing', '字间距', 'number'),
            styleField('lineHeight', '行高', 'number'),
            styleField('lineSpacing', '行间距', 'number'),
          ],
        },
        {
          id: 'affix',
          label: '前后缀',
          // 整段进全量：基础密度不显示，避免常见纯文本编辑被前后缀样式挤占。
          advanced: true,
          fields: [
            // 数组项以标签呈现，点击标签才打开悬浮窗编辑；应用前只改草稿，不写文档。
            propField('affixes', '前后缀', 'tag-array', {
              itemLabel: '前后缀',
              itemFields: [
                propField('side', '类型', 'segmented'),
                propField('text', '文案', 'text'),
                propField('fontSize', '字号', 'number'),
                propField('fontWeight', '字重', 'select'),
                propField('color', '颜色', 'color', { allowGradient: true }),
                propField('spacing', '间距', 'number'),
              ],
            }),
          ],
        },
      ],
    },
  );

export class BaseScreenTextMaterialElement extends BaseScreenOfficialMaterialElement {
  static readonly manifest = BASE_SCREEN_TEXT_MATERIAL_MANIFEST;

  #textWrapper: HTMLDivElement | undefined;

  override connectedCallback(): void {
    super.connectedCallback();
    this.addEventListener('click', this.handleClick);
  }

  disconnectedCallback(): void {
    this.removeEventListener('click', this.handleClick);
  }

  protected renderMaterial(): void {
    const model = this.materialModel;
    if (model === undefined || !this.isConnected) return;
    const { style } = model;
    if (model.dataState.status !== 'ready') {
      // 共享状态视图用 replaceChildren 整份换掉子节点，会把垂直对齐的 wrapper 一起摘掉；
      // 引用不清空的话，回到 ready 时 ensureTextWrapper 会复用那个游离节点，文本再也上不了屏。
      this.removeTextWrapper();
      this.renderDataState(model.dataState);
      return;
    }
    const text = typeof model.dataState.value === 'string' ? model.dataState.value : '';
    // 前后缀是静态装饰：不参与数据绑定，也不进入双击编辑会话；空文案项直接跳过。
    const affixes = readTextAffixes(model.props);
    const color = typeof style.color === 'string' ? style.color : '';
    applyTextColorStyle(this, color);
    this.style.fontSize = typeof style.fontSize === 'number' ? `${style.fontSize}px` : '';
    this.style.fontWeight = typeof style.fontWeight === 'string' ? style.fontWeight : '';
    this.style.textAlign = typeof style.textAlign === 'string' ? style.textAlign : '';
    // 垂直对齐经内层 flex wrapper 实现：元素自身保持 display: block（renderer 可见性契约
    // 会按组件 hidden 状态强制 none/block，不能承载物料的布局 display），wrapper 不与其冲突。
    const verticalAlign = typeof style.verticalAlign === 'string' ? style.verticalAlign : 'top';
    if (verticalAlign === 'middle' || verticalAlign === 'bottom') {
      const wrapper = this.ensureTextWrapper();
      wrapper.style.alignItems = verticalAlign === 'middle' ? 'center' : 'flex-end';
      // 水平对齐经 flex 主轴映射：wrapper 内文本节点是收缩到内容的匿名 flex item，
      // 继承的 text-align 只作用于 item 内部的多行，单行文本会始终贴左；
      // justify-content 负责把整块文本按 textAlign 水平定位（与块级 text-align 等价）。
      const textAlign = typeof style.textAlign === 'string' ? style.textAlign : 'left';
      wrapper.style.justifyContent =
        textAlign === 'center' ? 'center' : textAlign === 'right' ? 'flex-end' : 'flex-start';
      renderTextContent(this.ownerDocument, wrapper, { text, affixes });
    } else {
      this.removeTextWrapper();
      renderTextContent(this.ownerDocument, this, { text, affixes });
    }
    this.style.letterSpacing =
      typeof style.letterSpacing === 'number' ? `${style.letterSpacing}px` : '';
    const fontSize = typeof style.fontSize === 'number' ? style.fontSize : undefined;
    const lineHeight = typeof style.lineHeight === 'number' ? style.lineHeight : undefined;
    const lineSpacing = typeof style.lineSpacing === 'number' ? style.lineSpacing : undefined;
    // 行高与行间距并存、互不冲突：行高为绝对行盒基准（px），行间距在其上叠加增量；
    // 行高缺省时退回既有增量语义（基准 = 字号，旧文档逐像素零回归）。
    let lineHeightCss = '';
    if (lineHeight !== undefined) {
      lineHeightCss = `${lineHeight + (lineSpacing ?? 0)}px`;
    } else if (fontSize !== undefined && lineSpacing !== undefined) {
      lineHeightCss = `${fontSize + lineSpacing}px`;
    }
    this.style.lineHeight = lineHeightCss;
    if (this.style.display !== 'none') this.style.display = 'block';
    this.style.overflow = 'hidden';
    const autoWidth = model.props.autoWidth === true;
    this.style.width = autoWidth ? 'max-content' : `${model.size.width}px`;
    this.style.minWidth = autoWidth ? '1px' : '';
    this.style.maxWidth = autoWidth ? '1000000px' : '';
    this.style.boxSizing = autoWidth ? 'border-box' : '';
    this.style.whiteSpace = autoWidth ? 'pre' : 'pre-wrap';
  }

  private ensureTextWrapper(): HTMLDivElement {
    if (this.#textWrapper === undefined) {
      // 首次进入 wrapper 路径：清掉直接文本节点（top 路径的 textContent）与可能的
      // 残留子节点，避免文本节点把 wrapper 挤到行高之后导致垂直偏移。
      this.replaceChildren();
      const wrapper = this.ownerDocument.createElement('div');
      wrapper.style.width = '100%';
      wrapper.style.height = '100%';
      wrapper.style.display = 'flex';
      this.appendChild(wrapper);
      this.#textWrapper = wrapper;
    }
    return this.#textWrapper;
  }

  private removeTextWrapper(): void {
    if (this.#textWrapper !== undefined) {
      this.#textWrapper.remove();
      this.#textWrapper = undefined;
    }
  }

  private readonly handleClick = (): void => {
    const model = this.materialModel;
    if (model?.interactive !== true) return;
    this.dispatchEvent(
      new CustomEvent('base-screen-material-event', {
        bubbles: true,
        composed: true,
        detail: { name: 'valueClick', payload: model.props },
      }),
    );
  };
}

interface TextAffix {
  readonly side: 'prefix' | 'suffix';
  readonly text: string;
  readonly fontSize?: number;
  readonly fontWeight?: string;
  readonly color?: string;
  readonly spacing?: number;
}

interface TextContentParts {
  readonly text: string;
  readonly affixes: readonly TextAffix[];
}

/**
 * 从 props.affixes 读取有效项：数组、对象、side 与文案都合法才渲染；
 * 空文案或坏项直接跳过，不让脏数据破坏整段文本。
 */
function readTextAffixes(props: Readonly<Record<string, unknown>>): readonly TextAffix[] {
  const raw = props.affixes;
  if (!Array.isArray(raw)) return [];
  const affixes: TextAffix[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const side = record.side;
    if (side !== 'prefix' && side !== 'suffix') continue;
    const text = typeof record.text === 'string' ? record.text : '';
    if (text === '') continue;
    affixes.push({
      side,
      text,
      ...(typeof record.fontSize === 'number' && Number.isFinite(record.fontSize)
        ? { fontSize: record.fontSize }
        : {}),
      ...(typeof record.fontWeight === 'string' && record.fontWeight !== ''
        ? { fontWeight: record.fontWeight }
        : {}),
      ...(typeof record.color === 'string' && record.color !== '' ? { color: record.color } : {}),
      ...(typeof record.spacing === 'number' &&
      Number.isFinite(record.spacing) &&
      record.spacing > 0
        ? { spacing: record.spacing }
        : {}),
    });
  }
  return affixes;
}

/**
 * 正文内容：没有前后缀时保持旧的纯文本 DOM（行高、autoWidth、既有断言零变化）；
 * 有前后缀时渲染为「前缀组 + 正文 + 后缀组」内联 span，宽度由所有片段共同撑开。
 * 前缀与后缀各自保持数组顺序，互不交错。
 */
function renderTextContent(
  ownerDocument: Document,
  target: HTMLElement,
  parts: TextContentParts,
): void {
  if (parts.affixes.length === 0) {
    target.textContent = parts.text;
    return;
  }
  const nodes: HTMLElement[] = [];
  for (const affix of parts.affixes) {
    if (affix.side === 'prefix') nodes.push(createTextAffix(ownerDocument, affix));
  }
  const value = ownerDocument.createElement('span');
  value.setAttribute('data-text-value', 'true');
  value.textContent = parts.text;
  nodes.push(value);
  for (const affix of parts.affixes) {
    if (affix.side === 'suffix') nodes.push(createTextAffix(ownerDocument, affix));
  }
  target.replaceChildren(...nodes);
}

/** 单个前后缀 span：字号 / 字重 / 颜色按项内样式覆盖，缺省继承正文；
 *  间距落在朝向正文的一侧（前缀右、后缀左）。 */
function createTextAffix(ownerDocument: Document, affix: TextAffix): HTMLElement {
  const span = ownerDocument.createElement('span');
  span.setAttribute('data-text-affix', affix.side);
  // 前后缀作为整体排版：内部空格保留，但不把单位 / 箭头拆到下一行。
  span.style.whiteSpace = 'pre';
  if (affix.fontSize !== undefined) span.style.fontSize = `${affix.fontSize}px`;
  if (affix.fontWeight !== undefined) span.style.fontWeight = affix.fontWeight;
  if (affix.color !== undefined) applyTextColorStyle(span, affix.color);
  if (affix.spacing !== undefined) {
    if (affix.side === 'prefix') span.style.marginRight = `${affix.spacing}px`;
    else span.style.marginLeft = `${affix.spacing}px`;
  }
  span.textContent = affix.text;
  return span;
}

/** 文本颜色：CSS `color` 不接受 `<image>`，渐变文字经 background-clip: text 实现。 */
function applyTextColorStyle(element: HTMLElement, color: string): void {
  if (isGradientColorValue(color)) {
    element.style.color = 'transparent';
    element.style.backgroundImage = color;
    element.style.backgroundClip = 'text';
    element.style.webkitBackgroundClip = 'text';
  } else {
    element.style.color = color;
    element.style.backgroundImage = '';
    element.style.backgroundClip = '';
    element.style.webkitBackgroundClip = '';
  }
}

export function defineBaseScreenTextMaterial(): ScreenParseResult<BaseScreenMaterialCatalogEntry> {
  const definition = createMaterialDefinition({
    manifest: BASE_SCREEN_TEXT_MATERIAL_MANIFEST,
    element: BaseScreenTextMaterialElement as BaseScreenMaterialConstructor,
  });
  return definition.ok ? definition.value.define() : definition;
}

const BASE_SCREEN_TEXT_TABULAR_DATA_ADAPTER: BaseScreenMaterialTabularDataAdapter = {
  adapt({ dataset, fields }) {
    const field = fields.value?.[0];
    if (field === undefined) return invalidTextProjection();
    const value = dataset.rows[0]?.[field.id];
    return {
      ok: true,
      value: value === null || value === undefined ? '' : String(value),
      diagnostics: [],
    };
  },
};

Object.defineProperty(BaseScreenTextMaterialElement, 'tabularDataAdapter', {
  value: BASE_SCREEN_TEXT_TABULAR_DATA_ADAPTER,
});

export { BASE_SCREEN_TEXT_TABULAR_DATA_ADAPTER };

function invalidTextProjection(): ScreenParseResult<never> {
  return {
    ok: false,
    diagnostics: [
      {
        severity: 'error',
        code: 'HOST_DATASET_BINDING_INVALID',
        path: [],
        message: 'Text dataset binding is invalid.',
      },
    ],
  };
}
