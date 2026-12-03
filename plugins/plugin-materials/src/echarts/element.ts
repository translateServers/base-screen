import {
  BASE_SCREEN_MATERIAL_EVENT,
  type BaseScreenChartData,
  type BaseScreenMaterialModel,
  parseBaseScreenChartData,
} from '@base-screen/plugin-core';
import { createBaseScreenMaterialStateView } from '@base-screen/plugin-sdk';
import {
  type EchartsChartAdapter,
  type EchartsChartHandle,
  type EchartsSeriesClickPayload,
  loadEchartsChartAdapter,
} from './chart-adapter.js';
import { PLUGIN_ECHARTS_TABULAR_DATA_ADAPTER } from './chart-data-adapter.js';
import {
  buildChartFamilyOption,
  buildPluginEchartsOption,
  type ChartFamilyKind,
} from './chart-option.js';
import { cancelChartRender, scheduleChartRender } from './chart-render-scheduler.js';
import { PLUGIN_ECHARTS_MATERIAL_MANIFEST } from './manifest.js';

/** 读屏替代表格的行数上限（与官方折线图物料一致）。 */
const ECHARTS_A11Y_TABLE_ROW_LIMIT = 200;

/** 摘要里可聚焦的控件（标题 + 每行操作按钮）；无 DOM 的测试替身返回空。 */
function summaryFocusables(details: HTMLElement): HTMLElement[] {
  if (typeof details.querySelectorAll !== 'function') return [];
  return [...details.querySelectorAll<HTMLElement>('summary, button')];
}

/** 焦点在摘要内的第几个控件上（可穿过 shadow 边界）；不在摘要内时为 -1。 */
function focusedIndexIn(details: HTMLElement): number {
  if (typeof details.getRootNode !== 'function') return -1;
  const root = details.getRootNode() as Document | ShadowRoot;
  const active = root.activeElement;
  return active instanceof HTMLElement ? summaryFocusables(details).indexOf(active) : -1;
}

export class PluginEchartsElement extends HTMLElement {
  static readonly manifest = PLUGIN_ECHARTS_MATERIAL_MANIFEST;

  protected chartFamily: ChartFamilyKind | undefined;
  #model: BaseScreenMaterialModel | undefined;
  #handle: EchartsChartHandle | undefined;
  /** 已加载的运行期模块：实例化仍排到帧任务里，确保宿主盒已布局。 */
  #adapter: EchartsChartAdapter | undefined;
  #resizeObserver: ResizeObserver | undefined;
  #renderQueued = false;
  /** ECharts 运行期正在动态加载：避免同一元素重复发起加载。 */
  #loading = false;
  #summary: HTMLDetailsElement | undefined;
  /** 加载失败终态：按物料降级路径呈现，不做隐式重试。 */
  #loadFailed = false;
  readonly #deferredRender = (): void => {
    this.#renderQueued = false;
    if (this.isConnected) {
      this.#paint();
    }
  };

  get model(): BaseScreenMaterialModel {
    if (this.#model === undefined) {
      throw new Error('Plugin echarts model has not been set.');
    }
    return this.#model;
  }

  set model(value: BaseScreenMaterialModel) {
    this.#model = value;
    this.renderMaterial();
  }

  connectedCallback(): void {
    this.#observeSize();
    this.renderMaterial();
  }

  disconnectedCallback(): void {
    cancelChartRender(this.#deferredRender);
    this.#renderQueued = false;
    this.#disconnectResizeObserver();
    // 运行期加载仍在进行时不取消 Promise：回调会检查连通性，重新挂载时复用已缓存模块。
    this.#releaseHandle();
  }

  renderMaterial(): void {
    const model = this.#model;
    if (model === undefined || !this.isConnected) {
      return;
    }
    // 只设 display：宿主元素的宽高由渲染器按 canonical `component.size` 写死，
    // 这里再写 `100%` 会把组件撑满画布（曾被 E2E 的几何门禁捕获）。
    // 显隐归渲染器（组件隐藏、画板外组件、蓝图显隐都写 display:none），这里不能覆盖成 block。
    if (this.style.display !== 'none') this.style.display = 'block';
    this.style.backgroundColor = readString(model.style.backgroundColor, 'transparent');
    this.setAttribute('role', 'group');
    this.setAttribute('aria-label', PLUGIN_ECHARTS_MATERIAL_MANIFEST.name);
    // 实例化（echarts 按需加载 + init + 首次 setOption）按帧预算排队：多图表同屏时
    // 首帧只出轻量内容，图表随后逐帧补齐；已实例化的图表仍走同步更新。
    if (this.#handle === undefined) {
      if (this.#loadFailed) {
        this.#renderLoadFailure();
        return;
      }
      if (this.#renderQueued || this.#loading) {
        return;
      }
      this.#renderQueued = true;
      scheduleChartRender(this.#deferredRender);
      return;
    }
    this.#paint();
  }

  #paint(): void {
    const model = this.#model;
    if (model === undefined || !this.isConnected) {
      return;
    }
    const handle = this.#ensureHandle();
    if (handle === undefined) {
      // ECharts 运行期仍在加载：本帧不出图表，加载完成后自动补画。
      return;
    }
    if (model.dataState.status !== 'ready') {
      this.#summary?.remove();
      this.#summary = undefined;
      handle.render({});
      return;
    }
    const parsed = parseBaseScreenChartData(model.dataState.value);
    if (!parsed.ok) {
      this.#summary?.remove();
      this.#summary = undefined;
      handle.render({});
      return;
    }
    const input = {
      data: parsed.value,
      titleText: readString(model.props.titleText),
      showTooltip: model.props.showTooltip !== false,
      seriesType: readString(model.props.seriesType, 'line'),
      textColor: readString(model.style.color, '#f9fafb'),
      gridColor: readString(model.style.gridColor, '#374151'),
      seriesColor: readString(model.style.seriesColor, '#38bdf8'),
      props: model.props,
    };
    handle.render(
      this.chartFamily === undefined
        ? buildPluginEchartsOption(input)
        : buildChartFamilyOption(this.chartFamily, input),
    );
    this.#renderAccessibleSummary(parsed.value, model.interactive);
  }

  #renderAccessibleSummary(data: BaseScreenChartData, interactive: boolean): void {
    // 数据刷新会整块重建摘要：记下展开状态与焦点位置（摘要标题或第几个操作按钮），重建后放回，
    // 否则正在用键盘浏览数据表的用户每次刷新都会被踢回 body、表格也被收起。
    const previous = this.#summary;
    const wasOpen = previous?.open === true;
    const focusIndex = previous === undefined ? -1 : focusedIndexIn(previous);
    this.#summary?.remove();
    const doc = this.ownerDocument;
    const details = doc.createElement('details');
    details.className = 'base-screen-chart-a11y';
    details.open = wasOpen;
    const summary = doc.createElement('summary');
    summary.textContent = '图表数据与键盘操作';
    // 设计态不进 Tab 序列（<summary> 天生可聚焦）：设计器里 Tab 不该钻进物料内部。
    if (!interactive) summary.tabIndex = -1;
    const table = doc.createElement('table');
    const caption = doc.createElement('caption');
    caption.textContent = '图表数据';
    const head = doc.createElement('thead');
    const headerRow = doc.createElement('tr');
    for (const label of ['系列', 'X', 'Y', '操作']) {
      const cell = doc.createElement('th');
      cell.scope = 'col';
      cell.textContent = label;
      headerRow.appendChild(cell);
    }
    head.appendChild(headerRow);
    const body = doc.createElement('tbody');
    // 行数上限：数据点上万时整表进 DOM 代价过高，超出部分在标题里说明总数。
    let listed = 0;
    const pointCount = data.series.reduce((sum, series) => sum + series.points.length, 0);
    data.series.forEach((series, seriesIndex) => {
      series.points.forEach((point, pointIndex) => {
        if (listed >= ECHARTS_A11Y_TABLE_ROW_LIMIT) return;
        listed += 1;
        const row = doc.createElement('tr');
        for (const value of [series.label, point.x, point.y]) {
          const cell = doc.createElement('td');
          cell.textContent = String(value);
          row.appendChild(cell);
        }
        const actionCell = doc.createElement('td');
        if (interactive) {
          const button = doc.createElement('button');
          button.type = 'button';
          button.textContent = `选择 ${series.label} ${String(point.x)} ${point.y}`;
          button.addEventListener('click', () => {
            this.#emitSeriesClick({
              seriesIndex,
              seriesName: series.label,
              pointIndex,
              x: String(point.x),
              y: point.y,
            });
          });
          actionCell.appendChild(button);
        }
        row.appendChild(actionCell);
        body.appendChild(row);
      });
    });
    if (pointCount > ECHARTS_A11Y_TABLE_ROW_LIMIT) {
      caption.textContent = `图表数据（仅列出前 ${ECHARTS_A11Y_TABLE_ROW_LIMIT} 个，共 ${pointCount} 个数据点）`;
    }
    table.append(caption, head, body);
    details.append(summary, table);
    this.appendChild(details);
    this.#summary = details;
    if (focusIndex >= 0) {
      const focusables = summaryFocusables(details);
      focusables[Math.min(focusIndex, focusables.length - 1)]?.focus({ preventScroll: true });
    }
  }

  /**
   * 私有 adapter 的持有者：外部拿不到图表实例，也拿不到第三方类型。
   *
   * ECharts 运行期在首个图表出现时才动态加载：加载期间返回 undefined（本帧不出图表，
   * 首屏只出轻量内容），加载完成后自动补画。加载失败不抛到渲染循环外，而是按物料既有
   * 降级路径换成状态视图。
   */
  #ensureHandle(): EchartsChartHandle | undefined {
    if (this.#handle !== undefined) {
      return this.#handle;
    }
    if (this.#loadFailed) {
      this.#renderLoadFailure();
      return undefined;
    }
    if (this.#adapter !== undefined) {
      // 宿主盒没有布局（折叠的预览页、display:none 容器）：此时 init 会得到 0×0 画布，
      // ECharts 会打出 width/height 警告。等 ResizeObserver 报告可见尺寸后再画。
      if (this.clientWidth <= 0 || this.clientHeight <= 0) {
        return undefined;
      }
      try {
        this.#createHandle(this.#adapter);
      } catch {
        // 首帧实例化失败同样走降级路径，不能变成未处理的 Promise 拒绝。
        this.#releaseHandle();
        this.#loadFailed = true;
        this.#renderLoadFailure();
        return undefined;
      }
      return this.#handle;
    }
    if (!this.#loading) {
      this.#loading = true;
      void loadEchartsChartAdapter().then(
        (adapter) => {
          this.#loading = false;
          // 加载期间元素可能已被卸载：此时不创建任何实例，重新挂载会复用已缓存的模块。
          if (!this.isConnected) return;
          this.#adapter = adapter;
          // 实例化必须回到帧任务：动态 import 的微任务可能落在宿主盒完成布局之前，
          // 在 0×0 上初始化会让 ECharts 打出 width/height 警告。
          if (!this.#renderQueued) {
            this.#renderQueued = true;
            scheduleChartRender(this.#deferredRender);
          }
        },
        () => {
          this.#loading = false;
          this.#loadFailed = true;
          if (this.isConnected) this.#renderLoadFailure();
        },
      );
    }
    return undefined;
  }

  #createHandle(adapter: EchartsChartAdapter): void {
    const host = this.ownerDocument.createElement('div');
    host.style.cssText = 'width:100%;height:100%';
    const style = this.ownerDocument.createElement('style');
    style.textContent = `
      .base-screen-chart-a11y {
        position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
        overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
      }
      .base-screen-chart-a11y:focus-within {
        left: 8px; bottom: 8px; width: min(360px, calc(100% - 16px)); height: auto;
        max-height: 80%; overflow: auto; clip: auto; white-space: normal;
        padding: 8px; border: 1px solid CanvasText; background: Canvas; color: CanvasText; z-index: 2;
      }
      .base-screen-chart-a11y table { width: 100%; border-collapse: collapse; }
      .base-screen-chart-a11y th, .base-screen-chart-a11y td { padding: 4px; border-bottom: 1px solid CanvasText; text-align: left; }
    `;
    this.#summary = undefined;
    this.replaceChildren(style, host);
    const handle = adapter.createChartHandle(host);
    handle.onSeriesClick((payload) => this.#emitSeriesClick(payload));
    this.#handle = handle;
  }

  /**
   * 尺寸观察从挂载起就存在：隐藏容器里的图表先不实例化，等宿主盒拿到可见尺寸再画；
   * 已实例化的图表在改尺寸时显式 resize（canvas 不会自己跟着宿主盒变）。
   */
  #observeSize(): void {
    if (this.#resizeObserver !== undefined) return;
    const ResizeObserverCtor = this.ownerDocument.defaultView?.ResizeObserver;
    if (ResizeObserverCtor === undefined) return;
    this.#resizeObserver = new ResizeObserverCtor(() => this.#handleSizeChange());
    this.#resizeObserver.observe(this);
  }

  #disconnectResizeObserver(): void {
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = undefined;
  }

  #handleSizeChange(): void {
    if (this.clientWidth <= 0 || this.clientHeight <= 0) return;
    if (this.#handle !== undefined) {
      this.#handle.resize();
      return;
    }
    if (this.#renderQueued) return;
    this.#renderQueued = true;
    scheduleChartRender(this.#deferredRender);
  }

  #releaseHandle(): void {
    this.#summary?.remove();
    this.#summary = undefined;
    this.#handle?.dispose();
    this.#handle = undefined;
  }

  /** 加载失败终态：复用插件自己的状态视图，不把异常抛到渲染循环外。 */
  #renderLoadFailure(): void {
    const view = createBaseScreenMaterialStateView(this.ownerDocument, {
      status: 'error',
      code: 'HOST_RESOURCE_FAILED',
      message: '图表引擎加载失败。',
    });
    if (view !== undefined) this.replaceChildren(view);
  }

  #emitSeriesClick(payload: EchartsSeriesClickPayload): void {
    if (this.#model?.interactive !== true) {
      return;
    }
    this.dispatchEvent(
      new CustomEvent(BASE_SCREEN_MATERIAL_EVENT, {
        bubbles: true,
        composed: true,
        detail: {
          name: 'seriesClick',
          payload: {
            seriesIndex: payload.seriesIndex,
            seriesName: payload.seriesName,
            pointIndex: payload.pointIndex,
            x: payload.x,
            y: payload.y,
          },
        },
      }),
    );
  }
}

function readString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

// 管理器按 tagName 反查构造函数时会读取这个静态属性；没有它，图表物料在
// host-resource / dataset 绑定下会在候选阶段被拒（adapter 根本轮不到执行）。
Object.defineProperty(PluginEchartsElement, 'tabularDataAdapter', {
  value: PLUGIN_ECHARTS_TABULAR_DATA_ADAPTER,
});
