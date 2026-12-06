import type { ScreenJsonObject, ScreenLevelTone, ScreenSize } from 'base-screen/contracts';
import type {
  BaseScreenAuthoringFinding,
  BaseScreenMaterialCustomSection,
  BaseScreenMaterialSpec,
  BaseScreenMaterialSpecData,
  BaseScreenMaterialSpecEvent,
  BaseScreenMaterialSpecField,
  BaseScreenMaterialSpecNumberFormat,
  BaseScreenMaterialSpecVisibleWhen,
} from 'base-screen/plugins';
import type React from 'react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AppShell } from '../components/app-shell';
import { ConfirmDialog, ReviewDialog } from '../components/component-dialog';
import { showToast } from '../components/toast';
import { trapModalFocus } from '../lib/modal-focus';
import { type CodeEditorHandle, createCodeEditor } from '../screen/code-editor';
import {
  ATOMIC_COMPONENT_TEMPLATES,
  type AtomicComponentItem,
  type AtomicComponentSource,
  addEventPayloadField,
  alignStatePresetKeys,
  applyReferenceRewrites,
  auditAtomicComponent,
  COMPONENT_CONDITION_OPERATORS,
  COMPONENT_DATA_OPTIONS,
  COMPONENT_FIELD_KIND_OPTIONS,
  COMPONENT_STATE_TONE_DOTS,
  COMPONENT_STATE_TONES,
  type ComponentConditionDraft,
  type ComponentConditionOperator,
  type ComponentSectionOption,
  clampNumber as clamp,
  componentSectionOptions,
  conditionDependencyFields,
  descriptorFieldVisible as conditionHolds,
  conditionValueOptions,
  countReferenceMatches,
  countRoleReferences,
  createAtomicComponentType,
  createCustomSection,
  createEventPayloadKey,
  createSpecEvent,
  createDefaultSpecData as defaultData,
  summarizeSpecFieldDefault as defaultSummary,
  deleteAtomicComponent,
  describeSpecCondition,
  diffSourceLines,
  discardAtomicDraft,
  EVENT_KEY_PATTERN,
  EVENT_PAYLOAD_KIND_OPTIONS,
  eventCallRewrites,
  eventPayloadFields,
  eventTriggerSnippet,
  FRAMEWORK_CONTEXT_COMPLETIONS,
  fieldCompletionGroups,
  fieldInsertion,
  fieldReferenceRewrites,
  findingTarget,
  ISOLATED_CONTEXT_COMPLETIONS,
  isFrameworkComponentSource,
  isIsolatedComponentSource,
  isLegacyAtomicSource,
  isScreenSize as isSize,
  isTemplateComponentSource,
  loadComponentLibrary,
  MAX_CUSTOM_SECTIONS,
  MAX_EVENT_PAYLOAD_KEYS,
  MAX_STATE_PRESET_KEYS,
  publishAtomicComponent,
  RENDER_CONTEXT_COMPLETIONS,
  type ReferenceRewrite,
  readSpecCondition,
  reassignFieldsAfterCustomSectionRemoval,
  removeEventPayloadField,
  renameEventPayloadField,
  renameHighlightTexts,
  renameSpecEvent,
  retargetVisibleWhen,
  retypeSpecField as retype,
  rewriteSampleRoleId,
  rewriteTemplateEventName,
  saveAtomicDraft,
  setNumberFormatAffix as setAffix,
  setAtomicVisibility,
  setSpecFieldBound as setBound,
  setEventPayloadType,
  setStatePresetKey,
  sortSpecFieldsBySection as sortBySection,
  specDataShapeLabel,
  statePresetCandidateFields,
  createUniqueFieldKey as uniqueKey,
  withoutVisibleWhen as withoutWhen,
  writeSpecCondition,
} from '../screen/component-library';
import {
  type CompiledPreview,
  compilePreview,
  type PreviewDataMode,
  renderPreview,
  stateToneStyle,
} from '../screen/component-preview';
import {
  type IsolatedTrialResult,
  listIsolatedLibraryNames,
  readTemplateText,
  trialRunIsolatedMaterial,
} from '../screen/component-workshop';
import {
  compileReactFrameworkPreview,
  createReactFrameworkDraftSource,
  createReactFrameworkMetricDraftSource,
} from '../screen/framework-materials';
import type { ComponentDraftShape, OnlineMaterialPackageShape } from '../types';

/**
 * 原子组件编辑器：全页三栏 + 底部代码面板。
 *
 * - 左栏「结构」：数据形状、读数格式、可调项列表（按检查器分组、可拖动排序）；
 * - 中栏「预览」：可拖拽改尺寸的实时预览，四态 / 背景 / 缩放切换，下方是 CodeMirror 代码面板；
 * - 右栏「检查器」：选中可调项时编辑它的定义；否则按编译出的描述符呈现检查器，并直接改默认值。
 *
 * 改动自动存为草稿，不影响已发布版本；「发布」先体检，再写在线物料包并热刷新。
 * 规格词汇（section / kind / visibleWhen …）不出现在界面上，作者用语见 `component-library.ts`。
 */
type Field = BaseScreenMaterialSpecField;
type Backdrop = 'dark' | 'light' | 'screen';
type SaveState = 'clean' | 'dirty' | 'saving' | 'saved' | 'failed' | 'conflict';

interface DescriptorFieldView {
  readonly id: string;
  readonly label: string;
  readonly path: readonly (string | number)[];
  readonly control?: string;
  readonly when?: readonly {
    readonly path: readonly (string | number)[];
    readonly operator: string;
    readonly value?: unknown;
  }[];
}

interface ConfirmRequest {
  readonly kind: 'confirm';
  readonly options: {
    readonly title: string;
    readonly lines: readonly string[];
    readonly confirm: string;
    readonly danger?: boolean;
    readonly cancel?: boolean;
    readonly links?: readonly { readonly label: string; readonly run: () => void }[];
    readonly diff?: readonly { readonly kind: 'same' | 'add' | 'remove'; readonly text: string }[];
  };
  readonly resolve: (value: boolean) => void;
}

interface ReviewRequest {
  readonly kind: 'review';
  readonly options: {
    readonly title: string;
    readonly lines: readonly string[];
    readonly diff: readonly { readonly kind: 'same' | 'add' | 'remove'; readonly text: string }[];
    readonly firstVersion: boolean;
    readonly snapshots: IsolatedTrialResult['snapshots'];
    readonly libraries: readonly string[];
    readonly events: readonly string[];
  };
  readonly resolve: (value: boolean) => void;
}

const AUTOSAVE_DELAY = 1200;
/** 源码停止输入后交给适配器编译（500ms）。 */
const REFRESH_DELAY = 500;
const CODE_HEIGHT_KEY = 'base-screen.host.component-editor.code-height';
const KEY_PATTERN = /^[a-z][A-Za-z0-9]{0,39}$/;
/** 草稿还没落库的状态：离开 / 刷新前都要先处理。 */
const UNSAVED_STATES: readonly SaveState[] = ['dirty', 'saving', 'failed', 'conflict'];

export function ComponentAtomicEditPage(): React.ReactElement {
  const params = useParams<{ type: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const routeType = params.type === undefined || params.type === 'new' ? undefined : params.type;
  const template =
    ATOMIC_COMPONENT_TEMPLATES.find((item) => item.id === searchParams.get('template')) ??
    ATOMIC_COMPONENT_TEMPLATES[0]!;
  /** F 级新建入口：`?framework=react` 跳过模板选择，直接生成起步 TSX。 */
  const requestedFramework = searchParams.get('framework');
  /** S5 起点：`sample=metric` 时从构建期静态 MetricValue 组件复制源码与规格。 */
  const requestedSample = searchParams.get('sample');

  const [type, setType] = useState('');
  const [spec, setSpec] = useState<BaseScreenMaterialSpec>(
    template.build('host.online.pending').spec,
  );
  const [renderBody, setRenderBody] = useState('');
  const [templateText, setTemplateText] = useState<string | undefined>();
  const [isolated, setIsolated] = useState(false);
  /** F 级框架源码状态；undefined 表示当前不是框架源码组件。 */
  const [framework, setFramework] = useState<AtomicComponentSource['framework']>();
  const [pkg, setPkg] = useState<OnlineMaterialPackageShape | undefined>();
  const [draft, setDraft] = useState<ComponentDraftShape | undefined>();
  const [published, setPublished] = useState<AtomicComponentSource | undefined>();
  const [references, setReferences] = useState<AtomicComponentItem['references']>([]);
  const [saveState, setSaveState] = useState<SaveState>('clean');
  const [savedAt, setSavedAt] = useState<Date | undefined>();
  const [findings, setFindings] = useState<readonly BaseScreenAuthoringFinding[]>([]);
  const [selected, setSelected] = useState<number | undefined>();
  const [previewMode, setPreviewMode] = useState<PreviewDataMode>('ready');
  /** 舞台上的状态外观预览：'none' 表示不套用状态外观（组件自己的默认值）。 */
  const [stateTone, setStateTone] = useState<ScreenLevelTone | 'none'>('none');
  /** 主区频道：预览（舞台）或检查器（使用者看到的检查器）。入参定义只在左栏一处。 */
  const [centerMode, setCenterMode] = useState<'preview' | 'inspector'>('preview');
  const [backdrop, setBackdrop] = useState<Backdrop>('screen');
  const [zoom, setZoom] = useState<'fit' | 'actual'>('fit');
  const [previewSize, setPreviewSize] = useState<ScreenSize>({ ...spec.defaultSize });
  const [compiled, setCompiled] = useState<CompiledPreview | undefined>();
  const [compileError, setCompileError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [codeHeight, setCodeHeight] = useState(readCodeHeight);
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const [missing, setMissing] = useState<string | undefined>();
  /** 历史 L1/L3：只读可预览，原生实现回 vanilla 案例编辑。 */
  const [legacyReadOnly, setLegacyReadOnly] = useState(false);
  const [dialog, setDialog] = useState<ConfirmRequest | ReviewRequest | undefined>();
  const [sectionManagerOpen, setSectionManagerOpen] = useState(false);
  /** 左栏折叠状态：首屏只留「数据 + 可调项」，其余按当前规格决定展开还是折叠。 */
  const [openBlocks, setOpenBlocks] = useState({
    isolated: false,
    data: true,
    events: (spec.events ?? []).length > 0,
    format: spec.numberFormat !== undefined,
    states: (spec.statePresetKeys ?? []).length > 0,
  });
  const toggleBlock = (key: keyof typeof openBlocks): void => {
    setOpenBlocks((current) => ({ ...current, [key]: !current[key] }));
  };
  /** 定位到某个块之前先把它展开：折叠起来的块滚不过去。 */
  const revealBlock = (key: keyof typeof openBlocks): void => {
    setOpenBlocks((current) => (current[key] ? current : { ...current, [key]: true }));
  };
  /** 重排后的读屏播报：拖拽没有可见的落点结果，靠这条告诉作者字段去了哪儿。 */
  const [announce, setAnnounce] = useState('');

  /** 内置 6 项 + 当前规格的自定义分组，每次渲染检查器都要按当前 spec 重新算。 */
  const sectionOptions = useMemo(() => componentSectionOptions(spec), [spec]);
  const sectionTargetOf = (id: string): 'props' | 'style' =>
    sectionOptions.find((section) => section.id === id)?.target ?? 'props';

  const state = useRef({
    type: '',
    spec,
    renderBody,
    templateText,
    framework,
    saveState: 'clean' as SaveState,
    draft: undefined as ComponentDraftShape | undefined,
    pkg: undefined as OnlineMaterialPackageShape | undefined,
    published: undefined as AtomicComponentSource | undefined,
    findings: [] as readonly BaseScreenAuthoringFinding[],
    compileError: undefined as string | undefined,
  });
  state.current = {
    ...state.current,
    type,
    spec,
    renderBody,
    templateText,
    framework,
    saveState,
    draft,
    pkg,
    published,
    findings,
    compileError,
  };

  const saveTimer = useRef<number | undefined>(undefined);
  const refreshTimer = useRef<number | undefined>(undefined);
  const refreshToken = useRef(0);
  /** 作者已经确认「带着未保存的改动离开」，之后的离开不再重复问。 */
  const leaveApproved = useRef(false);
  /** F 级编译未结束时不能自动存稿，避免存下「新源码 + 旧产物/旧摘要」。 */
  const compilePending = useRef(false);
  const disposed = useRef(false);
  const stageMount = useRef<HTMLDivElement>(null);
  const stageBox = useRef<HTMLDivElement>(null);
  const stageFrame = useRef<HTMLDivElement>(null);
  const stageHandle = useRef<HTMLButtonElement>(null);
  const codeHost = useRef<HTMLDivElement>(null);
  const codePanel = useRef<HTMLElement>(null);
  const codeSplit = useRef<HTMLDivElement>(null);
  const code = useRef<CodeEditorHandle | undefined>(undefined);
  const center = useRef<HTMLDivElement>(null);
  const left = useRef<HTMLElement>(null);
  const menuAnchor = useRef<HTMLDivElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);

  const source = useCallback((): AtomicComponentSource => {
    const current = state.current;
    if (current.framework !== undefined) {
      return { spec: current.spec, renderBody: '', framework: current.framework };
    }
    return current.templateText === undefined
      ? { spec: current.spec, renderBody: current.renderBody }
      : {
          // 不合法的 JSON 原样交给规格解析：体检会如实报「template 不是对象」，不阻止继续编辑。
          spec: {
            ...current.spec,
            template: readTemplateText(current.templateText).value as NonNullable<
              BaseScreenMaterialSpec['template']
            >,
          },
          renderBody: '',
        };
  }, []);

  const applySource = useCallback((next: AtomicComponentSource): void => {
    if (next.framework !== undefined) {
      setFramework(next.framework);
      setSpec(next.spec);
      setRenderBody('');
      setIsolated(false);
      setTemplateText(undefined);
      setPreviewSize(
        isSize(next.spec.defaultSize) ? { ...next.spec.defaultSize } : { width: 240, height: 120 },
      );
      setSelected(undefined);
      code.current?.setValue(next.framework.authoringSource);
      state.current = {
        ...state.current,
        spec: next.spec,
        renderBody: '',
        templateText: undefined,
        framework: next.framework,
      };
      return;
    }
    setFramework(undefined);
    const { template: nextTemplate, ...rest } = next.spec;
    const isTemplate = isTemplateComponentSource(next);
    const nextSpec = isTemplate ? (rest as BaseScreenMaterialSpec) : next.spec;
    const nextTemplateText =
      nextTemplate === undefined
        ? undefined
        : typeof nextTemplate === 'string'
          ? nextTemplate
          : JSON.stringify(nextTemplate, null, 2);
    setSpec(nextSpec);
    setRenderBody(next.renderBody);
    setIsolated(isIsolatedComponentSource(next));
    setTemplateText(nextTemplateText);
    setPreviewSize(
      isSize(nextSpec.defaultSize) ? { ...nextSpec.defaultSize } : { width: 240, height: 120 },
    );
    setSelected(undefined);
    code.current?.setValue(nextTemplateText ?? next.renderBody);
    state.current = {
      ...state.current,
      spec: nextSpec,
      renderBody: next.renderBody,
      templateText: nextTemplateText,
      framework: undefined,
    };
  }, []);

  const saveDraft = useCallback(async (): Promise<void> => {
    // 编译还没回来时先不落库；refresh() 成功后会重新排队一次存稿。
    if (state.current.framework !== undefined && compilePending.current) return;
    window.clearTimeout(saveTimer.current);
    const current = state.current;
    if (legacyReadOnly) return;
    if (current.saveState !== 'dirty' || current.type === '') return;
    setSaveState('saving');
    state.current.saveState = 'saving';
    const result = await saveAtomicDraft({
      type: current.type,
      source: source(),
      revision: current.draft?.revision ?? 0,
    });
    if (disposed.current) return;
    if (!result.ok) {
      const next: SaveState = result.code === 'REVISION_CONFLICT' ? 'conflict' : 'failed';
      setSaveState(next);
      state.current.saveState = next;
      if (next === 'failed') {
        // 网络抖动：5 秒后重试一次；期间的新改动会让它重新变成「有改动」。
        saveTimer.current = window.setTimeout(() => {
          if (state.current.saveState !== 'failed') return;
          setSaveState('dirty');
          state.current.saveState = 'dirty';
          void saveDraft();
        }, 5000);
      }
      return;
    }
    setDraft(result.value);
    state.current.draft = result.value;
    setSavedAt(new Date());
    const next = state.current.saveState === 'saving' ? 'saved' : state.current.saveState;
    setSaveState(next);
    state.current.saveState = next;
    if (
      routeType === undefined &&
      !window.location.hash.includes(encodeURIComponent(current.type))
    ) {
      // 新建的组件第一次落库：地址换成它自己的，刷新后仍能回到这里（不触发路由重挂）。
      history.replaceState(null, '', `#/components/atomic/${encodeURIComponent(current.type)}`);
    }
  }, [legacyReadOnly, routeType, source]);

  const refresh = useCallback(async (): Promise<void> => {
    const token = ++refreshToken.current;
    const current = source();
    const frameworkSource = current.framework;
    const frameworkCompile = frameworkSource !== undefined;
    let frameworkCompileOk = false;
    if (frameworkCompile) compilePending.current = true;
    try {
      if (frameworkSource !== undefined) {
        // F 级：走 React 框架编译器，编译成功写回最新产物/摘要，
        // 编译失败保留上一版预览并在体检面板列出错误。
        const nextCompiled = await compileReactFrameworkPreview(
          current.spec,
          frameworkSource.authoringSource,
          { id: state.current.type === '' ? 'draft' : state.current.type },
        );
        if (disposed.current || token !== refreshToken.current) return;
        const nextFramework = nextCompiled.ok
          ? {
              ...frameworkSource,
              compiledComponent: nextCompiled.value.compiledComponent,
              authoringDigest: nextCompiled.value.authoringDigest,
            }
          : frameworkSource;
        // 编译成功后再体检：用刚写回的新摘要，避免「旧摘要 vs 新源码」误报。
        const nextFindings = await auditAtomicComponent({ ...current, framework: nextFramework });
        if (disposed.current || token !== refreshToken.current) return;
        if (nextCompiled.ok) {
          setFramework(nextFramework);
          state.current.framework = nextFramework;
          setCompiled(nextCompiled.value.preview);
          setCompileError(undefined);
          setFindings(nextFindings);
          state.current.findings = nextFindings;
          frameworkCompileOk = true;
        } else {
          const message = nextCompiled.diagnostics[0]?.message ?? 'React 组件编译失败。';
          setCompileError(message);
          const merged = [
            { rule: 'F1', severity: 'error' as const, message: `编译失败：${message}` },
            ...nextFindings,
          ];
          setFindings(merged);
          state.current.findings = merged;
        }
        return;
      }
      const [nextCompiled, nextFindings] = await Promise.all([
        compilePreview(current),
        auditAtomicComponent(current),
      ]);
      if (disposed.current || token !== refreshToken.current) return;
      let merged = nextFindings;
      if (nextCompiled.ok && nextCompiled.value.isolated !== undefined) {
        // 预览就是沙箱运行：把它记下的异常 / 拦截如实列出来（警告；发布前的试运行才是门禁）。
        const seen = new Set<string>();
        const runtime = nextCompiled.value.isolated
          .audit()
          .filter((record) => {
            const key = `${record.kind}:${record.message}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          })
          .slice(-6)
          .map((record) => ({
            rule: 'SANDBOX',
            severity: 'warning' as const,
            message: `预览运行时${record.kind === 'csp' ? '被 CSP 拦下' : ''}：${record.message}`,
          }));
        merged = [...merged, ...runtime];
      }
      setFindings(merged);
      state.current.findings = merged;
      if (nextCompiled.ok) {
        setCompiled(nextCompiled.value);
        setCompileError(undefined);
      } else {
        setCompileError(nextCompiled.message);
      }
    } finally {
      if (frameworkCompile && token === refreshToken.current) {
        compilePending.current = false;
        // 编译期间被跳过的自动存稿在这里补上；编译失败不补，避免把错位对落库。
        if (!disposed.current && frameworkCompileOk && state.current.saveState === 'dirty') {
          window.clearTimeout(saveTimer.current);
          saveTimer.current = window.setTimeout(() => void saveDraft(), 0);
        }
      }
    }
  }, [saveDraft, source]);

  const scheduleRefresh = useCallback(
    (delay = REFRESH_DELAY): void => {
      window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => void refresh(), delay);
    },
    [refresh],
  );

  const changed = useCallback((): void => {
    if (legacyReadOnly) return;
    setSaveState('dirty');
    state.current.saveState = 'dirty';
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void saveDraft(), AUTOSAVE_DELAY);
    scheduleRefresh();
  }, [legacyReadOnly, saveDraft, scheduleRefresh]);

  const updateSpec = useCallback(
    (next: BaseScreenMaterialSpec, options?: { readonly dismissSelection?: boolean }): void => {
      setSpec(next);
      state.current.spec = next;
      if (options?.dismissSelection === true) setSelected(undefined);
      changed();
    },
    [changed],
  );

  const updateFields = useCallback(
    (
      fields: readonly Field[],
      options?: {
        readonly dismissSelection?: boolean;
        readonly rename?: { readonly from: string; readonly to: string };
      },
    ): Field[] => {
      const sorted = sortBySection(fields, state.current.spec.customSections);
      // 状态外观键跟着字段走：改名同步、不再合格的（删掉 / 换到 props / 换成数字）去掉。
      const aligned = alignStatePresetKeys(
        { ...state.current.spec, fields: sorted },
        options?.rename,
      );
      updateSpec(
        aligned,
        options?.dismissSelection === true ? { dismissSelection: true } : undefined,
      );
      return sorted;
    },
    [updateSpec],
  );

  const selectField = (index: number | undefined): void => {
    setSelected(index);
    if (index === undefined) return;
    queueMicrotask(() => {
      const key = state.current.spec.fields[index]?.key;
      if (key === undefined) return;
      left.current?.querySelector<HTMLElement>(`[data-component-field="${key}"]`)?.focus();
    });
  };

  const moveField = (index: number, delta: number): void => {
    const fields = state.current.spec.fields;
    const target = index + delta;
    const field = fields[index];
    const other = fields[target];
    if (field === undefined || other === undefined || other.section !== field.section) return;
    reorder(index, target);
  };

  const reorder = (from: number, to: number): void => {
    const fields = [...state.current.spec.fields];
    const [moved] = fields.splice(from, 1);
    if (moved === undefined) return;
    const target = fields[Math.min(to, fields.length - 1)];
    if (target !== undefined && target.section !== moved.section) {
      // 跨分组会翻转代码里的访问点（props.名字 ↔ style.名字），拖动不能替作者做这个决定：
      // 与键盘排序（`moveField` 只在组内移动）保持一致，改为提示去右侧显式改分组。
      showToast(
        '跨分组会改变代码里的访问点（props.名字 / style.名字），请在右侧「放在检查器的哪一组」里修改。',
        'info',
      );
      return;
    }
    fields.splice(to, 0, moved);
    const next = updateFields(fields);
    const at = next.findIndex((field) => field.key === moved.key);
    setSelected(at);
    setAnnounce(`已把「${moved.label}」移到第 ${at + 1} 位`);
  };

  const addField = (kind: Field['kind']): void => {
    const keys = new Set(state.current.spec.fields.map((field) => field.key));
    const field = retype(
      {
        key: uniqueKey(kind === 'color' ? 'color' : 'option', keys),
        label: '新可调项',
        section: 'structure',
        kind: 'text',
        default: '',
      },
      kind,
      state.current.spec.customSections,
    );
    const fields = sortBySection(
      [...state.current.spec.fields, field],
      state.current.spec.customSections,
    );
    updateSpec({ ...state.current.spec, fields });
    setSelected(fields.findIndex((item) => item.key === field.key));
  };

  /** 在光标处长出某个字段的访问点（作者点「还没用到」时用）。 */
  const insertFieldAccess = (field: Field): void => {
    const mode =
      framework !== undefined
        ? 'framework'
        : templateText !== undefined
          ? 'template'
          : isolated
            ? 'isolated'
            : 'render';
    if (mode === 'template') return;
    const handle = code.current;
    if (handle === undefined) return;
    const insertion = fieldInsertion(
      mode,
      mode === 'framework' ? 'react' : undefined,
      handle.getValue(),
      handle.cursorOffset(),
      field,
      state.current.spec,
    );
    if (insertion !== undefined) handle.insertAt(insertion.position, insertion.text);
  };

  const removeField = (index: number): void => {
    const field = state.current.spec.fields[index];
    if (field === undefined) return;
    setSelected(undefined);
    const fields = state.current.spec.fields
      .filter((_, at) => at !== index)
      .map((item) => (item.visibleWhen?.key === field.key ? withoutWhen(item) : item));
    const format = state.current.spec.numberFormat;
    const sorted = sortBySection(fields, state.current.spec.customSections);
    const next =
      format?.visibleWhen?.key === field.key
        ? (() => {
            const { visibleWhen: _drop, ...rest } = format;
            return { ...state.current.spec, numberFormat: rest, fields: sorted };
          })()
        : { ...state.current.spec, fields: sorted };
    updateSpec(alignStatePresetKeys(next));
    showToast(`已删除「${field.label}」`, 'info');
  };

  // ———————————————————————————————————— 自定义分组 ————————————————————————————————————

  const addCustomSection = (label: string, target: 'props' | 'style', advanced = false): void => {
    const existing = new Set(sectionOptions.map((section) => section.id));
    const section = createCustomSection(label, target, existing, advanced);
    updateSpec({
      ...state.current.spec,
      customSections: [...(state.current.spec.customSections ?? []), section],
    });
  };

  const updateCustomSection = (
    id: string,
    label: string,
    target: 'props' | 'style',
    advanced: boolean,
  ): void => {
    updateSpec({
      ...state.current.spec,
      customSections: (state.current.spec.customSections ?? []).map((section) =>
        section.id === id
          ? { id, label, target, ...(advanced ? { advanced: true as const } : {}) }
          : section,
      ),
    });
  };

  const removeCustomSection = async (id: string): Promise<void> => {
    const section = (state.current.spec.customSections ?? []).find((item) => item.id === id);
    if (section === undefined) return;
    const memberCount = state.current.spec.fields.filter((field) => field.section === id).length;
    if (memberCount > 0) {
      const ok = await confirm({
        title: `删除分组「${section.label}」`,
        lines: [`正在被 ${memberCount} 个可调项使用；删除后这些字段会移回内置的默认分组。`],
        confirm: '删除分组',
        danger: true,
      });
      if (!ok) return;
    }
    const fields = reassignFieldsAfterCustomSectionRemoval(
      state.current.spec.fields,
      id,
      section.target,
    );
    updateSpec({
      ...state.current.spec,
      customSections: (state.current.spec.customSections ?? []).filter((item) => item.id !== id),
      fields: sortBySection(
        fields,
        (state.current.spec.customSections ?? []).filter((item) => item.id !== id),
      ),
    });
  };

  // ———————————————————————————————————— 事件编辑 ————————————————————————————————————

  const addEvent = (): void => {
    const existing = new Set(state.current.spec.events?.map((event) => event.name) ?? []);
    const event = createSpecEvent('新事件', existing);
    updateSpec({ ...state.current.spec, events: [...(state.current.spec.events ?? []), event] });
  };

  const removeEvent = (name: string): void => {
    const events = (state.current.spec.events ?? []).filter((event) => event.name !== name);
    updateSpec({ ...state.current.spec, events });
  };

  const updateEvent = (name: string, next: BaseScreenMaterialSpecEvent): void => {
    const events = (state.current.spec.events ?? []).map((event) =>
      event.name === name ? next : event,
    );
    updateSpec({ ...state.current.spec, events });
  };

  const addPayloadToEvent = (event: BaseScreenMaterialSpecEvent): void => {
    const existing = new Set(Object.keys(event.payload ?? {}));
    const key = createEventPayloadKey(existing);
    updateEvent(event.name, addEventPayloadField(event, key, 'string'));
  };

  /**
   * 改事件名（`{ name, label, payload? }` 里 name 是作者可管理的身份）。
   * 提交后问作者是否一并改写代码里的触发调用；不改写时高亮旧引用，由作者自己同步。
   */
  const renameEvent = async (
    event: BaseScreenMaterialSpecEvent,
    input: HTMLInputElement,
  ): Promise<void> => {
    const from = event.name;
    const next = input.value.trim();
    if (next === from) return;
    const events = state.current.spec.events ?? [];
    if (!EVENT_KEY_PATTERN.test(next)) {
      input.value = from;
      showToast('事件名用小写字母开头，只能含字母和数字（最多 32 个字符）。', 'error');
      return;
    }
    if (events.some((item) => item.name === next)) {
      input.value = from;
      showToast(`事件名 ${next} 已被其它事件占用。`, 'error');
      return;
    }
    updateSpec({ ...state.current.spec, events: renameSpecEvent(events, from, next) });
    if (codeMode === 'template') {
      await syncTemplateEventName(from, next);
      return;
    }
    await syncReferences(eventCallRewrites(codeMode, from, next), `事件改名 ${from} → ${next}`);
  };

  /** 改负载键名：只改声明；代码里构造 payload 的键无法从文本判定，只高亮 + 告知。 */
  const renamePayloadKey = (
    event: BaseScreenMaterialSpecEvent,
    from: string,
    input: HTMLInputElement,
  ): void => {
    const next = input.value.trim();
    if (next === from) return;
    if (!EVENT_KEY_PATTERN.test(next) || (event.payload !== undefined && next in event.payload)) {
      input.value = from;
      showToast('负载键用小写字母开头，只能含字母和数字，且不能与已有键重名。', 'error');
      return;
    }
    updateEvent(event.name, renameEventPayloadField(event, from, next));
    const text = codeText();
    // 负载键只会是字母数字（EVENT_KEY_PATTERN），不需要转义。
    const hits = text === '' ? 0 : (text.match(new RegExp(`\\b${from}\\b`, 'g')) ?? []).length;
    if (hits > 0) {
      code.current?.highlightMatches([from]);
      showToast(
        `负载键已改名为 ${next}；代码里有 ${hits} 处 ${from} 需要你确认（未自动改写）。`,
        'info',
      );
    }
  };

  /** 复制触发代码到剪贴板：L2 模板物料没有代码可触发，不提供复制。 */
  const copyEventTrigger = async (event: BaseScreenMaterialSpecEvent): Promise<void> => {
    if (codeMode === 'template') return;
    const snippet = eventTriggerSnippet(event, codeMode);
    await navigator.clipboard.writeText(snippet);
    showToast(`已复制：${snippet}`, 'success');
  };

  const setDefaultSize = (size: ScreenSize): void => {
    const width = clamp(Math.round(size.width), 8, 4096);
    const height = clamp(Math.round(size.height), 8, 4096);
    const next = { ...state.current.spec, defaultSize: { width, height } };
    setPreviewSize({ width, height });
    updateSpec(next);
  };

  const confirm = (options: ConfirmRequest['options']): Promise<boolean> =>
    new Promise((resolve) => setDialog({ kind: 'confirm', options, resolve }));

  const review = (options: ReviewRequest['options']): Promise<boolean> =>
    new Promise((resolve) => setDialog({ kind: 'review', options, resolve }));

  const withBusy = async (work: () => Promise<void>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  // ———————————————————————————————————— 引用同步 ————————————————————————————————————

  /** 代码面板当前文本（面板未就绪时退回状态里的那一份）。 */
  const codeText = (): string =>
    code.current?.getValue() ??
    state.current.templateText ??
    state.current.framework?.authoringSource ??
    state.current.renderBody;

  /** 把新文本写回代码面板与状态：`setValue` 不触发 onChange，状态要自己同步。 */
  const writeCodeText = (next: string): void => {
    if (state.current.templateText !== undefined) {
      setTemplateText(next);
      state.current.templateText = next;
    } else if (state.current.framework !== undefined) {
      const nextFramework = { ...state.current.framework, authoringSource: next };
      setFramework(nextFramework);
      state.current.framework = nextFramework;
    } else {
      setRenderBody(next);
      state.current.renderBody = next;
    }
    code.current?.setValue(next);
    changed();
  };

  /**
   * 改名 / 换分组 / 改事件名之后同步代码引用：命中时先问作者，确认才改写；
   * 不改写时保留旧引用并高亮提示。解构写法与动态访问无法从文本判定，永远不改写。
   */
  const syncReferences = async (
    rewrites: readonly ReferenceRewrite[],
    title: string,
  ): Promise<void> => {
    if (rewrites.length === 0) return;
    const handle = code.current;
    if (handle === undefined) return;
    const source = handle.getValue();
    const hits = countReferenceMatches(source, rewrites);
    if (hits === 0) return;
    const first = rewrites[0] as ReferenceRewrite;
    const ok = await confirm({
      title,
      lines: [
        `代码里有 ${hits} 处 ${first.from}，要一并改成 ${first.to} 吗？`,
        '只改写带前缀的访问点；解构写法（const { 名字 } = props）与动态访问（props[名字]）不会被改写。',
        '选「取消」则只改名字，旧引用会高亮提示，由你自己同步。',
      ],
      confirm: '一并更新',
    });
    if (!ok) {
      handle.highlightMatches(rewrites.map((item) => item.from));
      showToast(`已保留 ${hits} 处旧引用，记得自己同步。`, 'info');
      return;
    }
    const applied = applyReferenceRewrites(source, rewrites);
    writeCodeText(applied.text);
    showToast(`已同步 ${applied.count} 处引用。`, 'success');
  };

  /** L2 模板里 `on` 绑定的事件名：按结构改写（模板是 JSON），同样先问作者。 */
  const syncTemplateEventName = async (from: string, to: string): Promise<void> => {
    const applied = rewriteTemplateEventName(state.current.templateText ?? '', from, to);
    if (applied.count === 0) return;
    const ok = await confirm({
      title: `事件改名 ${from} → ${to}`,
      lines: [`模板里有 ${applied.count} 处 on 绑定，要一并更新吗？`],
      confirm: '一并更新',
    });
    if (!ok) {
      showToast(`已保留 ${applied.count} 处旧绑定，记得自己同步。`, 'info');
      return;
    }
    writeCodeText(applied.text);
    showToast(`已同步 ${applied.count} 处模板绑定。`, 'success');
  };

  /** 替换一个可调项；改名时让引用它的显示条件一起改，避免悬空。 */
  const replaceField = (
    index: number,
    next: Field,
    options?: { readonly reselect?: boolean },
  ): void => {
    const previousKey = state.current.spec.fields[index]?.key ?? '';
    const renamed = previousKey !== next.key;
    const fields = state.current.spec.fields.map((item, at) => {
      if (at === index) return next;
      if (renamed && item.visibleWhen?.key === previousKey) {
        return { ...item, visibleWhen: retargetVisibleWhen(item.visibleWhen, next.key) };
      }
      return item;
    });
    const sorted = updateFields(
      fields,
      renamed ? { rename: { from: previousKey, to: next.key } } : undefined,
    );
    if (options?.reselect === true) {
      setSelected(sorted.findIndex((item) => item.key === next.key));
    }
  };

  /** 换控件类型：依赖它的显示条件取值会失效，一并去掉。 */
  const retypeSelectedField = (index: number, next: Field): void => {
    const previousKey = state.current.spec.fields[index]?.key ?? '';
    const fields = state.current.spec.fields.map((item, at) =>
      at === index ? next : item.visibleWhen?.key === previousKey ? withoutWhen(item) : item,
    );
    const sorted = updateFields(fields);
    setSelected(sorted.findIndex((item) => item.key === next.key));
  };

  /** 「代码里的名字」是身份：失焦 / 回车才提交，提交时一并同步代码引用。 */
  const commitFieldKey = async (index: number, input: HTMLInputElement): Promise<void> => {
    const field = state.current.spec.fields[index];
    if (field === undefined) return;
    const next = input.value.trim();
    if (next === field.key) {
      input.value = field.key;
      return;
    }
    if (!KEY_PATTERN.test(next)) {
      input.value = field.key;
      showToast('代码里的名字用小写字母开头，只用字母和数字（如 fillColor）。', 'error');
      return;
    }
    if (state.current.spec.fields.some((item) => item.key === next)) {
      input.value = field.key;
      showToast(`名字 ${next} 已被其它可调项占用。`, 'error');
      return;
    }
    const mode = codeMode;
    const rewrites = fieldReferenceRewrites(
      mode,
      state.current.spec,
      field,
      { key: next, section: field.section },
      mode === 'framework' ? 'react' : undefined,
    );
    replaceField(index, { ...field, key: next }, { reselect: true });
    await syncReferences(rewrites, `改名「${field.label}」`);
  };

  /** 换分组会翻转代码访问点（props.名字 ↔ style.名字）：先问，再改。 */
  const commitFieldSection = async (index: number, value: string): Promise<void> => {
    const field = state.current.spec.fields[index];
    if (field === undefined) return;
    const section = sectionOptions.find((item) => item.id === value)?.id ?? field.section;
    if (section === field.section) return;
    const mode = codeMode;
    const label = sectionOptions.find((item) => item.id === section)?.label ?? section;
    const rewrites = fieldReferenceRewrites(
      mode,
      state.current.spec,
      field,
      { key: field.key, section },
      mode === 'framework' ? 'react' : undefined,
    );
    replaceField(index, { ...field, section }, { reselect: true });
    await syncReferences(rewrites, `把「${field.label}」移到「${label}」`);
  };

  /**
   * 换控件类型会丢掉这一项独有的定义（范围、单位、选项）并重置默认值，
   * 还会去掉依赖它的显示条件：有东西可丢时先问一次，取消则把下拉恢复原值。
   */
  const changeSelectedFieldKind = async (
    index: number,
    kind: Field['kind'],
    select: HTMLSelectElement,
  ): Promise<void> => {
    const field = state.current.spec.fields[index];
    if (field === undefined || field.kind === kind) return;
    const loses: string[] = [];
    if (field.kind === 'number' && (field.min !== undefined || field.max !== undefined)) {
      loses.push('取值范围');
    }
    if (field.kind === 'number' && field.unit !== undefined) loses.push('单位');
    if (field.kind === 'choice' && (field.options?.length ?? 0) > 0) loses.push('选项列表');
    if (state.current.spec.fields.some((item) => item.visibleWhen?.key === field.key)) {
      loses.push('依赖它的显示条件');
    }
    if (loses.length > 0) {
      const label = COMPONENT_FIELD_KIND_OPTIONS.find((item) => item.id === kind)?.label ?? kind;
      const ok = await confirm({
        title: `把「${field.label}」换成${label}`,
        lines: [`会丢掉：${loses.join('、')}。`, '默认值会换成新类型的初值；这一步不能撤销。'],
        confirm: '仍然更换',
        danger: true,
      });
      if (!ok) {
        select.value = field.kind;
        return;
      }
    }
    retypeSelectedField(index, retype(field, kind, state.current.spec.customSections));
  };

  /**
   * 数据角色的「代码里的名字」：失焦 / 回车才提交。示例行是数据、确定性同步；
   * 代码里的 `.<id>` 前面不一定是行数据，不能猜，只高亮 + 告知。
   */
  const commitRoleId = (index: number, input: HTMLInputElement): void => {
    const data = state.current.spec.data;
    if (data.kind !== 'rows') return;
    const role = data.roles[index];
    if (role === undefined) return;
    const next = input.value.trim();
    if (next === role.id) {
      input.value = role.id;
      return;
    }
    if (!KEY_PATTERN.test(next) || data.roles.some((item) => item.id === next)) {
      input.value = role.id;
      showToast('代码里的名字用小写字母开头、只用字母和数字，且不能与其它列重名。', 'error');
      return;
    }
    const synced = rewriteSampleRoleId(data.sample, role.id, next);
    updateSpec({
      ...state.current.spec,
      data: {
        ...data,
        roles: data.roles.map((item, at) => (at === index ? { ...item, id: next } : item)),
        sample: synced.sample,
      },
    });
    const hits = countRoleReferences(codeText(), role.id);
    if (hits > 0) {
      code.current?.highlightMatches([`.${role.id}`]);
      showToast(`示例行已同步；代码里有 ${hits} 处 .${role.id} 需要你确认（未自动改写）。`, 'info');
      return;
    }
    if (synced.count > 0) showToast(`已同步 ${synced.count} 行示例数据的列名。`, 'success');
  };

  /** 示例行单元格文本：列即角色，键自动对齐，不必手写 JSON。 */
  const sampleCellText = (row: ScreenJsonObject, roleId: string): string => {
    const value = row[roleId];
    if (value === undefined || value === null) return '';
    return typeof value === 'string' ? value : JSON.stringify(value);
  };

  /** 写回一个单元格：按这一列声明的类型归一，非法输入把输入框恢复成原值。 */
  const setSampleCell = (
    rowIndex: number,
    role: { readonly id: string; readonly valueType: 'string' | 'number' },
    input: HTMLInputElement,
  ): void => {
    const data = state.current.spec.data;
    if (data.kind !== 'rows') return;
    const row = data.sample[rowIndex];
    if (row === undefined) return;
    const text = input.value;
    let next: string | number;
    if (role.valueType === 'number') {
      const parsed = Number(text);
      if (text.trim() === '' || !Number.isFinite(parsed)) {
        input.value = sampleCellText(row, role.id);
        return;
      }
      next = parsed;
    } else {
      next = text;
    }
    updateSpec({
      ...state.current.spec,
      data: {
        ...data,
        sample: data.sample.map((item, at) =>
          at === rowIndex ? ({ ...item, [role.id]: next } as ScreenJsonObject) : item,
        ),
      },
    });
  };

  /** 新增一行示例：每一列按自己的类型给初值。 */
  const addSampleRow = (): void => {
    const data = state.current.spec.data;
    if (data.kind !== 'rows') return;
    const row: Record<string, string | number> = {};
    for (const role of data.roles) row[role.id] = role.valueType === 'number' ? 0 : '';
    updateSpec({
      ...state.current.spec,
      data: { ...data, sample: [...data.sample, row as ScreenJsonObject] },
    });
  };

  const removeSampleRow = (index: number): void => {
    const data = state.current.spec.data;
    if (data.kind !== 'rows') return;
    updateSpec({
      ...state.current.spec,
      data: { ...data, sample: data.sample.filter((_, at) => at !== index) },
    });
  };

  /** 换数据形状会丢掉已配的列与示例数据：当前形状已改过时先问一次。 */
  const changeDataShape = async (kind: BaseScreenMaterialSpecData['kind']): Promise<void> => {
    const data = state.current.spec.data;
    if (data.kind === kind) return;
    if (JSON.stringify(data) !== JSON.stringify(defaultData(data.kind))) {
      const label = COMPONENT_DATA_OPTIONS.find((item) => item.id === kind)?.label ?? kind;
      const ok = await confirm({
        title: `把数据形状换成「${label}」`,
        lines: ['当前已配置的列与示例数据会被新形状的默认值替换。', '这一步不能撤销。'],
        confirm: '仍然更换',
        danger: true,
      });
      if (!ok) return;
    }
    updateSpec({ ...state.current.spec, data: defaultData(kind) });
  };

  /** 换值类型会重置示例值：示例值已改过时先问一次，取消则把下拉恢复原值。 */
  const changeScalarValueType = async (
    valueType: 'number' | 'string',
    select: HTMLSelectElement,
  ): Promise<void> => {
    const data = state.current.spec.data;
    if (data.kind !== 'scalar' || data.valueType === valueType) return;
    if (JSON.stringify(data) !== JSON.stringify(defaultData('scalar'))) {
      const ok = await confirm({
        title: `把值的类型换成${valueType === 'string' ? '文字' : '数字'}`,
        lines: ['示例值会换成新类型的初值。', '这一步不能撤销。'],
        confirm: '仍然更换',
        danger: true,
      });
      if (!ok) {
        select.value = data.valueType;
        return;
      }
    }
    updateSpec({
      ...state.current.spec,
      data: { kind: 'scalar', valueType, sample: valueType === 'string' ? '示例' : 0 },
    });
  };

  /** 已发布版本的源码文本（用于看差异）；L2 模板按当前 JSON 形态序列化。 */
  const publishedSourceText = (): string => {
    const published = state.current.published;
    if (published === undefined) return '';
    if (published.framework !== undefined) return published.framework.authoringSource;
    if (isTemplateComponentSource(published)) {
      return JSON.stringify(published.spec.template ?? {}, null, 2);
    }
    return published.renderBody;
  };

  /** 只读查看当前代码与已发布版本的差异：不发布、不改任何东西。 */
  const showPublishedDiff = async (): Promise<void> => {
    if (state.current.published === undefined) return;
    const before = publishedSourceText();
    const after = codeText();
    await confirm({
      title: '与已发布版本的差异',
      lines: [
        before === after ? '当前代码与已发布版本相同。' : '下面是当前代码相对已发布版本的改动。',
      ],
      confirm: '关闭',
      cancel: false,
      diff: diffSourceLines(before, after),
    });
  };

  /**
   * 离开前把草稿落库；落不进去（失败 / 冲突 / 编译未回）就问作者是否仍然离开，
   * 不再无声丢改动。
   */
  const guardLeave = async (): Promise<boolean> => {
    if (leaveApproved.current) return true;
    if (state.current.saveState === 'dirty' || state.current.saveState === 'saving') {
      await saveDraft();
    }
    if (!UNSAVED_STATES.includes(state.current.saveState)) return true;
    const ok = await confirm({
      title: '草稿还没保存成功',
      lines: [
        state.current.saveState === 'conflict'
          ? '草稿已被其他会话修改，当前改动没有保存。'
          : '草稿保存失败，当前改动没有保存。',
        '现在离开会丢失这些改动。',
      ],
      confirm: '仍然离开',
      danger: true,
    });
    if (ok) leaveApproved.current = true;
    return ok;
  };

  const leave = async (href: string): Promise<void> => {
    if (await guardLeave()) navigate(href);
  };

  /** 冲突态的重新载入：会覆盖这里未保存的改动，先问一次。 */
  const reloadPage = async (): Promise<void> => {
    const ok = await confirm({
      title: '重新载入会丢弃当前改动',
      lines: ['草稿已被其他会话修改；重新载入会用服务器上的版本覆盖你在这里的改动。'],
      confirm: '重新载入',
      danger: true,
    });
    if (!ok) return;
    leaveApproved.current = true;
    window.location.reload();
  };

  /** 从静态 MetricValue 示例开始：复制出全新的在线草稿，不覆盖当前组件。 */
  const useMetricSample = async (): Promise<void> => {
    if (framework === undefined) return;
    if (state.current.saveState === 'dirty') {
      await saveDraft();
      if (['failed', 'conflict', 'dirty'].includes(state.current.saveState)) {
        showToast('请先保存当前草稿，再从示例新建。', 'error');
        return;
      }
    }
    const ok = await confirm({
      title: '以 MetricValue 为起点新建',
      lines: [
        '会用静态示例的规格与源码创建一个新组件草稿；当前组件与已发布版本都不受影响。',
        '新草稿发布前不会出现在物料库里。',
      ],
      confirm: '新建草稿',
    });
    if (!ok) return;
    const nextType = createAtomicComponentType('metric-value');
    const created = await createReactFrameworkMetricDraftSource(nextType);
    if (!created.ok) {
      showToast(created.message, 'error');
      return;
    }
    const saved = await saveAtomicDraft({ type: nextType, source: created.value, revision: 0 });
    if (!saved.ok) {
      showToast(`新建草稿失败：${saved.message}`, 'error');
      return;
    }
    window.clearTimeout(saveTimer.current);
    setType(nextType);
    state.current.type = nextType;
    setPkg(undefined);
    state.current.pkg = undefined;
    setDraft(saved.value);
    state.current.draft = saved.value;
    setPublished(undefined);
    state.current.published = undefined;
    setReferences([]);
    setLegacyReadOnly(false);
    applySource(created.value);
    setSavedAt(new Date());
    setSaveState('clean');
    state.current.saveState = 'clean';
    history.replaceState(null, '', `#/components/atomic/${encodeURIComponent(nextType)}`);
    scheduleRefresh(0);
    showToast('已用 MetricValue 示例新建草稿', 'success');
  };

  const confirmPublish = (): Promise<void> =>
    withBusy(async () => {
      if (legacyReadOnly) return;
      window.clearTimeout(refreshTimer.current);
      await refresh();
      if (state.current.compileError !== undefined) {
        setProblemsOpen(true);
        showToast(`编译失败，修正后再发布：${state.current.compileError}`, 'error');
        return;
      }
      const currentFindings = state.current.findings;
      const errors = currentFindings.filter((item) => item.severity === 'error');
      if (errors.length > 0) {
        setProblemsOpen(true);
        const first = errors[0];
        if (first !== undefined) locate(first);
        showToast(`体检有 ${errors.length} 个错误，修正后再发布。`, 'error');
        return;
      }
      const currentSpec = state.current.spec;
      const warnings = currentFindings.length - errors.length;
      let trial: IsolatedTrialResult | undefined;
      if (isolated) {
        // L3：先在沙箱里试运行，通过了再进审核视图。
        trial = await trialRunIsolatedMaterial(currentSpec, state.current.renderBody);
        if (disposed.current) return;
        const trialErrors = trial.findings.filter((item) => item.severity === 'error');
        if (trialErrors.length > 0) {
          const merged = [...state.current.findings, ...trial.findings];
          setFindings(merged);
          state.current.findings = merged;
          setProblemsOpen(true);
          showToast(`沙箱试运行没有通过（${trialErrors.length} 个错误），修正后再发布。`, 'error');
          return;
        }
        const approved = await review({
          title:
            pkg === undefined
              ? `审核并发布「${currentSpec.name}」`
              : `审核并发布「${currentSpec.name}」的新版本`,
          lines: [
            pkg === undefined
              ? '发布后出现在所有大屏的物料库里。'
              : `正在被 ${references.length} 张大屏使用；打开这些大屏时会用新代码渲染，已有组件的配置保留。`,
            ...(warnings + trial.findings.length > 0
              ? [`体检与试运行共有 ${warnings + trial.findings.length} 条警告（不阻止发布）。`]
              : []),
          ],
          diff: diffSourceLines(
            state.current.published !== undefined &&
              isIsolatedComponentSource(state.current.published)
              ? state.current.published.renderBody
              : '',
            state.current.renderBody,
          ),
          firstVersion: state.current.published === undefined,
          snapshots: trial.snapshots,
          libraries: currentSpec.isolated?.libraries ?? [],
          events: (currentSpec.events ?? []).map((event) => `${event.label}（${event.name}）`),
        });
        if (!approved) return;
      }
      const ok = isolated
        ? true
        : await confirm({
            title:
              pkg === undefined
                ? `发布「${currentSpec.name}」`
                : `发布「${currentSpec.name}」的新版本`,
            lines: [
              pkg === undefined
                ? '发布后出现在所有大屏的物料库里。'
                : `正在被 ${references.length} 张大屏使用；打开这些大屏时会用新代码渲染，已有组件的配置保留。`,
              ...(warnings > 0 ? [`体检有 ${warnings} 条警告（不阻止发布）。`] : []),
              '改动不会自动回滚；之后可以继续修改再发布。',
            ],
            confirm: '发布',
          });
      if (!ok) return;
      const result = await publishAtomicComponent({
        type: state.current.type,
        source: source(),
        pkg: state.current.pkg,
        ...(trial === undefined ? {} : { trial }),
      });
      if (!result.ok) {
        if (result.findings !== undefined) {
          setFindings(result.findings);
          state.current.findings = result.findings;
          setProblemsOpen(true);
        }
        showToast(`发布失败：${result.message}`, 'error');
        return;
      }
      setPkg(result.value);
      state.current.pkg = result.value;
      setDraft(undefined);
      state.current.draft = undefined;
      setPublished(source());
      window.clearTimeout(saveTimer.current);
      setSaveState('clean');
      state.current.saveState = 'clean';
      if (routeType === undefined) {
        history.replaceState(
          null,
          '',
          `#/components/atomic/${encodeURIComponent(state.current.type)}`,
        );
      }
      showToast(`「${currentSpec.name}」已发布，物料库已更新`, 'success');
    });

  const toggleVisibility = (): Promise<void> =>
    withBusy(async () => {
      if (state.current.pkg === undefined) return;
      const visible = state.current.pkg.manifest.libraryVisible === false;
      const result = await setAtomicVisibility(state.current.pkg, visible);
      if (!result.ok) {
        showToast(`${visible ? '上架' : '下架'}失败：${result.message}`, 'error');
        return;
      }
      setPkg(result.value);
      state.current.pkg = result.value;
      showToast(visible ? '已上架' : '已下架：物料库不再显示，已有大屏照常渲染', 'success');
    });

  const discard = (): Promise<void> =>
    withBusy(async () => {
      if (state.current.published === undefined) return;
      const ok = await confirm({
        title: '放弃未发布的改动',
        lines: ['回到已发布版本，草稿会被删除。'],
        confirm: '放弃改动',
        danger: true,
      });
      if (!ok) return;
      const result = await discardAtomicDraft(state.current.type);
      if (!result.ok) {
        showToast(`操作失败：${result.message}`, 'error');
        return;
      }
      setDraft(undefined);
      state.current.draft = undefined;
      window.clearTimeout(saveTimer.current);
      applySource(state.current.published);
      setSaveState('clean');
      state.current.saveState = 'clean';
      scheduleRefresh(0);
    });

  const duplicate = (): Promise<void> =>
    withBusy(async () => {
      const current = state.current;
      const nextType = createAtomicComponentType(
        current.type.slice('host.online.'.length) || current.spec.name,
      );
      const result = await saveAtomicDraft({
        type: nextType,
        source: {
          ...source(),
          spec: { ...source().spec, type: nextType, name: `${current.spec.name} 副本` },
        },
        revision: 0,
      });
      if (!result.ok) {
        showToast(`复制失败：${result.message}`, 'error');
        return;
      }
      await leave(`/components/atomic/${encodeURIComponent(nextType)}`);
    });

  const remove = (): Promise<void> =>
    withBusy(async () => {
      const current = state.current;
      const ok = await confirm({
        title: `删除「${current.spec.name}」`,
        lines: [
          current.pkg === undefined
            ? '组件还没有发布，删除后草稿不可恢复。'
            : references.length > 0
              ? `正在被 ${references.length} 张大屏使用，不能删除；可以改为下架。`
              : '删除后物料库不再提供它，不可恢复。',
        ],
        confirm: '删除',
        danger: true,
      });
      if (!ok) return;
      const result = await deleteAtomicComponent({
        kind: 'atomic',
        type: current.type,
        name: current.spec.name,
        category: current.spec.category,
        keywords: current.spec.keywords,
        status:
          current.pkg === undefined
            ? 'unpublished'
            : current.pkg.manifest.libraryVisible === false
              ? 'unlisted'
              : 'listed',
        hasDraft: current.draft !== undefined,
        pkg: current.pkg,
        draft: current.draft,
        references,
        updatedAt: '',
        working: source(),
        published: current.published,
      });
      if (!result.ok) {
        const screens = result.references ?? [];
        await confirm({
          title: '不能删除',
          lines: [
            result.code === 'MATERIAL_IN_USE'
              ? `仍被这些大屏引用：${screens.map((screen) => screen.name).join('、')}。可以先下架。`
              : result.message,
          ],
          confirm: '知道了',
          cancel: false,
          links: screens.map((screen) => ({
            label: `打开「${screen.name}」`,
            run: () => navigate(`/screens/${encodeURIComponent(screen.id)}/edit`),
          })),
        });
        return;
      }
      window.clearTimeout(saveTimer.current);
      setSaveState('clean');
      showToast(`已删除「${current.spec.name}」`, 'success');
      navigate('/components');
    });

  const locate = (finding: BaseScreenAuthoringFinding): void => {
    const target = findingTarget(finding);
    switch (target.kind) {
      case 'field':
        if (target.index < state.current.spec.fields.length) {
          setSelected(target.index);
        }
        return;
      case 'code':
        code.current?.focus();
        codePanel.current?.scrollIntoView({ block: 'nearest' });
        return;
      case 'data':
        revealBlock('data');
        left.current?.querySelector('[data-component-data]')?.scrollIntoView({ block: 'start' });
        return;
      case 'format':
        revealBlock('format');
        left.current?.querySelector('[data-component-format]')?.scrollIntoView({ block: 'start' });
        return;
      default:
        setSelected(undefined);
    }
  };

  // ———————— 载入 ————————

  useEffect(() => {
    disposed.current = false;
    const controller = new AbortController();
    const start = async (): Promise<void> => {
      if (routeType === undefined && requestedFramework === 'react') {
        // F 级新建入口：不走模板选择，用起步 TSX 生成草稿。
        // S5：sample=metric 时改为从构建期 MetricValue 组件复制源码与规格，仍生成全新身份。
        const nextType = createAtomicComponentType(
          requestedSample === 'metric' ? 'metric-value' : 'react-component',
        );
        const created =
          requestedSample === 'metric'
            ? await createReactFrameworkMetricDraftSource(nextType)
            : await createReactFrameworkDraftSource(nextType);
        if (disposed.current) return;
        if (!created.ok) {
          setMissing(created.message);
          return;
        }
        setType(nextType);
        state.current.type = nextType;
        setLegacyReadOnly(false);
        applySource(created.value);
        setSaveState('dirty');
        state.current.saveState = 'dirty';
        scheduleRefresh(0);
        window.setTimeout(() => void saveDraft(), 0);
        return;
      }
      if (routeType === undefined) {
        // React 案例只提供「新建 React 组件」一种入口，不再暴露原生 L1/L2/L3。
        setMissing(
          '此案例只支持新建 React 框架源码组件；原生 L1/L2/L3 组件请在 vanilla 案例中创建。',
        );
        return;
      }
      setType(routeType);
      state.current.type = routeType;
      const library = await loadComponentLibrary(controller.signal);
      if (disposed.current) return;
      const item = library.ok
        ? library.value.atomic.find((candidate) => candidate.type === routeType)
        : undefined;
      if (item === undefined || item.working === undefined) {
        setMissing(
          library.ok
            ? '组件不存在、已被删除或源码无法读取。'
            : (library.diagnostics[0]?.message ?? '读取失败。'),
        );
        return;
      }
      if (item.working.framework !== undefined && item.working.framework.kind !== 'react-tsx') {
        setMissing(
          `这是 ${item.working.framework.kind} 来源的框架物料，请在对应框架的案例中编辑。`,
        );
        return;
      }
      setPkg(item.pkg);
      state.current.pkg = item.pkg;
      setDraft(item.draft);
      state.current.draft = item.draft;
      setPublished(item.published);
      state.current.published = item.published;
      setReferences(item.references);
      // 历史 L1/L3：只读可预览；F 与 L2 仍按各自路径编辑。
      setLegacyReadOnly(isLegacyAtomicSource(item.working));
      applySource(item.working);
      scheduleRefresh(0);
    };
    void start();
    return () => {
      disposed.current = true;
      controller.abort();
      window.clearTimeout(refreshTimer.current);
      window.clearTimeout(saveTimer.current);
    };
    // 只在路由切换时重新载入；saveDraft / scheduleRefresh 读取 ref，不是依赖项。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeType, template, requestedFramework, requestedSample]);

  // 代码面板：换组件或换形态时重建（内容随后由 applySource 写入）。
  const codeMode =
    framework !== undefined
      ? 'framework'
      : templateText !== undefined
        ? 'template'
        : isolated
          ? 'isolated'
          : 'render';
  useEffect(() => {
    const host = codeHost.current;
    if (host === null || type === '') return;
    const handle = createCodeEditor({
      value:
        state.current.templateText ??
        state.current.framework?.authoringSource ??
        state.current.renderBody,
      completions:
        codeMode === 'template'
          ? []
          : codeMode === 'isolated'
            ? ISOLATED_CONTEXT_COMPLETIONS
            : codeMode === 'framework'
              ? FRAMEWORK_CONTEXT_COMPLETIONS
              : RENDER_CONTEXT_COMPLETIONS,
      ...(codeMode === 'template'
        ? {}
        : {
            fieldCompletions: () =>
              fieldCompletionGroups(
                codeMode as 'render' | 'isolated' | 'framework',
                state.current.spec,
                codeMode === 'framework' ? 'react' : undefined,
              ),
          }),
      language:
        codeMode === 'template' ? 'json' : codeMode === 'framework' ? 'tsx' : 'javascript',
      readOnly: legacyReadOnly,
      onChange: (value) => {
        if (state.current.templateText !== undefined) {
          setTemplateText(value);
          state.current.templateText = value;
        } else if (state.current.framework !== undefined) {
          const nextFramework = { ...state.current.framework, authoringSource: value };
          setFramework(nextFramework);
          state.current.framework = nextFramework;
        } else {
          setRenderBody(value);
          state.current.renderBody = value;
        }
        changed();
      },
      onSave: () => void saveDraft(),
      onRun: () => scheduleRefresh(0),
    });
    code.current = handle;
    host.replaceChildren(handle.element);
    return () => {
      handle.destroy();
      code.current = undefined;
    };
  }, [codeMode, type, legacyReadOnly, changed, saveDraft, scheduleRefresh]);

  // 预览：编译结果 / 尺寸 / 状态 / 状态外观 / 缩放变化时重画。
  useEffect(() => {
    const mount = stageMount.current;
    if (mount === null || compiled === undefined || compileError !== undefined) return;
    renderPreview(mount, {
      compiled,
      size: previewSize,
      mode: previewMode,
      animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      // 状态外观与画布上「按分级生成状态」同一套规则：只在选了分级时覆盖样式。
      ...(stateTone === 'none' ? {} : { style: stateToneStyle(compiled, stateTone) }),
    });
  }, [compiled, compileError, previewSize, previewMode, stateTone, centerMode]);

  // 预览框尺寸随容器变化（拖窗口、切分栏）。
  useEffect(() => {
    const frame = stageFrame.current;
    if (frame === null) return;
    // 舞台被隐藏时尺寸是 0：记下 0 会让缩放按最小值算，切回来组件就变小。零尺寸一律不覆盖。
    const measure = (): void => {
      if (frame.clientWidth === 0 || frame.clientHeight === 0) return;
      setFrameSize({ width: frame.clientWidth, height: frame.clientHeight });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    measure();
    return () => observer.disconnect();
  }, []);

  // 菜单：点页面其它位置收起。
  useEffect(() => {
    if (!menuOpen) return;
    const onDocumentClick = (event: MouseEvent): void => {
      const target = event.target;
      if (target instanceof Element && target.closest('.component-editor__menu-anchor') !== null) {
        return;
      }
      setMenuOpen(false);
    };
    document.addEventListener('click', onDocumentClick);
    return () => document.removeEventListener('click', onDocumentClick);
  }, [menuOpen]);

  // 菜单打开后焦点落到第一项：键盘用户不必再穿过整个顶栏。
  useEffect(() => {
    if (!menuOpen) return;
    menuAnchor.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [menuOpen]);

  // 刷新 / 关页前：有未落库的改动就拦一次。
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (!UNSAVED_STATES.includes(state.current.saveState)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  /** 代码面板里的当前文本（状态镜像 CodeMirror 的每一次输入）。 */
  const codeSource = templateText ?? framework?.authoringSource ?? renderBody;

  /** 字段行上的完整访问点：把「检查器里的名字」和「代码里的名字」摆在一起。 */
  const fieldAccess = (field: Field): string => {
    const mode = codeMode === 'template' ? 'render' : codeMode;
    return (
      renameHighlightTexts(mode, spec, field, mode === 'framework' ? 'react' : undefined)[0] ?? ''
    );
  };

  /** 分组标题右侧的代码前缀：这一组在代码里从哪儿读。 */
  const groupPrefix = (target: 'props' | 'style'): string => {
    if (codeMode === 'isolated') return `env.${target}.`;
    if (codeMode === 'framework') return `${target === 'props' ? 'bsProps' : 'bsStyle'}.`;
    return `${target}.`;
  };

  /** 体检结论按可调项下标归组：问题就地标在字段行上，不用先开面板再点「定位」。 */
  const fieldFindings = useMemo(() => {
    const map = new Map<number, BaseScreenAuthoringFinding[]>();
    for (const finding of findings) {
      const target = findingTarget(finding);
      if (target.kind !== 'field') continue;
      const list = map.get(target.index);
      if (list === undefined) map.set(target.index, [finding]);
      else list.push(finding);
    }
    return map;
  }, [findings]);

  /** 体检结论的规格路径：下标写成 fields[2].min，开发者可据此检索。 */
  const findingPath = (finding: BaseScreenAuthoringFinding): string =>
    (finding.path ?? []).reduce<string>(
      (text, segment) =>
        typeof segment === 'number'
          ? `${text}[${segment}]`
          : text === ''
            ? segment
            : `${text}.${segment}`,
      '',
    );

  /** 代码里还没用到的可调项：新建字段不再自动插码，改成在代码面板顶部点一下才插。 */
  const unusedFields = useMemo(() => {
    if (codeMode === 'template') return [];
    const mode = codeMode;
    if (codeSource === '') return [];
    return spec.fields.filter((field) => {
      const texts = renameHighlightTexts(
        mode,
        spec,
        field,
        mode === 'framework' ? 'react' : undefined,
      );
      return !texts.some(
        (text) => countReferenceMatches(codeSource, [{ from: text, to: text }]) > 0,
      );
    });
  }, [codeMode, codeSource, spec]);

  const errors = findings.filter((item) => item.severity === 'error').length;
  const warnings = findings.length - errors;
  const previousErrors = useRef(0);
  // 从没有错误变成有错误时自动展开体检结论：问题不该默认收起。
  useEffect(() => {
    if (errors > 0 && previousErrors.current === 0) setProblemsOpen(true);
    previousErrors.current = errors;
  }, [errors]);

  const scale = useMemo(() => {
    if (zoom === 'actual') return 1;
    const available = {
      width: Math.max(80, frameSize.width - 64),
      height: Math.max(80, frameSize.height - 64),
    };
    return Math.min(1, available.width / previewSize.width, available.height / previewSize.height);
  }, [zoom, frameSize, previewSize]);

  if (missing !== undefined) {
    return (
      <AppShell>
        <div className="page ds-page">
          <div className="error-banner" role="alert">
            <span className="error-banner__message">{missing}</span>
            <button type="button" className="button" onClick={() => navigate('/components')}>
              返回组件库
            </button>
          </div>
        </div>
      </AppShell>
    );
  }

  const selectedField = selected === undefined ? undefined : spec.fields[selected];
  const saveText: Record<SaveState, string> = {
    clean: pkg === undefined ? '未发布' : draft === undefined ? '已发布' : '有未发布改动',
    dirty: '有改动…',
    saving: '保存中…',
    saved: `草稿已保存 ${savedAt?.toLocaleTimeString() ?? ''}`.trim(),
    failed: '草稿保存失败，稍后重试',
    conflict: '已被其他会话修改，请重新载入',
  };
  /** 状态圆点的色调：文字已经说明状态，颜色只是辅助。 */
  const saveTone: Record<SaveState, 'ok' | 'warning' | 'error' | 'busy'> = {
    clean: 'ok',
    dirty: 'busy',
    saving: 'busy',
    saved: 'ok',
    failed: 'error',
    conflict: 'error',
  };
  const previewCustom =
    previewSize.width !== spec.defaultSize.width || previewSize.height !== spec.defaultSize.height;

  return (
    <AppShell>
      <div className="component-editor-host">
        <div className="component-editor">
          <header className="component-editor__topbar">
            <button
              type="button"
              className="button component-editor__back"
              onClick={() => leave('/components')}
            >
              ← 组件库
            </button>
            <input
              className="component-editor__name"
              type="text"
              aria-label="组件名称"
              maxLength={64}
              data-component-name=""
              value={spec.name}
              onChange={(event) => {
                const next = { ...state.current.spec, name: event.target.value };
                setSpec(next);
                state.current.spec = next;
                changed();
              }}
            />
            <span className="ds-badge component-badge component-badge--atomic">
              {isolated ? '原子 · 隔离代码' : templateText !== undefined ? '原子 · 无代码' : '原子'}
            </span>
            <span
              className="component-editor__save"
              aria-live="polite"
              data-component-save-state=""
              data-state={saveState}
            >
              <span className="component-dot" data-tone={saveTone[saveState]} aria-hidden="true" />
              {saveText[saveState]}
            </span>
            {pkg === undefined ? null : (
              <span className="component-editor__version">
                {`第 ${pkg.revision} 版${draft !== undefined ? ' · 有未发布改动' : ''}`}
              </span>
            )}
            <span className="component-library__spacer" />
            <button
              type="button"
              className="button component-editor__problems-toggle"
              aria-expanded={problemsOpen}
              data-component-problems=""
              data-tone={errors > 0 ? 'error' : warnings > 0 ? 'warning' : 'ok'}
              onClick={() => setProblemsOpen((open) => !open)}
            >
              {findings.length === 0 ? '体检通过' : `体检 ${errors} 错误 · ${warnings} 警告`}
            </button>
            {legacyReadOnly ? null : (
              <div ref={menuAnchor} className="component-editor__menu-anchor">
                <button
                  ref={menuTrigger}
                  type="button"
                  className="button"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen((open) => !open)}
                >
                  更多
                </button>
                <div
                  className="component-editor__menu"
                  role="menu"
                  hidden={!menuOpen}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      setMenuOpen(false);
                      menuTrigger.current?.focus();
                      return;
                    }
                    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                    event.preventDefault();
                    const items = Array.from(
                      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
                    );
                    if (items.length === 0) return;
                    const at = items.indexOf(document.activeElement as HTMLElement);
                    const next =
                      event.key === 'ArrowDown'
                        ? (at + 1) % items.length
                        : (at - 1 + items.length) % items.length;
                    items[next]?.focus();
                  }}
                >
                  <div className="component-editor__menu-group">
                    <MenuItem
                      text="复制为新组件"
                      onClick={() => {
                        setMenuOpen(false);
                        void duplicate();
                      }}
                    />
                    {pkg === undefined ? null : (
                      <MenuItem
                        text={pkg.manifest.libraryVisible === false ? '上架' : '下架'}
                        onClick={() => {
                          setMenuOpen(false);
                          void toggleVisibility();
                        }}
                      />
                    )}
                    {published === undefined ? null : (
                      <MenuItem
                        text="查看与已发布版本的差异"
                        onClick={() => {
                          setMenuOpen(false);
                          void showPublishedDiff();
                        }}
                      />
                    )}
                    {pkg !== undefined && draft !== undefined ? (
                      <MenuItem
                        text="放弃改动，回到已发布版本"
                        onClick={() => {
                          setMenuOpen(false);
                          void discard();
                        }}
                      />
                    ) : null}
                    {saveState === 'conflict' ? (
                      <MenuItem
                        text="重新载入"
                        onClick={() => {
                          setMenuOpen(false);
                          void reloadPage();
                        }}
                      />
                    ) : null}
                    {framework === undefined ? null : (
                      <MenuItem
                        text="以 MetricValue 为起点新建"
                        onClick={() => {
                          setMenuOpen(false);
                          void useMetricSample();
                        }}
                      />
                    )}
                  </div>
                  <div className="component-editor__menu-group">
                    <MenuItem
                      text="删除组件"
                      danger
                      onClick={() => {
                        setMenuOpen(false);
                        void remove();
                      }}
                    />
                  </div>
                </div>
              </div>
            )}
            {legacyReadOnly ? null : (
              <button
                type="button"
                className="button button--primary component-editor__publish"
                data-component-publish=""
                data-blocked={errors > 0 ? 'true' : 'false'}
                title={errors > 0 ? `体检还有 ${errors} 个错误，修完才能发布` : undefined}
                disabled={busy || saveState === 'conflict'}
                onClick={() => void confirmPublish()}
              >
                {errors > 0
                  ? `发布（${errors} 个错误待修）`
                  : pkg === undefined
                    ? '发布'
                    : '发布新版本'}
              </button>
            )}
          </header>
          {legacyReadOnly ? (
            <p className="component-readonly-banner" data-component-readonly="">
              此组件未声明来源语言，可在 vanilla 案例中继续编辑原生实现。这里只读可预览。
            </p>
          ) : null}

          <div className="component-editor__workspace">
            <aside
              ref={left}
              className="component-editor__left"
              aria-label="结构"
              inert={legacyReadOnly || undefined}
            >
              <div className="component-spec-summary" data-component-summary="">
                <span className="component-spec-summary__item">
                  <span className="component-spec-summary__key">可调项</span>
                  <span className="component-spec-summary__value">{spec.fields.length}</span>
                </span>
                <span className="component-spec-summary__item">
                  <span className="component-spec-summary__key">数据</span>
                  <span className="component-spec-summary__value">
                    {specDataShapeLabel(spec.data)}
                  </span>
                </span>
                <span className="component-spec-summary__item">
                  <span className="component-spec-summary__key">事件</span>
                  <span className="component-spec-summary__value">
                    {(spec.events ?? []).length}
                  </span>
                </span>
                <span className="component-spec-summary__item">
                  <span className="component-spec-summary__key">状态外观</span>
                  <span className="component-spec-summary__value">
                    {(spec.statePresetKeys ?? []).length}
                  </span>
                </span>
              </div>
              {isolated ? (
                <IsolatedBlock
                  libraries={spec.isolated?.libraries ?? []}
                  open={openBlocks.isolated}
                  onToggle={() => toggleBlock('isolated')}
                  onChange={(libraries) => {
                    updateSpec({ ...state.current.spec, isolated: { libraries } });
                  }}
                />
              ) : null}
              <DataBlock
                data={spec.data}
                open={openBlocks.data}
                onToggle={() => toggleBlock('data')}
                onChange={(data) => updateSpec({ ...state.current.spec, data })}
                onChangeShape={(kind) => void changeDataShape(kind)}
                onChangeValueType={(valueType, select) =>
                  void changeScalarValueType(valueType, select)
                }
                onCommitRoleId={commitRoleId}
                sampleCellText={sampleCellText}
                onSampleCell={setSampleCell}
                onAddSampleRow={addSampleRow}
                onRemoveSampleRow={removeSampleRow}
              />
              <EventsBlock
                events={spec.events ?? []}
                codeMode={codeMode}
                open={openBlocks.events}
                onToggle={() => toggleBlock('events')}
                onAdd={addEvent}
                onRemove={removeEvent}
                onUpdate={updateEvent}
                onAddPayload={addPayloadToEvent}
                onCopyTrigger={copyEventTrigger}
                onRenameEvent={(event, input) => void renameEvent(event, input)}
                onRenamePayloadKey={renamePayloadKey}
              />
              <FormatBlock
                spec={spec}
                open={openBlocks.format}
                onToggle={() => toggleBlock('format')}
                onChange={(next) => updateSpec(next)}
              />
              <StateBlock
                spec={spec}
                open={openBlocks.states}
                onToggle={() => toggleBlock('states')}
                onChange={(next) => updateSpec(next)}
              />
              <FieldList
                spec={spec}
                sectionOptions={sectionOptions}
                selected={selected}
                findings={fieldFindings}
                fieldAccess={fieldAccess}
                groupPrefix={groupPrefix}
                onSelect={selectField}
                onMove={moveField}
                onReorder={reorder}
                onAdd={addField}
                onManageSections={() => setSectionManagerOpen(true)}
                detail={(field, index) => (
                  <FieldForm
                    key={`${field.key}:${index}`}
                    field={field}
                    index={index}
                    fields={spec.fields}
                    sectionOptions={sectionOptions}
                    onBack={() => selectField(undefined)}
                    onRemove={() => removeField(index)}
                    onReplace={(next, reselect = false) => replaceField(index, next, { reselect })}
                    onCommitKey={(input) => commitFieldKey(index, input)}
                    onCommitSection={(value) => commitFieldSection(index, value)}
                    onChangeKind={(kind, select) => changeSelectedFieldKind(index, kind, select)}
                  />
                )}
              />
              <p className="component-hint" role="status" aria-live="polite">
                {announce}
              </p>
            </aside>

            {sectionManagerOpen ? (
              <SectionManagerDialog
                sectionOptions={sectionOptions}
                maxCustomSections={MAX_CUSTOM_SECTIONS}
                customCount={(spec.customSections ?? []).length}
                onAdd={addCustomSection}
                onUpdate={updateCustomSection}
                onRemove={removeCustomSection}
                onClose={() => setSectionManagerOpen(false)}
              />
            ) : null}

            <div ref={center} className="component-editor__center">
              <div className="component-center__bar">
                <Segmented
                  label="主区"
                  options={[
                    { value: 'preview', label: '预览' },
                    { value: 'inspector', label: '检查器' },
                  ]}
                  value={centerMode}
                  onChange={(value) =>
                    setCenterMode(value === 'inspector' ? 'inspector' : 'preview')
                  }
                />
              </div>
              <section className="component-stage" hidden={centerMode !== 'preview'}>
                <div className="component-stage__toolbar">
                  <div className="component-stage__group">
                    <Segmented
                      label="数据状态"
                      options={[
                        { value: 'ready', label: '就绪' },
                        { value: 'loading', label: '加载中' },
                        { value: 'empty', label: '空数据' },
                        { value: 'error', label: '出错' },
                      ]}
                      value={previewMode}
                      onChange={(value) => setPreviewMode(value as PreviewDataMode)}
                    />
                    <Segmented
                      label="状态外观"
                      options={[
                        { value: 'none', label: '无' },
                        ...COMPONENT_STATE_TONES.map((tone) => ({
                          value: tone.id,
                          label: tone.label,
                        })),
                      ]}
                      value={stateTone}
                      onChange={(value) =>
                        setStateTone(
                          COMPONENT_STATE_TONES.find((tone) => tone.id === value)?.id ?? 'none',
                        )
                      }
                    />
                  </div>
                  <span className="component-library__spacer" />
                  <div className="component-stage__group">
                    <Segmented
                      label="背景"
                      options={[
                        { value: 'screen', label: '大屏' },
                        { value: 'dark', label: '深色' },
                        { value: 'light', label: '浅色' },
                      ]}
                      value={backdrop}
                      onChange={(value) => setBackdrop(value as Backdrop)}
                    />
                    <Segmented
                      label="缩放"
                      options={[
                        { value: 'fit', label: '适应' },
                        { value: 'actual', label: '100%' },
                      ]}
                      value={zoom}
                      onChange={(value) => setZoom(value === 'actual' ? 'actual' : 'fit')}
                    />
                    <span className="component-stage__size" data-custom={String(previewCustom)}>
                      {`${previewSize.width} × ${previewSize.height}`}
                    </span>
                  </div>
                </div>
                <div ref={stageFrame} className="component-stage__frame" data-backdrop={backdrop}>
                  <div
                    ref={stageBox}
                    className="component-stage__box"
                    data-component-preview=""
                    data-broken={compileError !== undefined ? 'true' : 'false'}
                    style={{
                      width: `${previewSize.width}px`,
                      height: `${previewSize.height}px`,
                      transform: `scale(${scale})`,
                    }}
                  >
                    <div ref={stageMount} className="component-stage__mount" />
                    <button
                      ref={stageHandle}
                      type="button"
                      className="component-stage__handle"
                      aria-label="改变预览尺寸：拖动，或用方向键微调（Shift 保持比例）"
                      title="拖动改变预览尺寸（Shift 保持比例）"
                      onKeyDown={(event) => {
                        const step = event.shiftKey ? 10 : 1;
                        const delta =
                          event.key === 'ArrowRight'
                            ? [step, 0]
                            : event.key === 'ArrowLeft'
                              ? [-step, 0]
                              : event.key === 'ArrowDown'
                                ? [0, step]
                                : event.key === 'ArrowUp'
                                  ? [0, -step]
                                  : undefined;
                        if (delta === undefined) return;
                        event.preventDefault();
                        setPreviewSize((current) => ({
                          width: clamp(current.width + (delta[0] ?? 0), 8, 4096),
                          height: clamp(current.height + (delta[1] ?? 0), 8, 4096),
                        }));
                      }}
                      onPointerDown={(event) => {
                        event.preventDefault();
                        const handle = event.currentTarget;
                        handle.setPointerCapture(event.pointerId);
                        const start = {
                          x: event.clientX,
                          y: event.clientY,
                          ...previewSize,
                        };
                        const ratio = start.width / start.height;
                        const boxScale = scale || 1;
                        const move = (next: PointerEvent): void => {
                          const width = clamp(
                            Math.round(start.width + (next.clientX - start.x) / boxScale),
                            8,
                            4096,
                          );
                          const free = clamp(
                            Math.round(start.height + (next.clientY - start.y) / boxScale),
                            8,
                            4096,
                          );
                          const height = next.shiftKey
                            ? clamp(Math.round(width / ratio), 8, 4096)
                            : free;
                          setPreviewSize((current) =>
                            current.width === width && current.height === height
                              ? current
                              : { width, height },
                          );
                        };
                        const up = (): void => {
                          handle.removeEventListener('pointermove', move);
                          handle.removeEventListener('pointerup', up);
                        };
                        handle.addEventListener('pointermove', move);
                        handle.addEventListener('pointerup', up);
                      }}
                    />
                  </div>
                  <p className="component-stage__note" role="status">
                    {compileError ?? (scale < 1 ? `已缩放到 ${Math.round(scale * 100)}%` : '')}
                  </p>
                </div>
              </section>
              <section
                className="component-inspector-host"
                aria-label="检查器"
                inert={legacyReadOnly || undefined}
                hidden={centerMode !== 'inspector'}
              >
                <Inspector
                  spec={spec}
                  compiled={compiled}
                  compileError={compileError}
                  previewSize={previewSize}
                  previewCustom={previewCustom}
                  onAdoptPreviewSize={() => setDefaultSize(previewSize)}
                  onSpecChange={(next) => updateSpec(next)}
                  onFieldDefault={(index, value) => {
                    const fields = state.current.spec.fields.map((item, at) =>
                      at === index ? ({ ...item, default: value } as Field) : item,
                    );
                    updateSpec({ ...state.current.spec, fields });
                  }}
                />
              </section>

              <section
                className="component-problems"
                aria-label="体检结论"
                data-component-problem-list=""
                hidden={!problemsOpen}
              >
                <div className="component-problems__head">
                  <strong>体检</strong>
                  <span>
                    {findings.length === 0
                      ? '符合组件范式，可以发布。'
                      : '错误会阻止发布，警告只提示。'}
                  </span>
                  <button type="button" className="button" onClick={() => setProblemsOpen(false)}>
                    收起
                  </button>
                </div>
                <ul className="component-problems__list">
                  {findings.map((finding, index) => (
                    <li
                      className="component-problems__item"
                      data-severity={finding.severity}
                      key={`${finding.rule}:${index}`}
                    >
                      <span className="component-problems__severity">
                        {finding.severity === 'error' ? '错误' : '警告'}
                      </span>
                      <span className="component-problems__rule">{finding.rule}</span>
                      <span className="component-problems__message">{finding.message}</span>
                      {findingPath(finding) === '' ? null : (
                        <span className="component-problems__path">{findingPath(finding)}</span>
                      )}
                      {findingTarget(finding).kind === 'general' ? (
                        <span className="component-problems__general">整体问题，没有具体位置</span>
                      ) : (
                        <button
                          type="button"
                          className="button component-problems__locate"
                          onClick={() => locate(finding)}
                        >
                          定位
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>

              <section
                ref={codePanel}
                className="component-code"
                data-component-code-mode={codeMode}
                style={{ height: `${codeHeight}px` }}
              >
                <div
                  ref={codeSplit}
                  className="component-code__split"
                  role="separator"
                  tabIndex={0}
                  aria-orientation="horizontal"
                  aria-label="调整代码面板高度：拖动，或用上下方向键"
                  aria-valuemin={160}
                  aria-valuemax={Math.max(200, (center.current?.clientHeight ?? 600) - 160)}
                  aria-valuenow={Math.round(codeHeight)}
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                    event.preventDefault();
                    const next = clamp(
                      codeHeight + (event.key === 'ArrowUp' ? 16 : -16),
                      160,
                      Math.max(200, (center.current?.clientHeight ?? 600) - 160),
                    );
                    setCodeHeight(next);
                    writeCodeHeight(next);
                  }}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    const handle = event.currentTarget;
                    handle.setPointerCapture(event.pointerId);
                    const startY = event.clientY;
                    const startHeight =
                      codePanel.current?.getBoundingClientRect().height ?? codeHeight;
                    const move = (next: PointerEvent): void => {
                      const height = clamp(
                        startHeight - (next.clientY - startY),
                        160,
                        Math.max(200, (center.current?.clientHeight ?? 600) - 160),
                      );
                      setCodeHeight(height);
                    };
                    const up = (): void => {
                      handle.removeEventListener('pointermove', move);
                      handle.removeEventListener('pointerup', up);
                      writeCodeHeight(codePanel.current?.getBoundingClientRect().height ?? 280);
                    };
                    handle.addEventListener('pointermove', move);
                    handle.addEventListener('pointerup', up);
                  }}
                />
                <div className="component-code__head">
                  <strong>
                    {codeMode === 'template'
                      ? '模板（JSON）'
                      : codeMode === 'isolated'
                        ? '组件代码（沙箱运行）'
                        : '渲染代码'}
                  </strong>
                  <span className="component-code__hint">
                    {codeMode === 'template'
                      ? '受限 SVG 图元 + 绑定表达式，不含代码 · Ctrl/⌘+S 保存草稿 · Ctrl/⌘+Enter 刷新预览'
                      : codeMode === 'isolated'
                        ? '导出 create(env)，只在沙箱里运行，不能联网 · Ctrl/⌘+S 保存草稿 · Ctrl/⌘+Enter 刷新预览'
                        : '只在 root 里绘制 · Ctrl/⌘+S 保存草稿 · Ctrl/⌘+Enter 刷新预览'}
                  </span>
                </div>
                {unusedFields.length === 0 ? null : (
                  <div className="component-code__unused">
                    <span className="component-code__hint">
                      还没在代码里用到（点一下在光标处插入）：
                    </span>
                    {unusedFields.map((field) => (
                      <button
                        key={field.key}
                        type="button"
                        className="button component-code__unused-item"
                        title={`在光标处插入 ${fieldAccess(field)}`}
                        onClick={() => insertFieldAccess(field)}
                      >
                        {fieldAccess(field)}
                      </button>
                    ))}
                  </div>
                )}
                <div ref={codeHost} className="component-code__host" />
              </section>
            </div>

            {/* 右栏已取消：入参定义在左栏行内展开，检查器是主区的「检查器」频道。 */}
          </div>
        </div>
      </div>
      {dialog === undefined ? null : dialog.kind === 'confirm' ? (
        <ConfirmDialog
          options={dialog.options}
          onResolve={(value) => {
            dialog.resolve(value);
            setDialog(undefined);
          }}
        />
      ) : (
        <ReviewDialog
          options={dialog.options}
          onResolve={(value) => {
            dialog.resolve(value);
            setDialog(undefined);
          }}
        />
      )}
    </AppShell>
  );
}

function MenuItem({
  text,
  danger,
  onClick,
}: {
  readonly text: string;
  readonly danger?: boolean;
  readonly onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      role="menuitem"
      className={`component-editor__menu-item${danger === true ? ' component-editor__menu-item--danger' : ''}`}
      onClick={onClick}
    >
      {text}
    </button>
  );
}

/** 左栏的可折叠块：标题行整行可点，折叠后只留一行摘要，首屏因此只暴露当前用得到的概念。 */
function CollapsibleBlock({
  title,
  summary,
  open,
  onToggle,
  block,
  hook,
  children,
}: {
  readonly title: string;
  readonly summary?: string;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly block: string;
  readonly hook?: string;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <section
      className="component-block component-block--collapsible"
      data-block={block}
      {...(hook === undefined ? {} : { [hook]: '' })}
    >
      <button
        type="button"
        className="component-block__toggle"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="component-block__chevron" aria-hidden="true">
          ▾
        </span>
        <span className="component-block__title">{title}</span>
        {open || summary === undefined ? null : (
          <span className="component-block__summary">{summary}</span>
        )}
      </button>
      <div className="component-block__body" hidden={!open}>
        {children}
      </div>
    </section>
  );
}

function IsolatedBlock({
  libraries,
  open,
  onToggle,
  onChange,
}: {
  readonly libraries: readonly string[];
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onChange: (libraries: readonly string[]) => void;
}): React.ReactElement {
  const names = listIsolatedLibraryNames();
  const chosen = new Set(libraries);
  return (
    <CollapsibleBlock
      title="运行环境"
      summary={`沙箱运行 · 预置库 ${libraries.length} 项`}
      open={open}
      onToggle={onToggle}
      block="isolated"
      hook="data-component-isolated"
    >
      <p className="component-hint">
        代码只在沙箱 iframe
        里运行：不能联网、不能读写页面和浏览器存储；数据和可调项由页面注入，事件用 env.emit 派发。
      </p>
      <Row label="预置库">
        <div className="component-check-list">
          {names.length === 0 ? (
            <span className="component-hint">宿主没有提供预置库</span>
          ) : (
            names.map((name) => (
              <Checkbox
                key={name}
                label={name}
                checked={chosen.has(name)}
                onChange={(checked) => {
                  const next = new Set(chosen);
                  if (checked) next.add(name);
                  else next.delete(name);
                  onChange(names.filter((item) => next.has(item)));
                }}
              />
            ))
          )}
        </div>
      </Row>
    </CollapsibleBlock>
  );
}

function DataBlock({
  data,
  open,
  onToggle,
  onChange,
  onChangeShape,
  onChangeValueType,
  onCommitRoleId,
  sampleCellText,
  onSampleCell,
  onAddSampleRow,
  onRemoveSampleRow,
}: {
  readonly data: BaseScreenMaterialSpecData;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onChange: (data: BaseScreenMaterialSpecData) => void;
  readonly onChangeShape: (kind: BaseScreenMaterialSpecData['kind']) => void;
  readonly onChangeValueType: (valueType: 'number' | 'string', select: HTMLSelectElement) => void;
  readonly onCommitRoleId: (index: number, input: HTMLInputElement) => void;
  readonly sampleCellText: (row: ScreenJsonObject, roleId: string) => string;
  readonly onSampleCell: (
    rowIndex: number,
    role: { readonly id: string; readonly valueType: 'string' | 'number' },
    input: HTMLInputElement,
  ) => void;
  readonly onAddSampleRow: () => void;
  readonly onRemoveSampleRow: (index: number) => void;
}): React.ReactElement {
  const shape = COMPONENT_DATA_OPTIONS.find((item) => item.id === data.kind);
  return (
    <CollapsibleBlock
      title="数据"
      summary={shape?.label ?? ''}
      open={open}
      onToggle={onToggle}
      block="data"
      hook="data-component-data"
    >
      <div className="component-choice-list" role="group" aria-label="数据形状">
        {COMPONENT_DATA_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            className="component-choice"
            aria-pressed={data.kind === option.id}
            onClick={() => onChangeShape(option.id)}
          >
            <span className="component-choice__label">{option.label}</span>
            <span className="component-choice__hint">{option.hint}</span>
          </button>
        ))}
      </div>
      {data.kind === 'scalar' ? (
        <>
          <Row label="值的类型">
            <select
              className="field component-input"
              value={data.valueType}
              onChange={(event) =>
                onChangeValueType(
                  event.target.value === 'string' ? 'string' : 'number',
                  event.currentTarget,
                )
              }
            >
              <option value="number">数字</option>
              <option value="string">文字</option>
            </select>
          </Row>
          <Row label="示例值">
            <TextInput
              value={String(data.sample)}
              onChange={(value) =>
                onChange({
                  kind: 'scalar',
                  valueType: data.valueType,
                  sample: data.valueType === 'number' ? Number(value) : value,
                })
              }
            />
          </Row>
        </>
      ) : null}
      {data.kind === 'rows' ? (
        <RolesEditor
          data={data}
          onChange={onChange}
          onCommitRoleId={onCommitRoleId}
          sampleCellText={sampleCellText}
          onSampleCell={onSampleCell}
          onAddSampleRow={onAddSampleRow}
          onRemoveSampleRow={onRemoveSampleRow}
        />
      ) : null}
    </CollapsibleBlock>
  );
}

function RolesEditor({
  data,
  onChange,
  onCommitRoleId,
  sampleCellText,
  onSampleCell,
  onAddSampleRow,
  onRemoveSampleRow,
}: {
  readonly data: Extract<BaseScreenMaterialSpecData, { readonly kind: 'rows' }>;
  readonly onChange: (data: BaseScreenMaterialSpecData) => void;
  readonly onCommitRoleId: (index: number, input: HTMLInputElement) => void;
  readonly sampleCellText: (row: ScreenJsonObject, roleId: string) => string;
  readonly onSampleCell: (
    rowIndex: number,
    role: { readonly id: string; readonly valueType: 'string' | 'number' },
    input: HTMLInputElement,
  ) => void;
  readonly onAddSampleRow: () => void;
  readonly onRemoveSampleRow: (index: number) => void;
}): React.ReactElement {
  const [jsonText, setJsonText] = useState(() => JSON.stringify(data.sample, null, 2));
  const [note, setNote] = useState('');
  useEffect(() => {
    setJsonText(JSON.stringify(data.sample, null, 2));
  }, [data.sample]);
  const update = (roles: typeof data.roles): void => onChange({ ...data, roles });
  return (
    <>
      <div className="component-roles">
        <div className="component-roles__head">
          <span>表格的列</span>
          <span>代码里的名字</span>
          <span>类型</span>
          <span />
        </div>
        {data.roles.map((role, index) => (
          <div className="component-roles__row" key={`${role.id}:${index}`}>
            <TextInput
              value={role.label}
              ariaLabel={`第 ${index + 1} 列的名称`}
              onChange={(value) =>
                update(
                  data.roles.map((item, at) => (at === index ? { ...item, label: value } : item)),
                )
              }
            />
            <input
              className="field component-input"
              type="text"
              aria-label={`第 ${index + 1} 列在代码里的名字`}
              defaultValue={role.id}
              onBlur={(event) => onCommitRoleId(index, event.currentTarget)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
            />
            <Select
              options={[
                { value: 'number', label: '数字' },
                { value: 'string', label: '文字' },
              ]}
              value={role.valueType}
              onChange={(value) =>
                update(
                  data.roles.map((item, at) =>
                    at === index
                      ? {
                          ...item,
                          valueType: value === 'string' ? ('string' as const) : ('number' as const),
                        }
                      : item,
                  ),
                )
              }
            />
            <button
              type="button"
              className="button component-icon-button"
              aria-label={`删除列「${role.label}」`}
              title={`删除列「${role.label}」`}
              onClick={() => update(data.roles.filter((_, at) => at !== index))}
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          className="button component-add"
          onClick={() =>
            update([
              ...data.roles,
              {
                id: uniqueKey('column', new Set(data.roles.map((role) => role.id))),
                label: '新列',
                valueType: 'string',
              },
            ])
          }
        >
          + 添加一列
        </button>
      </div>
      <div className="component-row component-row--stack">
        <span className="component-row__label">示例行（预览与新插入组件用）</span>
        <div className="component-sample-table" role="table" aria-label="示例行">
          <div className="component-sample-table__row component-sample-table__row--head" role="row">
            {data.roles.map((role) => (
              <span key={role.id} role="columnheader">
                {role.label}
              </span>
            ))}
            <span role="columnheader" className="component-sample-table__spacer" />
          </div>
          {data.sample.map((row, rowIndex) => (
            <div className="component-sample-table__row" role="row" key={rowIndex}>
              {data.roles.map((role) => {
                const cell = sampleCellText(row, role.id);
                return (
                  <input
                    key={`${role.id}:${cell}`}
                    className="field component-input"
                    type="text"
                    aria-label={`第 ${rowIndex + 1} 行的${role.label}`}
                    defaultValue={cell}
                    onBlur={(event) => onSampleCell(rowIndex, role, event.currentTarget)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                    }}
                  />
                );
              })}
              <button
                type="button"
                className="button component-icon-button"
                aria-label={`删除第 ${rowIndex + 1} 行示例`}
                onClick={() => onRemoveSampleRow(rowIndex)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <button type="button" className="button component-add" onClick={onAddSampleRow}>
          + 添加一行
        </button>
        <details className="component-sample-advanced">
          <summary>直接编辑 JSON</summary>
          <textarea
            className="field component-sample"
            rows={6}
            spellCheck={false}
            aria-label="示例行 JSON"
            value={jsonText}
            onChange={(event) => {
              const value = event.target.value;
              setJsonText(value);
              try {
                const sample: unknown = JSON.parse(value);
                if (!Array.isArray(sample)) throw new Error('not array');
                setNote('');
                onChange({ ...data, sample: sample as ScreenJsonObject[] });
              } catch {
                setNote('示例行需要是 JSON 数组，例如 [{ "name": "华东", "value": 120 }]。');
              }
            }}
          />
          <p className="component-hint">{note}</p>
        </details>
      </div>
    </>
  );
}

// ———————————————————————————————————— 事件编辑 ————————————————————————————————————

function EventsBlock({
  events,
  codeMode,
  open,
  onToggle,
  onAdd,
  onRemove,
  onUpdate,
  onAddPayload,
  onCopyTrigger,
  onRenameEvent,
  onRenamePayloadKey,
}: {
  readonly events: readonly BaseScreenMaterialSpecEvent[];
  readonly codeMode: 'render' | 'isolated' | 'framework' | 'template';
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onAdd: () => void;
  readonly onRemove: (name: string) => void;
  readonly onUpdate: (name: string, next: BaseScreenMaterialSpecEvent) => void;
  readonly onAddPayload: (event: BaseScreenMaterialSpecEvent) => void;
  readonly onCopyTrigger: (event: BaseScreenMaterialSpecEvent) => void;
  readonly onRenameEvent: (event: BaseScreenMaterialSpecEvent, input: HTMLInputElement) => void;
  readonly onRenamePayloadKey: (
    event: BaseScreenMaterialSpecEvent,
    from: string,
    input: HTMLInputElement,
  ) => void;
}): React.ReactElement {
  return (
    <CollapsibleBlock
      title="事件"
      summary={events.length === 0 ? '还没有事件' : `${events.length} 个事件`}
      open={open}
      onToggle={onToggle}
      block="events"
      hook="data-component-events"
    >
      <p className="component-hint">
        组件可以向外派发的事件，进蓝图事件列表；
        {codeMode === 'framework'
          ? '代码里用 bsEmit 触发。'
          : codeMode === 'isolated'
            ? '代码里用 env.emit 触发。'
            : codeMode === 'template'
              ? '无代码组件暂不支持触发，仅供蓝图侧声明。'
              : '代码里用 emit 触发。'}
      </p>
      {events.map((event) => (
        <div key={event.name} className="component-event" data-event={event.name}>
          <div className="component-event__head">
            <input
              className="field component-input component-event__name"
              type="text"
              maxLength={40}
              aria-label="事件名"
              defaultValue={event.name}
              onBlur={(change) => onRenameEvent(event, change.currentTarget)}
              onKeyDown={(change) => {
                if (change.key !== 'Enter') return;
                change.preventDefault();
                const input = change.currentTarget;
                // 回车提交放在 keyup：同一串按键不会顺带「确认」刚弹出的引用同步对话框。
                input.addEventListener('keyup', () => input.blur(), { once: true });
              }}
            />
            <input
              className="field component-input"
              type="text"
              maxLength={16}
              aria-label="事件标签"
              value={event.label}
              onChange={(change) => onUpdate(event.name, { ...event, label: change.target.value })}
            />
            <button
              type="button"
              className="button component-icon-button"
              aria-label={`删除事件「${event.label}」`}
              onClick={() => onRemove(event.name)}
            >
              ×
            </button>
          </div>
          {eventPayloadFields(event).map((field) => (
            <div key={field.key} className="component-event__payload-row">
              <input
                className="field component-input component-event__payload-key"
                type="text"
                maxLength={40}
                aria-label={`负载字段名「${field.key}」`}
                defaultValue={field.key}
                onBlur={(change) => onRenamePayloadKey(event, field.key, change.currentTarget)}
                onKeyDown={(change) => {
                  if (change.key === 'Enter') change.currentTarget.blur();
                }}
              />
              <select
                className="field component-input"
                value={field.type}
                onChange={(change) =>
                  onUpdate(
                    event.name,
                    setEventPayloadType(
                      event,
                      field.key,
                      change.target.value as 'number' | 'string' | 'boolean',
                    ),
                  )
                }
              >
                {EVENT_PAYLOAD_KIND_OPTIONS.map((kind) => (
                  <option key={kind.id} value={kind.id}>
                    {kind.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="button component-icon-button"
                aria-label={`删除负载字段「${field.key}」`}
                onClick={() => onUpdate(event.name, removeEventPayloadField(event, field.key))}
              >
                ×
              </button>
            </div>
          ))}
          {codeMode !== 'template' ||
          Object.keys(event.payload ?? {}).length < MAX_EVENT_PAYLOAD_KEYS ? (
            <div className="component-event__actions">
              {codeMode !== 'template' ? (
                <button
                  type="button"
                  className="button"
                  title={`复制触发代码：${eventTriggerSnippet(event, codeMode)}`}
                  onClick={() => onCopyTrigger(event)}
                >
                  复制触发代码
                </button>
              ) : null}
              {Object.keys(event.payload ?? {}).length < MAX_EVENT_PAYLOAD_KEYS ? (
                <button
                  type="button"
                  className="button component-add"
                  onClick={() => onAddPayload(event)}
                >
                  + 负载字段
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ))}
      <button
        type="button"
        className="button component-add"
        data-component-add-event=""
        onClick={onAdd}
      >
        + 新增事件
      </button>
    </CollapsibleBlock>
  );
}

function SectionManagerDialog({
  sectionOptions,
  maxCustomSections,
  customCount,
  onAdd,
  onUpdate,
  onRemove,
  onClose,
}: {
  readonly sectionOptions: readonly ComponentSectionOption[];
  readonly maxCustomSections: number;
  readonly customCount: number;
  readonly onAdd: (label: string, target: 'props' | 'style', advanced: boolean) => void;
  readonly onUpdate: (
    id: string,
    label: string,
    target: 'props' | 'style',
    advanced: boolean,
  ) => void;
  readonly onRemove: (id: string) => void;
  readonly onClose: () => void;
}): React.ReactElement {
  const panel = useRef<HTMLDivElement>(null);
  const [editingId, setEditingId] = useState<string | undefined>();
  const [newLabel, setNewLabel] = useState('');
  const [newTarget, setNewTarget] = useState<'props' | 'style'>('props');
  const [newAdvanced, setNewAdvanced] = useState(false);
  useEffect(() => {
    const element = panel.current;
    if (element === null) return;
    return trapModalFocus(element, { onEscape: onClose });
  }, [onClose]);
  const resetForm = (): void => {
    setEditingId(undefined);
    setNewLabel('');
    setNewAdvanced(false);
  };
  const beginEdit = (section: ComponentSectionOption): void => {
    setEditingId(section.id);
    setNewLabel(section.label);
    setNewTarget(section.target);
    setNewAdvanced(section.advanced === true);
  };
  const submitSection = (): void => {
    const label = newLabel.trim();
    if (label === '') return;
    if (editingId === undefined) onAdd(label, newTarget, newAdvanced);
    else onUpdate(editingId, label, newTarget, newAdvanced);
    resetForm();
  };
  return (
    <div
      className="ds-overlay"
      data-component-section-manager=""
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        className="ds-dialog component-section-manager"
        role="dialog"
        aria-modal="true"
        aria-label="管理分组"
      >
        <h2 className="ds-dialog__title">管理分组</h2>
        <p className="ds-desc">
          内置 6 个分区固定在前；最多可以新建 {maxCustomSections} 个自己命名的分组，排在后面。
        </p>
        <ul className="component-section-manager__list">
          {sectionOptions.map((section) => (
            <li key={section.id} className="component-section-manager__item">
              <span className="component-section-manager__label">{section.label}</span>
              <span className="component-section-manager__meta">
                {section.target === 'props' ? '结构类' : '外观类'}
                {section.advanced === true ? ' · 高级（默认收起）' : ''}
              </span>
              {section.custom === true ? (
                <>
                  <button
                    type="button"
                    className="button component-icon-button"
                    aria-label={`编辑分组「${section.label}」`}
                    title={`编辑分组「${section.label}」`}
                    onClick={() => beginEdit(section)}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className="button component-icon-button"
                    aria-label={`删除分组「${section.label}」`}
                    title={`删除分组「${section.label}」`}
                    onClick={() => onRemove(section.id)}
                  >
                    ×
                  </button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
        {editingId !== undefined || customCount < maxCustomSections ? (
          <div className="component-section-manager__new">
            <input
              className="field component-input"
              type="text"
              maxLength={32}
              placeholder={editingId === undefined ? '新分组名称' : '分组名称'}
              aria-label="新分组名称"
              value={newLabel}
              onChange={(event) => setNewLabel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') submitSection();
              }}
            />
            <div className="component-choice-list" role="group" aria-label="新分组落点">
              <button
                type="button"
                className={`component-choice${newTarget === 'props' ? ' component-choice--active' : ''}`}
                aria-pressed={newTarget === 'props'}
                onClick={() => setNewTarget('props')}
              >
                结构类（props）
              </button>
              <button
                type="button"
                className={`component-choice${newTarget === 'style' ? ' component-choice--active' : ''}`}
                aria-pressed={newTarget === 'style'}
                onClick={() => setNewTarget('style')}
              >
                外观类（style）
              </button>
            </div>
            <label className="component-check">
              <input
                type="checkbox"
                checked={newAdvanced}
                onChange={(event) => setNewAdvanced(event.target.checked)}
              />
              高级分组（检查器里默认收起，仅在展开后可见）
            </label>
            <button type="button" className="button component-add" onClick={submitSection}>
              {editingId === undefined ? '新建分组' : '保存修改'}
            </button>
            {editingId === undefined ? null : (
              <button type="button" className="button" onClick={resetForm}>
                取消
              </button>
            )}
          </div>
        ) : null}
        <div className="ds-dialog__actions">
          <button type="button" className="button" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

function FormatBlock({
  spec,
  open,
  onToggle,
  onChange,
}: {
  readonly spec: BaseScreenMaterialSpec;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onChange: (next: BaseScreenMaterialSpec) => void;
}): React.ReactElement {
  const format = spec.numberFormat;
  const patch = (next: BaseScreenMaterialSpecNumberFormat): void =>
    onChange({ ...spec, numberFormat: next });
  const affix = (key: 'prefix' | 'unit', label: string): React.ReactElement => {
    const current = format?.[key];
    return (
      <div className="component-row">
        <Checkbox
          label={label}
          checked={current !== undefined}
          onChange={(checked) => patch(setAffix(format ?? {}, key, checked ? true : undefined))}
        />
        <TextInput
          value={typeof current === 'string' ? current : ''}
          disabled={current === undefined}
          onChange={(value) => patch(setAffix(format ?? {}, key, value === '' ? true : value))}
        />
      </div>
    );
  };
  return (
    <CollapsibleBlock
      title="读数格式"
      summary={format === undefined ? '未启用' : `小数位 ${format.decimals ?? 0}`}
      open={open}
      onToggle={onToggle}
      block="format"
      hook="data-component-format"
    >
      <Checkbox
        label="提供读数格式（小数位、单位、千分位）"
        checked={format !== undefined}
        onChange={(checked) => {
          const { numberFormat: _drop, ...rest } = spec;
          onChange(checked ? { ...rest, numberFormat: { decimals: 0 } } : rest);
        }}
      />
      {format === undefined ? null : (
        <>
          <Row label="默认小数位">
            <NumberInput
              value={format.decimals ?? 0}
              min={0}
              max={6}
              step={1}
              onChange={(value) =>
                patch({ ...format, decimals: Math.max(0, Math.min(6, Math.trunc(value))) })
              }
            />
          </Row>
          {affix('prefix', '前缀')}
          {affix('unit', '单位')}
          <Checkbox
            label="千分位"
            checked={format.thousandsSeparator !== undefined}
            onChange={(checked) => {
              const { thousandsSeparator: _drop, ...rest } = format;
              patch(checked ? { ...rest, thousandsSeparator: true } : rest);
            }}
          />
          <ConditionEditor
            condition={format.visibleWhen}
            candidates={spec.fields.filter((field) => field.section === 'format')}
            onChange={(next) => {
              const { visibleWhen: _drop, ...rest } = format;
              patch(next === undefined ? rest : { ...rest, visibleWhen: next });
            }}
          />
        </>
      )}
    </CollapsibleBlock>
  );
}

/** 状态外观：勾选哪些样式键参与「按分级生成状态」的预置覆盖。 */
function StateBlock({
  spec,
  open,
  onToggle,
  onChange,
}: {
  readonly spec: BaseScreenMaterialSpec;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly onChange: (next: BaseScreenMaterialSpec) => void;
}): React.ReactElement {
  const candidates = statePresetCandidateFields(spec);
  const chosen = new Set(spec.statePresetKeys ?? []);
  return (
    <CollapsibleBlock
      title="状态外观"
      summary={chosen.size === 0 ? '由设计器推断' : `已选 ${chosen.size} 项`}
      open={open}
      onToggle={onToggle}
      block="states"
      hook="data-component-states"
    >
      <p className="component-hint">
        画布上「按分级生成状态」时会改写勾选的样式键：颜色与文本写语义色，开关只在危险时打开。一个都不勾时由设计器按样式键推断；舞台工具栏可以逐个分级预览。
      </p>
      <div className="component-tone-legend">
        {COMPONENT_STATE_TONES.map((tone) => (
          <span className="component-tone-chip" key={tone.id}>
            <span
              className="component-dot"
              data-tone={COMPONENT_STATE_TONE_DOTS[tone.id]}
              aria-hidden="true"
            />
            {tone.label}
          </span>
        ))}
      </div>
      {candidates.length === 0 ? (
        <span className="component-hint">
          没有可参与的样式项：颜色、文本与开关要放在外观类分组里才能参与。
        </span>
      ) : (
        <div className="component-check-list">
          {candidates.map((field) => (
            <Checkbox
              key={field.key}
              label={field.label}
              checked={chosen.has(field.key)}
              onChange={(checked) => onChange(setStatePresetKey(spec, field.key, checked))}
            />
          ))}
        </div>
      )}
      {chosen.size >= MAX_STATE_PRESET_KEYS ? (
        <p className="component-hint">{`最多 ${MAX_STATE_PRESET_KEYS} 项。`}</p>
      ) : null}
    </CollapsibleBlock>
  );
}

/**
 * 显示条件：依赖字段 + 操作符 + 取值。带取值的操作符只认开关 / 选项字段，
 * 存在性操作符可以依赖任意字段——操作符下拉因此按依赖字段的类型收窄，不会写出非法条件。
 */
function ConditionEditor({
  condition,
  candidates,
  onChange,
}: {
  readonly condition: BaseScreenMaterialSpecVisibleWhen | undefined;
  readonly candidates: readonly Field[];
  readonly onChange: (next: BaseScreenMaterialSpecVisibleWhen | undefined) => void;
}): React.ReactElement {
  const draft = readSpecCondition(condition);
  const dependency = candidates.find((field) => field.key === draft?.key);
  const summary = describeSpecCondition(condition, candidates);
  const valuedDependency = dependency?.kind === 'boolean' || dependency?.kind === 'choice';
  const operators = COMPONENT_CONDITION_OPERATORS.filter(
    (item) => valuedDependency || !item.valued,
  );
  const operator =
    operators.find((item) => item.id === draft?.operator)?.id ?? operators[0]?.id ?? 'exists';
  const meta = COMPONENT_CONDITION_OPERATORS.find((item) => item.id === operator);
  const options = dependency === undefined ? [] : conditionValueOptions(dependency);
  const values = (draft?.values ?? []).filter((value) =>
    options.some((option) => option.value === value),
  );
  const commit = (next: ComponentConditionDraft | undefined): void => {
    if (next === undefined) {
      onChange(undefined);
      return;
    }
    const target = candidates.find((field) => field.key === next.key);
    onChange(target === undefined ? undefined : writeSpecCondition(target, next));
  };
  return (
    <>
      <Row label="仅当……时显示">
        <Select
          options={[
            { value: '', label: '始终显示' },
            ...candidates.map((field) => ({ value: field.key, label: `「${field.label}」` })),
          ]}
          value={dependency?.key ?? ''}
          onChange={(value) => {
            const target = candidates.find((field) => field.key === value);
            if (target === undefined) {
              commit(undefined);
              return;
            }
            const targetValued = target.kind === 'boolean' || target.kind === 'choice';
            const nextOperator =
              targetValued || meta?.valued !== true ? operator : ('exists' as const);
            const nextMeta = COMPONENT_CONDITION_OPERATORS.find((item) => item.id === nextOperator);
            commit({
              key: target.key,
              operator: nextOperator,
              values:
                nextMeta?.valued === true ? [conditionValueOptions(target)[0]?.value ?? ''] : [],
            });
          }}
        />
      </Row>
      {dependency === undefined ? null : (
        <>
          <Row label="条件">
            <Select
              options={operators.map((item) => ({ value: item.id, label: item.label }))}
              value={operator}
              onChange={(value) => {
                const nextMeta = COMPONENT_CONDITION_OPERATORS.find((item) => item.id === value);
                if (nextMeta === undefined) return;
                const first = options[0]?.value ?? '';
                commit({
                  key: dependency.key,
                  operator: nextMeta.id,
                  values:
                    nextMeta.valued !== true
                      ? []
                      : nextMeta.multiple
                        ? values.length > 0
                          ? values
                          : [first]
                        : [values[0] ?? first],
                });
              }}
            />
          </Row>
          {meta?.valued !== true ? (
            <p className="component-hint">
              这一项只在「{dependency.label}」有值 /
              没有值时出现；预览里每个可调项都有默认值，所以「未设置」在预览中始终不成立。
            </p>
          ) : meta.multiple ? (
            <div className="component-row">
              <span className="component-row__label">取值</span>
              <div className="component-check-list">
                {options.map((option) => (
                  <Checkbox
                    key={option.value}
                    label={option.label}
                    checked={values.includes(option.value)}
                    onChange={(checked) => {
                      const next = new Set(values);
                      if (checked) next.add(option.value);
                      else next.delete(option.value);
                      commit({
                        key: dependency.key,
                        operator,
                        values: options.map((item) => item.value).filter((item) => next.has(item)),
                      });
                    }}
                  />
                ))}
              </div>
            </div>
          ) : (
            <Row label="取值">
              <Select
                options={options}
                value={values[0] ?? options[0]?.value ?? ''}
                onChange={(value) => commit({ key: dependency.key, operator, values: [value] })}
              />
            </Row>
          )}
        </>
      )}
      {summary === undefined ? null : <p className="component-condition__summary">{summary}</p>}
    </>
  );
}

function FieldList({
  spec,
  sectionOptions,
  selected,
  findings,
  fieldAccess,
  groupPrefix,
  onSelect,
  onMove,
  onReorder,
  onAdd,
  onManageSections,
  detail,
}: {
  readonly spec: BaseScreenMaterialSpec;
  readonly sectionOptions: readonly ComponentSectionOption[];
  readonly selected: number | undefined;
  readonly findings: ReadonlyMap<number, readonly BaseScreenAuthoringFinding[]>;
  readonly fieldAccess: (field: Field) => string;
  readonly groupPrefix: (target: 'props' | 'style') => string;
  readonly onSelect: (index: number | undefined) => void;
  readonly onMove: (index: number, delta: number) => void;
  readonly onReorder: (from: number, to: number) => void;
  readonly onAdd: (kind: Field['kind']) => void;
  readonly onManageSections: () => void;
  /** 选中行的行内详情：定义就在这一行下面展开，不再跳到另一栏。 */
  readonly detail?: (field: Field, index: number) => React.ReactNode;
}): React.ReactElement {
  /** 正在拖动的行与当前落点：落点线只标在目标行上，不改行高。 */
  const dragFrom = useRef<number | undefined>(undefined);
  const [dropTarget, setDropTarget] = useState<
    { readonly index: number; readonly side: 'before' | 'after' } | undefined
  >();
  return (
    <section className="component-block" data-block="fields">
      <div className="component-block__head">
        <h3 className="component-block__title">可调项</h3>
        <button
          type="button"
          className="button component-block__manage"
          data-component-manage-sections=""
          onClick={onManageSections}
        >
          管理分组
        </button>
      </div>
      <p className="component-hint">
        每一项都会出现在检查器里；分组标题右侧是它在代码里的读取前缀，字段行右侧是这一项的完整访问点。
      </p>
      {sectionOptions.map((section) => {
        const members = spec.fields
          .map((field, index) => ({ field, index }))
          .filter((item) => item.field.section === section.id);
        if (members.length === 0) return null;
        return (
          <div className="component-field-group" data-section={section.id} key={section.id}>
            <div className="component-field-group__title">
              <span>{section.label}</span>
              <span className="component-field-group__prefix">{groupPrefix(section.target)}</span>
            </div>
            {members.map(({ field, index }) => {
              const kind = COMPONENT_FIELD_KIND_OPTIONS.find((item) => item.id === field.kind);
              const issues = findings.get(index);
              const hasError = issues?.some((item) => item.severity === 'error') === true;
              return (
                <Fragment key={`${field.key}:${index}`}>
                  <button
                    type="button"
                    className="component-field"
                    draggable
                    title="Alt + ↑ / ↓ 在组内移动"
                    data-selected={String(selected === index)}
                    aria-pressed={selected === index}
                    data-component-field={field.key}
                    data-drop={dropTarget?.index === index ? dropTarget.side : undefined}
                    onClick={() => onSelect(index)}
                    onKeyDown={(event) => {
                      if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                        event.preventDefault();
                        onMove(index, event.key === 'ArrowUp' ? -1 : 1);
                      }
                    }}
                    onDragStart={(event) => {
                      dragFrom.current = index;
                      event.dataTransfer?.setData('text/x-component-field', String(index));
                    }}
                    onDragOver={(event) => {
                      event.preventDefault();
                      const from = dragFrom.current;
                      // 往下拖落在目标行之后，往上拖落在目标行之前——与 reorder 的插入位置一致。
                      setDropTarget(
                        from === undefined || from === index
                          ? undefined
                          : { index, side: from < index ? 'after' : 'before' },
                      );
                    }}
                    onDragLeave={() =>
                      setDropTarget((current) => (current?.index === index ? undefined : current))
                    }
                    onDragEnd={() => {
                      dragFrom.current = undefined;
                      setDropTarget(undefined);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const from = Number(event.dataTransfer?.getData('text/x-component-field'));
                      dragFrom.current = undefined;
                      setDropTarget(undefined);
                      if (Number.isInteger(from) && from !== index) onReorder(from, index);
                    }}
                  >
                    <span className="component-field__glyph" aria-hidden="true">
                      {kind?.glyph ?? '?'}
                    </span>
                    <span className="component-field__label">{field.label}</span>
                    <span className="component-field__code">{fieldAccess(field)}</span>
                    <span className="component-field__default">{defaultSummary(field)}</span>
                    {field.visibleWhen === undefined ? null : (
                      <span className="component-field__when" title="仅在条件满足时显示">
                        条件
                      </span>
                    )}
                    {issues === undefined ? null : (
                      <span
                        className="component-field__issue"
                        data-severity={hasError ? 'error' : 'warning'}
                        title={issues.map((item) => `${item.rule}：${item.message}`).join('\n')}
                      >
                        {hasError ? '错误' : '警告'}
                      </span>
                    )}
                  </button>
                  {selected === index && detail !== undefined ? (
                    <div className="component-field-detail">{detail(field, index)}</div>
                  ) : null}
                </Fragment>
              );
            })}
          </div>
        );
      })}
      <div className="component-add-row">
        <span className="component-row__label">添加</span>
        {COMPONENT_FIELD_KIND_OPTIONS.map((kind) => (
          <button
            key={kind.id}
            type="button"
            className="button component-add-kind"
            title={`添加${kind.label}`}
            data-component-add-field={kind.id}
            onClick={() => onAdd(kind.id)}
          >
            {`${kind.glyph} ${kind.label}`}
          </button>
        ))}
      </div>
    </section>
  );
}

function FieldForm({
  field,
  index,
  fields,
  sectionOptions,
  onBack,
  onRemove,
  onReplace,
  onCommitKey,
  onCommitSection,
  onChangeKind,
}: {
  readonly field: Field;
  readonly index: number;
  readonly fields: readonly Field[];
  readonly sectionOptions: readonly ComponentSectionOption[];
  readonly onBack: () => void;
  readonly onRemove: () => void;
  readonly onReplace: (next: Field, reselect?: boolean) => void;
  readonly onCommitKey: (input: HTMLInputElement) => void;
  readonly onCommitSection: (value: string) => void;
  readonly onChangeKind: (kind: Field['kind'], select: HTMLSelectElement) => void;
}): React.ReactElement {
  const [keyNote, setKeyNote] = useState('');
  /** 「代码里的名字」是身份：打字过程中只改本地文本，失焦 / 回车才提交。 */
  const [keyDraft, setKeyDraft] = useState(field.key);
  useEffect(() => {
    setKeyDraft(field.key);
  }, [field.key]);
  const sections = sectionOptions.filter(
    (section) => field.kind !== 'color' || section.target !== 'props',
  );
  return (
    <div className="component-inspector" data-component-field-form={field.key}>
      <div className="component-inspector__head">
        <button type="button" className="button" onClick={onBack}>
          收起
        </button>
        <strong>可调项</strong>
        <span className="component-library__spacer" />
        <button type="button" className="button button--danger" onClick={onRemove}>
          删除
        </button>
      </div>
      <Row label="名称">
        <TextInput
          value={field.label}
          onChange={(value) => onReplace({ ...field, label: value })}
        />
      </Row>
      <Row label="代码里的名字">
        <input
          className="field component-input"
          type="text"
          value={keyDraft}
          onChange={(event) => {
            const value = event.target.value;
            setKeyDraft(value);
            setKeyNote(
              KEY_PATTERN.test(value) ? '' : '小写字母开头，只用字母和数字（如 fillColor）。',
            );
          }}
          onBlur={(event) => onCommitKey(event.currentTarget)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            const input = event.currentTarget;
            // 回车提交放在 keyup：同一串按键不会顺带「确认」刚弹出的引用同步对话框。
            input.addEventListener('keyup', () => input.blur(), { once: true });
          }}
        />
      </Row>
      <p className="component-hint component-hint--warn">{keyNote}</p>
      <Row label="控件类型">
        <select
          className="field component-input"
          value={field.kind}
          onChange={(event) => {
            const kind =
              COMPONENT_FIELD_KIND_OPTIONS.find((item) => item.id === event.target.value)?.id ??
              field.kind;
            onChangeKind(kind, event.currentTarget);
          }}
        >
          {COMPONENT_FIELD_KIND_OPTIONS.map((kind) => (
            <option key={kind.id} value={kind.id}>
              {`${kind.glyph} ${kind.label}`}
            </option>
          ))}
        </select>
      </Row>
      <Row label="放在检查器的哪一组">
        <select
          className="field component-input"
          value={field.section}
          onChange={(event) => onCommitSection(event.target.value)}
        >
          {sections.map((section) => (
            <option key={section.id} value={section.id}>
              {section.label}
            </option>
          ))}
        </select>
      </Row>
      <Row label="默认值">
        <DefaultEditor
          field={field}
          onChange={(value) => onReplace({ ...field, default: value } as Field)}
        />
      </Row>
      {field.kind === 'number' ? (
        <>
          <Row label="最小值">
            <BoundNumberInput
              value={field.min}
              onCommit={(value) => onReplace(setBound(field, 'min', value))}
            />
          </Row>
          <Row label="最大值">
            <BoundNumberInput
              value={field.max}
              onCommit={(value) => onReplace(setBound(field, 'max', value))}
            />
          </Row>
          <Row label="步长">
            <BoundNumberInput
              value={field.step}
              onCommit={(value) => onReplace(setBound(field, 'step', value))}
            />
          </Row>
          <Row label="单位">
            <TextInput
              value={field.unit ?? ''}
              onChange={(value) => {
                const { unit: _drop, ...rest } = field;
                onReplace(value === '' ? (rest as Field) : { ...field, unit: value });
              }}
            />
          </Row>
        </>
      ) : null}
      {field.kind === 'choice' ? (
        <Row label="选项（每行一个）">
          <textarea
            className="field component-options"
            rows={4}
            aria-label="选项，每行一个"
            defaultValue={(field.options ?? []).join('\n')}
            onChange={(event) => {
              const options = [
                ...new Set(
                  event.target.value
                    .split('\n')
                    .map((line) => line.trim())
                    .filter(Boolean),
                ),
              ];
              const fallback = options[0] ?? '';
              onReplace({
                ...field,
                options,
                default: options.includes(String(field.default)) ? field.default : fallback,
              });
            }}
          />
        </Row>
      ) : null}
      {field.kind === 'color' ? (
        <Checkbox
          label="允许渐变"
          checked={field.allowGradient === true}
          onChange={(checked) => {
            const { allowGradient: _drop, ...rest } = field;
            onReplace(checked ? { ...field, allowGradient: true } : (rest as Field));
          }}
        />
      ) : null}
      <ConditionEditor
        condition={field.visibleWhen}
        candidates={fields.slice(0, index)}
        onChange={(next) =>
          onReplace(next === undefined ? withoutWhen(field) : { ...field, visibleWhen: next }, true)
        }
      />
      <Row label="说明（悬停显示）">
        <TextInput
          value={field.help ?? ''}
          onChange={(value) => {
            const { help: _drop, ...rest } = field;
            onReplace(value === '' ? (rest as Field) : { ...field, help: value });
          }}
        />
      </Row>
    </div>
  );
}

function Inspector({
  spec,
  compiled,
  compileError,
  previewSize,
  previewCustom,
  onAdoptPreviewSize,
  onSpecChange,
  onFieldDefault,
}: {
  readonly spec: BaseScreenMaterialSpec;
  readonly compiled: CompiledPreview | undefined;
  readonly compileError: string | undefined;
  readonly previewSize: ScreenSize;
  readonly previewCustom: boolean;
  readonly onAdoptPreviewSize: () => void;
  readonly onSpecChange: (next: BaseScreenMaterialSpec) => void;
  readonly onFieldDefault: (index: number, value: string | number | boolean) => void;
}): React.ReactElement {
  const defaults = {
    props: compiled?.manifest.defaultProps ?? {},
    style: compiled?.manifest.defaultStyle ?? {},
  };
  return (
    <div className="component-inspector" data-component-inspector="">
      <div className="component-inspector__head">
        <strong>检查器</strong>
        <span className="component-hint">使用者看到的就是这里；改动即默认值</span>
      </div>
      <Details summary="组件信息" defaultOpen>
        <Row label="分类">
          <TextInput
            value={spec.category}
            onChange={(value) => onSpecChange({ ...spec, category: value })}
          />
        </Row>
        <Row label="关键词">
          <TextInput
            value={spec.keywords.join('，')}
            onChange={(value) =>
              onSpecChange({
                ...spec,
                keywords: value
                  .split(/[,，、\s]+/)
                  .map((item) => item.trim())
                  .filter(Boolean)
                  .slice(0, 16),
              })
            }
          />
        </Row>
        <Row label="默认尺寸">
          <span className="component-inspector__size">
            <NumberInput
              value={spec.defaultSize.width}
              min={8}
              max={4096}
              step={1}
              onChange={(value) =>
                onSpecChange({
                  ...spec,
                  defaultSize: { ...spec.defaultSize, width: value },
                })
              }
            />
            <span>×</span>
            <NumberInput
              value={spec.defaultSize.height}
              min={8}
              max={4096}
              step={1}
              onChange={(value) =>
                onSpecChange({
                  ...spec,
                  defaultSize: { ...spec.defaultSize, height: value },
                })
              }
            />
          </span>
        </Row>
        {previewCustom ? (
          <div className="component-row">
            <span className="component-row__label">预览尺寸</span>
            <span className="component-inspector__size">
              <span className="component-hint">
                {`预览 ${previewSize.width} × ${previewSize.height} ≠ 默认 ${spec.defaultSize.width} × ${spec.defaultSize.height}`}
              </span>
              <button
                type="button"
                className="button"
                data-component-size-default=""
                onClick={onAdoptPreviewSize}
              >
                采用预览尺寸
              </button>
            </span>
          </div>
        ) : null}
        <Checkbox
          label="允许旋转"
          checked={spec.rotate !== false}
          onChange={(checked) => {
            const { rotate: _drop, ...rest } = spec;
            onSpecChange(checked ? rest : { ...rest, rotate: false });
          }}
        />
      </Details>
      {compiled === undefined ? (
        <p className="component-hint">{compileError ?? '正在生成…'}</p>
      ) : (
        <>
          <div className="component-inspector__common">
            公共区：位置、尺寸、旋转、不透明度、翻转（设计器统一提供）
          </div>
          {(compiled.manifest.editorDescriptor?.appearance ?? []).map((section) => {
            const visibleFields = section.fields.filter((field) => conditionHolds(field, defaults));
            if (visibleFields.length === 0) return null;
            return (
              <Details
                key={section.id}
                summary={`${section.label}${section.advanced === true ? ' · 高级' : section.collapsed === true ? ' · 默认收起' : ''}`}
                defaultOpen={section.collapsed !== true && section.advanced !== true}
              >
                {visibleFields.map((field) => {
                  const key = String(field.path[0] ?? field.id);
                  const index = spec.fields.findIndex((item) => item.key === key);
                  const own = spec.fields[index];
                  return (
                    <Row label={field.label} key={field.id}>
                      {own === undefined ? (
                        <FormatControl
                          name={key}
                          label={field.label}
                          spec={spec}
                          onSpecChange={onSpecChange}
                        />
                      ) : (
                        <span title={own.help ?? ''}>
                          <DefaultEditor
                            field={own}
                            onChange={(value) => onFieldDefault(index, value)}
                          />
                        </span>
                      )}
                    </Row>
                  );
                })}
              </Details>
            );
          })}
          {spec.data.kind === 'none' ? null : (
            <div className="component-inspector__common">
              {spec.data.kind === 'scalar'
                ? '数据页：静态值 / 变量 / 数据集（绑定一列）'
                : `数据页：静态表 / 数据集；按列绑定：${spec.data.roles.map((role) => role.label).join('、')}`}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function FormatControl({
  name,
  label,
  spec,
  onSpecChange,
}: {
  readonly name: string;
  readonly label: string;
  readonly spec: BaseScreenMaterialSpec;
  readonly onSpecChange: (next: BaseScreenMaterialSpec) => void;
}): React.ReactElement {
  const format = spec.numberFormat ?? {};
  const write = (next: BaseScreenMaterialSpecNumberFormat): void =>
    onSpecChange({ ...spec, numberFormat: next });
  if (name === 'decimals') {
    return (
      <NumberInput
        value={format.decimals ?? 0}
        min={0}
        max={6}
        step={1}
        onChange={(value) =>
          write({ ...format, decimals: Math.max(0, Math.min(6, Math.trunc(value))) })
        }
      />
    );
  }
  if (name === 'prefix' || name === 'unit') {
    const current = format[name];
    return (
      <TextInput
        value={typeof current === 'string' ? current : ''}
        onChange={(value) => write(setAffix(format, name, value === '' ? true : value))}
      />
    );
  }
  if (name === 'thousandsSeparator') {
    return (
      <input
        type="checkbox"
        aria-label={label}
        checked={format.thousandsSeparator === true}
        onChange={(event) => write({ ...format, thousandsSeparator: event.target.checked })}
      />
    );
  }
  return <span className="component-hint">{label}</span>;
}

function DefaultEditor({
  field,
  onChange,
}: {
  readonly field: Field;
  readonly onChange: (value: string | number | boolean) => void;
}): React.ReactElement {
  switch (field.kind) {
    case 'number':
      return (
        <NumberInput
          value={typeof field.default === 'number' ? field.default : 0}
          {...(field.min === undefined ? {} : { min: field.min })}
          {...(field.max === undefined ? {} : { max: field.max })}
          {...(field.step === undefined ? {} : { step: field.step })}
          onChange={onChange}
        />
      );
    case 'boolean':
      return (
        <input
          type="checkbox"
          checked={field.default === true}
          onChange={(event) => onChange(event.target.checked)}
        />
      );
    case 'choice':
      return (
        <Select
          options={(field.options ?? []).map((option) => ({ value: option, label: option }))}
          value={String(field.default)}
          onChange={onChange}
        />
      );
    case 'color':
      return (
        <span className="component-color-field">
          <input
            className="component-color"
            type="color"
            aria-label={`${field.label}取色`}
            value={
              /^#[0-9a-fA-F]{6}$/.test(String(field.default)) ? String(field.default) : '#000000'
            }
            onChange={(event) => onChange(event.target.value)}
          />
          <TextInput value={String(field.default)} onChange={onChange} />
        </span>
      );
    default:
      return <TextInput value={String(field.default)} onChange={onChange} />;
  }
}

function Details({
  summary,
  defaultOpen,
  children,
}: {
  readonly summary: string;
  readonly defaultOpen: boolean;
  readonly children: React.ReactNode;
}): React.ReactElement {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      className="component-inspector__section"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{summary}</summary>
      {children}
    </details>
  );
}

function Row({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <label className="component-row">
      <span className="component-row__label">{label}</span>
      {children}
    </label>
  );
}

function TextInput({
  value,
  disabled,
  ariaLabel,
  onChange,
}: {
  readonly value: string;
  readonly disabled?: boolean;
  readonly ariaLabel?: string;
  readonly onChange: (value: string) => void;
}): React.ReactElement {
  return (
    <input
      className="field component-input"
      type="text"
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

/**
 * 数字输入：打字过程中只改本地文本，失焦 / 回车才提交——清空不会被旧值顶回去，
 * 非法输入恢复成原值（不写 0）。
 */
function NumberInput({
  value,
  min,
  max,
  step,
  onChange,
}: {
  readonly value: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly onChange: (value: number) => void;
}): React.ReactElement {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText(String(value));
  }, [value]);
  const commit = (): void => {
    const trimmed = text.trim();
    const numeric = Number(trimmed);
    if (trimmed === '' || !Number.isFinite(numeric)) {
      setText(String(value));
      return;
    }
    onChange(numeric);
  };
  return (
    <input
      className="field component-input component-input--number"
      type="number"
      value={text}
      {...(min === undefined ? {} : { min })}
      {...(max === undefined ? {} : { max })}
      {...(step === undefined ? {} : { step })}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}

/** 可留空的数字输入（最小值 / 最大值 / 步长）：清空即提交 undefined，非法输入恢复原值。 */
function BoundNumberInput({
  value,
  onCommit,
}: {
  readonly value: number | undefined;
  readonly onCommit: (value: number | undefined) => void;
}): React.ReactElement {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => {
    setText(value === undefined ? '' : String(value));
  }, [value]);
  const commit = (): void => {
    const trimmed = text.trim();
    if (trimmed === '') {
      onCommit(undefined);
      return;
    }
    const numeric = Number(trimmed);
    if (!Number.isFinite(numeric)) {
      setText(value === undefined ? '' : String(value));
      return;
    }
    onCommit(numeric);
  };
  return (
    <input
      className="field component-input component-input--number"
      type="number"
      step="any"
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}

function Select({
  options,
  value,
  onChange,
}: {
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly value: string;
  readonly onChange: (value: string) => void;
}): React.ReactElement {
  return (
    <select
      className="field component-input"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option value={option.value} key={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

function Checkbox({
  label,
  checked,
  onChange,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}): React.ReactElement {
  return (
    <label className="component-check">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

function Segmented({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly value: string;
  readonly onChange: (value: string) => void;
}): React.ReactElement {
  return (
    <div className="component-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="component-segmented__item"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function readCodeHeight(): number {
  try {
    const value = Number(localStorage.getItem(CODE_HEIGHT_KEY));
    return Number.isFinite(value) && value >= 160 ? value : 280;
  } catch {
    return 280;
  }
}

function writeCodeHeight(height: number): void {
  try {
    localStorage.setItem(CODE_HEIGHT_KEY, String(Math.round(height)));
  } catch {
    // 只是少了一次记忆。
  }
}
