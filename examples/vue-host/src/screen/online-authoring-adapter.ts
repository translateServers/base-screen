import type { ScreenParseResult } from 'base-screen/contracts';
import { createOnlineAuthoringWorkerPool, type OnlineAuthoringWorker } from './component-workshop';
import { compileVueSfcToModule } from './vue-sfc-compiler';

/**
 * OnlineAuthoringSourceAdapter —— 案例宿主内部的源适配器契约（ADR-0119 §3.2）。
 *
 * 不是给第三方插件使用的扩展点：只有案例宿主自己在 `framework-materials.ts` 里实例化它。
 * `compile` 是纯函数、确定性：相同输入在任意时刻产出逐字相同的输出（不读时间/随机数/网络）。
 * `toRenderModule` 把产物还原成宿主加载器消费的模块输入；2026-12-01 方向 A 修正后，产物是
 * 零裸导入的 ESM 模块（导出 `create(runtime)`），不是 L1 渲染函数体。
 */
export interface OnlineAuthoringSourceAdapter<Compiled = string> {
  readonly id: 'vue-sfc';
  readonly fileLabel: string;
  compile(source: string): Promise<ScreenParseResult<Compiled>>;
  toRenderModule(compiled: Compiled): { readonly compiledComponent: string };
}

/** 编译器 Worker 只跑编译，不执行作者代码；`__name` 用稳定值，保证跨会话产物一致。 */
const COMPILE_ID = 'online-material';

const pool = createOnlineAuthoringWorkerPool<
  { readonly source: string },
  ScreenParseResult<string>
>({
  createWorker: () =>
    new Worker(new URL('./vue-sfc-compiler.worker.ts', import.meta.url), {
      type: 'module',
    }) as unknown as OnlineAuthoringWorker,
});

async function compile(source: string): Promise<ScreenParseResult<string>> {
  // jsdom / Node 单测没有 Worker：退回主线程编译（ADR-0119 §5 S1 允许先主线程验证正确性）。
  if (typeof Worker === 'undefined') return compileVueSfcToModule(source, { id: COMPILE_ID });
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

export const vueSfcAuthoringAdapter: OnlineAuthoringSourceAdapter = {
  id: 'vue-sfc',
  fileLabel: '.vue 单文件组件',
  compile,
  toRenderModule: (compiled) => ({ compiledComponent: compiled }),
};
