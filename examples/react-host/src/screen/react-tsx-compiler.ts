import type { ScreenParseResult } from 'base-screen/contracts';
import * as ts from 'typescript';

/**
 * React TSX → 编译产物文本(ADR-0119 §3.2 / §3.4a,2026-12-01 方向 A)。
 *
 * 只在 examples/react-host 内使用,不进 `packages/plugin-sdk`(AGENTS.md 包边界)。复用仓库已信任、
 * CI 天天验证的 `typescript` 工具链(`transpileModule`),不引入 `sucrase` 等此前从未出现过的转译器
 * (ADR-0119 §3.2、§3.8:供应链面积最小化)。
 *
 * 输出是一段**零裸导入的 ESM 模块文本**:`export function create(runtime) { ... return Component; }`,
 * `runtime.react` 由加载器在求值时注入,与宿主持有的是同一个 React 实例(保证 hooks 身份一致)。
 *
 * 当前版本在主线程做编译(与 Vue 适配器一致,先把编译逻辑做对、测试覆盖到真实挂载生命周期;
 * 按 ADR §3.2 挪进专用 Worker 是后续切片)。
 *
 * **本切片明确收紧的作者面(S2 最小 TSX 组件验收范围,不是静默限制)**:默认导出只支持具名或匿名的
 * `export default function Name(props) { ... }` 函数声明形式;其它默认导出写法(箭头函数常量、
 * 先声明再 `export default 变量名`)本切片暂不支持,显式拒绝并给出改写提示。
 */

const MAX_SOURCE_BYTES = 64 * 1024;
const REACT_IMPORT_PATTERN =
  /import\s+(?:(\w+)\s*,\s*)?(?:\{([^}]*)\}|(?:\*\s+as\s+(\w+)))?\s*from\s*(['"])react\4\s*;?/g;
const DANGEROUS_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/\bimport\s/, '组件代码里有未知来源的 import:只允许从 "react" 导入。'],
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
const DEFAULT_EXPORT_FUNCTION_PATTERN = /export\s+default\s+function\s*(\w*)\s*\(/;
const GENERATED_COMPONENT_NAME = '__FrameworkComponent';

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
 * 把 React TSX 源码编译成零裸导入的模块文本。要求默认导出是
 * `export default function Name(props) { ... }`(具名或匿名均可)。
 */
export function compileReactTsxToModule(
  source: string,
  options: { readonly id: string },
): ScreenParseResult<string> {
  if (typeof source !== 'string' || source.trim() === '') {
    return failure('组件源码不能为空。');
  }
  if (new TextEncoder().encode(source).byteLength > MAX_SOURCE_BYTES) {
    return failure(`组件源码不能超过 ${MAX_SOURCE_BYTES / 1024} KB。`);
  }

  const transpiled = ts.transpileModule(source, {
    fileName: `${options.id}.tsx`,
    reportDiagnostics: true,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      jsxFactory: 'runtime.react.createElement',
      jsxFragmentFactory: 'runtime.react.Fragment',
      esModuleInterop: true,
      isolatedModules: true,
    },
  });
  const errors = transpiled.diagnostics?.filter(
    (item) => item.category === ts.DiagnosticCategory.Error,
  );
  if (errors !== undefined && errors.length > 0) {
    const messages = errors
      .map((item) => ts.flattenDiagnosticMessageText(item.messageText, '\n'))
      .join('; ');
    return failure(`TSX 编译失败:${messages}`);
  }

  let content = transpiled.outputText;
  const bindings = new Set<string>();
  const namespaceBindings = new Set<string>();
  for (const match of content.matchAll(REACT_IMPORT_PATTERN)) {
    const defaultName = match[1];
    const namedClause = match[2];
    const namespaceName = match[3];
    if (defaultName !== undefined) namespaceBindings.add(defaultName);
    if (namespaceName !== undefined) namespaceBindings.add(namespaceName);
    for (const part of namedClause?.split(',') ?? []) {
      const trimmed = part.trim();
      if (trimmed === '') continue;
      const renamed = /^(\S+)\s+as\s+(\S+)$/.exec(trimmed);
      bindings.add(renamed === null ? trimmed : `${renamed[1]}: ${renamed[2]}`);
    }
  }
  content = content.replace(REACT_IMPORT_PATTERN, '');

  for (const [pattern, message] of DANGEROUS_PATTERNS) {
    if (pattern.test(content)) return failure(message);
  }

  const functionMatch = DEFAULT_EXPORT_FUNCTION_PATTERN.exec(content);
  if (functionMatch === null) {
    return failure(
      '当前版本的默认导出只支持 export default function Name(props) { ... } 这种具名或匿名函数声明;' +
        '请把组件改写成这种形式(箭头函数常量等其它写法暂不支持)。',
    );
  }
  const componentName = functionMatch[1] === '' ? GENERATED_COMPONENT_NAME : functionMatch[1];
  const replacement =
    functionMatch[1] === ''
      ? `function ${GENERATED_COMPONENT_NAME}(`
      : `function ${componentName}(`;
  content =
    content.slice(0, functionMatch.index) +
    replacement +
    content.slice(functionMatch.index + functionMatch[0].length);

  const namespaceDecl = [...namespaceBindings]
    .map((name) => `const ${name} = runtime.react;\n`)
    .join('');
  const bindingDecl =
    bindings.size > 0 ? `const { ${[...bindings].join(', ')} } = runtime.react;\n` : '';
  return {
    ok: true,
    value: `export function create(runtime) {\n${namespaceDecl}${bindingDecl}${content}\nreturn ${componentName};\n}\n`,
    diagnostics: [],
  };
}
