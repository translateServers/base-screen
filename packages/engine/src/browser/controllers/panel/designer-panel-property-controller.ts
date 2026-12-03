import type { ScreenDiagnostic, ScreenDocument, ScreenParseResult } from '@base-screen/contracts';
import type { ScreenDocumentTransaction } from '@base-screen/core';
import {
  BASE_SCREEN_RESERVED_STYLE_SCHEMAS,
  type BaseScreenMaterialPropSchema,
} from '@base-screen/plugin-core';
import { createDesignerImageDensityTransaction } from '../../../common/operations/element/designer-image-density.js';
import { findDesignerLevelScale } from '../../../common/operations/style/designer-component-states.js';
import {
  type DesignerInspectorContext,
  getDesignerInspectorContext,
} from '../../../common/operations/style/designer-inspector.js';
import {
  createDesignerQuickStyleTransaction,
  type DesignerQuickStyleAction,
} from '../../../common/operations/style/designer-quick-style.js';
import { DESIGNER_UI_TEXT } from '../../../common/ui-text/designer-ui-text.js';
import {
  createDescriptorArrayTransaction,
  createDescriptorFieldTransaction,
} from '../../dom/descriptor/designer-descriptor-operations.js';
import {
  createDesignerCanvasPresentationSettings,
  createMultiSelectionTransaction,
  createPropertyTransaction,
  type DesignerCanvasPresentationSettings,
  renderDesignerProperties,
} from '../../dom/panel/designer-panel-dom.js';
import {
  handleDesignerComponentStateChange,
  handleDesignerComponentStateClick,
} from './designer-component-states-controller.js';
import { captureInspectorFocus, restoreInspectorFocus } from './designer-inspector-focus.js';
import type { DesignerPanelControllerCallbacks } from './designer-panel-controller-callbacks.js';

export class DesignerPanelPropertyController {
  readonly #canvasPresentation: DesignerCanvasPresentationSettings =
    createDesignerCanvasPresentationSettings();

  /** 最近一次渲染的检查器容器：切换编辑状态这类不改文档的操作要原地重绘。 */
  #properties: HTMLElement | undefined;

  constructor(private readonly callbacks: DesignerPanelControllerCallbacks) {}

  render(properties: HTMLElement | undefined): void {
    if (properties === undefined) return;
    this.#properties = properties;
    // 整栏重建会连焦点一起换掉；先记住当前控件，重建后找回同一个。
    const focus = captureInspectorFocus(properties);
    renderDesignerProperties(
      properties,
      this.callbacks.getGeometryDocument?.() ?? this.callbacks.getDocument(),
      this.callbacks.getInteraction(),
      this.callbacks.getCatalog(),
      this.callbacks.getDatasetFields,
      this.callbacks.isHostResourceSelectionButtonVisible?.() ?? false,
      this.#canvasPresentation,
      this.callbacks.getInspectorControls?.(),
      {
        editingStateId: (component) =>
          this.callbacks.componentStateEditing?.get(component) ?? 'default',
        readRuntime: (componentId) => this.callbacks.readComponentStateRuntime?.(componentId),
        levelScale: (component, input) => {
          const document = this.callbacks.getDocument();
          const read = this.callbacks.readLevelScales;
          return document === undefined || read === undefined
            ? undefined
            : findDesignerLevelScale(document, component, input, read);
        },
      },
      this.callbacks.getArtboardSubCanvas?.(),
      this.callbacks.getStartPageId?.() ?? null,
    );
    restoreInspectorFocus(properties, focus);
  }

  onClick(target: Element): boolean {
    const stateAction = handleDesignerComponentStateClick(target, this.callbacks);
    if (stateAction === 'rerender') {
      this.render(this.#properties);
      return true;
    }
    if (stateAction === 'handled') return true;
    const backgroundImageAction = target.closest<HTMLButtonElement>(
      '[data-canvas-background-image-action]',
    );
    if (backgroundImageAction !== null) {
      this.callbacks.requestHostResourceSelection?.({
        kind: 'canvas-background',
        backgroundImageFit: this.callbacks.getDocument()?.canvas.backgroundImageFit ?? null,
      });
      return true;
    }
    const scaleButton = target.closest<HTMLButtonElement>('[data-canvas-setting="scaleMode"]');
    if (scaleButton !== null) {
      this.updateScaleMode(scaleButton);
      return true;
    }
    const geometryAction = target.closest<HTMLButtonElement>('[data-geometry-action]');
    if (geometryAction !== null) {
      this.commitPropertyControl(geometryAction);
      return true;
    }
    const imageDensityAction = target.closest<HTMLButtonElement>('[data-image-density-action]');
    if (imageDensityAction !== null) {
      this.applyImageDensity(imageDensityAction);
      return true;
    }
    const quickStyle = target.closest<HTMLButtonElement>('[data-quick-style]');
    if (quickStyle !== null) {
      const value = Number(quickStyle.dataset.quickStyle);
      if (Number.isInteger(value)) this.applyQuickStyle(quickStyle, { kind: 'preset', value });
      return true;
    }
    const quickConfig = target.closest<HTMLButtonElement>('[data-quick-config]');
    if (quickConfig !== null) {
      const action = quickStyleActionFromButton(quickConfig);
      if (action !== undefined) this.applyQuickStyle(quickConfig, action);
      return true;
    }
    const arrayButton = target.closest<HTMLButtonElement>('[data-descriptor-array-action]');
    if (arrayButton !== null && arrayButton.dataset.descriptorArrayAction !== undefined) {
      const transaction = createDescriptorArrayTransaction(
        arrayButton,
        this.callbacks.getDocument(),
        this.callbacks.getInteraction(),
        this.callbacks.getCatalog(),
      );
      this.executeOptionalTransaction(transaction);
      return true;
    }
    return false;
  }

  onPropertyChange(event: Event): void {
    const target = event.target;
    if (
      target !== null &&
      typeof (target as { readonly closest?: unknown }).closest === 'function' &&
      handleDesignerComponentStateChange(target as Element, this.callbacks)
    ) {
      return;
    }
    const canvasSetting = (target as { readonly dataset?: DOMStringMap } | null)?.dataset
      ?.canvasSetting;
    if (canvasSetting !== undefined) {
      this.updateCanvasPresentationSetting(target, canvasSetting);
      return;
    }
    const multiProperty = (target as { readonly dataset?: DOMStringMap } | null)?.dataset
      ?.multiProperty;
    if (multiProperty !== undefined && target !== null) {
      const transaction = createMultiSelectionTransaction(
        target,
        this.callbacks.getGeometryDocument?.() ?? this.callbacks.getDocument(),
        this.callbacks.getInteraction(),
        this.callbacks.getCatalog(),
      );
      if (transaction !== undefined) {
        this.executeDraftTransaction(target, transaction);
        return;
      }
    }
    const arrayTransaction = createDescriptorArrayTransaction(
      target,
      this.callbacks.getDocument(),
      this.callbacks.getInteraction(),
      this.callbacks.getCatalog(),
    );
    if (arrayTransaction !== undefined) {
      this.executeOptionalTransaction(arrayTransaction);
      return;
    }
    const descriptorTransaction = createDescriptorFieldTransaction(
      target,
      this.callbacks.getDocument(),
      this.callbacks.getInteraction(),
      this.callbacks.getCatalog(),
    );
    if (descriptorTransaction !== undefined) {
      this.executeDraftTransaction(target, descriptorTransaction);
      return;
    }
    if (this.commitPropertyControl(target)) return;
    if (isDesignerDraft(target)) {
      this.rejectDraft(target, [invalidDraftDiagnostic()]);
    }
  }

  onKeyDown(event: KeyboardEvent): boolean {
    const target = event.target;
    if (
      event.key === 'Enter' &&
      !event.isComposing &&
      target !== null &&
      typeof (target as { readonly matches?: unknown }).matches === 'function' &&
      (target as Element).matches(
        '[data-state-name], [data-state-input-path], [data-state-row-field], [data-state-row-literal], [data-state-case-value]',
      )
    ) {
      event.preventDefault();
      this.onPropertyChange(event);
      return true;
    }
    if (
      event.key !== 'Enter' ||
      event.isComposing ||
      isTextArea(event.target) ||
      !isDesignerDraft(event.target)
    ) {
      return false;
    }
    event.preventDefault();
    this.onPropertyChange(event);
    return true;
  }

  private updateScaleMode(button: HTMLButtonElement): void {
    this.applyScaleMode(button.dataset.canvasSettingValue);
    for (const control of button.parentElement?.querySelectorAll<HTMLButtonElement>(
      '[data-canvas-setting="scaleMode"]',
    ) ?? []) {
      control.ariaPressed = String(control === button);
    }
  }

  /** 缩放档位的唯一写入点：分段按钮与下拉共用，避免两套校验漂移。 */
  private applyScaleMode(value: string | undefined): void {
    if (
      value !== 'fill' &&
      value !== 'fit' &&
      value !== 'width' &&
      value !== 'height' &&
      value !== 'original' &&
      value !== 'none'
    ) {
      return;
    }
    this.#canvasPresentation.scaleMode = value;
    this.callbacks.onCanvasPresentationChange?.(this.#canvasPresentation);
  }

  private updateCanvasPresentationSetting(target: EventTarget | null, setting: string): void {
    // 用 tagName 而不是 instanceof：单测环境没有注册 HTMLSelectElement 全局，
    // instanceof 会直接抛 ReferenceError，把无关用例一起带崩。
    const element = target as { readonly tagName?: string; readonly value?: string } | null;
    if (element?.tagName === 'SELECT') {
      if (setting === 'scaleMode') this.applyScaleMode(element.value);
      return;
    }
    if (!(target instanceof HTMLInputElement)) return;
    if (setting === 'opacity') {
      // 面板读数是 0–100 的百分比（与组件不透明度同一档），呈现层仍持有 0–1 的比值。
      const percent = Number(target.value);
      if (!Number.isFinite(percent)) return;
      const opacity = Math.round(Math.min(100, Math.max(0, percent))) / 100;
      this.#canvasPresentation.opacity = opacity;
      this.callbacks.onCanvasPresentationChange?.(this.#canvasPresentation);
      const root = target.getRootNode() as ShadowRoot | Document;
      for (const control of root.querySelectorAll<HTMLInputElement>(
        '[data-canvas-setting="opacity"]',
      )) {
        control.value = String(Math.round(opacity * 100));
      }
      return;
    }
    if (setting === 'backgroundAutoFill') {
      this.#canvasPresentation.backgroundAutoFill = target.checked;
    } else if (setting === 'disableComponentLoading') {
      this.#canvasPresentation.disableComponentLoading = target.checked;
    }
    this.callbacks.onCanvasPresentationChange?.(this.#canvasPresentation);
  }

  private applyQuickStyle(button: HTMLButtonElement, action: DesignerQuickStyleAction): void {
    const transaction = createDesignerQuickStyleTransaction(
      this.callbacks.getDocument(),
      this.callbacks.getInteraction(),
      this.callbacks.getCatalog(),
      action,
    );
    if (transaction === undefined) return;
    if (!transaction.ok) {
      this.callbacks.emitDiagnostics(transaction.diagnostics);
      return;
    }
    const result = this.callbacks.executeTransaction(transaction.value);
    if (result.ok) {
      for (const control of button.parentElement?.querySelectorAll<HTMLButtonElement>(
        `[data-quick-${button.dataset.quickStyle !== undefined ? 'style' : 'config'}]`,
      ) ?? []) {
        control.ariaPressed = String(control === button);
      }
    }
    this.report(result);
  }

  private applyImageDensity(button: HTMLButtonElement): void {
    const componentId = button.dataset.imageDensityComponentId ?? '';
    const density = Number(button.dataset.imageDensityAction);
    const transaction = createDesignerImageDensityTransaction(
      this.callbacks.getDocument(),
      componentId,
      this.callbacks.getImageNaturalSize?.(componentId),
      density,
    );
    if (!transaction.ok) {
      this.callbacks.emitDiagnostics(transaction.diagnostics);
      return;
    }
    if (transaction.value !== undefined) {
      this.report(this.callbacks.executeTransaction(transaction.value));
    }
  }

  private commitPropertyControl(target: EventTarget | null): boolean {
    const transaction = createPropertyTransaction(
      target,
      this.callbacks.getGeometryDocument?.() ?? this.callbacks.getDocument(),
      this.callbacks.getInteraction(),
      this.callbacks.getCatalog(),
    );
    if (transaction === undefined) return false;
    if (!transaction.ok) {
      this.rejectDraft(target, transaction.diagnostics);
      return true;
    }
    const result = this.callbacks.executeTransaction(transaction.value);
    setDraftValidity(target, result.ok);
    this.report(result);
    return true;
  }

  private executeOptionalTransaction(
    transaction: ScreenParseResult<ScreenDocumentTransaction> | undefined,
  ): void {
    if (transaction === undefined) return;
    if (transaction.ok) this.report(this.callbacks.executeTransaction(transaction.value));
    else this.callbacks.emitDiagnostics(transaction.diagnostics);
  }

  private executeDraftTransaction(
    target: EventTarget | null,
    transaction: ScreenParseResult<ScreenDocumentTransaction>,
  ): void {
    if (transaction.ok) {
      setDraftValidity(target, true);
      this.report(this.callbacks.executeTransaction(transaction.value));
    } else {
      this.rejectDraft(target, transaction.diagnostics);
    }
  }

  /**
   * 拒绝一次非法草稿：整栏按 canonical 文档重绘（恢复输入框里的旧值），
   * 再在重建后的同一控件上落字段级提示，最后走统一诊断通道。
   */
  private rejectDraft(target: EventTarget | null, diagnostics: readonly ScreenDiagnostic[]): void {
    const message = this.invalidDraftMessage(target);
    const source = target as HTMLElement | null;
    this.render(this.#properties);
    const control =
      this.#properties === undefined || source === null
        ? undefined
        : findDraftControl(this.#properties, source);
    if (control !== undefined) {
      setDraftValidity(control, false, message);
      control.focus({ preventScroll: true });
    } else {
      setDraftValidity(target, false, message);
    }
    this.callbacks.emitDiagnostics(diagnostics);
  }

  /** 数值字段的拒绝提示尽量带上声明范围；拿不到 schema 时退回通用文案。 */
  private invalidDraftMessage(target: EventTarget | null): string {
    const dataset = (target as { readonly dataset?: DOMStringMap } | null)?.dataset;
    if (dataset === undefined) return DESIGNER_UI_TEXT.panel.enterValidValue;
    const document = this.callbacks.getGeometryDocument?.() ?? this.callbacks.getDocument();
    const context = getDesignerInspectorContext(
      document,
      this.callbacks.getInteraction(),
      this.callbacks.getCatalog(),
    );
    const schema = draftControlSchema(dataset, context);
    if (schema?.kind !== 'number') return DESIGNER_UI_TEXT.panel.enterValidValue;
    const scale = dataset.opacityPercent === 'true' ? 100 : 1;
    const minimum = schema.minimum === undefined ? undefined : schema.minimum * scale;
    const maximum = schema.maximum === undefined ? undefined : schema.maximum * scale;
    if (minimum === undefined && maximum === undefined) {
      return DESIGNER_UI_TEXT.panel.enterValidValue;
    }
    return DESIGNER_UI_TEXT.panel.enterValidNumberRange(
      minimum !== undefined && maximum !== undefined
        ? `${minimum}–${maximum}`
        : minimum !== undefined
          ? `≥ ${minimum}`
          : `≤ ${maximum}`,
    );
  }

  private report(result: ScreenParseResult<ScreenDocument>): void {
    if (!result.ok) this.callbacks.emitDiagnostics(result.diagnostics);
  }
}

function quickStyleActionFromButton(
  button: HTMLButtonElement,
): DesignerQuickStyleAction | undefined {
  const kind = button.dataset.quickConfig;
  const value = button.dataset.quickConfigValue;
  if (kind === 'colors' && value !== undefined) return { kind, value };
  if (kind === 'text' && (value === '12' || value === '14' || value === '16')) {
    return { kind, value: Number(value) as 12 | 14 | 16 };
  }
  if (kind === 'info' && (value === 'simple' || value === 'common' || value === 'detailed')) {
    return { kind, value };
  }
  return undefined;
}

function isDesignerDraft(target: EventTarget | null): boolean {
  const dataset = (target as { readonly dataset?: DOMStringMap } | null)?.dataset;
  return (
    dataset !== undefined &&
    (dataset.property !== undefined ||
      dataset.prop !== undefined ||
      dataset.style !== undefined ||
      dataset.canvasProperty !== undefined ||
      dataset.canvasSetting !== undefined ||
      dataset.multiProperty !== undefined)
  );
}

function isTextArea(target: EventTarget | null): boolean {
  return (target as { readonly tagName?: string } | null)?.tagName === 'TEXTAREA';
}

function draftControlSchema(
  dataset: DOMStringMap,
  context: DesignerInspectorContext,
): BaseScreenMaterialPropSchema | undefined {
  if (context.kind !== 'single-material' && context.kind !== 'single-group') return undefined;
  if (dataset.style !== undefined) {
    return (
      context.manifest?.styleSchema.properties[dataset.style] ??
      BASE_SCREEN_RESERVED_STYLE_SCHEMAS[dataset.style]
    );
  }
  if (dataset.prop !== undefined) {
    return context.manifest?.propsSchema.properties[dataset.prop];
  }
  return undefined;
}

const DRAFT_DATASET_KEYS = [
  'property',
  'prop',
  'style',
  'canvasProperty',
  'canvasSetting',
  'multiProperty',
  'descriptorFieldId',
] as const;

/** 重绘后按同一稳定 dataset 键找回控件（不依赖元素顺序）。 */
function findDraftControl(container: HTMLElement, source: HTMLElement): HTMLElement | undefined {
  const sourceDataset = source.dataset;
  if (sourceDataset === undefined) return undefined;
  const key = DRAFT_DATASET_KEYS.find((name) => sourceDataset[name] !== undefined);
  if (key === undefined) return undefined;
  const value = sourceDataset[key];
  for (const control of container.querySelectorAll<HTMLElement>('input, select, textarea')) {
    if (control.tagName === source.tagName && control.dataset[key] === value) return control;
  }
  return undefined;
}

function invalidDraftDiagnostic(): ScreenDiagnostic {
  return {
    severity: 'error',
    code: 'CORE_COMMAND_INVALID',
    path: [],
    message: DESIGNER_UI_TEXT.panel.fieldValueInvalid,
  };
}

function setDraftValidity(
  target: EventTarget | null,
  valid: boolean,
  messageText: string = DESIGNER_UI_TEXT.panel.enterValidValue,
): void {
  if (
    !(target instanceof HTMLInputElement) &&
    !(target instanceof HTMLSelectElement) &&
    !(target instanceof HTMLTextAreaElement)
  ) {
    return;
  }
  target.ariaInvalid = String(!valid);
  // 控件可能嵌在调色板/滑杆这类组合控件里：先找字段容器，再退到直接父级。
  const container = target.closest<HTMLElement>('.designer-field') ?? target.parentElement;
  const message = container?.querySelector<HTMLElement>('[data-field-message]');
  if (message !== null && message !== undefined) {
    message.textContent = valid ? '' : messageText;
  }
}
