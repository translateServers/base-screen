import { describe, expect, it, vi } from 'vitest';
import {
  createOnlineAuthoringWorkerPool,
  ONLINE_AUTHORING_COMPILE_TIMEOUT_MS,
  ONLINE_AUTHORING_WORKER_IDLE_MS,
} from '../../examples/vanilla-host/src/screen/component-workshop';

/**
 * ADR-0119 §3.2 / §3.7 的 Worker 生命周期：按需创建、3 秒超时 terminate、空闲 30 秒回收。
 * 用假 Worker 验证池本身；真实 Worker 编译在浏览器实测里覆盖。
 */
function fakeWorker(options: { readonly echo: boolean }) {
  const worker = {
    onmessage: null as ((event: { readonly data: unknown }) => void) | null,
    onerror: null as ((event: unknown) => void) | null,
    terminated: false,
    postMessage(message: unknown) {
      if (!options.echo) return;
      const request = message as { readonly id?: unknown };
      queueMicrotask(() => {
        worker.onmessage?.({ data: { id: request.id, result: 'compiled' } });
      });
    },
    terminate() {
      worker.terminated = true;
    },
  };
  return worker;
}

describe('online authoring worker pool (ADR-0119 §3.2)', () => {
  it('creates one worker lazily and resolves correlated results', async () => {
    const worker = fakeWorker({ echo: true });
    const createWorker = vi.fn(() => worker);
    const pool = createOnlineAuthoringWorkerPool<{ source: string }, string>({
      createWorker,
      timeoutMs: 1000,
      idleMs: 60_000,
    });
    await expect(pool.run({ source: 'a' })).resolves.toBe('compiled');
    await expect(pool.run({ source: 'b' })).resolves.toBe('compiled');
    expect(createWorker).toHaveBeenCalledTimes(1);
    pool.dispose();
    expect(worker.terminated).toBe(true);
  });

  it('terminates a worker that exceeds the compile timeout and rejects', async () => {
    const worker = fakeWorker({ echo: false });
    const pool = createOnlineAuthoringWorkerPool<{ source: string }, string>({
      createWorker: () => worker,
      timeoutMs: 5,
      idleMs: 60_000,
    });
    await expect(pool.run({ source: 'slow' })).rejects.toThrow(/编译超过/);
    expect(worker.terminated).toBe(true);
  });

  it('recycles an idle worker after the configured idle window', async () => {
    const worker = fakeWorker({ echo: true });
    const pool = createOnlineAuthoringWorkerPool<{ source: string }, string>({
      createWorker: () => worker,
      timeoutMs: 1000,
      idleMs: 5,
    });
    await pool.run({ source: 'a' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(worker.terminated).toBe(true);
    pool.dispose();
  });

  it('serializes concurrent compiles instead of overwriting the worker handler', async () => {
    // Worker 只有一路 onmessage：并发调用若各自覆盖处理器，先发的那条只能等到超时。
    const sent: { readonly id?: unknown }[] = [];
    const worker = {
      onmessage: null as ((event: { readonly data: unknown }) => void) | null,
      onerror: null as ((event: unknown) => void) | null,
      terminated: false,
      postMessage(message: unknown) {
        sent.push(message as { readonly id?: unknown });
      },
      terminate() {
        worker.terminated = true;
      },
    };
    const pool = createOnlineAuthoringWorkerPool<{ source: string }, string>({
      createWorker: () => worker,
      timeoutMs: 1000,
      idleMs: 60_000,
    });
    const first = pool.run({ source: 'a' });
    const second = pool.run({ source: 'b' });
    expect(sent).toHaveLength(1);
    worker.onmessage?.({ data: { id: sent[0]?.id, result: 'a-done' } });
    await expect(first).resolves.toBe('a-done');
    await Promise.resolve();
    expect(sent).toHaveLength(2);
    worker.onmessage?.({ data: { id: sent[1]?.id, result: 'b-done' } });
    await expect(second).resolves.toBe('b-done');
    pool.dispose();
  });

  it('keeps the ADR defaults at 3s timeout and 30s idle', () => {
    expect(ONLINE_AUTHORING_COMPILE_TIMEOUT_MS).toBe(3000);
    expect(ONLINE_AUTHORING_WORKER_IDLE_MS).toBe(30_000);
  });
});
