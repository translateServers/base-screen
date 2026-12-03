import { compileReactTsxToModule } from './react-tsx-compiler';

/**
 * React TSX 编译 Worker（ADR-0119 §3.2）：只跑编译器，不执行作者代码。
 * 生命周期（3 秒超时 / 空闲 30 秒终止）由主线程的 `online-authoring-adapter.ts` 管理。
 */
interface WorkerScope {
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  postMessage(message: unknown): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const data = event.data as { readonly id?: unknown; readonly source?: unknown } | null;
  if (data === null || typeof data !== 'object') return;
  const { id, source } = data;
  if (typeof id !== 'number' || typeof source !== 'string') return;
  scope.postMessage({
    id,
    result: compileReactTsxToModule(source, { id: 'online-material' }),
  });
};
