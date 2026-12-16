/**
 * 蓝图定时器调度（实例内有界调度）：按「作用域 + 去重后的间隔秒数」各挂一个 interval。
 *
 * 只做实例内调度：不排队、不持久化、不补跑；文档变更（重编译）时按新间隔集合增删，
 * 实例卸载时全部清除。计时函数可注入，便于用假计时器测试。
 */
export interface DesignerBlueprintTimerSchedulerOptions {
  readonly dispatch: (intervalSeconds: number, scopeId?: string, canvasId?: string) => void;
  readonly setIntervalFn?: (handler: () => void, ms: number) => unknown;
  readonly clearIntervalFn?: (handle: unknown) => void;
}

export class DesignerBlueprintTimerScheduler {
  readonly #handles = new Map<string, unknown>();

  constructor(private readonly options: DesignerBlueprintTimerSchedulerOptions) {}

  /** 与当前计划对齐：新增缺失的「作用域 + 间隔」，清除多余项；已有项不重置相位。 */
  sync(
    intervals: readonly (
      | number
      | { readonly intervalSeconds: number; readonly scopeId?: string; readonly canvasId?: string }
    )[],
  ): void {
    const next = new Map<
      string,
      { readonly intervalSeconds: number; readonly scopeId?: string; readonly canvasId?: string }
    >();
    for (const entry of intervals) {
      const intervalSeconds = typeof entry === 'number' ? entry : entry.intervalSeconds;
      const scopeId = typeof entry === 'number' ? undefined : entry.scopeId;
      const canvasId = typeof entry === 'number' ? undefined : entry.canvasId;
      if (!Number.isInteger(intervalSeconds) || intervalSeconds < 1 || intervalSeconds > 86_400) {
        continue;
      }
      next.set(timerKey(intervalSeconds, scopeId, canvasId), {
        intervalSeconds,
        ...(scopeId === undefined ? {} : { scopeId }),
        ...(canvasId === undefined ? {} : { canvasId }),
      });
    }
    for (const [key, handle] of this.#handles) {
      if (next.has(key)) continue;
      this.#clear(handle);
      this.#handles.delete(key);
    }
    const start = this.options.setIntervalFn ?? ((handler, ms) => setInterval(handler, ms));
    for (const [key, entry] of next) {
      if (this.#handles.has(key)) continue;
      this.#handles.set(
        key,
        start(
          () => this.options.dispatch(entry.intervalSeconds, entry.scopeId, entry.canvasId),
          entry.intervalSeconds * 1000,
        ),
      );
    }
  }

  stop(): void {
    for (const handle of this.#handles.values()) this.#clear(handle);
    this.#handles.clear();
  }

  #clear(handle: unknown): void {
    const clear =
      this.options.clearIntervalFn ??
      ((value: unknown) => clearInterval(value as ReturnType<typeof setInterval>));
    clear(handle);
  }
}

function timerKey(
  intervalSeconds: number,
  scopeId: string | undefined,
  canvasId: string | undefined,
): string {
  return `${scopeId ?? 'screen'}:${canvasId ?? ''}:${intervalSeconds}`;
}
