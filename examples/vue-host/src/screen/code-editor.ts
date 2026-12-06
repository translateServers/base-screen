import {
  type CompletionContext,
  type CompletionResult,
  completeFromList,
} from '@codemirror/autocomplete';
import { html } from '@codemirror/lang-html';
import { javascript, javascriptLanguage } from '@codemirror/lang-javascript';
import { syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { type Diagnostic, linter, lintGutter } from '@codemirror/lint';
import { EditorState, Prec, StateEffect, StateField } from '@codemirror/state';
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import { Decoration, type DecorationSet, EditorView, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';

/**
 * 组件编辑器的代码面板：CodeMirror 6，只作为示例依赖。
 *
 * - 行号、括号匹配等来自 `basicSetup`；语法配色用 One Dark（`basicSetup` 自带的是浅色底配色，深色面板上关键字看不清）；
 * - 渲染上下文变量（root / props / value …）以 JavaScript 语言数据追加补全，不覆盖语言自带补全；
 * - 语法错误直接读 Lezer 语法树里的错误节点标红，不需要执行代码；
 * - `Mod-S` 立即保存草稿，`Mod-Enter` 立即刷新预览。
 * - `language: 'json'`：L2 模板物料的模板面板。沿用 JavaScript 的配色（JSON 是它的子集，
 *   不为此新增依赖），错误改用 `JSON.parse` 判定，不提供渲染上下文补全。
 * - `language: 'tsx'`：React F 级框架源码（TSX）。启用 JSX 与 TypeScript 解析，
 *   避免把 JSX 写法误标成语法错误。
 * - `language: 'html'`：F 级框架源码物料的源码面板（目前只有 Vue 案例会用到）。Vue SFC
 *   是带内嵌 <script>/<template> 的 HTML 结构，用官方 `@codemirror/lang-html` 近似高亮（不引入专用
 *   的 Vue 语法包，与仓库已信任的 @codemirror 系列其他包同源，不新增供应链面）；不提供渲染上下文补全。
 */
export interface CodeEditorCompletion {
  readonly label: string;
  readonly detail: string;
}

/** 字段补全：当前信任级别的前缀 + 规格字段。 */
export interface CodeEditorFieldCompletion {
  readonly prefix: string;
  readonly fields: readonly {
    readonly key: string;
    readonly label: string;
    readonly defaultValue: string;
  }[];
}

export interface CodeEditorOptions {
  readonly value: string;
  readonly completions: readonly CodeEditorCompletion[];
  /** 缺省 `javascript`（渲染代码）；`tsx` 用于 React 框架源码；`json` 用于模板；`html` 用于 Vue 源码。 */
  readonly language?: 'javascript' | 'tsx' | 'json' | 'html';
  /** 只读模式（历史 L1/L3 只读预览）。 */
  readonly readOnly?: boolean;
  /** 前缀感知的字段补全；提供时与上下文变量补全并列。每次触发补全时重新取。 */
  readonly fieldCompletions?: () => readonly CodeEditorFieldCompletion[];
  onChange(value: string): void;
  onSave?(): void;
  onRun?(): void;
}

export interface CodeEditorHandle {
  readonly element: HTMLElement;
  getValue(): string;
  /** 换一份源码（切换组件、放弃草稿）；不触发 onChange。 */
  setValue(value: string): void;
  /** 在指定位置插入文本（机制一：新建字段时自动长出访问点）；只读时忽略。 */
  insertAt(position: number, text: string): void;
  /** 在光标处插入文本；只读时忽略。 */
  insertAtCursor(text: string): void;
  /** 当前光标位置（机制一决定插入点时用）。 */
  cursorOffset(): number;
  /** 把光标放到指定位置（机制一/测试用）。 */
  setCursor(position: number): void;
  /** 短暂高亮源码里的旧引用（机制二：改名字段后的温和提示）。 */
  highlightMatches(texts: readonly string[]): void;
  focus(): void;
  /** 有语法错误的第一行（1 起算）；没有时为 undefined。 */
  firstErrorLine(): number | undefined;
  destroy(): void;
}

const theme = EditorView.theme(
  {
    '&': {
      height: '100%',
      fontSize: '13px',
      backgroundColor: 'var(--color-surface-solid)',
      color: 'var(--color-text)',
    },
    '.cm-scroller': {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      lineHeight: '1.55',
    },
    '.cm-gutters': {
      backgroundColor: 'var(--color-surface-solid)',
      color: 'var(--color-text-muted)',
      borderRight: '1px solid var(--color-border)',
    },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'rgba(56, 189, 248, 0.06)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-tooltip': {
      border: '1px solid var(--color-border)',
      backgroundColor: 'var(--color-surface-solid)',
    },
    '.cm-rename-flash': {
      backgroundColor: 'rgba(56, 189, 248, 0.28)',
      borderRadius: '2px',
    },
  },
  { dark: true },
);

const setFieldHighlight =
  StateEffect.define<readonly { readonly from: number; readonly to: number }[]>();
const clearFieldHighlight = StateEffect.define<null>();
const fieldHighlightMark = Decoration.mark({ class: 'cm-rename-flash' });
const fieldHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    let next = decorations.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(setFieldHighlight)) {
        next = Decoration.set(
          effect.value.map((range) => fieldHighlightMark.range(range.from, range.to)),
          true,
        );
      } else if (effect.is(clearFieldHighlight)) {
        next = Decoration.none;
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** 前缀感知的字段补全。 */
function createFieldCompletionSource(
  groups: () => readonly CodeEditorFieldCompletion[],
): (context: CompletionContext) => CompletionResult | null {
  return (context) => {
    const before = context.state.sliceDoc(0, context.pos);
    for (const group of groups()) {
      const at = before.lastIndexOf(group.prefix);
      if (at < 0) continue;
      const tokenStart = at + group.prefix.length;
      const token = before.slice(tokenStart);
      if (!/^[A-Za-z0-9_$]*$/.test(token)) continue;
      return {
        from: context.pos - token.length,
        options: group.fields.map((field) => ({
          label: field.key,
          detail: `${field.label} · ${field.defaultValue}`,
          type: 'property',
          boost: 20,
        })),
        validFor: /^[A-Za-z0-9_$]*$/,
      };
    }
    return null;
  };
}

function syntaxDiagnostics(state: EditorState): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const length = state.doc.length;
  syntaxTree(state).iterate({
    enter(node) {
      if (!node.type.isError) return;
      const from = Math.min(node.from, Math.max(0, length - 1));
      const to = Math.min(Math.max(node.to, from + 1), length);
      diagnostics.push({ from, to, severity: 'error', message: '语法错误' });
    },
  });
  return diagnostics.slice(0, 20);
}

/** JSON 的错误位置：V8 的消息带 `position N`，其余引擎退回文首。 */
function jsonDiagnostics(state: EditorState): Diagnostic[] {
  const text = state.doc.toString();
  if (text.trim() === '') return [];
  try {
    JSON.parse(text);
    return [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const length = state.doc.length;
    const at = Number(/position (\d+)/.exec(message)?.[1] ?? 0);
    const from = Math.min(Math.max(0, at), Math.max(0, length - 1));
    return [{ from, to: Math.min(from + 1, length), severity: 'error', message: 'JSON 语法错误' }];
  }
}

function languageExtension(language: CodeEditorOptions['language']): ReturnType<typeof html> {
  if (language === 'html') return html();
  if (language === 'tsx') {
    return javascript({ jsx: true, typescript: true }) as ReturnType<typeof html>;
  }
  return javascript() as ReturnType<typeof html>;
}

export function createCodeEditor(options: CodeEditorOptions): CodeEditorHandle {
  const json = options.language === 'json';
  // html 模式（F 级框架源码）与 javascript 模式共用通用的 Lezer 错误节点标红，只有 JSON 单独。
  const diagnose = json ? jsonDiagnostics : syntaxDiagnostics;
  const element = document.createElement('div');
  element.className = 'component-code-editor';
  let silent = false;
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;
  const staticCompletions = options.completions.map((item) => ({
    label: item.label,
    detail: item.detail,
    type: 'variable',
    boost: 10,
  }));
  const fieldSource =
    options.fieldCompletions === undefined
      ? undefined
      : createFieldCompletionSource(options.fieldCompletions);
  const completionExtensions =
    fieldSource !== undefined
      ? [
          // 不新增第二个 autocompletion 实例（basicSetup 已有一个）；把字段源挂进
          // languageData，让默认补全在任意语言模式（含 html）下都能读到。
          EditorState.languageData.of(() => [
            { autocomplete: fieldSource },
            { autocomplete: completeFromList(staticCompletions) },
          ]),
        ]
      : json || options.language === 'html'
        ? []
        : [
            javascriptLanguage.data.of({
              autocomplete: completeFromList(staticCompletions),
            }),
          ];
  const view = new EditorView({
    parent: element,
    state: EditorState.create({
      doc: options.value,
      extensions: [
        basicSetup,
        languageExtension(options.language),
        syntaxHighlighting(oneDarkHighlightStyle),
        ...(options.readOnly === true
          ? [EditorState.readOnly.of(true), EditorView.editable.of(false)]
          : []),
        ...completionExtensions,
        fieldHighlightField,
        linter((current) => diagnose(current.state), { delay: 300 }),
        lintGutter(),
        Prec.high(
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                options.onSave?.();
                return true;
              },
            },
            {
              key: 'Mod-Enter',
              preventDefault: true,
              run: () => {
                options.onRun?.();
                return true;
              },
            },
          ]),
        ),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !silent) options.onChange(update.state.doc.toString());
        }),
        theme,
      ],
    }),
  });
  return {
    element,
    getValue: () => view.state.doc.toString(),
    setValue(value) {
      if (value === view.state.doc.toString()) return;
      silent = true;
      try {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
      } finally {
        silent = false;
      }
    },
    insertAt(position, text) {
      if (options.readOnly === true) return;
      const from = Math.max(0, Math.min(position, view.state.doc.length));
      view.dispatch({
        changes: { from, insert: text },
        selection: { anchor: from + text.length },
      });
      view.focus();
    },
    insertAtCursor(text) {
      if (options.readOnly === true) return;
      const from = view.state.selection.main.from;
      view.dispatch({
        changes: { from, insert: text },
        selection: { anchor: from + text.length },
      });
      view.focus();
    },
    cursorOffset: () => view.state.selection.main.from,
    setCursor(position) {
      const at = Math.max(0, Math.min(position, view.state.doc.length));
      view.dispatch({ selection: { anchor: at } });
      view.focus();
    },
    highlightMatches(texts) {
      const source = view.state.doc.toString();
      const ranges: { from: number; to: number }[] = [];
      for (const text of texts) {
        if (text === '') continue;
        let at = source.indexOf(text);
        while (at >= 0) {
          ranges.push({ from: at, to: at + text.length });
          at = source.indexOf(text, at + text.length);
        }
      }
      if (ranges.length === 0) return;
      view.dispatch({ effects: setFieldHighlight.of(ranges) });
      if (highlightTimer !== undefined) clearTimeout(highlightTimer);
      highlightTimer = setTimeout(() => {
        view.dispatch({ effects: clearFieldHighlight.of(null) });
      }, 2500);
    },
    focus: () => view.focus(),
    firstErrorLine() {
      const first = diagnose(view.state)[0];
      return first === undefined ? undefined : view.state.doc.lineAt(first.from).number;
    },
    destroy: () => {
      if (highlightTimer !== undefined) clearTimeout(highlightTimer);
      view.destroy();
    },
  };
}
