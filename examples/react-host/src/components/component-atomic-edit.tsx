import type { ScreenJsonObject, ScreenSize } from 'base-screen/contracts';
import type {
  BaseScreenAuthoringFinding,
  BaseScreenMaterialSpec,
  BaseScreenMaterialSpecData,
  BaseScreenMaterialSpecField,
  BaseScreenMaterialSpecNumberFormat,
} from 'base-screen/plugins';
import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AppShell } from '../components/app-shell';
import { ConfirmDialog, ReviewDialog } from '../components/component-dialog';
import { showToast } from '../components/toast';
import { type CodeEditorHandle, createCodeEditor } from '../screen/code-editor';
import {
  ATOMIC_COMPONENT_TEMPLATES,
  type AtomicComponentItem,
  type AtomicComponentSource,
  auditAtomicComponent,
  COMPONENT_DATA_OPTIONS,
  COMPONENT_FIELD_KIND_OPTIONS,
  COMPONENT_SECTION_OPTIONS,
  clampNumber as clamp,
  descriptorFieldVisible as conditionHolds,
  createAtomicComponentType,
  createDefaultSpecData as defaultData,
  summarizeSpecFieldDefault as defaultSummary,
  deleteAtomicComponent,
  diffSourceLines,
  discardAtomicDraft,
  findingTarget,
  ISOLATED_CONTEXT_COMPLETIONS,
  isIsolatedComponentSource,
  isScreenSize as isSize,
  isTemplateComponentSource,
  loadComponentLibrary,
  publishAtomicComponent,
  RENDER_CONTEXT_COMPLETIONS,
  retypeSpecField as retype,
  saveAtomicDraft,
  setNumberFormatAffix as setAffix,
  setAtomicVisibility,
  setSpecFieldBound as setBound,
  sortSpecFieldsBySection as sortBySection,
  createUniqueFieldKey as uniqueKey,
  withoutVisibleWhen as withoutWhen,
} from '../screen/component-library';
import {
  type CompiledPreview,
  compilePreview,
  type PreviewDataMode,
  renderPreview,
} from '../screen/component-preview';
import {
  type IsolatedTrialResult,
  listIsolatedLibraryNames,
  readTemplateText,
  trialRunIsolatedMaterial,
} from '../screen/component-workshop';
import type { ComponentDraftShape, OnlineMaterialPackageShape } from '../types';

/**
 * 原子组件编辑器（ADR-0106 §2.3 / brief P2）：全页三栏 + 底部代码面板。
 *
 * - 左栏「结构」：数据形状、读数格式、可调项列表（按检查器分组、可拖动排序）；
 * - 中栏「预览」：可拖拽改尺寸的实时预览，四态 / 背景 / 缩放切换，下方是 CodeMirror 代码面板；
 * - 右栏「检查器」：选中可调项时编辑它的定义；否则按编译出的描述符呈现检查器，并直接改默认值。
 *
 * 改动自动存为草稿（ADR-0106 D3），不影响已发布版本；「发布」先体检，再写在线物料包并热刷新。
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

const PROPS_SECTIONS: ReadonlySet<string> = new Set(['format', 'structure', 'motion']);
const AUTOSAVE_DELAY = 1200;
const REFRESH_DELAY = 300;
const CODE_HEIGHT_KEY = 'base-screen.host.component-editor.code-height';
const KEY_PATTERN = /^[a-z][A-Za-z0-9]{0,39}$/;

export function ComponentAtomicEditPage(): React.ReactElement {
  const params = useParams<{ type: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const routeType = params.type === undefined || params.type === 'new' ? undefined : params.type;
  const template =
    ATOMIC_COMPONENT_TEMPLATES.find((item) => item.id === searchParams.get('template')) ??
    ATOMIC_COMPONENT_TEMPLATES[0]!;

  const [type, setType] = useState('');
  const [spec, setSpec] = useState<BaseScreenMaterialSpec>(
    template.build('host.online.pending').spec,
  );
  const [renderBody, setRenderBody] = useState('');
  const [templateText, setTemplateText] = useState<string | undefined>();
  const [isolated, setIsolated] = useState(false);
  const [pkg, setPkg] = useState<OnlineMaterialPackageShape | undefined>();
  const [draft, setDraft] = useState<ComponentDraftShape | undefined>();
  const [published, setPublished] = useState<AtomicComponentSource | undefined>();
  const [references, setReferences] = useState<AtomicComponentItem['references']>([]);
  const [saveState, setSaveState] = useState<SaveState>('clean');
  const [savedAt, setSavedAt] = useState<Date | undefined>();
  const [findings, setFindings] = useState<readonly BaseScreenAuthoringFinding[]>([]);
  const [selected, setSelected] = useState<number | undefined>();
  const [previewMode, setPreviewMode] = useState<PreviewDataMode>('ready');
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
  const [dialog, setDialog] = useState<ConfirmRequest | ReviewRequest | undefined>();

  const state = useRef({
    type: '',
    spec,
    renderBody,
    templateText,
    saveState: 'clean' as SaveState,
    draft: undefined as ComponentDraftShape | undefined,
    pkg: undefined as OnlineMaterialPackageShape | undefined,
    published: undefined as AtomicComponentSource | undefined,
    findings: [] as readonly BaseScreenAuthoringFinding[],
  });
  state.current = {
    ...state.current,
    type,
    spec,
    renderBody,
    templateText,
    saveState,
    draft,
    pkg,
    published,
    findings,
  };

  const saveTimer = useRef<number | undefined>(undefined);
  const refreshTimer = useRef<number | undefined>(undefined);
  const refreshToken = useRef(0);
  const disposed = useRef(false);
  const stageMount = useRef<HTMLDivElement>(null);
  const stageBox = useRef<HTMLDivElement>(null);
  const stageFrame = useRef<HTMLDivElement>(null);
  const stageHandle = useRef<HTMLSpanElement>(null);
  const codeHost = useRef<HTMLDivElement>(null);
  const codePanel = useRef<HTMLElement>(null);
  const codeSplit = useRef<HTMLDivElement>(null);
  const code = useRef<CodeEditorHandle | undefined>(undefined);
  const center = useRef<HTMLDivElement>(null);
  const left = useRef<HTMLElement>(null);

  const source = useCallback((): AtomicComponentSource => {
    const current = state.current;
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
    };
  }, []);

  const saveDraft = useCallback(async (): Promise<void> => {
    window.clearTimeout(saveTimer.current);
    const current = state.current;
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
  }, [routeType, source]);

  const refresh = useCallback(async (): Promise<void> => {
    const token = ++refreshToken.current;
    const current = source();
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
  }, [source]);

  const scheduleRefresh = useCallback(
    (delay = REFRESH_DELAY): void => {
      window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => void refresh(), delay);
    },
    [refresh],
  );

  const changed = useCallback((): void => {
    setSaveState('dirty');
    state.current.saveState = 'dirty';
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void saveDraft(), AUTOSAVE_DELAY);
    scheduleRefresh();
  }, [saveDraft, scheduleRefresh]);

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
    (fields: readonly Field[], options?: { readonly dismissSelection?: boolean }): Field[] => {
      const sorted = sortBySection(fields);
      updateSpec({ ...state.current.spec, fields: sorted }, options);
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
    // 拖到别的分组里：跟随落点所在的分组（颜色字段只能落在外观类分组）。
    const section =
      target !== undefined &&
      target.section !== moved.section &&
      !(moved.kind === 'color' && PROPS_SECTIONS.has(target.section))
        ? target.section
        : moved.section;
    fields.splice(to, 0, { ...moved, section });
    const next = updateFields(fields);
    setSelected(next.findIndex((field) => field.key === moved.key));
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
    );
    const fields = sortBySection([...state.current.spec.fields, field]);
    updateSpec({ ...state.current.spec, fields });
    setSelected(fields.findIndex((item) => item.key === field.key));
  };

  const removeField = (index: number): void => {
    const field = state.current.spec.fields[index];
    if (field === undefined) return;
    setSelected(undefined);
    const fields = state.current.spec.fields
      .filter((_, at) => at !== index)
      .map((item) => (item.visibleWhen?.key === field.key ? withoutWhen(item) : item));
    const format = state.current.spec.numberFormat;
    if (format?.visibleWhen?.key === field.key) {
      const { visibleWhen: _drop, ...rest } = format;
      updateSpec({ ...state.current.spec, numberFormat: rest, fields: sortBySection(fields) });
    } else {
      updateFields(fields);
    }
    showToast(`已删除「${field.label}」`, 'info');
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

  const leave = (href: string): void => {
    if (state.current.saveState === 'dirty') void saveDraft();
    navigate(href);
  };

  const confirmPublish = (): Promise<void> =>
    withBusy(async () => {
      window.clearTimeout(refreshTimer.current);
      await refresh();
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
        // L3：先在沙箱里试运行（ADR-0117 D11 第 3 步），通过了再进审核视图（第 4 步）。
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
      leave(`/components/atomic/${encodeURIComponent(nextType)}`);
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
        left.current?.querySelector('[data-component-data]')?.scrollIntoView({ block: 'start' });
        return;
      case 'format':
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
      if (routeType === undefined) {
        // 中文名 slug 为空：用模板 id 作类型前缀，类型更可读（host.online.ring-xxxx）。
        const nextType = createAtomicComponentType(template.id);
        setType(nextType);
        state.current.type = nextType;
        applySource(template.build(nextType));
        setSaveState('dirty');
        state.current.saveState = 'dirty';
        scheduleRefresh(0);
        // 新建即存一份草稿：组件库里马上能看到它，刷新也不丢。
        window.setTimeout(() => void saveDraft(), 0);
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
      setPkg(item.pkg);
      state.current.pkg = item.pkg;
      setDraft(item.draft);
      state.current.draft = item.draft;
      setPublished(item.published);
      state.current.published = item.published;
      setReferences(item.references);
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
  }, [routeType, template]);

  // 代码面板：换组件或换形态时重建（内容随后由 applySource 写入）。
  const codeMode = templateText !== undefined ? 'template' : isolated ? 'isolated' : 'render';
  useEffect(() => {
    const host = codeHost.current;
    if (host === null || type === '') return;
    const handle = createCodeEditor({
      value: state.current.templateText ?? state.current.renderBody,
      completions:
        codeMode === 'template'
          ? []
          : codeMode === 'isolated'
            ? ISOLATED_CONTEXT_COMPLETIONS
            : RENDER_CONTEXT_COMPLETIONS,
      language: codeMode === 'template' ? 'json' : 'javascript',
      onChange: (value) => {
        if (state.current.templateText !== undefined) {
          setTemplateText(value);
          state.current.templateText = value;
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
  }, [codeMode, type, changed, saveDraft, scheduleRefresh]);

  // 预览：编译结果 / 尺寸 / 状态 / 缩放变化时重画。
  useEffect(() => {
    const mount = stageMount.current;
    if (mount === null || compiled === undefined || compileError !== undefined) return;
    renderPreview(mount, {
      compiled,
      size: previewSize,
      mode: previewMode,
      animate: true,
    });
  }, [compiled, compileError, previewSize, previewMode]);

  // 预览框尺寸随容器变化（拖窗口、切分栏）。
  useEffect(() => {
    const frame = stageFrame.current;
    if (frame === null) return;
    const observer = new ResizeObserver(() => {
      setFrameSize({ width: frame.clientWidth, height: frame.clientHeight });
    });
    observer.observe(frame);
    setFrameSize({ width: frame.clientWidth, height: frame.clientHeight });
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
  const errors = findings.filter((item) => item.severity === 'error').length;
  const warnings = findings.length - errors;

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
              {saveText[saveState]}
            </span>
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
            <div className="component-editor__menu-anchor">
              <button
                type="button"
                className="button"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((open) => !open)}
              >
                更多
              </button>
              <div className="component-editor__menu" role="menu" hidden={!menuOpen}>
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
                      window.location.reload();
                    }}
                  />
                ) : null}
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
            <button
              type="button"
              className="button button--primary"
              data-component-publish=""
              disabled={busy || saveState === 'conflict'}
              onClick={() => void confirmPublish()}
            >
              {pkg === undefined ? '发布' : '发布新版本'}
            </button>
          </header>

          <div className="component-editor__workspace">
            <aside ref={left} className="component-editor__left" aria-label="结构">
              {isolated ? (
                <IsolatedBlock
                  libraries={spec.isolated?.libraries ?? []}
                  onChange={(libraries) => {
                    updateSpec({ ...state.current.spec, isolated: { libraries } });
                  }}
                />
              ) : null}
              <DataBlock
                data={spec.data}
                onChange={(data) => updateSpec({ ...state.current.spec, data })}
              />
              <FormatBlock spec={spec} onChange={(next) => updateSpec(next)} />
              <FieldList
                spec={spec}
                selected={selected}
                onSelect={selectField}
                onMove={moveField}
                onReorder={reorder}
                onAdd={addField}
              />
            </aside>

            <div ref={center} className="component-editor__center">
              <section className="component-stage">
                <div className="component-stage__toolbar">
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
                  <span className="component-library__spacer" />
                  <span
                    className="component-stage__size"
                    data-custom={String(
                      previewSize.width !== spec.defaultSize.width ||
                        previewSize.height !== spec.defaultSize.height,
                    )}
                  >
                    {`${previewSize.width} × ${previewSize.height}`}
                  </span>
                  <button
                    type="button"
                    className="button"
                    data-component-size-default=""
                    onClick={() => setDefaultSize(previewSize)}
                  >
                    设为默认尺寸
                  </button>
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
                    <span
                      ref={stageHandle}
                      className="component-stage__handle"
                      aria-hidden="true"
                      title="拖动改变预览尺寸（Shift 保持比例）"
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
                      <span className="component-problems__message">{finding.message}</span>
                      <button
                        type="button"
                        className="button component-problems__locate"
                        onClick={() => locate(finding)}
                      >
                        定位
                      </button>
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
                  aria-orientation="horizontal"
                  aria-label="拖动调整代码面板高度"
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
                <div ref={codeHost} className="component-code__host" />
              </section>
            </div>

            <aside className="component-editor__right" aria-label="检查器">
              {selectedField !== undefined && selected !== undefined ? (
                <FieldForm
                  key={`${selectedField.key}:${selected}`}
                  field={selectedField}
                  index={selected}
                  fields={spec.fields}
                  onBack={() => selectField(undefined)}
                  onRemove={() => removeField(selected)}
                  onReplace={(next, redrawRight = false) => {
                    const previousKey = state.current.spec.fields[selected]?.key ?? '';
                    const fields = state.current.spec.fields.map((item, at) => {
                      if (at === selected) return next;
                      // 改名：引用它的显示条件一起改，避免悬空。
                      if (previousKey !== next.key && item.visibleWhen?.key === previousKey) {
                        return {
                          ...item,
                          visibleWhen: { key: next.key, equals: item.visibleWhen.equals },
                        };
                      }
                      return item;
                    });
                    const sorted = updateFields(fields);
                    if (redrawRight) setSelected(sorted.findIndex((item) => item.key === next.key));
                  }}
                  onRetype={(next) => {
                    const fields = state.current.spec.fields.map((item, at) =>
                      at === selected
                        ? next
                        : item.visibleWhen?.key === selectedField.key
                          ? withoutWhen(item)
                          : item,
                    );
                    const sorted = updateFields(fields);
                    setSelected(sorted.findIndex((item) => item.key === next.key));
                  }}
                />
              ) : (
                <Inspector
                  spec={spec}
                  compiled={compiled}
                  compileError={compileError}
                  onSpecChange={(next) => updateSpec(next)}
                  onFieldDefault={(index, value) => {
                    const fields = state.current.spec.fields.map((item, at) =>
                      at === index ? ({ ...item, default: value } as Field) : item,
                    );
                    updateSpec({ ...state.current.spec, fields });
                  }}
                />
              )}
            </aside>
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

function IsolatedBlock({
  libraries,
  onChange,
}: {
  readonly libraries: readonly string[];
  readonly onChange: (libraries: readonly string[]) => void;
}): React.ReactElement {
  const names = listIsolatedLibraryNames();
  const chosen = new Set(libraries);
  return (
    <section className="component-block" data-block="isolated" data-component-isolated="">
      <h3 className="component-block__title">运行环境</h3>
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
    </section>
  );
}

function DataBlock({
  data,
  onChange,
}: {
  readonly data: BaseScreenMaterialSpecData;
  readonly onChange: (data: BaseScreenMaterialSpecData) => void;
}): React.ReactElement {
  return (
    <section className="component-block" data-block="data" data-component-data="">
      <h3 className="component-block__title">数据</h3>
      <div className="component-choice-list" role="group" aria-label="数据形状">
        {COMPONENT_DATA_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            className={`component-choice${data.kind === option.id ? ' component-choice--active' : ''}`}
            aria-pressed={data.kind === option.id}
            title={option.hint}
            onClick={() => {
              if (data.kind !== option.id) onChange(defaultData(option.id));
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
      {data.kind === 'scalar' ? (
        <>
          <Row label="值的类型">
            <Select
              options={[
                { value: 'number', label: '数字' },
                { value: 'string', label: '文字' },
              ]}
              value={data.valueType}
              onChange={(value) => {
                const valueType = value === 'string' ? 'string' : 'number';
                onChange({
                  kind: 'scalar',
                  valueType,
                  sample: valueType === 'number' ? 0 : '示例',
                });
              }}
            />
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
      {data.kind === 'rows' ? <RolesEditor data={data} onChange={onChange} /> : null}
    </section>
  );
}

function RolesEditor({
  data,
  onChange,
}: {
  readonly data: Extract<BaseScreenMaterialSpecData, { readonly kind: 'rows' }>;
  readonly onChange: (data: BaseScreenMaterialSpecData) => void;
}): React.ReactElement {
  const [sampleText, setSampleText] = useState(() => JSON.stringify(data.sample, null, 2));
  const [note, setNote] = useState('');
  useEffect(() => {
    setSampleText(JSON.stringify(data.sample, null, 2));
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
              onChange={(value) =>
                update(
                  data.roles.map((item, at) => (at === index ? { ...item, label: value } : item)),
                )
              }
            />
            <TextInput
              value={role.id}
              onChange={(value) =>
                update(data.roles.map((item, at) => (at === index ? { ...item, id: value } : item)))
              }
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
        <textarea
          className="field component-sample"
          rows={6}
          spellCheck={false}
          aria-label="示例行"
          value={sampleText}
          onChange={(event) => {
            const value = event.target.value;
            setSampleText(value);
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
      </div>
    </>
  );
}

function FormatBlock({
  spec,
  onChange,
}: {
  readonly spec: BaseScreenMaterialSpec;
  readonly onChange: (next: BaseScreenMaterialSpec) => void;
}): React.ReactElement {
  const format = spec.numberFormat;
  const patch = (next: BaseScreenMaterialSpecNumberFormat): void =>
    onChange({ ...spec, numberFormat: next });
  const followable = spec.fields.filter(
    (field) => field.section === 'format' && (field.kind === 'boolean' || field.kind === 'choice'),
  );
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
    <section className="component-block" data-block="format" data-component-format="">
      <h3 className="component-block__title">读数格式</h3>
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
          <Row label="仅当……时显示">
            <Select
              options={[
                { value: '', label: '始终显示' },
                ...followable.map((field) => ({
                  value: field.key,
                  label: `「${field.label}」打开时`,
                })),
              ]}
              value={format.visibleWhen?.key ?? ''}
              onChange={(value) => {
                const { visibleWhen: _drop, ...rest } = format;
                const dependency = followable.find((field) => field.key === value);
                patch(
                  dependency === undefined
                    ? rest
                    : {
                        ...rest,
                        visibleWhen: {
                          key: dependency.key,
                          equals:
                            dependency.kind === 'boolean' ? true : (dependency.options?.[0] ?? ''),
                        },
                      },
                );
              }}
            />
          </Row>
        </>
      )}
    </section>
  );
}

function FieldList({
  spec,
  selected,
  onSelect,
  onMove,
  onReorder,
  onAdd,
}: {
  readonly spec: BaseScreenMaterialSpec;
  readonly selected: number | undefined;
  readonly onSelect: (index: number | undefined) => void;
  readonly onMove: (index: number, delta: number) => void;
  readonly onReorder: (from: number, to: number) => void;
  readonly onAdd: (kind: Field['kind']) => void;
}): React.ReactElement {
  return (
    <section className="component-block" data-block="fields">
      <h3 className="component-block__title">可调项</h3>
      <p className="component-hint">
        每一项都会出现在检查器里；代码里用 props.名字（结构 / 读数格式 / 动效）或
        style.名字（其余）读取。
      </p>
      {COMPONENT_SECTION_OPTIONS.map((section) => {
        const members = spec.fields
          .map((field, index) => ({ field, index }))
          .filter((item) => item.field.section === section.id);
        if (members.length === 0) return null;
        return (
          <div className="component-field-group" data-section={section.id} key={section.id}>
            <div className="component-field-group__title">{section.label}</div>
            {members.map(({ field, index }) => {
              const kind = COMPONENT_FIELD_KIND_OPTIONS.find((item) => item.id === field.kind);
              return (
                <button
                  key={`${field.key}:${index}`}
                  type="button"
                  className="component-field"
                  draggable
                  title="Alt + ↑ / ↓ 在组内移动"
                  data-selected={String(selected === index)}
                  aria-pressed={selected === index}
                  data-component-field={field.key}
                  onClick={() => onSelect(index)}
                  onKeyDown={(event) => {
                    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                      event.preventDefault();
                      onMove(index, event.key === 'ArrowUp' ? -1 : 1);
                    }
                  }}
                  onDragStart={(event) => {
                    event.dataTransfer?.setData('text/x-component-field', String(index));
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    const from = Number(event.dataTransfer?.getData('text/x-component-field'));
                    if (Number.isInteger(from) && from !== index) onReorder(from, index);
                  }}
                >
                  <span className="component-field__glyph" aria-hidden="true">
                    {kind?.glyph ?? '?'}
                  </span>
                  <span className="component-field__label">{field.label}</span>
                  <span className="component-field__default">{defaultSummary(field)}</span>
                  {field.visibleWhen === undefined ? null : (
                    <span className="component-field__when" title="仅在条件满足时显示">
                      条件
                    </span>
                  )}
                </button>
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
  onBack,
  onRemove,
  onReplace,
  onRetype,
}: {
  readonly field: Field;
  readonly index: number;
  readonly fields: readonly Field[];
  readonly onBack: () => void;
  readonly onRemove: () => void;
  readonly onReplace: (next: Field, redrawRight?: boolean) => void;
  readonly onRetype: (next: Field) => void;
}): React.ReactElement {
  const [keyNote, setKeyNote] = useState('');
  const sections = COMPONENT_SECTION_OPTIONS.filter(
    (section) => field.kind !== 'color' || !PROPS_SECTIONS.has(section.id),
  );
  const earlier = fields
    .slice(0, index)
    .filter((item) => item.kind === 'boolean' || item.kind === 'choice');
  const dependency = earlier.find((item) => item.key === field.visibleWhen?.key);
  return (
    <div className="component-inspector" data-component-field-form={field.key}>
      <div className="component-inspector__head">
        <button type="button" className="button" onClick={onBack}>
          ← 检查器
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
        <TextInput
          value={field.key}
          onChange={(value) => {
            setKeyNote(
              KEY_PATTERN.test(value) ? '' : '小写字母开头，只用字母和数字（如 fillColor）。',
            );
            onReplace({ ...field, key: value });
          }}
        />
      </Row>
      <p className="component-hint component-hint--warn">{keyNote}</p>
      <Row label="控件类型">
        <Select
          options={COMPONENT_FIELD_KIND_OPTIONS.map((kind) => ({
            value: kind.id,
            label: `${kind.glyph} ${kind.label}`,
          }))}
          value={field.kind}
          onChange={(value) => {
            const kind =
              COMPONENT_FIELD_KIND_OPTIONS.find((item) => item.id === value)?.id ?? field.kind;
            // 类型变了：依赖它的显示条件取值也会失效，一并去掉。
            onRetype(retype(field, kind));
          }}
        />
      </Row>
      <Row label="放在检查器的哪一组">
        <Select
          options={sections.map((section) => ({ value: section.id, label: section.label }))}
          value={field.section}
          onChange={(value) => {
            const section = sections.find((item) => item.id === value)?.id ?? field.section;
            onReplace({ ...field, section }, true);
          }}
        />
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
            <TextInput
              value={field.min === undefined ? '' : String(field.min)}
              onChange={(value) =>
                onReplace(
                  setBound(
                    field,
                    'min',
                    value.trim() === '' || !Number.isFinite(Number(value))
                      ? undefined
                      : Number(value),
                  ),
                )
              }
            />
          </Row>
          <Row label="最大值">
            <TextInput
              value={field.max === undefined ? '' : String(field.max)}
              onChange={(value) =>
                onReplace(
                  setBound(
                    field,
                    'max',
                    value.trim() === '' || !Number.isFinite(Number(value))
                      ? undefined
                      : Number(value),
                  ),
                )
              }
            />
          </Row>
          <Row label="步长">
            <TextInput
              value={field.step === undefined ? '' : String(field.step)}
              onChange={(value) =>
                onReplace(
                  setBound(
                    field,
                    'step',
                    value.trim() === '' || !Number.isFinite(Number(value))
                      ? undefined
                      : Number(value),
                  ),
                )
              }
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
      <Row label="仅当……时显示">
        <Select
          options={[
            { value: '', label: '始终显示' },
            ...earlier.map((item) => ({ value: item.key, label: `「${item.label}」` })),
          ]}
          value={dependency?.key ?? ''}
          onChange={(value) => {
            const target = earlier.find((item) => item.key === value);
            onReplace(
              target === undefined
                ? withoutWhen(field)
                : {
                    ...field,
                    visibleWhen: {
                      key: target.key,
                      equals: target.kind === 'boolean' ? true : (target.options?.[0] ?? ''),
                    },
                  },
              true,
            );
          }}
        />
      </Row>
      {dependency === undefined || field.visibleWhen === undefined ? null : (
        <Row label="等于">
          {dependency.kind === 'boolean' ? (
            <Select
              options={[
                { value: 'true', label: '打开' },
                { value: 'false', label: '关闭' },
              ]}
              value={String(field.visibleWhen.equals)}
              onChange={(value) =>
                onReplace({
                  ...field,
                  visibleWhen: { key: dependency.key, equals: value === 'true' },
                })
              }
            />
          ) : (
            <Select
              options={(dependency.options ?? []).map((option) => ({
                value: option,
                label: option,
              }))}
              value={String(field.visibleWhen.equals)}
              onChange={(value) =>
                onReplace({ ...field, visibleWhen: { key: dependency.key, equals: value } })
              }
            />
          )}
        </Row>
      )}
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
  onSpecChange,
  onFieldDefault,
}: {
  readonly spec: BaseScreenMaterialSpec;
  readonly compiled: CompiledPreview | undefined;
  readonly compileError: string | undefined;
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
  onChange,
}: {
  readonly value: string;
  readonly disabled?: boolean;
  readonly onChange: (value: string) => void;
}): React.ReactElement {
  return (
    <input
      className="field component-input"
      type="text"
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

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
  return (
    <input
      className="field component-input component-input--number"
      type="number"
      value={String(value)}
      {...(min === undefined ? {} : { min })}
      {...(max === undefined ? {} : { max })}
      {...(step === undefined ? {} : { step })}
      onChange={(event) => {
        const numeric = Number(event.target.value);
        if (event.target.value.trim() !== '' && Number.isFinite(numeric)) onChange(numeric);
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
