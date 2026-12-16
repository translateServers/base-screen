/**
 * Viewer 侧蓝图定时器调度：按「作用域 + 间隔秒数」各挂一个 interval。
 * 相同间隔在不同蓝图作用域中彼此独立。
 */
export interface ViewerBlueprintTimerSchedulerOptions {
  readonly dispatch: (intervalSeconds: number, scopeId?: string, canvasId?: string) => void;
  readonly setIntervalFn?: (handler: () => void, ms: number) => unknown;
  readonly clearIntervalFn?: (handle: unknown) => void;
}

type TimerEntry = {
  readonly intervalSeconds: number;
  readonly scopeId?: string;
  readonly handle: unknown;
};

export class ViewerBlueprintTimerScheduler {
  readonly #handles = new Map<string, TimerEntry>();

  constructor(private readonly options: ViewerBlueprintTimerSchedulerOptions) {}

  /** 与所有当前计划对齐；原有作用域/间隔不重置相位。 */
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
    for (const [key, current] of this.#handles) {
      if (next.has(key)) continue;
      this.#clear(current.handle);
      this.#handles.delete(key);
    }
    const start = this.options.setIntervalFn ?? ((handler, ms) => setInterval(handler, ms));
    for (const [key, entry] of next) {
      if (this.#handles.has(key)) continue;
      const handle = start(
        () => this.options.dispatch(entry.intervalSeconds, entry.scopeId, entry.canvasId),
        entry.intervalSeconds * 1000,
      );
      this.#handles.set(key, { ...entry, handle });
    }
  }

  stop(): void {
    for (const entry of this.#handles.values()) this.#clear(entry.handle);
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
