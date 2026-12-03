import { compileScript, compileStyle, parse } from '@vue/compiler-sfc';
import type { ScreenParseResult } from 'base-screen/contracts';
import * as ts from 'typescript';

/**
 * Vue SFC → 编译产物文本(ADR-0119 §3.2 / §3.4a,2026-12-01 方向 A)。
 *
 * 只在 examples/vue-host 内使用,不进 `packages/plugin-sdk`(AGENTS.md 包边界:`packages/*` 外部依赖
 * 白名单极严,框架专属的编译/挂载逻辑必须留在案例宿主自己的代码里)。
 *
 * 输出是一段**零裸导入的 ESM 模块文本**:`export function create(runtime) { ... return Component; }`,
 * `runtime.vue` 由加载器在求值时注入,与宿主持有的是同一个 Vue 实例(保证 `h`/`reactive`/组件身份一致)。
 *
 * 当前版本在主线程做编译(先把编译逻辑做对、测试覆盖到真实挂载生命周期;按 ADR §3.2 挪进专用 Worker
 * 是后续切片,不影响这里产出的编译产物格式)。
 */

const MAX_SOURCE_BYTES = 64 * 1024;
/** compileScript 把用户 `<script setup>` 里 `import {...} from 'vue'` 与模板内联产生的渲染
 * helper 导入合并/并列在同一个来源下;收集全部、统一改写成一行解构,其余 import 一律拒绝。 */
const VUE_IMPORT_PATTERN = /import\s*\{([^}]*)\}\s*from\s*(['"])vue\2\s*;?/g;
const DANGEROUS_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/\bimport\s/, '组件代码里有未知来源的 import:只允许从 "vue" 导入。'],
  [/\bimport\s*\(/, '组件代码里有动态 import():F 级组件不能加载其它模块。'],
  [/\brequire\s*\(/, '组件代码里有 require:不允许动态加载其它代码。'],
  [
    /\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(/,
    '组件代码里有 eval / Function:不允许动态执行代码。',
  ],
  [
    /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b|\bsendBeacon\b/,
    '组件代码里有网络请求:F 级组件不允许发起网络请求。',
  ],
  // 与 L1 的危险 API 扫描对齐（ADR-0119 §3.6）：存储读写与直接向页面发消息同样拒绝。
  [
    /\b(?:localStorage|sessionStorage|indexedDB)\b|document\.cookie/,
    '组件代码里有浏览器存储读写:F 级组件不允许读写页面存储。',
  ],
  [
    /\bpostMessage\s*\(|\bwindow\.(?:parent|top)\b/,
    '组件代码里有直接向页面发消息的调用:F 级组件不允许。',
  ],
];

function failure(message: string): ScreenParseResult<never> {
  return {
    ok: false,
    diagnostics: [{ severity: 'error', code: 'PLUGIN_CORE_LIFECYCLE_INVALID', path: [], message }],
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 把 Vue SFC 源码编译成零裸导入的模块文本。要求 `<script setup>` + `<template>`；
 * `<style>` / `<style scoped>` 由 `@vue/compiler-sfc` 的 `compileStyle` 编译成 CSS 文本，
 * 随组件定义一起交给挂载元素注入 shadow root（ADR-0119 §3.2：作用域样式是适配器职责）。
 * `<style module>`（CSS Modules）不在 ADR 的非目标之外被承诺，明确拒绝。
 */
export function compileVueSfcToModule(
  source: string,
  options: { readonly id: string },
): ScreenParseResult<string> {
  if (typeof source !== 'string' || source.trim() === '') {
    return failure('组件源码不能为空。');
  }
  if (new TextEncoder().encode(source).byteLength > MAX_SOURCE_BYTES) {
    return failure(`组件源码不能超过 ${MAX_SOURCE_BYTES / 1024} KB。`);
  }
  let descriptor: ReturnType<typeof parse>['descriptor'];
  try {
    descriptor = parse(source, { filename: `${options.id}.vue` }).descriptor;
  } catch (error) {
    return failure(`SFC 解析失败:${errorMessage(error)}`);
  }
  if (descriptor.scriptSetup === null) {
    return failure('组件必须使用 <script setup>。');
  }
  if (descriptor.template === null) {
    return failure('组件必须有 <template>。');
  }
  if (descriptor.styles.some((style) => style.module)) {
    return failure('当前版本不支持 <style module>（CSS Modules）：请改用 scoped 或普通样式。');
  }
  const scoped = descriptor.styles.some((style) => style.scoped);
  let styleText = '';
  for (const style of descriptor.styles) {
    try {
      const compiledStyle = compileStyle({
        source: style.content,
        filename: `${options.id}.vue`,
        id: `data-v-${options.id}`,
        scoped: style.scoped === true,
      });
      if (compiledStyle.errors.length > 0) {
        return failure(`样式编译失败：${compiledStyle.errors[0]?.message ?? '未知错误'}`);
      }
      styleText += `${compiledStyle.code}\n`;
    } catch (error) {
      return failure(`样式编译失败：${errorMessage(error)}`);
    }
  }
  let compiled: ReturnType<typeof compileScript>;
  try {
    compiled = compileScript(descriptor, { id: options.id, inlineTemplate: true });
  } catch (error) {
    return failure(`脚本编译失败:${errorMessage(error)}`);
  }

  // compileScript() 对 <script setup lang="ts"> 只做 Vue 语义的编译（props/模板内联等），不剥离
  // TypeScript 类型标注——它假设调用方会把产物再交给一个 TS 转译器（Vite 的 @vitejs/plugin-vue
  // 内部就是这样接 esbuild 的）。这里复用仓库已信任的 typescript 包做这一步剥离（与 React 适配器
  // 同款纪律：不为此新增依赖），剥离后才做我们自己的 import 改写与危险模式扫描。
  const stripped = ts.transpileModule(compiled.content, {
    fileName: `${options.id}.ts`,
    reportDiagnostics: true,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      isolatedModules: true,
    },
  });
  const tsErrors = stripped.diagnostics?.filter(
    (item) => item.category === ts.DiagnosticCategory.Error,
  );
  if (tsErrors !== undefined && tsErrors.length > 0) {
    const messages = tsErrors
      .map((item) => ts.flattenDiagnosticMessageText(item.messageText, '\n'))
      .join('; ');
    return failure(`脚本类型剥离失败：${messages}`);
  }

  let content = stripped.outputText;
  const bindings = new Set<string>();
  for (const match of content.matchAll(VUE_IMPORT_PATTERN)) {
    for (const part of match[1]?.split(',') ?? []) {
      const trimmed = part.trim();
      if (trimmed === '') continue;
      const renamed = /^(\S+)\s+as\s+(\S+)$/.exec(trimmed);
      bindings.add(renamed === null ? trimmed : `${renamed[1]}: ${renamed[2]}`);
    }
  }
  content = content.replace(VUE_IMPORT_PATTERN, '');

  for (const [pattern, message] of DANGEROUS_PATTERNS) {
    if (pattern.test(content)) return failure(message);
  }

  const exportDefaultIndex = content.indexOf('export default');
  if (exportDefaultIndex < 0) {
    return failure('脚本编译产物没有默认导出,无法识别组件定义。');
  }
  content =
    content.slice(0, exportDefaultIndex) +
    'const __bsComponent = ' +
    content.slice(exportDefaultIndex + 'export default'.length);
  // 作用域样式：compileStyle 产出 `[data-v-<id>]` 选择器；组件定义挂上 __scopeId，
  // Vue 运行时会自动把同样的属性写到元素上。CSS 文本挂在 __bsStyles 上，由挂载元素
  // 注入 shadow root（样式不泄漏到页面）。
  content +=
    '\n__bsComponent.__bsStyles = __bsStyles;\n' +
    `if (__bsScopeId !== undefined) __bsComponent.__scopeId = __bsScopeId;\n` +
    'return __bsComponent;\n';

  const bindingDecl =
    bindings.size > 0 ? `const { ${[...bindings].join(', ')} } = runtime.vue;\n` : '';
  const styleDecl =
    `const __bsStyles = ${JSON.stringify(styleText)};\n` +
    `const __bsScopeId = ${scoped ? JSON.stringify(`data-v-${options.id}`) : 'undefined'};\n`;
  return {
    ok: true,
    value: `export function create(runtime) {\n${bindingDecl}${styleDecl}${content}\n}\n`,
    diagnostics: [],
  };
}
