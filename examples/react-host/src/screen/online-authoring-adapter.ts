import type { ScreenParseResult } from 'base-screen/contracts';
import { createOnlineAuthoringWorkerPool, type OnlineAuthoringWorker } from './component-workshop';
import { compileReactTsxToModule } from './react-tsx-compiler';

/**
 * OnlineAuthoringSourceAdapter —— React 案例内部的源适配器契约（ADR-0119 §3.2）。
 * 与 Vue 端同构；只有案例宿主自己在 `framework-materials.ts` 里实例化它。
 */
export interface OnlineAuthoringSourceAdapter<Compiled = string> {
  readonly id: 'react-tsx';
  readonly fileLabel: string;
  compile(source: string): Promise<ScreenParseResult<Compiled>>;
  toRenderModule(compiled: Compiled): { readonly compiledComponent: string };
}

const COMPILE_ID = 'online-material';

const pool = createOnlineAuthoringWorkerPool<
  { readonly source: string },
  ScreenParseResult<string>
>({
  createWorker: () =>
    new Worker(new URL('./react-tsx-compiler.worker.ts', import.meta.url), {
      type: 'module',
    }) as unknown as OnlineAuthoringWorker,
});

async function compile(source: string): Promise<ScreenParseResult<string>> {
  if (typeof Worker === 'undefined') return compileReactTsxToModule(source, { id: COMPILE_ID });
  try {
    return await pool.run({ source });
  } catch (error) {
    return {
      ok: false,
      diagnostics: [
        {
          severity: 'error',
          code: 'PLUGIN_CORE_LIFECYCLE_INVALID',
          path: [],
          message: error instanceof Error ? error.message : String(error),
        },
      ],
    };
  }
}

export const reactTsxAuthoringAdapter: OnlineAuthoringSourceAdapter = {
  id: 'react-tsx',
  fileLabel: '.tsx 组件',
  compile,
  toRenderModule: (compiled) => ({ compiledComponent: compiled }),
};
