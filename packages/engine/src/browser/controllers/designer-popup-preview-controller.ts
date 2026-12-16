import type { ScreenDocument, ScreenJsonObject } from '@base-screen/contracts';
import type { ScreenBlueprintCanvasEffect } from '@base-screen/core';
import type {
  BaseScreenCanvasChange,
  BaseScreenMaterialEvent,
  BaseScreenRenderer,
} from '@base-screen/renderer';
import {
  listDesignerPopupComponentIds,
  projectDesignerBlueprintDocument,
} from '../../common/session/designer-artboard.js';

export interface DesignerPopupPreviewCallbacks {
  /** 建一个只给弹框预览用的渲染器（预览模式、可交互），挂在 `root` 上。 */
  readonly createRenderer: (
    root: HTMLElement,
    onMaterialEvent: (event: BaseScreenMaterialEvent) => void,
    onCanvasChange: (change: BaseScreenCanvasChange) => void,
  ) => BaseScreenRenderer | undefined;
  /** 渲染器的身份（物料目录）：变化时丢弃旧渲染器、按新目录重建。 */
  readonly getRendererKey: () => unknown;
  /** 完整文档（含全部从画布），不是当前画板视图。 */
  readonly getDocument: () => ScreenDocument | undefined;
  /** 状态栏「事件」开着且正在编辑主画布或页面时才预览弹框。 */
  readonly isEnabled: () => boolean;
  /** 弹框里的组件事件：走与画布组件同一条蓝图分派。 */
  readonly onMaterialEvent: (event: BaseScreenMaterialEvent, scopeId?: string) => void;
  /** 弹框真正打开 / 关闭后回调：用于分派「已打开 / 已关闭」。 */
  readonly onPopupChange: (change: Extract<BaseScreenCanvasChange, { type: 'canvas' }>) => void;
}

/** 等关闭动画（160ms）放完再收起预览层。 */
const HIDE_DELAY_MS = 200;

/**
 * 设计态弹框预览：按当前蓝图作用域投影独立文档，使局部页面中的蓝图也能打开同域弹框。
 * 预览层里的指针与键盘事件不再冒泡到设计器，避免触发框选、删除等编辑操作。
 */
export class DesignerPopupPreviewController {
  #host: HTMLElement | undefined;
  #root: HTMLElement | undefined;
  #renderer: BaseScreenRenderer | undefined;
  #rendererKey: unknown;
  #scopeId: string | undefined;
  #variables: ScreenJsonObject = {};
  #open = new Set<string>();
  #rendered: ScreenDocument | undefined;
  #renderedScopeId: string | undefined;
  #source: ScreenDocument | undefined;
  #hideTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #removers: (() => void)[] = [];

  constructor(private readonly callbacks: DesignerPopupPreviewCallbacks) {}

  connect(host: HTMLElement, root: HTMLElement): void {
    if (this.#host === host && this.#root === root) return;
    this.release();
    this.#host = host;
    this.#root = root;
    host.hidden = true;
    const stop = (event: Event): void => event.stopPropagation();
    for (const type of [
      'pointerdown',
      'pointerup',
      'click',
      'dblclick',
      'contextmenu',
      'keydown',
      'keyup',
    ]) {
      host.addEventListener(type, stop);
      this.#removers.push(() => host.removeEventListener(type, stop));
    }
  }

  release(): void {
    this.#clearHideTimer();
    for (const remove of this.#removers.splice(0)) remove();
    this.#renderer?.dispose();
    this.#renderer = undefined;
    this.#host = undefined;
    this.#root = undefined;
    this.#rendered = undefined;
    this.#renderedScopeId = undefined;
    this.#source = undefined;
    this.#scopeId = undefined;
    this.#open.clear();
  }

  get active(): boolean {
    return this.#open.size > 0;
  }

  /** 蓝图分派结果落地：先同步变量与当前作用域文档，再执行弹框开合。 */
  apply(
    effects: readonly ScreenBlueprintCanvasEffect[],
    variables: ScreenJsonObject,
    scopeId?: string,
  ): void {
    this.#variables = variables;
    if (this.#scopeId !== scopeId) {
      this.#clearHideTimer();
      this.#renderer?.resetBlueprintVisibility();
      this.#open.clear();
      if (this.#host !== undefined) this.#host.hidden = true;
      this.#scopeId = scopeId;
      this.#rendered = undefined;
      this.#renderedScopeId = undefined;
    }
    if (effects.length === 0) {
      if (this.active) this.#render();
      return;
    }
    if (!this.callbacks.isEnabled()) return;
    const renderer = this.#ensureRenderer();
    if (renderer === undefined || !this.#render()) return;
    renderer.applyBlueprintCanvasEffects(effects);
  }

  /** 文档编辑、关掉「事件」、切到弹框画板时：全部关闭，不发通知。 */
  reset(): void {
    this.#clearHideTimer();
    this.#renderer?.resetBlueprintVisibility();
    this.#open.clear();
    if (this.#host !== undefined) this.#host.hidden = true;
  }

  #ensureRenderer(): BaseScreenRenderer | undefined {
    const key = this.callbacks.getRendererKey();
    if (this.#renderer !== undefined && this.#rendererKey === key) return this.#renderer;
    this.#renderer?.dispose();
    this.#renderer = undefined;
    this.#rendered = undefined;
    this.#renderedScopeId = undefined;
    this.#open.clear();
    const root = this.#root;
    if (root === undefined) return undefined;
    this.#rendererKey = key;
    this.#renderer = this.callbacks.createRenderer(
      root,
      (event) => this.callbacks.onMaterialEvent(event, this.#scopeId),
      (change) => this.#onChange(change),
    );
    return this.#renderer;
  }

  /**
   * 弹框预览只包含当前 Scope 的弹框与组件，画布背景透明。局部 Scope 先投影为普通文档，
   * 避免把其他作用域的弹框和组件挂到同一个预览层。
   */
  #render(): boolean {
    const renderer = this.#renderer;
    const source = this.callbacks.getDocument();
    if (renderer === undefined || source === undefined) return false;
    if (
      source !== this.#source ||
      this.#rendered === undefined ||
      this.#renderedScopeId !== this.#scopeId
    ) {
      this.#source = source;
      const scopeCanvas =
        this.#scopeId === undefined
          ? undefined
          : (source.subCanvases ?? []).find((canvas) => canvas.scopeId === this.#scopeId);
      const projected =
        this.#scopeId === undefined
          ? projectRootDocument(source)
          : scopeCanvas === undefined
            ? { ...source, components: [], subCanvases: [], canvasScopes: [] }
            : projectDesignerBlueprintDocument(source, scopeCanvas.id);
      const inside = listDesignerPopupComponentIds(projected);
      this.#rendered = {
        ...projected,
        canvas: {
          width: projected.canvas.width,
          height: projected.canvas.height,
          backgroundColor: 'transparent',
        },
        components: projected.components.filter((component) => inside.has(component.id)),
        blueprint: { nodes: [], edges: [] },
      };
      const { startCanvasId: _start, ...rest } = this.#rendered;
      const popups = (projected.subCanvases ?? []).filter((canvas) => canvas.display === 'popup');
      this.#rendered = { ...rest, subCanvases: popups, canvasScopes: [] };
      this.#renderedScopeId = this.#scopeId;
    }
    const variables = renderer.setVariables(this.#variables);
    if (!variables.ok) return false;
    return renderer.render(this.#rendered, { trigger: 'variable' }).ok;
  }

  #onChange(change: BaseScreenCanvasChange): void {
    if (change.type !== 'canvas' || change.display !== 'popup') return;
    if (change.open) this.#open.add(change.canvasId);
    else this.#open.delete(change.canvasId);
    const host = this.#host;
    if (host !== undefined) {
      this.#clearHideTimer();
      if (this.#open.size > 0) host.hidden = false;
      else {
        this.#hideTimer = setTimeout(() => {
          this.#hideTimer = undefined;
          if (this.#open.size === 0 && this.#host !== undefined) this.#host.hidden = true;
        }, HIDE_DELAY_MS);
      }
    }
    const scopedChange =
      change.scopeId === undefined && this.#scopeId !== undefined
        ? { ...change, scopeId: this.#scopeId }
        : change;
    this.callbacks.onPopupChange(scopedChange);
  }

  #clearHideTimer(): void {
    if (this.#hideTimer === undefined) return;
    clearTimeout(this.#hideTimer);
    this.#hideTimer = undefined;
  }
}
function projectRootDocument(document: ScreenDocument): ScreenDocument {
  const scopeByComponent = componentScopeIndex(document);
  const { canvasScopes: _scopes, ...rootDocument } = document;
  return {
    ...rootDocument,
    components: document.components.filter(
      (component) => scopeByComponent.get(component.id) === undefined,
    ),
    subCanvases: (document.subCanvases ?? []).filter((canvas) => canvas.scopeId === undefined),
    canvasScopes: [],
  };
}

function componentScopeIndex(document: ScreenDocument): Map<string, string | undefined> {
  const byId = new Map(document.components.map((component) => [component.id, component]));
  const cache = new Map<string, string | undefined>();
  const resolve = (id: string, visiting = new Set<string>()): string | undefined => {
    if (cache.has(id)) return cache.get(id);
    const component = byId.get(id);
    if (component === undefined || visiting.has(id)) return undefined;
    if (component.parentId === null) {
      cache.set(id, component.scopeId);
      return component.scopeId;
    }
    visiting.add(id);
    const scopeId = resolve(component.parentId, visiting);
    visiting.delete(id);
    cache.set(id, scopeId);
    return scopeId;
  };
  for (const component of document.components) resolve(component.id);
  return cache;
}
