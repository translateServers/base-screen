import type { ScreenDocument, ScreenJsonValue, ScreenParseResult } from '@base-screen/contracts';
import type { ScreenBlueprintCanvasEffect } from '@base-screen/core';
import type { BaseScreenCanvasChange } from '@base-screen/renderer';
import type { DesignerArtboardId } from '../../common/session/designer-artboard.js';

export interface DesignerPagePreviewCallbacks {
  /** 完整文档（含全部从画布）。 */
  readonly getDocument: () => ScreenDocument | undefined;
  readonly getArtboard: () => DesignerArtboardId;
  readonly setArtboard: (artboard: DesignerArtboardId) => ScreenParseResult<null>;
  /** 编辑主画布时垫在下面的页面（设计态的「当前页」）。 */
  readonly getPreviewPage: () => string | null;
  readonly setPreviewPage: (pageId: string) => void;
  /** 状态栏「事件」开着且当前不是弹框画板时才切页。 */
  readonly isEnabled: () => boolean;
  /** 切页完成后按顺序回调（旧页离开 → 新页进入 → 页面已切换），用于分派蓝图事件。 */
  readonly onChange: (change: BaseScreenCanvasChange) => void;
}

/**
 * 设计态的页面切换：「事件」开着时，蓝图里的「打开页面 / 上一页 / 下一页 / 返回」
 * 与查看器一样换页，弹框仍由弹框预览层呈现。导航历史、目标页面和发出的事件都按作用域隔离。
 */
export class DesignerPagePreviewController {
  readonly #history = new Map<string, string[]>();
  #queue: Array<{ readonly effect: ScreenBlueprintCanvasEffect; readonly scopeId?: string }> = [];
  #scheduled = false;

  constructor(private readonly callbacks: DesignerPagePreviewCallbacks) {}

  apply(effects: readonly ScreenBlueprintCanvasEffect[], scopeId?: string): void {
    if (!this.callbacks.isEnabled()) return;
    const pages = this.#pageIds(scopeId);
    const relevant = effects.filter(
      (effect) => effect.type === 'page-navigation' || pages.includes(effect.canvasId),
    );
    if (relevant.length === 0) return;
    this.#queue.push(
      ...relevant.map((effect) => ({ effect, ...(scopeId === undefined ? {} : { scopeId }) })),
    );
    if (this.#scheduled) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      const queue = this.#queue;
      this.#queue = [];
      for (const item of queue) this.#run(item.effect, item.scopeId);
    });
  }

  /** 关掉「事件」或替换文档时清空返回历史。 */
  reset(): void {
    this.#history.clear();
    this.#queue = [];
  }

  #run(effect: ScreenBlueprintCanvasEffect, scopeId: string | undefined): void {
    if (!this.callbacks.isEnabled()) return;
    const pages = this.#pageIds(scopeId);
    const current = this.#currentPage(pages);
    const history = this.#historyFor(scopeId);
    if (effect.type === 'page-navigation') {
      if (effect.operation === 'back') {
        const previous = history.pop();
        if (previous !== undefined) this.#go(previous, undefined, false, scopeId);
        return;
      }
      const index = current === null ? -1 : pages.indexOf(current);
      const target = pages[effect.operation === 'next' ? index + 1 : index - 1];
      if (target !== undefined) this.#go(target, undefined, true, scopeId);
      return;
    }
    const open =
      effect.operation === 'open'
        ? true
        : effect.operation === 'close'
          ? false
          : effect.canvasId !== current;
    if (open) {
      this.#go(effect.canvasId, effect.payload, true, scopeId);
    } else if (effect.canvasId === current) {
      const previous = history.pop();
      if (previous !== undefined) this.#go(previous, undefined, false, scopeId);
    }
  }

  #go(
    pageId: string,
    payload: ScreenJsonValue | undefined,
    remember: boolean,
    scopeId: string | undefined,
  ): void {
    const pages = this.#pageIds(scopeId);
    const from = this.#currentPage(pages);
    if (pageId === from || !pages.includes(pageId)) return;
    if (this.callbacks.getArtboard() === null) {
      this.callbacks.setPreviewPage(pageId);
    } else {
      const result = this.callbacks.setArtboard(pageId);
      if (!result.ok) return;
    }
    if (from !== null && remember) this.#historyFor(scopeId).push(from);
    const scoped = scopeId === undefined ? {} : { scopeId };
    if (from !== null) {
      this.callbacks.onChange({
        type: 'canvas',
        canvasId: from,
        ...scoped,
        display: 'page',
        open: false,
        reason: 'blueprint',
      });
    }
    this.callbacks.onChange({
      type: 'canvas',
      canvasId: pageId,
      ...scoped,
      display: 'page',
      open: true,
      reason: 'blueprint',
      ...(payload === undefined ? {} : { payload }),
    });
    this.callbacks.onChange({
      type: 'page-changed',
      from,
      to: pageId,
      ...scoped,
      reason: 'blueprint',
    });
  }

  #pageIds(scopeId: string | undefined): string[] {
    return (this.callbacks.getDocument()?.subCanvases ?? [])
      .filter((canvas) => canvas.display === 'page' && canvas.scopeId === scopeId)
      .map((canvas) => canvas.id);
  }

  #currentPage(pages: readonly string[]): string | null {
    const artboard = this.callbacks.getArtboard();
    if (artboard === null) {
      const preview = this.callbacks.getPreviewPage();
      return preview !== null && pages.includes(preview) ? preview : null;
    }
    return pages.includes(artboard) ? artboard : null;
  }

  #historyFor(scopeId: string | undefined): string[] {
    const key = scopeId ?? 'screen';
    let history = this.#history.get(key);
    if (history === undefined) {
      history = [];
      this.#history.set(key, history);
    }
    return history;
  }
}
