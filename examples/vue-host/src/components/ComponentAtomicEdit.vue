<script setup lang="ts">
import type { ScreenJsonObject, ScreenSize } from 'base-screen/contracts';
import type {
  BaseScreenAuthoringFinding,
  BaseScreenMaterialSpec,
  BaseScreenMaterialSpecData,
  BaseScreenMaterialSpecField,
  BaseScreenMaterialSpecNumberFormat,
} from 'base-screen/plugins';
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ComponentDialog, {
  type ConfirmOptions,
  type ReviewOptions,
} from '../components/ComponentDialog.vue';
import { showToast } from '../lib/toast';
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
import ComponentDefaultEditor from './ComponentDefaultEditor.vue';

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

interface DialogState {
  readonly kind: 'confirm' | 'review';
  readonly options: ConfirmOptions | ReviewOptions;
  readonly resolve: (value: boolean) => void;
}

const PROPS_SECTIONS: ReadonlySet<string> = new Set(['format', 'structure', 'motion']);
const AUTOSAVE_DELAY = 1200;
const REFRESH_DELAY = 300;
const CODE_HEIGHT_KEY = 'base-screen.host.component-editor.code-height';
const KEY_PATTERN = /^[a-z][A-Za-z0-9]{0,39}$/;

const route = useRoute();
const router = useRouter();
const routeType = (() => {
  const parameter = route.params.type;
  if (typeof parameter !== 'string' || parameter === 'new') return undefined;
  return parameter;
})();
const requestedTemplate =
  typeof route.query.template === 'string' ? route.query.template : undefined;
const template =
  ATOMIC_COMPONENT_TEMPLATES.find((item) => item.id === requestedTemplate) ??
  ATOMIC_COMPONENT_TEMPLATES[0]!;

const type = ref('');
const spec = ref<BaseScreenMaterialSpec>(template.build('host.online.pending').spec);
const renderBody = ref('');
const templateText = ref<string | undefined>();
const isolated = ref(false);
const pkg = ref<OnlineMaterialPackageShape | undefined>();
const draft = ref<ComponentDraftShape | undefined>();
const published = ref<AtomicComponentSource | undefined>();
const references = ref<AtomicComponentItem['references']>([]);
const saveState = ref<SaveState>('clean');
const savedAt = ref<Date | undefined>();
const findings = ref<readonly BaseScreenAuthoringFinding[]>([]);
const selected = ref<number | undefined>();
const previewMode = ref<PreviewDataMode>('ready');
const backdrop = ref<Backdrop>('screen');
const zoom = ref<'fit' | 'actual'>('fit');
const previewSize = ref<ScreenSize>({ ...spec.value.defaultSize });
const compiled = ref<CompiledPreview | undefined>();
const compileError = ref<string | undefined>();
const busy = ref(false);
const menuOpen = ref(false);
const problemsOpen = ref(false);
const codeHeight = ref(readCodeHeight());
const frameSize = ref({ width: 0, height: 0 });
const missing = ref<string | undefined>();
const dialog = ref<DialogState | undefined>();
const keyNote = ref('');

const stageMount = ref<HTMLDivElement | null>(null);
const stageFrame = ref<HTMLDivElement | null>(null);
const leftColumn = ref<HTMLElement | null>(null);
const codeHost = ref<HTMLDivElement | null>(null);
const codePanel = ref<HTMLElement | null>(null);
const center = ref<HTMLDivElement | null>(null);
const code = ref<CodeEditorHandle | undefined>();
let saveTimer: number | undefined;
let refreshTimer: number | undefined;
let refreshToken = 0;
let disposed = false;
let observer: ResizeObserver | undefined;
let controller: AbortController | undefined;

const source = (): AtomicComponentSource =>
  templateText.value === undefined
    ? { spec: spec.value, renderBody: renderBody.value }
    : {
        // 不合法的 JSON 原样交给规格解析：体检会如实报「template 不是对象」，不阻止继续编辑。
        spec: {
          ...spec.value,
          template: readTemplateText(templateText.value).value as NonNullable<
            BaseScreenMaterialSpec['template']
          >,
        },
        renderBody: '',
      };

function applySource(next: AtomicComponentSource): void {
  const { template: nextTemplate, ...rest } = next.spec;
  const isTemplate = isTemplateComponentSource(next);
  spec.value = isTemplate ? (rest as BaseScreenMaterialSpec) : next.spec;
  renderBody.value = next.renderBody;
  isolated.value = isIsolatedComponentSource(next);
  templateText.value =
    nextTemplate === undefined
      ? undefined
      : typeof nextTemplate === 'string'
        ? nextTemplate
        : JSON.stringify(nextTemplate, null, 2);
  previewSize.value = isSize(spec.value.defaultSize)
    ? { ...spec.value.defaultSize }
    : { width: 240, height: 120 };
  selected.value = undefined;
  code.value?.setValue(templateText.value ?? next.renderBody);
}

async function saveDraft(): Promise<void> {
  window.clearTimeout(saveTimer);
  if (saveState.value !== 'dirty' || type.value === '') return;
  saveState.value = 'saving';
  const result = await saveAtomicDraft({
    type: type.value,
    source: source(),
    revision: draft.value?.revision ?? 0,
  });
  if (disposed) return;
  if (!result.ok) {
    saveState.value = result.code === 'REVISION_CONFLICT' ? 'conflict' : 'failed';
    if (saveState.value === 'failed') {
      // 网络抖动：5 秒后重试一次；期间的新改动会让它重新变成「有改动」。
      saveTimer = window.setTimeout(() => {
        if (saveState.value !== 'failed') return;
        saveState.value = 'dirty';
        void saveDraft();
      }, 5000);
    }
    return;
  }
  draft.value = result.value;
  savedAt.value = new Date();
  if (saveState.value === 'saving') saveState.value = 'saved';
  if (routeType === undefined && !window.location.hash.includes(encodeURIComponent(type.value))) {
    // 新建的组件第一次落库：地址换成它自己的，刷新后仍能回到这里（不触发路由重挂）。
    history.replaceState(null, '', `#/components/atomic/${encodeURIComponent(type.value)}`);
  }
}

async function refresh(): Promise<void> {
  const token = ++refreshToken;
  const current = source();
  const [nextCompiled, nextFindings] = await Promise.all([
    compilePreview(current),
    auditAtomicComponent(current),
  ]);
  if (disposed || token !== refreshToken) return;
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
  findings.value = merged;
  if (nextCompiled.ok) {
    compiled.value = nextCompiled.value;
    compileError.value = undefined;
  } else {
    compileError.value = nextCompiled.message;
  }
}

function scheduleRefresh(delay = REFRESH_DELAY): void {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => void refresh(), delay);
}

function changed(): void {
  saveState.value = 'dirty';
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void saveDraft(), AUTOSAVE_DELAY);
  scheduleRefresh();
}

function setSpec(next: BaseScreenMaterialSpec): void {
  spec.value = next;
  changed();
}

function updateFields(fields: readonly Field[]): Field[] {
  const sorted = sortBySection(fields);
  setSpec({ ...spec.value, fields: sorted });
  return sorted;
}

function selectField(index: number | undefined): void {
  selected.value = index;
  if (index === undefined) return;
  void nextTick(() => {
    const key = spec.value.fields[index]?.key;
    if (key === undefined) return;
    leftColumn.value?.querySelector<HTMLElement>(`[data-component-field="${key}"]`)?.focus();
  });
}

function reorder(from: number, to: number): void {
  const fields = [...spec.value.fields];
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
  selected.value = next.findIndex((field) => field.key === moved.key);
}

function moveField(index: number, delta: number): void {
  const fields = spec.value.fields;
  const target = index + delta;
  const field = fields[index];
  const other = fields[target];
  if (field === undefined || other === undefined || other.section !== field.section) return;
  reorder(index, target);
}

function addField(kind: Field['kind']): void {
  const keys = new Set(spec.value.fields.map((field) => field.key));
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
  const fields = sortBySection([...spec.value.fields, field]);
  setSpec({ ...spec.value, fields });
  selected.value = fields.findIndex((item) => item.key === field.key);
}

function removeField(index: number): void {
  const field = spec.value.fields[index];
  if (field === undefined) return;
  selected.value = undefined;
  const fields = spec.value.fields
    .filter((_, at) => at !== index)
    .map((item) => (item.visibleWhen?.key === field.key ? withoutWhen(item) : item));
  const format = spec.value.numberFormat;
  if (format?.visibleWhen?.key === field.key) {
    const { visibleWhen: _drop, ...rest } = format;
    setSpec({ ...spec.value, numberFormat: rest, fields: sortBySection(fields) });
  } else {
    updateFields(fields);
  }
  showToast(`已删除「${field.label}」`, 'info');
}

function setDefaultSize(size: ScreenSize): void {
  const width = clamp(Math.round(size.width), 8, 4096);
  const height = clamp(Math.round(size.height), 8, 4096);
  previewSize.value = { width, height };
  setSpec({ ...spec.value, defaultSize: { width, height } });
}

function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => (dialog.value = { kind: 'confirm', options, resolve }));
}

function review(options: ReviewOptions): Promise<boolean> {
  return new Promise((resolve) => (dialog.value = { kind: 'review', options, resolve }));
}

async function withBusy(work: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  try {
    await work();
  } finally {
    busy.value = false;
  }
}

function leave(path: string): void {
  if (saveState.value === 'dirty') void saveDraft();
  void router.push(path);
}

async function confirmPublish(): Promise<void> {
  await withBusy(async () => {
    window.clearTimeout(refreshTimer);
    await refresh();
    const currentFindings = findings.value;
    const errors = currentFindings.filter((item) => item.severity === 'error');
    if (errors.length > 0) {
      problemsOpen.value = true;
      const first = errors[0];
      if (first !== undefined) locate(first);
      showToast(`体检有 ${errors.length} 个错误，修正后再发布。`, 'error');
      return;
    }
    const warnings = currentFindings.length - errors.length;
    let trial: IsolatedTrialResult | undefined;
    if (isolated.value) {
      // L3：先在沙箱里试运行（ADR-0117 D11 第 3 步），通过了再进审核视图（第 4 步）。
      trial = await trialRunIsolatedMaterial(spec.value, renderBody.value);
      if (disposed) return;
      const trialErrors = trial.findings.filter((item) => item.severity === 'error');
      if (trialErrors.length > 0) {
        findings.value = [...findings.value, ...trial.findings];
        problemsOpen.value = true;
        showToast(`沙箱试运行没有通过（${trialErrors.length} 个错误），修正后再发布。`, 'error');
        return;
      }
      const approved = await review({
        title:
          pkg.value === undefined
            ? `审核并发布「${spec.value.name}」`
            : `审核并发布「${spec.value.name}」的新版本`,
        lines: [
          pkg.value === undefined
            ? '发布后出现在所有大屏的物料库里。'
            : `正在被 ${references.value.length} 张大屏使用；打开这些大屏时会用新代码渲染，已有组件的配置保留。`,
          ...(warnings + trial.findings.length > 0
            ? [`体检与试运行共有 ${warnings + trial.findings.length} 条警告（不阻止发布）。`]
            : []),
        ],
        diff: diffSourceLines(
          published.value !== undefined && isIsolatedComponentSource(published.value)
            ? published.value.renderBody
            : '',
          renderBody.value,
        ),
        firstVersion: published.value === undefined,
        snapshots: trial.snapshots,
        libraries: spec.value.isolated?.libraries ?? [],
        events: (spec.value.events ?? []).map((event) => `${event.label}（${event.name}）`),
      });
      if (!approved) return;
    }
    const ok = isolated.value
      ? true
      : await confirm({
          title:
            pkg.value === undefined
              ? `发布「${spec.value.name}」`
              : `发布「${spec.value.name}」的新版本`,
          lines: [
            pkg.value === undefined
              ? '发布后出现在所有大屏的物料库里。'
              : `正在被 ${references.value.length} 张大屏使用；打开这些大屏时会用新代码渲染，已有组件的配置保留。`,
            ...(warnings > 0 ? [`体检有 ${warnings} 条警告（不阻止发布）。`] : []),
            '改动不会自动回滚；之后可以继续修改再发布。',
          ],
          confirm: '发布',
        });
    if (!ok) return;
    const result = await publishAtomicComponent({
      type: type.value,
      source: source(),
      pkg: pkg.value,
      ...(trial === undefined ? {} : { trial }),
    });
    if (!result.ok) {
      if (result.findings !== undefined) {
        findings.value = result.findings;
        problemsOpen.value = true;
      }
      showToast(`发布失败：${result.message}`, 'error');
      return;
    }
    pkg.value = result.value;
    draft.value = undefined;
    published.value = source();
    window.clearTimeout(saveTimer);
    saveState.value = 'clean';
    if (routeType === undefined) {
      history.replaceState(null, '', `#/components/atomic/${encodeURIComponent(type.value)}`);
    }
    showToast(`「${spec.value.name}」已发布，物料库已更新`, 'success');
  });
}

async function toggleVisibility(): Promise<void> {
  await withBusy(async () => {
    if (pkg.value === undefined) return;
    const visible = pkg.value.manifest.libraryVisible === false;
    const result = await setAtomicVisibility(pkg.value, visible);
    if (!result.ok) {
      showToast(`${visible ? '上架' : '下架'}失败：${result.message}`, 'error');
      return;
    }
    pkg.value = result.value;
    showToast(visible ? '已上架' : '已下架：物料库不再显示，已有大屏照常渲染', 'success');
  });
}

async function discard(): Promise<void> {
  await withBusy(async () => {
    if (published.value === undefined) return;
    const ok = await confirm({
      title: '放弃未发布的改动',
      lines: ['回到已发布版本，草稿会被删除。'],
      confirm: '放弃改动',
      danger: true,
    });
    if (!ok) return;
    const result = await discardAtomicDraft(type.value);
    if (!result.ok) {
      showToast(`操作失败：${result.message}`, 'error');
      return;
    }
    draft.value = undefined;
    window.clearTimeout(saveTimer);
    applySource(published.value);
    saveState.value = 'clean';
    scheduleRefresh(0);
  });
}

async function duplicate(): Promise<void> {
  await withBusy(async () => {
    const nextType = createAtomicComponentType(
      type.value.slice('host.online.'.length) || spec.value.name,
    );
    const result = await saveAtomicDraft({
      type: nextType,
      source: {
        ...source(),
        spec: { ...source().spec, type: nextType, name: `${spec.value.name} 副本` },
      },
      revision: 0,
    });
    if (!result.ok) {
      showToast(`复制失败：${result.message}`, 'error');
      return;
    }
    leave(`/components/atomic/${encodeURIComponent(nextType)}`);
  });
}

async function remove(): Promise<void> {
  await withBusy(async () => {
    const ok = await confirm({
      title: `删除「${spec.value.name}」`,
      lines: [
        pkg.value === undefined
          ? '组件还没有发布，删除后草稿不可恢复。'
          : references.value.length > 0
            ? `正在被 ${references.value.length} 张大屏使用，不能删除；可以改为下架。`
            : '删除后物料库不再提供它，不可恢复。',
      ],
      confirm: '删除',
      danger: true,
    });
    if (!ok) return;
    const result = await deleteAtomicComponent({
      kind: 'atomic',
      type: type.value,
      name: spec.value.name,
      category: spec.value.category,
      keywords: spec.value.keywords,
      status:
        pkg.value === undefined
          ? 'unpublished'
          : pkg.value.manifest.libraryVisible === false
            ? 'unlisted'
            : 'listed',
      hasDraft: draft.value !== undefined,
      pkg: pkg.value,
      draft: draft.value,
      references: references.value,
      updatedAt: '',
      working: source(),
      published: published.value,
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
          run: () => void router.push(`/screens/${encodeURIComponent(screen.id)}/edit`),
        })),
      });
      return;
    }
    window.clearTimeout(saveTimer);
    saveState.value = 'clean';
    showToast(`已删除「${spec.value.name}」`, 'success');
    void router.push('/components');
  });
}

function locate(finding: BaseScreenAuthoringFinding): void {
  const target = findingTarget(finding);
  switch (target.kind) {
    case 'field':
      if (target.index < spec.value.fields.length) selected.value = target.index;
      return;
    case 'code':
      code.value?.focus();
      codePanel.value?.scrollIntoView({ block: 'nearest' });
      return;
    case 'data':
      leftColumn.value?.querySelector('[data-component-data]')?.scrollIntoView({ block: 'start' });
      return;
    case 'format':
      leftColumn.value
        ?.querySelector('[data-component-format]')
        ?.scrollIntoView({ block: 'start' });
      return;
    default:
      selected.value = undefined;
  }
}

function replaceSelectedField(next: Field): void {
  if (selected.value === undefined) return;
  const index = selected.value;
  const previousKey = spec.value.fields[index]?.key ?? '';
  const fields = spec.value.fields.map((item, at) => {
    if (at === index) return next;
    // 改名：引用它的显示条件一起改，避免悬空。
    if (previousKey !== next.key && item.visibleWhen?.key === previousKey) {
      return { ...item, visibleWhen: { key: next.key, equals: item.visibleWhen.equals } };
    }
    return item;
  });
  const sorted = updateFields(fields);
  selected.value = sorted.findIndex((item) => item.key === next.key);
}

function retypeSelectedField(next: Field): void {
  if (selected.value === undefined) return;
  const index = selected.value;
  const previousKey = spec.value.fields[index]?.key ?? '';
  const fields = spec.value.fields.map((item, at) =>
    at === index ? next : item.visibleWhen?.key === previousKey ? withoutWhen(item) : item,
  );
  const sorted = updateFields(fields);
  selected.value = sorted.findIndex((item) => item.key === next.key);
}

function setFieldDefault(index: number, value: string | number | boolean): void {
  setSpec({
    ...spec.value,
    fields: spec.value.fields.map((item, at) =>
      at === index ? ({ ...item, default: value } as Field) : item,
    ),
  });
}

function setSelectedSection(value: string): void {
  const field = selectedField.value;
  if (field === undefined) return;
  const section = selectedSections.value.find((item) => item.id === value)?.id ?? field.section;
  replaceSelectedField({ ...field, section });
}

function reloadPage(): void {
  window.location.reload();
}

/** 检查器里由描述符驱动、但默认值写在 `numberFormat` 上的字段。 */
function descriptorKey(field: DescriptorFieldView): string {
  return String(field.path[0] ?? field.id);
}

function descriptorOwned(field: DescriptorFieldView): boolean {
  return spec.value.fields.some((item) => item.key === descriptorKey(field));
}

function descriptorDefaultIndex(field: DescriptorFieldView): number {
  return spec.value.fields.findIndex((item) => item.key === descriptorKey(field));
}

function descriptorField(field: DescriptorFieldView): Field {
  const index = descriptorDefaultIndex(field);
  return spec.value.fields[index] as Field;
}

function descriptorNumberFormat(field: DescriptorFieldView): BaseScreenMaterialSpecNumberFormat {
  const current = spec.value.numberFormat ?? {};
  const key = descriptorKey(field);
  if (key === 'decimals') return { ...current, decimals: current.decimals ?? 0 };
  return current;
}

function writeDescriptorFormat(field: DescriptorFieldView, value: string): void {
  const key = descriptorKey(field);
  const current = spec.value.numberFormat ?? {};
  if (key === 'decimals') {
    setSpec({
      ...spec.value,
      numberFormat: {
        ...current,
        decimals: Math.max(0, Math.min(6, Math.trunc(Number(value) || 0))),
      },
    });
    return;
  }
  if (key === 'prefix' || key === 'unit') {
    setSpec({
      ...spec.value,
      numberFormat: setAffix(current, key, value === '' ? true : value),
    });
    return;
  }
  if (key === 'thousandsSeparator') {
    setSpec({ ...spec.value, numberFormat: { ...current, thousandsSeparator: value === 'on' } });
  }
}

const codeMode = computed(() =>
  templateText.value !== undefined ? 'template' : isolated.value ? 'isolated' : 'render',
);

const selectedField = computed(() =>
  selected.value === undefined ? undefined : spec.value.fields[selected.value],
);

const fieldGroups = computed(() =>
  COMPONENT_SECTION_OPTIONS.map((section) => ({
    section,
    members: spec.value.fields
      .map((field, index) => ({ field, index }))
      .filter((item) => item.field.section === section.id),
  })).filter((group) => group.members.length > 0),
);

const selectedSections = computed(() =>
  COMPONENT_SECTION_OPTIONS.filter(
    (section) => selectedField.value?.kind !== 'color' || !PROPS_SECTIONS.has(section.id),
  ),
);
const earlierFields = computed(() =>
  selected.value === undefined
    ? []
    : spec.value.fields
        .slice(0, selected.value)
        .filter((item) => item.kind === 'boolean' || item.kind === 'choice'),
);
const selectedDependency = computed(() =>
  earlierFields.value.find((item) => item.key === selectedField.value?.visibleWhen?.key),
);

const followable = computed(() =>
  spec.value.fields.filter(
    (field) => field.section === 'format' && (field.kind === 'boolean' || field.kind === 'choice'),
  ),
);

const inspectorDefaults = computed(() => ({
  props: (compiled.value?.manifest.defaultProps ?? {}) as ScreenJsonObject,
  style: (compiled.value?.manifest.defaultStyle ?? {}) as ScreenJsonObject,
}));

const appearanceSections = computed(() => {
  const sections = compiled.value?.manifest.editorDescriptor?.appearance ?? [];
  return sections
    .map((section) => ({
      section,
      fields: section.fields.filter((field) => conditionHolds(field, inspectorDefaults.value)),
    }))
    .filter((entry) => entry.fields.length > 0);
});

const errorsCount = computed(
  () => findings.value.filter((item) => item.severity === 'error').length,
);
const warningsCount = computed(() => findings.value.length - errorsCount.value);

const saveText = computed(() => {
  const current = saveState.value;
  const map: Record<SaveState, string> = {
    clean:
      pkg.value === undefined ? '未发布' : draft.value === undefined ? '已发布' : '有未发布改动',
    dirty: '有改动…',
    saving: '保存中…',
    saved: `草稿已保存 ${savedAt.value?.toLocaleTimeString() ?? ''}`.trim(),
    failed: '草稿保存失败，稍后重试',
    conflict: '已被其他会话修改，请重新载入',
  };
  return map[current];
});

const scale = computed(() => {
  if (zoom.value === 'actual') return 1;
  const available = {
    width: Math.max(80, frameSize.value.width - 64),
    height: Math.max(80, frameSize.value.height - 64),
  };
  return Math.min(
    1,
    available.width / previewSize.value.width,
    available.height / previewSize.value.height,
  );
});

const previewCustom = computed(
  () =>
    previewSize.value.width !== spec.value.defaultSize.width ||
    previewSize.value.height !== spec.value.defaultSize.height,
);

function setDialogResult(value: boolean): void {
  const current = dialog.value;
  if (current === undefined) return;
  dialog.value = undefined;
  current.resolve(value);
}

// ———————— 载入 ————————

onMounted(() => {
  disposed = false;
  const abort = new AbortController();
  controller = abort;
  const start = async (): Promise<void> => {
    if (routeType === undefined) {
      // 中文名 slug 为空：用模板 id 作类型前缀，类型更可读（host.online.ring-xxxx）。
      const nextType = createAtomicComponentType(template.id);
      type.value = nextType;
      applySource(template.build(nextType));
      saveState.value = 'dirty';
      scheduleRefresh(0);
      // 新建即存一份草稿：组件库里马上能看到它，刷新也不丢。
      window.setTimeout(() => void saveDraft(), 0);
      return;
    }
    type.value = routeType;
    const library = await loadComponentLibrary(abort.signal);
    if (disposed) return;
    const item = library.ok
      ? library.value.atomic.find((candidate) => candidate.type === routeType)
      : undefined;
    if (item === undefined || item.working === undefined) {
      missing.value = library.ok
        ? '组件不存在、已被删除或源码无法读取。'
        : (library.diagnostics[0]?.message ?? '读取失败。');
      return;
    }
    pkg.value = item.pkg;
    draft.value = item.draft;
    published.value = item.published;
    references.value = item.references;
    applySource(item.working);
    scheduleRefresh(0);
  };
  void start();

  const frame = stageFrame.value;
  if (frame !== null) {
    observer = new ResizeObserver(() => {
      frameSize.value = { width: frame.clientWidth, height: frame.clientHeight };
    });
    observer.observe(frame);
    frameSize.value = { width: frame.clientWidth, height: frame.clientHeight };
  }
});

onUnmounted(() => {
  if (saveState.value === 'dirty') void saveDraft();
  disposed = true;
  controller?.abort();
  window.clearTimeout(refreshTimer);
  window.clearTimeout(saveTimer);
  observer?.disconnect();
  code.value?.destroy();
});

// 代码面板：换组件或换形态时重建（内容随后由 applySource 写入）。
watch(
  () => [codeMode.value, type.value] as const,
  () => {
    const host = codeHost.value;
    if (host === null || type.value === '') return;
    code.value?.destroy();
    const handle = createCodeEditor({
      value: templateText.value ?? renderBody.value,
      completions:
        codeMode.value === 'template'
          ? []
          : codeMode.value === 'isolated'
            ? ISOLATED_CONTEXT_COMPLETIONS
            : RENDER_CONTEXT_COMPLETIONS,
      language: codeMode.value === 'template' ? 'json' : 'javascript',
      onChange: (value) => {
        if (templateText.value !== undefined) templateText.value = value;
        else renderBody.value = value;
        changed();
      },
      onSave: () => void saveDraft(),
      onRun: () => scheduleRefresh(0),
    });
    code.value = handle;
    host.replaceChildren(handle.element);
  },
  { immediate: true },
);

// 预览：编译结果 / 尺寸 / 状态 / 缩放变化时重画。
watch(
  () => [compiled.value, compileError.value, previewSize.value, previewMode.value] as const,
  () => {
    const mount = stageMount.value;
    if (mount === null || compiled.value === undefined || compileError.value !== undefined) return;
    renderPreview(mount, {
      compiled: compiled.value,
      size: previewSize.value,
      mode: previewMode.value,
      animate: true,
    });
  },
  { flush: 'post' },
);

// 菜单：点页面其它位置收起。
watch(menuOpen, (open) => {
  if (!open) return;
  const onDocumentClick = (event: MouseEvent): void => {
    const target = event.target;
    if (target instanceof Element && target.closest('.component-editor__menu-anchor') !== null)
      return;
    menuOpen.value = false;
  };
  document.addEventListener('click', onDocumentClick, { once: true });
});

// 预览尺寸拖拽：右下角手柄，Shift 保持比例。
function startSizeDrag(event: PointerEvent): void {
  event.preventDefault();
  const handle = event.currentTarget as HTMLElement;
  handle.setPointerCapture(event.pointerId);
  const start = { x: event.clientX, y: event.clientY, ...previewSize.value };
  const ratio = start.width / start.height;
  const boxScale = scale.value || 1;
  const move = (next: PointerEvent): void => {
    const width = clamp(Math.round(start.width + (next.clientX - start.x) / boxScale), 8, 4096);
    const free = clamp(Math.round(start.height + (next.clientY - start.y) / boxScale), 8, 4096);
    const height = next.shiftKey ? clamp(Math.round(width / ratio), 8, 4096) : free;
    if (width === previewSize.value.width && height === previewSize.value.height) return;
    previewSize.value = { width, height };
  };
  const up = (): void => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', up);
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', up);
}

// 代码面板高度：拖动分隔条，记在本机。
function startCodeDrag(event: PointerEvent): void {
  event.preventDefault();
  const handle = event.currentTarget as HTMLElement;
  handle.setPointerCapture(event.pointerId);
  const startY = event.clientY;
  const startHeight = codePanel.value?.getBoundingClientRect().height ?? codeHeight.value;
  const move = (next: PointerEvent): void => {
    codeHeight.value = clamp(
      startHeight - (next.clientY - startY),
      160,
      Math.max(200, (center.value?.clientHeight ?? 600) - 160),
    );
  };
  const up = (): void => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', up);
    writeCodeHeight(codePanel.value?.getBoundingClientRect().height ?? 280);
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', up);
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
</script>

<template>
  <div v-if="missing !== undefined" class="page ds-page">
    <div class="error-banner" role="alert">
      <span class="error-banner__message">{{ missing }}</span>
      <button type="button" class="button" @click="router.push('/components')">
        返回组件库
      </button>
    </div>
  </div>
  <div v-else class="component-editor-host">
    <div class="component-editor">
      <header class="component-editor__topbar">
        <button
          type="button"
          class="button component-editor__back"
          @click="leave('/components')"
        >
          ← 组件库
        </button>
        <input
          class="component-editor__name"
          type="text"
          aria-label="组件名称"
          maxlength="64"
          data-component-name=""
          :value="spec.name"
          @input="setSpec({ ...spec, name: ($event.target as HTMLInputElement).value })"
        />
        <span class="ds-badge component-badge component-badge--atomic">
          {{ isolated ? '原子 · 隔离代码' : templateText !== undefined ? '原子 · 无代码' : '原子' }}
        </span>
        <span
          class="component-editor__save"
          aria-live="polite"
          data-component-save-state=""
          :data-state="saveState"
        >
          {{ saveText }}
        </span>
        <span class="component-library__spacer" />
        <button
          type="button"
          class="button component-editor__problems-toggle"
          :aria-expanded="problemsOpen"
          data-component-problems=""
          :data-tone="errorsCount > 0 ? 'error' : warningsCount > 0 ? 'warning' : 'ok'"
          @click="problemsOpen = !problemsOpen"
        >
          {{ findings.length === 0 ? '体检通过' : `体检 ${errorsCount} 错误 · ${warningsCount} 警告` }}
        </button>
        <div class="component-editor__menu-anchor">
          <button
            type="button"
            class="button"
            aria-haspopup="menu"
            :aria-expanded="menuOpen"
            @click="menuOpen = !menuOpen"
          >
            更多
          </button>
          <div class="component-editor__menu" role="menu" :hidden="!menuOpen">
            <button
              type="button"
              role="menuitem"
              class="component-editor__menu-item"
              @click="
                menuOpen = false;
                duplicate();
              "
            >
              复制为新组件
            </button>
            <button
              v-if="pkg !== undefined"
              type="button"
              role="menuitem"
              class="component-editor__menu-item"
              @click="
                menuOpen = false;
                toggleVisibility();
              "
            >
              {{ pkg.manifest.libraryVisible === false ? '上架' : '下架' }}
            </button>
            <button
              v-if="pkg !== undefined && draft !== undefined"
              type="button"
              role="menuitem"
              class="component-editor__menu-item"
              @click="
                menuOpen = false;
                discard();
              "
            >
              放弃改动，回到已发布版本
            </button>
            <button
              v-if="saveState === 'conflict'"
              type="button"
              role="menuitem"
              class="component-editor__menu-item"
              @click="
                menuOpen = false;
                reloadPage();
              "
            >
              重新载入
            </button>
            <button
              type="button"
              role="menuitem"
              class="component-editor__menu-item component-editor__menu-item--danger"
              @click="
                menuOpen = false;
                remove();
              "
            >
              删除组件
            </button>
          </div>
        </div>
        <button
          type="button"
          class="button button--primary"
          data-component-publish=""
          :disabled="busy || saveState === 'conflict'"
          @click="confirmPublish()"
        >
          {{ pkg === undefined ? '发布' : '发布新版本' }}
        </button>
      </header>

      <div class="component-editor__workspace">
        <aside ref="leftColumn" class="component-editor__left" aria-label="结构">
          <section v-if="isolated" class="component-block" data-block="isolated" data-component-isolated="">
            <h3 class="component-block__title">运行环境</h3>
            <p class="component-hint">
              代码只在沙箱 iframe 里运行：不能联网、不能读写页面和浏览器存储；数据和可调项由页面注入，事件用
              env.emit 派发。
            </p>
            <label class="component-row">
              <span class="component-row__label">预置库</span>
              <div class="component-check-list">
                <span v-if="listIsolatedLibraryNames().length === 0" class="component-hint">
                  宿主没有提供预置库
                </span>
                <label
                  v-for="name in listIsolatedLibraryNames()"
                  :key="name"
                  class="component-check"
                >
                  <input
                    type="checkbox"
                    :checked="(spec.isolated?.libraries ?? []).includes(name)"
                    @change="
                      setSpec({
                        ...spec,
                        isolated: {
                          libraries: (spec.isolated?.libraries ?? []).includes(name)
                            ? (spec.isolated?.libraries ?? []).filter((item) => item !== name)
                            : [...(spec.isolated?.libraries ?? []), name],
                        },
                      })
                    "
                  />
                  <span>{{ name }}</span>
                </label>
              </div>
            </label>
          </section>

          <section class="component-block" data-block="data" data-component-data="">
            <h3 class="component-block__title">数据</h3>
            <div class="component-choice-list" role="group" aria-label="数据形状">
              <button
                v-for="option in COMPONENT_DATA_OPTIONS"
                :key="option.id"
                type="button"
                class="component-choice"
                :class="{ 'component-choice--active': spec.data.kind === option.id }"
                :aria-pressed="spec.data.kind === option.id"
                :title="option.hint"
                @click="spec.data.kind !== option.id && setSpec({ ...spec, data: defaultData(option.id) })"
              >
                {{ option.label }}
              </button>
            </div>
            <template v-if="spec.data.kind === 'scalar'">
              <label class="component-row">
                <span class="component-row__label">值的类型</span>
                <select
                  class="field component-input"
                  :value="spec.data.valueType"
                  @change="
                    setSpec({
                      ...spec,
                      data: {
                        kind: 'scalar',
                        valueType: ($event.target as HTMLSelectElement).value === 'string' ? 'string' : 'number',
                        sample: ($event.target as HTMLSelectElement).value === 'string' ? '示例' : 0,
                      },
                    })
                  "
                >
                  <option value="number">数字</option>
                  <option value="string">文字</option>
                </select>
              </label>
              <label class="component-row">
                <span class="component-row__label">示例值</span>
                <input
                  class="field component-input"
                  type="text"
                  :value="String(spec.data.sample)"
                  @input="
                    setSpec({
                      ...spec,
                      data: {
                        kind: 'scalar',
                        valueType: spec.data.valueType,
                        sample:
                          spec.data.valueType === 'number'
                            ? Number(($event.target as HTMLInputElement).value)
                            : ($event.target as HTMLInputElement).value,
                      },
                    })
                  "
                />
              </label>
            </template>
            <template v-if="spec.data.kind === 'rows'">
              <div class="component-roles">
                <div class="component-roles__head">
                  <span>表格的列</span>
                  <span>代码里的名字</span>
                  <span>类型</span>
                  <span />
                </div>
                <div
                  v-for="(role, index) in spec.data.roles"
                  :key="`${role.id}:${index}`"
                  class="component-roles__row"
                >
                  <input
                    class="field component-input"
                    type="text"
                    :value="role.label"
                    @input="
                      setSpec({
                        ...spec,
                        data: {
                          ...spec.data,
                          roles: spec.data.roles.map((item, at) =>
                            at === index
                              ? { ...item, label: ($event.target as HTMLInputElement).value }
                              : item,
                          ),
                        },
                      })
                    "
                  />
                  <input
                    class="field component-input"
                    type="text"
                    :value="role.id"
                    @input="
                      setSpec({
                        ...spec,
                        data: {
                          ...spec.data,
                          roles: spec.data.roles.map((item, at) =>
                            at === index
                              ? { ...item, id: ($event.target as HTMLInputElement).value }
                              : item,
                          ),
                        },
                      })
                    "
                  />
                  <select
                    class="field component-input"
                    :value="role.valueType"
                    @change="
                      setSpec({
                        ...spec,
                        data: {
                          ...spec.data,
                          roles: spec.data.roles.map((item, at) =>
                            at === index
                              ? {
                                  ...item,
                                  valueType:
                                    ($event.target as HTMLSelectElement).value === 'string'
                                      ? 'string'
                                      : 'number',
                                }
                              : item,
                          ),
                        },
                      })
                    "
                  >
                    <option value="number">数字</option>
                    <option value="string">文字</option>
                  </select>
                  <button
                    type="button"
                    class="button component-icon-button"
                    :aria-label="`删除列「${role.label}」`"
                    :title="`删除列「${role.label}」`"
                    @click="
                      setSpec({
                        ...spec,
                        data: { ...spec.data, roles: spec.data.roles.filter((_, at) => at !== index) },
                      })
                    "
                  >
                    ×
                  </button>
                </div>
                <button
                  type="button"
                  class="button component-add"
                  @click="
                    setSpec({
                      ...spec,
                      data: {
                        ...spec.data,
                        roles: [
                          ...spec.data.roles,
                          {
                            id: uniqueKey('column', new Set(spec.data.roles.map((role) => role.id))),
                            label: '新列',
                            valueType: 'string',
                          },
                        ],
                      },
                    })
                  "
                >
                  + 添加一列
                </button>
              </div>
              <div class="component-row component-row--stack">
                <span class="component-row__label">示例行（预览与新插入组件用）</span>
                <textarea
                  class="field component-sample"
                  rows="6"
                  spellcheck="false"
                  aria-label="示例行"
                  :value="JSON.stringify(spec.data.sample, null, 2)"
                  @input="
                    (() => {
                      const text = ($event.target as HTMLTextAreaElement).value;
                      try {
                        const sample: unknown = JSON.parse(text);
                        if (!Array.isArray(sample)) throw new Error('not array');
                        setSpec({
                          ...spec,
                          data: { ...spec.data, sample: sample as ScreenJsonObject[] },
                        });
                      } catch {
                        // 不合法时保留上一份示例，规格解析会继续用旧值。
                      }
                    })()
                  "
                />
              </div>
            </template>
          </section>

          <section class="component-block" data-block="format" data-component-format="">
            <h3 class="component-block__title">读数格式</h3>
            <label class="component-check">
              <input
                type="checkbox"
                :checked="spec.numberFormat !== undefined"
                @change="
                  (() => {
                    const { numberFormat: _drop, ...rest } = spec;
                    setSpec(
                      ($event.target as HTMLInputElement).checked
                        ? { ...rest, numberFormat: { decimals: 0 } }
                        : rest,
                    );
                  })()
                "
              />
              <span>提供读数格式（小数位、单位、千分位）</span>
            </label>
            <template v-if="spec.numberFormat !== undefined">
              <label class="component-row">
                <span class="component-row__label">默认小数位</span>
                <input
                  class="field component-input component-input--number"
                  type="number"
                  min="0"
                  max="6"
                  step="1"
                  :value="spec.numberFormat.decimals ?? 0"
                  @input="
                    setSpec({
                      ...spec,
                      numberFormat: {
                        ...spec.numberFormat,
                        decimals: Math.max(
                          0,
                          Math.min(6, Math.trunc(Number(($event.target as HTMLInputElement).value))),
                        ),
                      },
                    })
                  "
                />
              </label>
              <div class="component-row">
                <label class="component-check">
                  <input
                    type="checkbox"
                    :checked="spec.numberFormat.prefix !== undefined"
                    @change="
                      setSpec({
                        ...spec,
                        numberFormat: setAffix(
                          spec.numberFormat,
                          'prefix',
                          ($event.target as HTMLInputElement).checked ? true : undefined,
                        ),
                      })
                    "
                  />
                  <span>前缀</span>
                </label>
                <input
                  class="field component-input"
                  type="text"
                  :disabled="spec.numberFormat.prefix === undefined"
                  :value="typeof spec.numberFormat.prefix === 'string' ? spec.numberFormat.prefix : ''"
                  @input="
                    setSpec({
                      ...spec,
                      numberFormat: setAffix(
                        spec.numberFormat,
                        'prefix',
                        ($event.target as HTMLInputElement).value === ''
                          ? true
                          : ($event.target as HTMLInputElement).value,
                      ),
                    })
                  "
                />
              </div>
              <div class="component-row">
                <label class="component-check">
                  <input
                    type="checkbox"
                    :checked="spec.numberFormat.unit !== undefined"
                    @change="
                      setSpec({
                        ...spec,
                        numberFormat: setAffix(
                          spec.numberFormat,
                          'unit',
                          ($event.target as HTMLInputElement).checked ? true : undefined,
                        ),
                      })
                    "
                  />
                  <span>单位</span>
                </label>
                <input
                  class="field component-input"
                  type="text"
                  :disabled="spec.numberFormat.unit === undefined"
                  :value="typeof spec.numberFormat.unit === 'string' ? spec.numberFormat.unit : ''"
                  @input="
                    setSpec({
                      ...spec,
                      numberFormat: setAffix(
                        spec.numberFormat,
                        'unit',
                        ($event.target as HTMLInputElement).value === ''
                          ? true
                          : ($event.target as HTMLInputElement).value,
                      ),
                    })
                  "
                />
              </div>
              <label class="component-check">
                <input
                  type="checkbox"
                  :checked="spec.numberFormat.thousandsSeparator !== undefined"
                  @change="
                    (() => {
                      const { thousandsSeparator: _drop, ...rest } = spec.numberFormat ?? {};
                      setSpec({
                        ...spec,
                        numberFormat: ($event.target as HTMLInputElement).checked
                          ? { ...rest, thousandsSeparator: true }
                          : rest,
                      });
                    })()
                  "
                />
                <span>千分位</span>
              </label>
              <label class="component-row">
                <span class="component-row__label">仅当……时显示</span>
                <select
                  class="field component-input"
                  :value="spec.numberFormat.visibleWhen?.key ?? ''"
                  @change="
                    (() => {
                      const value = ($event.target as HTMLSelectElement).value;
                      const { visibleWhen: _drop, ...rest } = spec.numberFormat ?? {};
                      const dependency = followable.find((field) => field.key === value);
                      setSpec({
                        ...spec,
                        numberFormat:
                          dependency === undefined
                            ? rest
                            : {
                                ...rest,
                                visibleWhen: {
                                  key: dependency.key,
                                  equals:
                                    dependency.kind === 'boolean'
                                      ? true
                                      : (dependency.options?.[0] ?? ''),
                                },
                              },
                      });
                    })()
                  "
                >
                  <option value="">始终显示</option>
                  <option v-for="field in followable" :key="field.key" :value="field.key">
                    {{ `「${field.label}」打开时` }}
                  </option>
                </select>
              </label>
            </template>
          </section>

          <section class="component-block" data-block="fields">
            <h3 class="component-block__title">可调项</h3>
            <p class="component-hint">
              每一项都会出现在检查器里；代码里用 props.名字（结构 / 读数格式 / 动效）或
              style.名字（其余）读取。
            </p>
            <div
              v-for="group in fieldGroups"
              :key="group.section.id"
              class="component-field-group"
              :data-section="group.section.id"
            >
              <div class="component-field-group__title">{{ group.section.label }}</div>
              <button
                v-for="{ field, index } in group.members"
                :key="`${field.key}:${index}`"
                type="button"
                class="component-field"
                draggable="true"
                title="Alt + ↑ / ↓ 在组内移动"
                :data-selected="String(selected === index)"
                :aria-pressed="selected === index"
                :data-component-field="field.key"
                @click="selectField(index)"
                @keydown.alt.up.prevent="moveField(index, -1)"
                @keydown.alt.down.prevent="moveField(index, 1)"
                @dragstart="
                  ($event.dataTransfer as DataTransfer | null)?.setData(
                    'text/x-component-field',
                    String(index),
                  )
                "
                @dragover.prevent
                @drop.prevent="
                  (() => {
                    const from = Number(
                      ($event.dataTransfer as DataTransfer | null)?.getData('text/x-component-field'),
                    );
                    if (Number.isInteger(from) && from !== index) reorder(from, index);
                  })()
                "
              >
                <span class="component-field__glyph" aria-hidden="true">
                  {{ COMPONENT_FIELD_KIND_OPTIONS.find((item) => item.id === field.kind)?.glyph ?? '?' }}
                </span>
                <span class="component-field__label">{{ field.label }}</span>
                <span class="component-field__default">{{ defaultSummary(field) }}</span>
                <span
                  v-if="field.visibleWhen !== undefined"
                  class="component-field__when"
                  title="仅在条件满足时显示"
                >
                  条件
                </span>
              </button>
            </div>
            <div class="component-add-row">
              <span class="component-row__label">添加</span>
              <button
                v-for="kind in COMPONENT_FIELD_KIND_OPTIONS"
                :key="kind.id"
                type="button"
                class="button component-add-kind"
                :title="`添加${kind.label}`"
                :data-component-add-field="kind.id"
                @click="addField(kind.id)"
              >
                {{ `${kind.glyph} ${kind.label}` }}
              </button>
            </div>
          </section>
        </aside>

        <div ref="center" class="component-editor__center">
          <section class="component-stage">
            <div class="component-stage__toolbar">
              <div class="component-segmented" role="group" aria-label="数据状态">
                <button
                  v-for="option in [
                    { value: 'ready', label: '就绪' },
                    { value: 'loading', label: '加载中' },
                    { value: 'empty', label: '空数据' },
                    { value: 'error', label: '出错' },
                  ]"
                  :key="option.value"
                  type="button"
                  class="component-segmented__item"
                  :aria-pressed="previewMode === option.value"
                  @click="previewMode = option.value as PreviewDataMode"
                >
                  {{ option.label }}
                </button>
              </div>
              <div class="component-segmented" role="group" aria-label="背景">
                <button
                  v-for="option in [
                    { value: 'screen', label: '大屏' },
                    { value: 'dark', label: '深色' },
                    { value: 'light', label: '浅色' },
                  ]"
                  :key="option.value"
                  type="button"
                  class="component-segmented__item"
                  :aria-pressed="backdrop === option.value"
                  @click="backdrop = option.value as Backdrop"
                >
                  {{ option.label }}
                </button>
              </div>
              <div class="component-segmented" role="group" aria-label="缩放">
                <button
                  v-for="option in [
                    { value: 'fit', label: '适应' },
                    { value: 'actual', label: '100%' },
                  ]"
                  :key="option.value"
                  type="button"
                  class="component-segmented__item"
                  :aria-pressed="zoom === option.value"
                  @click="zoom = option.value as 'fit' | 'actual'"
                >
                  {{ option.label }}
                </button>
              </div>
              <span class="component-library__spacer" />
              <span class="component-stage__size" :data-custom="String(previewCustom)">
                {{ `${previewSize.width} × ${previewSize.height}` }}
              </span>
              <button
                type="button"
                class="button"
                data-component-size-default=""
                @click="setDefaultSize(previewSize)"
              >
                设为默认尺寸
              </button>
            </div>
            <div ref="stageFrame" class="component-stage__frame" :data-backdrop="backdrop">
              <div
                class="component-stage__box"
                data-component-preview=""
                :data-broken="compileError !== undefined ? 'true' : 'false'"
                :style="{
                  width: `${previewSize.width}px`,
                  height: `${previewSize.height}px`,
                  transform: `scale(${scale})`,
                }"
              >
                <div ref="stageMount" class="component-stage__mount" />
                <span
                  class="component-stage__handle"
                  aria-hidden="true"
                  title="拖动改变预览尺寸（Shift 保持比例）"
                  @pointerdown="startSizeDrag"
                />
              </div>
              <p class="component-stage__note" role="status">
                {{ compileError ?? (scale < 1 ? `已缩放到 ${Math.round(scale * 100)}%` : '') }}
              </p>
            </div>
          </section>

          <section
            v-show="problemsOpen"
            class="component-problems"
            aria-label="体检结论"
            data-component-problem-list=""
          >
            <div class="component-problems__head">
              <strong>体检</strong>
              <span>
                {{ findings.length === 0 ? '符合组件范式，可以发布。' : '错误会阻止发布，警告只提示。' }}
              </span>
              <button type="button" class="button" @click="problemsOpen = false">收起</button>
            </div>
            <ul class="component-problems__list">
              <li
                v-for="(finding, index) in findings"
                :key="`${finding.rule}:${index}`"
                class="component-problems__item"
                :data-severity="finding.severity"
              >
                <span class="component-problems__severity">
                  {{ finding.severity === 'error' ? '错误' : '警告' }}
                </span>
                <span class="component-problems__message">{{ finding.message }}</span>
                <button type="button" class="button component-problems__locate" @click="locate(finding)">
                  定位
                </button>
              </li>
            </ul>
          </section>

          <section
            ref="codePanel"
            class="component-code"
            :data-component-code-mode="codeMode"
            :style="{ height: `${codeHeight}px` }"
          >
            <div
              class="component-code__split"
              role="separator"
              aria-orientation="horizontal"
              aria-label="拖动调整代码面板高度"
              @pointerdown="startCodeDrag"
            />
            <div class="component-code__head">
              <strong>
                {{
                  codeMode === 'template'
                    ? '模板（JSON）'
                    : codeMode === 'isolated'
                      ? '组件代码（沙箱运行）'
                      : '渲染代码'
                }}
              </strong>
              <span class="component-code__hint">
                {{
                  codeMode === 'template'
                    ? '受限 SVG 图元 + 绑定表达式，不含代码 · Ctrl/⌘+S 保存草稿 · Ctrl/⌘+Enter 刷新预览'
                    : codeMode === 'isolated'
                      ? '导出 create(env)，只在沙箱里运行，不能联网 · Ctrl/⌘+S 保存草稿 · Ctrl/⌘+Enter 刷新预览'
                      : '只在 root 里绘制 · Ctrl/⌘+S 保存草稿 · Ctrl/⌘+Enter 刷新预览'
                }}
              </span>
            </div>
            <div ref="codeHost" class="component-code__host" />
          </section>
        </div>

        <aside class="component-editor__right" aria-label="检查器">
          <div v-if="selectedField !== undefined" class="component-inspector" :data-component-field-form="selectedField.key">
            <div class="component-inspector__head">
              <button type="button" class="button" @click="selectField(undefined)">← 检查器</button>
              <strong>可调项</strong>
              <span class="component-library__spacer" />
              <button
                type="button"
                class="button button--danger"
                @click="selected !== undefined && removeField(selected)"
              >
                删除
              </button>
            </div>
            <label class="component-row">
              <span class="component-row__label">名称</span>
              <input
                class="field component-input"
                type="text"
                :value="selectedField.label"
                @input="replaceSelectedField({ ...selectedField, label: ($event.target as HTMLInputElement).value })"
              />
            </label>
            <label class="component-row">
              <span class="component-row__label">代码里的名字</span>
              <input
                class="field component-input"
                type="text"
                :value="selectedField.key"
                @input="
                  (() => {
                    const value = ($event.target as HTMLInputElement).value;
                    keyNote = KEY_PATTERN.test(value)
                      ? ''
                      : '小写字母开头，只用字母和数字（如 fillColor）。';
                    replaceSelectedField({ ...selectedField, key: value });
                  })()
                "
              />
            </label>
            <p class="component-hint component-hint--warn">{{ keyNote }}</p>
            <label class="component-row">
              <span class="component-row__label">控件类型</span>
              <select
                class="field component-input"
                :value="selectedField.kind"
                @change="
                  (() => {
                    const value = ($event.target as HTMLSelectElement).value;
                    const kind =
                      COMPONENT_FIELD_KIND_OPTIONS.find((item) => item.id === value)?.id ??
                      selectedField.kind;
                    retypeSelectedField(retype(selectedField, kind));
                  })()
                "
              >
                <option
                  v-for="kind in COMPONENT_FIELD_KIND_OPTIONS"
                  :key="kind.id"
                  :value="kind.id"
                >
                  {{ `${kind.glyph} ${kind.label}` }}
                </option>
              </select>
            </label>
            <label class="component-row">
              <span class="component-row__label">放在检查器的哪一组</span>
              <select
                class="field component-input"
                :value="selectedField.section"
                @change="setSelectedSection(($event.target as HTMLSelectElement).value)"
              >
                <option v-for="section in selectedSections" :key="section.id" :value="section.id">
                  {{ section.label }}
                </option>
              </select>
            </label>
            <label class="component-row">
              <span class="component-row__label">默认值</span>
              <ComponentDefaultEditor
                :field="selectedField"
                @change="replaceSelectedField({ ...selectedField, default: $event } as Field)"
              />
            </label>
            <template v-if="selectedField.kind === 'number'">
              <label class="component-row">
                <span class="component-row__label">最小值</span>
                <input
                  class="field component-input"
                  type="text"
                  :value="selectedField.min === undefined ? '' : String(selectedField.min)"
                  @input="
                    replaceSelectedField(
                      setBound(
                        selectedField,
                        'min',
                        ($event.target as HTMLInputElement).value.trim() === '' ||
                          !Number.isFinite(Number(($event.target as HTMLInputElement).value))
                          ? undefined
                          : Number(($event.target as HTMLInputElement).value),
                      ),
                    )
                  "
                />
              </label>
              <label class="component-row">
                <span class="component-row__label">最大值</span>
                <input
                  class="field component-input"
                  type="text"
                  :value="selectedField.max === undefined ? '' : String(selectedField.max)"
                  @input="
                    replaceSelectedField(
                      setBound(
                        selectedField,
                        'max',
                        ($event.target as HTMLInputElement).value.trim() === '' ||
                          !Number.isFinite(Number(($event.target as HTMLInputElement).value))
                          ? undefined
                          : Number(($event.target as HTMLInputElement).value),
                      ),
                    )
                  "
                />
              </label>
              <label class="component-row">
                <span class="component-row__label">步长</span>
                <input
                  class="field component-input"
                  type="text"
                  :value="selectedField.step === undefined ? '' : String(selectedField.step)"
                  @input="
                    replaceSelectedField(
                      setBound(
                        selectedField,
                        'step',
                        ($event.target as HTMLInputElement).value.trim() === '' ||
                          !Number.isFinite(Number(($event.target as HTMLInputElement).value))
                          ? undefined
                          : Number(($event.target as HTMLInputElement).value),
                      ),
                    )
                  "
                />
              </label>
              <label class="component-row">
                <span class="component-row__label">单位</span>
                <input
                  class="field component-input"
                  type="text"
                  :value="selectedField.unit ?? ''"
                  @input="
                    (() => {
                      const value = ($event.target as HTMLInputElement).value;
                      const { unit: _drop, ...rest } = selectedField;
                      replaceSelectedField(value === '' ? (rest as Field) : { ...selectedField, unit: value });
                    })()
                  "
                />
              </label>
            </template>
            <label v-if="selectedField.kind === 'choice'" class="component-row">
              <span class="component-row__label">选项（每行一个）</span>
              <textarea
                class="field component-options"
                rows="4"
                aria-label="选项，每行一个"
                :value="(selectedField.options ?? []).join('\n')"
                @change="
                  (() => {
                    const options = [
                      ...new Set(
                        ($event.target as HTMLTextAreaElement).value
                          .split('\n')
                          .map((line) => line.trim())
                          .filter(Boolean),
                      ),
                    ];
                    const fallback = options[0] ?? '';
                    replaceSelectedField({
                      ...selectedField,
                      options,
                      default: options.includes(String(selectedField.default))
                        ? selectedField.default
                        : fallback,
                    });
                  })()
                "
              />
            </label>
            <label v-if="selectedField.kind === 'color'" class="component-check">
              <input
                type="checkbox"
                :checked="selectedField.allowGradient === true"
                @change="
                  (() => {
                    const { allowGradient: _drop, ...rest } = selectedField;
                    replaceSelectedField(
                      ($event.target as HTMLInputElement).checked
                        ? { ...selectedField, allowGradient: true }
                        : (rest as Field),
                    );
                  })()
                "
              />
              <span>允许渐变</span>
            </label>
            <label class="component-row">
              <span class="component-row__label">仅当……时显示</span>
              <select
                class="field component-input"
                :value="selectedDependency?.key ?? ''"
                @change="
                  (() => {
                    const value = ($event.target as HTMLSelectElement).value;
                    const target = earlierFields.find((item) => item.key === value);
                    replaceSelectedField(
                      target === undefined
                        ? withoutWhen(selectedField)
                        : {
                            ...selectedField,
                            visibleWhen: {
                              key: target.key,
                              equals:
                                target.kind === 'boolean' ? true : (target.options?.[0] ?? ''),
                            },
                          },
                    );
                  })()
                "
              >
                <option value="">始终显示</option>
                <option v-for="field in earlierFields" :key="field.key" :value="field.key">
                  {{ `「${field.label}」` }}
                </option>
              </select>
            </label>
            <label
              v-if="selectedDependency !== undefined && selectedField.visibleWhen !== undefined"
              class="component-row"
            >
              <span class="component-row__label">等于</span>
              <select
                v-if="selectedDependency.kind === 'boolean'"
                class="field component-input"
                :value="String(selectedField.visibleWhen.equals)"
                @change="
                  replaceSelectedField({
                    ...selectedField,
                    visibleWhen: {
                      key: selectedDependency.key,
                      equals: ($event.target as HTMLSelectElement).value === 'true',
                    },
                  })
                "
              >
                <option value="true">打开</option>
                <option value="false">关闭</option>
              </select>
              <select
                v-else
                class="field component-input"
                :value="String(selectedField.visibleWhen.equals)"
                @change="
                  replaceSelectedField({
                    ...selectedField,
                    visibleWhen: {
                      key: selectedDependency.key,
                      equals: ($event.target as HTMLSelectElement).value,
                    },
                  })
                "
              >
                <option v-for="option in selectedDependency.options ?? []" :key="option" :value="option">
                  {{ option }}
                </option>
              </select>
            </label>
            <label class="component-row">
              <span class="component-row__label">说明（悬停显示）</span>
              <input
                class="field component-input"
                type="text"
                :value="selectedField.help ?? ''"
                @input="
                  (() => {
                    const value = ($event.target as HTMLInputElement).value;
                    const { help: _drop, ...rest } = selectedField;
                    replaceSelectedField(value === '' ? (rest as Field) : { ...selectedField, help: value });
                  })()
                "
              />
            </label>
          </div>

          <div v-else class="component-inspector" data-component-inspector="">
            <div class="component-inspector__head">
              <strong>检查器</strong>
              <span class="component-hint">使用者看到的就是这里；改动即默认值</span>
            </div>
            <details class="component-inspector__section" open>
              <summary>组件信息</summary>
              <label class="component-row">
                <span class="component-row__label">分类</span>
                <input
                  class="field component-input"
                  type="text"
                  :value="spec.category"
                  @input="setSpec({ ...spec, category: ($event.target as HTMLInputElement).value })"
                />
              </label>
              <label class="component-row">
                <span class="component-row__label">关键词</span>
                <input
                  class="field component-input"
                  type="text"
                  :value="spec.keywords.join('，')"
                  @input="
                    setSpec({
                      ...spec,
                      keywords: ($event.target as HTMLInputElement).value
                        .split(/[,，、\s]+/)
                        .map((item) => item.trim())
                        .filter(Boolean)
                        .slice(0, 16),
                    })
                  "
                />
              </label>
              <label class="component-row">
                <span class="component-row__label">默认尺寸</span>
                <span class="component-inspector__size">
                  <input
                    class="field component-input component-input--number"
                    type="number"
                    min="8"
                    max="4096"
                    :value="spec.defaultSize.width"
                    @input="
                      setSpec({
                        ...spec,
                        defaultSize: {
                          ...spec.defaultSize,
                          width: Number(($event.target as HTMLInputElement).value),
                        },
                      })
                    "
                  />
                  <span>×</span>
                  <input
                    class="field component-input component-input--number"
                    type="number"
                    min="8"
                    max="4096"
                    :value="spec.defaultSize.height"
                    @input="
                      setSpec({
                        ...spec,
                        defaultSize: {
                          ...spec.defaultSize,
                          height: Number(($event.target as HTMLInputElement).value),
                        },
                      })
                    "
                  />
                </span>
              </label>
              <label class="component-check">
                <input
                  type="checkbox"
                  :checked="spec.rotate !== false"
                  @change="
                    (() => {
                      const { rotate: _drop, ...rest } = spec;
                      setSpec(($event.target as HTMLInputElement).checked ? rest : { ...rest, rotate: false });
                    })()
                  "
                />
                <span>允许旋转</span>
              </label>
            </details>
            <p v-if="compiled === undefined" class="component-hint">
              {{ compileError ?? '正在生成…' }}
            </p>
            <template v-else>
              <div class="component-inspector__common">
                公共区：位置、尺寸、旋转、不透明度、翻转（设计器统一提供）
              </div>
              <details
                v-for="entry in appearanceSections"
                :key="entry.section.id"
                class="component-inspector__section"
                :open="entry.section.collapsed !== true && entry.section.advanced !== true"
              >
                <summary>
                  {{
                    `${entry.section.label}${entry.section.advanced === true ? ' · 高级' : entry.section.collapsed === true ? ' · 默认收起' : ''}`
                  }}
                </summary>
                <label
                  v-for="field in entry.fields"
                  :key="field.id"
                  class="component-row"
                >
                  <span class="component-row__label">{{ field.label }}</span>
                  <ComponentDefaultEditor
                    v-if="descriptorOwned(field)"
                    :field="descriptorField(field)"
                    @change="setFieldDefault(descriptorDefaultIndex(field), $event)"
                  />
                  <input
                    v-else-if="descriptorKey(field) === 'thousandsSeparator'"
                    type="checkbox"
                    :checked="spec.numberFormat?.thousandsSeparator === true"
                    @change="
                      writeDescriptorFormat(
                        field,
                        ($event.target as HTMLInputElement).checked ? 'on' : '',
                      )
                    "
                  />
                  <input
                    v-else-if="
                      descriptorKey(field) === 'decimals' ||
                      descriptorKey(field) === 'prefix' ||
                      descriptorKey(field) === 'unit'
                    "
                    class="field component-input"
                    :type="descriptorKey(field) === 'decimals' ? 'number' : 'text'"
                    :value="
                      descriptorKey(field) === 'decimals'
                        ? String(descriptorNumberFormat(field).decimals ?? 0)
                        : String(
                            typeof descriptorNumberFormat(field)[
                              descriptorKey(field) as 'prefix' | 'unit'
                            ] === 'string'
                              ? descriptorNumberFormat(field)[
                                  descriptorKey(field) as 'prefix' | 'unit'
                                ]
                              : '',
                          )
                    "
                    @input="writeDescriptorFormat(field, ($event.target as HTMLInputElement).value)"
                  />
                  <span v-else class="component-hint">{{ field.label }}</span>
                </label>
              </details>
              <div v-if="spec.data.kind !== 'none'" class="component-inspector__common">
                {{
                  spec.data.kind === 'scalar'
                    ? '数据页：静态值 / 变量 / 数据集（绑定一列）'
                    : `数据页：静态表 / 数据集；按列绑定：${spec.data.roles.map((role) => role.label).join('、')}`
                }}
              </div>
            </template>
          </div>
        </aside>
      </div>
    </div>
    <ComponentDialog
      v-if="dialog !== undefined"
      :kind="dialog.kind"
      :options="dialog.options"
      @resolve="setDialogResult"
    />
  </div>
</template>
