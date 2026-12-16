import type { ScreenDocument } from '@base-screen/contracts';
import {
  hitTestScreenComponents,
  isScreenComponentEffectivelyHidden,
  isScreenComponentEffectivelyLocked,
} from '@base-screen/core';
import type { BaseScreenTransformHandle } from '../../../common/operations/element/designer-transform.js';
import { selectedComponents } from '../../../common/operations/selection/designer-selection.js';
import { DesignerCreateGesture, type DesignerCreateTool } from './designer-create-gesture.js';
import { DesignerDragGesture } from './designer-drag-gesture.js';
import type { DesignerGestureCallbacks } from './designer-gesture-callbacks.js';
import { DesignerGestureEnvironment } from './designer-gesture-environment.js';
import { DesignerGroupEditingController } from './designer-group-editing-controller.js';
import { DesignerMarqueeGesture } from './designer-marquee-gesture.js';
import { DesignerTransformGesture } from './designer-transform-gesture.js';

export type { DesignerGestureCallbacks } from './designer-gesture-callbacks.js';

interface PanState {
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
}

/**
 * 极薄组件（分割线、1px 描边容器）的最小可点厚度，按屏幕像素计。
 *
 * 这些组件的 canonical 尺寸就是线的粗细（分割线默认 2px 高），DOM 命中带与内容一样大，
 * 缩放到 50% 后屏幕上不足 1px，几乎点不中。这里只在原生命中落空时用几何命中兜底，
 * 并把屏幕像素换算回画布单位，所以命中带在任何缩放级别都是同样的手感。
 */
const THIN_COMPONENT_HIT_MIN_THICKNESS_PX = 10;

/** Routes DOM events into focused drag, transform, marquee, create, and group-editing states. */
export class DesignerGestureController {
  #canvas: HTMLDivElement | undefined;
  #viewport: HTMLDivElement | undefined;
  #canvasListeners: readonly { readonly type: string; readonly listener: EventListener }[] = [];
  #viewportListeners: readonly { readonly type: string; readonly listener: EventListener }[] = [];
  #pan: PanState | undefined;
  readonly #environment: DesignerGestureEnvironment;
  readonly #drag: DesignerDragGesture;
  readonly #transform: DesignerTransformGesture;
  readonly #marquee: DesignerMarqueeGesture;
  readonly #create: DesignerCreateGesture;
  readonly #groupEditing: DesignerGroupEditingController;

  constructor(private readonly callbacks: DesignerGestureCallbacks) {
    this.#environment = new DesignerGestureEnvironment(callbacks);
    this.#drag = new DesignerDragGesture(callbacks, this.#environment);
    this.#transform = new DesignerTransformGesture(callbacks, this.#environment);
    this.#marquee = new DesignerMarqueeGesture(callbacks, this.#environment);
    this.#create = new DesignerCreateGesture(callbacks, this.#environment);
    this.#groupEditing = new DesignerGroupEditingController(callbacks);
  }

  get groupEditingParentId(): string | null {
    return this.#groupEditing.parentId;
  }

  get active(): boolean {
    return (
      this.#drag.active ||
      this.#transform.active ||
      this.#marquee.active ||
      this.#pan !== undefined ||
      this.#create.active
    );
  }

  connect(canvas: HTMLDivElement): void {
    if (this.#canvas === canvas) return;
    this.removeListeners(this.#canvas, this.#canvasListeners);
    this.#canvas = canvas;
    this.#environment.setCanvas(canvas);
    this.#canvasListeners = [
      { type: 'pointerdown', listener: (event) => this.onPointerDown(event as PointerEvent) },
      { type: 'pointermove', listener: (event) => this.onPointerMove(event as PointerEvent) },
      { type: 'pointerup', listener: (event) => this.onPointerUp(event as PointerEvent) },
      { type: 'pointercancel', listener: () => this.cancel() },
      { type: 'lostpointercapture', listener: () => this.cancel() },
      {
        type: 'dblclick',
        listener: (event) =>
          this.#groupEditing.onDoubleClick(event as MouseEvent, () =>
            this.topComponentHitId(event as MouseEvent),
          ),
      },
      { type: 'selectstart', listener: (event) => event.preventDefault() },
      { type: 'dragover', listener: (event) => this.#create.onDragOver(event as DragEvent) },
      { type: 'drop', listener: (event) => this.#create.onDrop(event as DragEvent) },
    ];
    for (const { type, listener } of this.#canvasListeners) canvas.addEventListener(type, listener);
  }

  connectViewport(viewport: HTMLDivElement): void {
    if (this.#viewport === viewport) return;
    this.removeListeners(this.#viewport, this.#viewportListeners);
    this.#viewport = viewport;
    this.#viewportListeners = [
      {
        type: 'pointerdown',
        listener: (event) => this.onViewportBackgroundPointerDown(event as PointerEvent),
      },
      {
        type: 'pointermove',
        listener: (event) => {
          if (!this.isCanvasEvent(event)) this.onPointerMove(event as PointerEvent);
        },
      },
      {
        type: 'pointerup',
        listener: (event) => {
          if (!this.isCanvasEvent(event)) this.onPointerUp(event as PointerEvent);
        },
      },
      {
        type: 'pointercancel',
        listener: (event) => {
          if (!this.isCanvasEvent(event)) this.cancel();
        },
      },
    ];
    for (const { type, listener } of this.#viewportListeners) {
      viewport.addEventListener(type, listener);
    }
  }

  disconnect(): void {
    this.cancel();
    this.removeListeners(this.#canvas, this.#canvasListeners);
    this.removeListeners(this.#viewport, this.#viewportListeners);
    this.#canvasListeners = [];
    this.#viewportListeners = [];
    this.#canvas = undefined;
    this.#viewport = undefined;
    this.#marquee.disconnect();
    this.#environment.setCanvas(undefined);
  }

  cancel(): void {
    this.#drag.cancel();
    this.#transform.cancel();
    this.#marquee.cancel();
    this.cancelPan();
    this.#create.cancel();
    this.#environment.clearSnapPreview();
  }

  exitGroupEditingContext(): boolean {
    return this.#groupEditing.exit();
  }

  canEnterGroupEditingContext(): boolean {
    return this.#groupEditing.canEnter();
  }

  canExitGroupEditingContext(): boolean {
    return this.#groupEditing.canExit();
  }

  enterGroupEditingContext(): boolean {
    return this.#groupEditing.enter();
  }

  private onPointerDown(event: PointerEvent): void {
    const target = event.target;
    const document = this.callbacks.getDocument();
    const canvas = this.#canvas;
    if (!(target instanceof Element) || document === undefined || canvas === undefined) return;
    if (!isPrimaryPointer(event)) return;
    event.preventDefault();
    this.callbacks.focusViewport?.();
    if (this.callbacks.isHandActive()) {
      this.startPan(event);
      return;
    }
    if (this.callbacks.getActiveTool() === 'zoom') {
      this.callbacks.zoomBy(event.shiftKey ? 1 / 1.2 : 1.2);
      return;
    }
    const create = this.#create.getTool();
    if (
      create !== undefined &&
      !this.isComponentOperableByCreateTool(document, target, event, create)
    ) {
      // 创建工具只操作同物料类型的图层：命中其他类型或锁定图层时按空白处理，
      // 直接在指针处开始绘制，避免文本/矩形/椭圆工具误选、误拖异类图层。
      this.#create.start(event, create);
      return;
    }
    const transformHandle = target.closest<HTMLElement>('[data-transform-handle]');
    if (transformHandle !== null) {
      this.#transform.start(
        event,
        transformHandle.dataset.transformHandle as BaseScreenTransformHandle,
      );
      return;
    }
    if (target.closest<HTMLElement>('[data-transform-rotate]') !== null) {
      this.#transform.start(event, undefined);
      return;
    }
    if (target.closest<HTMLElement>('[data-selection-grab]') !== null) {
      this.onSelectionPointerDown(event);
      return;
    }
    const material = target.closest<HTMLElement>('[data-base-screen-component-id]');
    const hitId =
      material?.dataset.baseScreenComponentId ?? this.thinComponentHitId(document, event);
    if (hitId === undefined) {
      this.#groupEditing.clear();
      this.#marquee.start(event, true);
      return;
    }
    const selectableId = this.#groupEditing.selectableComponentId(document, hitId);
    const component =
      selectableId === null
        ? undefined
        : document.components.find((item) => item.id === selectableId);
    if (component === undefined || isScreenComponentEffectivelyHidden(document, component.id)) {
      return;
    }
    if (isScreenComponentEffectivelyLocked(document, component.id)) {
      // 锁定组件不是画布选择目标，所以点它等同点空白：取消选中。渲染层不对锁定组件做
      // pointer-events 处理，一张铺满画布的锁定背景（大屏常见做法）会命中每一个"空白"点，
      // 若保持既有选择则永远无法取消选中。拖拽仍照常从它发起框选。
      //
      // 例外：Alt+单击。没有这条通路，铺满画布的锁定背景永远选不中，也就无从在右栏
      // 确认它是什么、或看到「已锁定」提示（右栏对锁定组件只读，这里只是让它可被查看）。
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        this.callbacks.reduceSelection({
          type: 'replace-selection',
          componentIds: [component.id],
          focusedComponentId: component.id,
        });
        return;
      }
      if (this.callbacks.getActiveTool() === 'select') this.#marquee.start(event, true);
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      this.callbacks.reduceSelection({ type: 'toggle-selection', componentId: component.id });
      return;
    }
    const interaction = this.callbacks.getInteraction();
    const selected = selectedComponents(document, interaction.selectedComponentIds);
    // 创建工具只能拖动同物料类型的图层：混选时把可操作集合收敛到本工具类型，
    // 避免拖动一个文本时把同时选中的矩形一起带走。
    const operable =
      create === undefined
        ? selected
        : selected.filter((item) => item.type === create.materialType);
    const components = operable.some((item) => item.id === component.id) ? operable : [component];
    if (
      components.length === 0 ||
      new Set(components.map((item) => item.parentId)).size !== 1 ||
      components.some((item) => isScreenComponentEffectivelyLocked(document, item.id))
    ) {
      return;
    }
    if (
      !interaction.selectedComponentIds.includes(component.id) ||
      components.length !== selected.length
    ) {
      this.callbacks.reduceSelection({
        type: 'replace-selection',
        componentIds: components.map((item) => item.id),
        focusedComponentId: component.id,
      });
    }
    event.preventDefault();
    this.#drag.start(event, components, false, component.id);
  }

  /**
   * 当前创建工具（文本/矩形/椭圆/图片）能否操作指针命中的图层。
   *
   * 命中必须解析到当前编辑层级下真正会被选中的那个图层（组内递归返回直接子级），
   * 且物料类型与工具一致、未锁定。返回 false 时按空白处理，开始绘制新组件；
   * 这样异类图层不会被选中或拖拽，锁定背景也不会吞掉整张画布的创建手势。
   */
  private isComponentOperableByCreateTool(
    document: ScreenDocument,
    target: Element,
    event: PointerEvent,
    create: DesignerCreateTool,
  ): boolean {
    const material = target.closest<HTMLElement>('[data-base-screen-component-id]');
    const hitId =
      material?.dataset.baseScreenComponentId ?? this.thinComponentHitId(document, event);
    if (hitId === undefined) return false;
    const selectableId = this.#groupEditing.selectableComponentId(document, hitId);
    if (selectableId === null) return false;
    const component = document.components.find((item) => item.id === selectableId);
    return (
      component !== undefined &&
      component.type === create.materialType &&
      !isScreenComponentEffectivelyLocked(document, component.id)
    );
  }

  /** 指针位置下最上层的可见组件（几何命中，不看 DOM）。 */
  private topComponentHitId(event: MouseEvent): string | undefined {
    const document = this.callbacks.getDocument();
    if (document === undefined || this.#canvas === undefined) return undefined;
    return hitTestScreenComponents(document, this.#environment.canvasPoint(event))[0];
  }

  /**
   * DOM 命中落空时的极薄组件兜底命中：返回指针落在最小厚度命中带内的最上层组件。
   *
   * 只在指针连"严格命中"都落空时才补命中带。若严格命中非空，说明指针本来就在某个组件
   * 矩形里而 DOM 没命中它（覆盖层、pointer-events 关闭等），这时保持既有的空白语义，
   * 不越过 DOM 去抢这次点击。所以正常尺寸组件的点击行为、框选起点与"点空白取消选中"
   * 都不变，只有真正落在组件矩形之外的近邻点击才会命中薄组件。
   */
  private thinComponentHitId(document: ScreenDocument, event: PointerEvent): string | undefined {
    const zoom = this.callbacks.getViewport().zoom;
    if (!(zoom > 0)) return undefined;
    const point = this.#environment.canvasPoint(event);
    if (hitTestScreenComponents(document, point).length > 0) return undefined;
    const [id] = hitTestScreenComponents(document, point, {
      minimumThickness: THIN_COMPONENT_HIT_MIN_THICKNESS_PX / zoom,
    });
    return id;
  }

  private onSelectionPointerDown(event: PointerEvent): void {
    const document = this.callbacks.getDocument();
    if (document === undefined || this.#canvas === undefined) return;
    if (event.ctrlKey || event.metaKey) {
      const hitId = hitTestScreenComponents(document, this.#environment.canvasPoint(event))[0];
      const selectableId =
        hitId === undefined ? null : this.#groupEditing.selectableComponentId(document, hitId);
      if (selectableId !== null) {
        this.callbacks.reduceSelection({ type: 'toggle-selection', componentId: selectableId });
      }
      return;
    }
    const components = selectedComponents(
      document,
      this.callbacks.getInteraction().selectedComponentIds,
    );
    if (
      components.length === 0 ||
      new Set(components.map((item) => item.parentId)).size !== 1 ||
      components.some((item) => isScreenComponentEffectivelyLocked(document, item.id))
    ) {
      return;
    }
    event.preventDefault();
    // 多选框的抓取层盖在组件上：同样按指针下的成员收敛，点选即回到单选。
    const hitId = hitTestScreenComponents(document, this.#environment.canvasPoint(event))[0];
    const clickComponentId =
      hitId === undefined ? undefined : this.#groupEditing.selectableComponentId(document, hitId);
    this.#drag.start(event, components, true, clickComponentId ?? undefined);
  }

  private onPointerMove(event: PointerEvent): void {
    if (this.#pan !== undefined && event.pointerId === this.#pan.pointerId) {
      this.callbacks.panBy({
        x: event.clientX - this.#pan.startClientX,
        y: event.clientY - this.#pan.startClientY,
      });
      this.#pan = { ...this.#pan, startClientX: event.clientX, startClientY: event.clientY };
      return;
    }
    if (this.#create.move(event)) return;
    if (this.#marquee.move(event)) return;
    if (this.#transform.move(event)) return;
    this.#drag.move(event);
  }

  private onPointerUp(event: PointerEvent): void {
    if (this.#pan !== undefined && event.pointerId === this.#pan.pointerId) {
      this.cancelPan();
      return;
    }
    if (this.#create.finish(event)) return;
    if (
      this.#marquee.finish(event, this.#groupEditing.validParentId(this.callbacks.getDocument()))
    ) {
      return;
    }
    if (this.#transform.finish(event)) return;
    this.#drag.finish(event);
  }

  private cancelPan(): void {
    if (this.#pan === undefined) return;
    this.#environment.releasePointer(this.#pan.pointerId);
    this.#pan = undefined;
    this.callbacks.setPanning?.(false);
    this.#environment.clearSnapPreview();
  }

  private onViewportBackgroundPointerDown(event: PointerEvent): void {
    const target = event.target;
    const canvas = this.#canvas;
    if (
      !isPrimaryPointer(event) ||
      !(target instanceof Element) ||
      canvas === undefined ||
      canvas.contains(target) ||
      isViewportControl(target)
    ) {
      return;
    }
    if (this.callbacks.isHandActive()) {
      this.startPan(event);
      return;
    }
    if (this.callbacks.getInteraction().selectedComponentIds.length === 0) return;
    this.#groupEditing.clear();
    this.callbacks.reduceSelection({ type: 'clear-selection' });
  }

  private startPan(event: PointerEvent): void {
    event.preventDefault();
    this.callbacks.focusViewport?.();
    this.#environment.capturePointer(event.pointerId);
    this.#pan = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
    };
    this.callbacks.setPanning?.(true);
  }

  private isCanvasEvent(event: Event): boolean {
    return (
      this.#canvas !== undefined &&
      event.target !== null &&
      this.#canvas.contains(event.target as Node)
    );
  }

  private removeListeners(
    target: HTMLDivElement | undefined,
    listeners: readonly { readonly type: string; readonly listener: EventListener }[],
  ): void {
    if (target === undefined) return;
    for (const { type, listener } of listeners) target.removeEventListener(type, listener);
  }
}

function isPrimaryPointer(event: PointerEvent): boolean {
  return event.button === undefined || event.button === 0;
}

/** 叠在视窗上的独立控件（离屏箭头、坐标/尺寸输入）优先消费指针，不触发平移或清选区。 */
function isViewportControl(target: Element): boolean {
  return (
    target.closest('[data-offscreen-arrow]') !== null ||
    target.closest('form, button, input, textarea, select') !== null
  );
}
