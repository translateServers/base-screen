import type { ScreenCanvasScope, ScreenDocument, ScreenJsonValue } from '@base-screen/contracts';
import type { ScreenBlueprintCanvasEffect } from '@base-screen/core';
import {
  type BaseScreenCanvasChangeReason,
  SubCanvasController,
  type SubCanvasControllerOptions,
} from './sub-canvas-layer.js';

type ComponentScopeIndex = ReadonlyMap<string, string | undefined>;

const EMPTY_BLUEPRINT = { nodes: [], edges: [] } as const;

/**
 * 根控制器 + 每个组件局部作用域自己的控制器树。
 * 各节点独立维护页面历史、弹框层、焦点/inert 与蓝图事件域；只有渲染器把活动节点的组件并入同一批候选。
 */
export class CanvasScopeController {
  readonly #root: ScopeRuntime;
  readonly #enabled: boolean;
  #document: ScreenDocument | undefined;
  #scopeById = new Map<string, ScreenCanvasScope>();
  #componentScope = new Map<string, string | undefined>();
  #started = false;

  constructor(options: SubCanvasControllerOptions) {
    this.#enabled = options.enabled;
    this.#root = new ScopeRuntime(undefined, options, options.root);
  }

  get currentPage(): string | null {
    return this.#root.controller.currentPage;
  }

  prepare(document: ScreenDocument): void {
    this.#document = document;
    this.#scopeById = new Map((document.canvasScopes ?? []).map((scope) => [scope.id, scope]));
    this.#componentScope = componentScopeIndex(document);
    this.#root.prepare(document, this.#scopeById, this.#componentScope, true, this.#enabled);
  }

  visibleDocument(document: ScreenDocument): ScreenDocument {
    // Designer artboards already project one local canvas and hide/lock everything outside it.
    // Flatten scopes for this design render instead of projecting the runtime root scope.
    if (!this.#enabled) return document;
    const components = this.#root.visibleComponents();
    return components.length === document.components.length
      ? document
      : { ...document, components };
  }

  containerFor(componentId: string): HTMLElement | undefined {
    if (!this.#enabled) return undefined;
    return this.#root.containerFor(componentId, this.#componentScope.get(componentId));
  }

  syncInert(): void {
    if (!this.#enabled) return;
    this.#root.syncInert();
  }

  syncAfterRender(
    isComponentVisible: (componentId: string) => boolean,
    stackOrder: ReadonlyMap<string, number>,
  ): void {
    if (!this.#enabled || this.#document === undefined) return;
    this.#root.syncAfterRender(this.#document, isComponentVisible, stackOrder, this.#started);
  }

  apply(effects: readonly ScreenBlueprintCanvasEffect[], scopeId?: string): void {
    this.#root.findScope(scopeId)?.controller.apply(effects);
  }

  open(
    canvasId: string,
    payload: ScreenJsonValue | undefined,
    reason: BaseScreenCanvasChangeReason,
    scopeId?: string,
  ): boolean {
    const runtime =
      scopeId === undefined ? this.#root.findCanvas(canvasId) : this.#root.findScope(scopeId);
    return runtime?.controller.open(canvasId, payload, reason) ?? false;
  }

  close(canvasId: string, reason: BaseScreenCanvasChangeReason, scopeId?: string): boolean {
    const runtime =
      scopeId === undefined ? this.#root.findCanvas(canvasId) : this.#root.findScope(scopeId);
    return runtime?.controller.close(canvasId, reason) ?? false;
  }

  isOpen(canvasId: string, scopeId?: string): boolean {
    const runtime =
      scopeId === undefined ? this.#root.findCanvas(canvasId) : this.#root.findScope(scopeId);
    return runtime?.controller.isOpen(canvasId) ?? false;
  }

  announceStartPage(): void {
    this.#started = true;
    this.#root.announceStartPage(true);
  }

  reset(): void {
    this.#root.reset();
    this.#started = false;
  }

  dispose(): void {
    this.#root.dispose();
    this.#document = undefined;
    this.#scopeById.clear();
    this.#componentScope.clear();
    this.#started = false;
  }
}

class ScopeRuntime {
  readonly controller: SubCanvasController;
  readonly #children = new Map<string, ScopeRuntime>();
  #document: ScreenDocument | undefined;
  #visible: ScreenDocument | undefined;
  #scope: ScreenCanvasScope | undefined;
  #active = true;
  readonly #options: SubCanvasControllerOptions;

  constructor(
    readonly scopeId: string | undefined,
    options: SubCanvasControllerOptions,
    readonly root: HTMLElement,
  ) {
    this.#options = options;
    this.controller = new SubCanvasController({
      ...options,
      root,
      onChange: (change) => {
        options.onChange?.(scopeId === undefined ? change : { ...change, scopeId });
      },
    });
  }

  prepare(
    document: ScreenDocument,
    scopes: ReadonlyMap<string, ScreenCanvasScope>,
    componentScope: ComponentScopeIndex,
    active: boolean,
    includeScopes = true,
  ): void {
    this.#document = includeScopes
      ? projectDocument(document, this.scopeId, scopes, componentScope)
      : document;
    this.#scope = this.scopeId === undefined ? undefined : scopes.get(this.scopeId);
    this.#active = active;
    if (this.#scope !== undefined) {
      this.root.style.width = `${this.#scope.canvas.width}px`;
      this.root.style.height = `${this.#scope.canvas.height}px`;
    }
    this.controller.prepare(this.#document);
    this.#visible = this.controller.visibleDocument(this.#document);

    if (!includeScopes) {
      for (const child of this.#children.values()) child.dispose();
      this.#children.clear();
      return;
    }

    const directScopes = [...scopes.values()].filter(
      (scope) => componentScope.get(scope.ownerComponentId) === this.scopeId,
    );
    const directIds = new Set(directScopes.map((scope) => scope.id));
    for (const [id, child] of this.#children) {
      if (directIds.has(id)) continue;
      child.dispose();
      this.#children.delete(id);
    }
    for (const scope of directScopes) {
      const owner = document.components.find(
        (component) => component.id === scope.ownerComponentId,
      );
      if (owner === undefined) continue;
      let child = this.#children.get(scope.id);
      if (child === undefined) {
        const childRoot = documentCanvasRoot(this.root.ownerDocument, scope.id);
        child = new ScopeRuntime(scope.id, this.#options, childRoot);
        this.#children.set(scope.id, child);
      }
      const ownerVisible =
        active &&
        this.#visible.components.some((component) => component.id === scope.ownerComponentId);
      child.updateRootFrame(
        owner,
        scope,
        this.controller.containerFor(owner.id) ?? this.root,
        undefined,
      );
      child.prepare(document, scopes, componentScope, ownerVisible && !owner.status.hidden);
      child.root.style.display = ownerVisible && !owner.status.hidden ? 'block' : 'none';
    }
  }

  visibleComponents(): ScreenDocument['components'][number][] {
    const components = [...(this.#visible?.components ?? [])];
    for (const child of this.#children.values()) {
      const scope = child.#scope;
      if (
        scope !== undefined &&
        components.some((component) => component.id === scope.ownerComponentId) &&
        child.#active
      ) {
        components.push(...child.visibleComponents());
      }
    }
    return components;
  }

  containerFor(componentId: string, componentScope: string | undefined): HTMLElement | undefined {
    if (componentScope === this.scopeId) return this.controller.containerFor(componentId);
    for (const child of this.#children.values()) {
      const container = child.containerFor(componentId, componentScope);
      if (container !== undefined) return container;
    }
    return undefined;
  }

  findScope(scopeId: string | undefined): ScopeRuntime | undefined {
    if (scopeId === this.scopeId) return this;
    for (const child of this.#children.values()) {
      const found = child.findScope(scopeId);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  findCanvas(canvasId: string): ScopeRuntime | undefined {
    if (this.#document?.subCanvases?.some((canvas) => canvas.id === canvasId)) return this;
    for (const child of this.#children.values()) {
      const found = child.findCanvas(canvasId);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  announceStartPage(parentVisible: boolean): void {
    if (!parentVisible || !this.#active) return;
    this.controller.announceStartPage();
    for (const child of this.#children.values()) {
      const ownerId = child.#scope?.ownerComponentId;
      const ownerVisible =
        ownerId !== undefined && this.#visible?.components.some((c) => c.id === ownerId);
      child.announceStartPage(
        ownerVisible === true &&
          !this.#document?.components.find((c) => c.id === ownerId)?.status.hidden,
      );
    }
  }

  syncAfterRender(
    document: ScreenDocument,
    isComponentVisible: (componentId: string) => boolean,
    stackOrder: ReadonlyMap<string, number>,
    started: boolean,
  ): void {
    for (const child of this.#children.values()) {
      const scope = child.#scope;
      const owner =
        scope === undefined
          ? undefined
          : document.components.find((item) => item.id === scope.ownerComponentId);
      if (scope === undefined || owner === undefined) continue;
      const ownerVisible =
        this.#active &&
        this.#visible?.components.some((item) => item.id === owner.id) === true &&
        isComponentVisible(owner.id);
      const parent = this.controller.containerFor(owner.id) ?? this.root;
      child.updateRootFrame(owner, scope, parent, stackOrder.get(owner.id));
      child.root.style.display = ownerVisible ? 'block' : 'none';
      const changedToActive = ownerVisible && !child.#active;
      child.#active = ownerVisible;
      if (changedToActive && started) child.announceStartPage(true);
      child.syncAfterRender(document, isComponentVisible, stackOrder, started);
    }
    this.controller.syncInert();
  }

  syncInert(): void {
    this.controller.syncInert();
    for (const child of this.#children.values()) child.syncInert();
  }

  reset(): void {
    this.controller.reset();
    this.#active = this.scopeId === undefined;
    for (const child of this.#children.values()) child.reset();
  }

  dispose(): void {
    for (const child of this.#children.values()) child.dispose();
    this.#children.clear();
    this.controller.dispose();
    if (this.scopeId !== undefined) this.root.remove();
    this.#document = undefined;
    this.#visible = undefined;
    this.#scope = undefined;
  }

  private updateRootFrame(
    owner: ScreenDocument['components'][number],
    scope: ScreenCanvasScope,
    parent: HTMLElement | undefined,
    stackIndex: number | undefined,
  ): void {
    const sx = owner.size.width / scope.canvas.width;
    const sy = owner.size.height / scope.canvas.height;
    this.root.style.position = 'absolute';
    this.root.style.left = `${owner.position.x + (owner.size.width - scope.canvas.width) / 2}px`;
    this.root.style.top = `${owner.position.y + (owner.size.height - scope.canvas.height) / 2}px`;
    this.root.style.width = `${scope.canvas.width}px`;
    this.root.style.height = `${scope.canvas.height}px`;
    this.root.style.overflow = 'hidden';
    this.root.style.transformOrigin = 'center';
    this.root.style.transform = `rotate(${owner.rotation}deg) scale(${sx}, ${sy})`;
    this.root.style.zIndex = String((stackIndex ?? owner.zIndex) + 0.25);
    this.root.style.pointerEvents = 'auto';
    if (parent !== undefined && this.root.parentElement !== parent) parent.appendChild(this.root);
    else if (parent !== undefined) parent.appendChild(this.root);
  }
}

function projectDocument(
  document: ScreenDocument,
  scopeId: string | undefined,
  scopes: ReadonlyMap<string, ScreenCanvasScope>,
  componentScope: ComponentScopeIndex,
): ScreenDocument {
  const scope = scopeId === undefined ? undefined : scopes.get(scopeId);
  const subCanvases = (document.subCanvases ?? []).filter((canvas) => canvas.scopeId === scopeId);
  const baseDocument = scope === undefined ? document : withoutStartCanvasId(document);
  return {
    ...baseDocument,
    canvas: scope?.canvas ?? document.canvas,
    components: document.components.filter(
      (component) => componentScope.get(component.id) === scopeId,
    ),
    subCanvases,
    ...(scope === undefined
      ? {}
      : {
          ...(scope.startCanvasId === undefined ? {} : { startCanvasId: scope.startCanvasId }),
          blueprint: scope.blueprint ?? EMPTY_BLUEPRINT,
        }),
    canvasScopes: [],
  };
}

function withoutStartCanvasId(document: ScreenDocument): ScreenDocument {
  const { startCanvasId: _startCanvasId, ...rest } = document;
  return rest;
}
function componentScopeIndex(document: ScreenDocument): Map<string, string | undefined> {
  const byId = new Map(document.components.map((component) => [component.id, component]));
  const cache = new Map<string, string | undefined>();
  const resolve = (id: string, visiting = new Set<string>()): string | undefined => {
    const cached = cache.get(id);
    if (cache.has(id)) return cached;
    const component = byId.get(id);
    if (component === undefined || visiting.has(id)) return undefined;
    if (component.parentId === null) {
      cache.set(id, component.scopeId);
      return component.scopeId;
    }
    visiting.add(id);
    const result = resolve(component.parentId, visiting);
    visiting.delete(id);
    cache.set(id, result);
    return result;
  };
  for (const component of document.components) resolve(component.id);
  return cache;
}

function documentCanvasRoot(ownerDocument: Document, scopeId: string): HTMLElement {
  const root = ownerDocument.createElement('div');
  root.dataset.baseScreenCanvasScope = scopeId;
  root.style.display = 'none';
  return root;
}
