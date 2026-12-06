<script setup lang="ts">
import type { ScreenJsonObject, ScreenLevelTone, ScreenSize } from 'base-screen/contracts';
import type {
  BaseScreenAuthoringFinding,
  BaseScreenMaterialSpec,
  BaseScreenMaterialSpecData,
  BaseScreenMaterialSpecEvent,
  BaseScreenMaterialSpecField,
  BaseScreenMaterialSpecNumberFormat,
  BaseScreenMaterialSpecVisibleWhen,
} from 'base-screen/plugins';
import {
  computed,
  defineComponent,
  h,
  nextTick,
  onMounted,
  onUnmounted,
  type PropType,
  ref,
  watch,
} from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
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
  clampNumber as clamp,
  componentSectionOptions,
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
  isIsolatedComponentSource,
  isNativeRenderSource,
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
  compileVueFrameworkPreview,
  createVueFrameworkDraftSource,
  createVueFrameworkMetricDraftSource,
} from '../screen/framework-materials';
import type { ComponentDraftShape, OnlineMaterialPackageShape } from '../types';
import ComponentDefaultEditor from './ComponentDefaultEditor.vue';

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

interface DialogState {
  readonly kind: 'confirm' | 'review';
  readonly options: ConfirmOptions | ReviewOptions;
  readonly resolve: (value: boolean) => void;
}

const AUTOSAVE_DELAY = 1200;
/** 源码停止输入后交给适配器编译（500ms）。 */
const REFRESH_DELAY = 500;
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
/** F 级新建入口：`?framework=vue` 跳过模板选择，直接生成起步 Vue 源码。 */
const requestedFramework =
  typeof route.query.framework === 'string' ? route.query.framework : undefined;
/** S5 起点：`sample=metric` 时从静态 MetricValue.vue 复制源码与规格，而不是空白起步。 */
const requestedSample = typeof route.query.sample === 'string' ? route.query.sample : undefined;
const template =
  ATOMIC_COMPONENT_TEMPLATES.find((item) => item.id === requestedTemplate) ??
  ATOMIC_COMPONENT_TEMPLATES[0]!;

const type = ref('');
const spec = ref<BaseScreenMaterialSpec>(template.build('host.online.pending').spec);
const renderBody = ref('');
const templateText = ref<string | undefined>();
const isolated = ref(false);
/** F 级来源状态；undefined 表示当前不是框架源码组件。 */
const framework = ref<AtomicComponentSource['framework']>();
const pkg = ref<OnlineMaterialPackageShape | undefined>();
const draft = ref<ComponentDraftShape | undefined>();
const published = ref<AtomicComponentSource | undefined>();
const references = ref<AtomicComponentItem['references']>([]);
const saveState = ref<SaveState>('clean');
const savedAt = ref<Date | undefined>();
const findings = ref<readonly BaseScreenAuthoringFinding[]>([]);
const selected = ref<number | undefined>();
const previewMode = ref<PreviewDataMode>('ready');
/** 舞台上的状态外观预览：'none' 表示不套用状态外观（组件自己的默认值）。 */
const stateTone = ref<ScreenLevelTone | 'none'>('none');
const centerMode = ref<'preview' | 'inspector'>('preview');
/** 主区频道切换：模板里不写类型断言，交给脚本函数，避免内联表达式的运行时解析差异。 */
function setCenterMode(value: string): void {
  centerMode.value = value === 'inspector' ? 'inspector' : 'preview';
}
const backdrop = ref<Backdrop>('screen');
const zoom = ref<'fit' | 'actual'>('fit');
const previewSize = ref<ScreenSize>({ ...spec.value.defaultSize });
const compiled = ref<CompiledPreview | undefined>();
const compileError = ref<string | undefined>();
const busy = ref(false);
const menuOpen = ref(false);
const problemsOpen = ref(false);
/** 分组管理弹层：新建一个自定义分组时填名称 + 选 props/style 落点。 */
const sectionManagerOpen = ref(false);
const editingSectionId = ref<string | undefined>();
const newSectionLabel = ref('');
const newSectionTarget = ref<'props' | 'style'>('props');
const newSectionAdvanced = ref(false);
const codeHeight = ref(readCodeHeight());
const frameSize = ref({ width: 0, height: 0 });
const missing = ref<string | undefined>();
/** 无效入口的可点击正确入口：只有「新建但没带 framework」这一种。 */
const missingFix = ref<{ readonly label: string; readonly path: string } | undefined>();
/** 历史 L1/L3：只读可预览，原生实现回 vanilla 案例编辑。 */
const legacyReadOnly = ref(false);
const dialog = ref<DialogState | undefined>();
const keyNote = ref('');
/** 左栏折叠状态：首屏只留「数据 + 可调项」，其余按当前规格决定展开还是折叠。 */
type BlockKey = 'isolated' | 'data' | 'events' | 'format' | 'states';
const openBlocks = ref<Record<BlockKey, boolean>>({
  isolated: false,
  data: true,
  events: (spec.value.events ?? []).length > 0,
  format: spec.value.numberFormat !== undefined,
  states: (spec.value.statePresetKeys ?? []).length > 0,
});
function toggleBlock(key: BlockKey): void {
  openBlocks.value = { ...openBlocks.value, [key]: !openBlocks.value[key] };
}
/** 定位到某个块之前先把它展开：折叠起来的块滚不过去。 */
function revealBlock(key: BlockKey): void {
  if (openBlocks.value[key]) return;
  openBlocks.value = { ...openBlocks.value, [key]: true };
}
/** 重排后的读屏播报：拖拽没有可见的落点结果，靠这条告诉作者字段去了哪儿。 */
const announce = ref('');
/** 正在拖动的行与当前落点：落点线只标在目标行上，不改行高。 */
const dragFrom = ref<number | undefined>();
const dropTarget = ref<{ readonly index: number; readonly side: 'before' | 'after' } | undefined>();
const menuAnchor = ref<HTMLDivElement | null>(null);
const menuTrigger = ref<HTMLButtonElement | null>(null);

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
/** F 级编译未结束时不能自动存稿：否则会存下「新源码 + 旧编译产物/旧摘要」的错位对。 */
let compilePending = false;
let disposed = false;
let observer: ResizeObserver | undefined;
let controller: AbortController | undefined;

const source = (): AtomicComponentSource =>
  framework.value !== undefined
    ? { spec: spec.value, renderBody: '', framework: framework.value }
    : templateText.value === undefined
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
  framework.value = next.framework;
  if (next.framework !== undefined) {
    spec.value = next.spec;
    renderBody.value = '';
    isolated.value = false;
    templateText.value = undefined;
    previewSize.value = isSize(spec.value.defaultSize)
      ? { ...spec.value.defaultSize }
      : { width: 240, height: 120 };
    selected.value = undefined;
    code.value?.setValue(next.framework.authoringSource);
    return;
  }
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
  // 编译还没回来时先不落库；refresh() 成功后会重新排队一次存稿。
  if (framework.value !== undefined && compilePending) return;
  window.clearTimeout(saveTimer);
  if (legacyReadOnly.value) return;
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
  const frameworkSource = current.framework;
  const frameworkCompile = frameworkSource !== undefined;
  let frameworkCompileOk = false;
  if (frameworkCompile) compilePending = true;
  try {
    if (frameworkSource !== undefined) {
      // F 级：编译和预览走与 L1/L2/L3 平行但单独的路径——compilePreview()
      // 不认识 framework 形态。每次成功编译都将最新 compiledComponent/authoringDigest 写回 framework.value，
      // 保证随后的 saveDraft()/publishAtomicComponent() 与当前源码一致，不会存下「旧编译产物 + 新源码」的
      // 错位对。
      const nextCompiled = await compileVueFrameworkPreview(
        current.spec,
        frameworkSource.authoringSource,
        { id: type.value === '' ? 'draft' : type.value },
      );
      if (disposed || token !== refreshToken) return;
      // 编译成功后再体检：用刚写回的新摘要，避免把「旧摘要 vs 新源码」误报成摘要错位。
      const freshFramework = nextCompiled.ok
        ? {
            ...frameworkSource,
            compiledComponent: nextCompiled.value.compiledComponent,
            authoringDigest: nextCompiled.value.authoringDigest,
          }
        : frameworkSource;
      const nextFindings = await auditAtomicComponent({ ...current, framework: freshFramework });
      if (disposed || token !== refreshToken) return;
      findings.value = nextFindings;
      if (nextCompiled.ok) {
        framework.value = freshFramework;
        compiled.value = nextCompiled.value.preview;
        compileError.value = undefined;
        frameworkCompileOk = true;
      } else {
        const message = nextCompiled.diagnostics[0]?.message ?? '框架组件编译失败。';
        compileError.value = message;
        // 编译错误进体检面板，不只是画布上的提示；发布门禁据此拦截。
        findings.value = [
          { rule: 'F1', severity: 'error', message: `编译失败：${message}` },
          ...nextFindings,
        ];
      }
      return;
    }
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
  } finally {
    if (frameworkCompile && token === refreshToken) {
      compilePending = false;
      // 编译期间被跳过的自动存稿在这里补上；编译失败不补，避免把错位对落库。
      if (!disposed && frameworkCompileOk && saveState.value === 'dirty') {
        window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => void saveDraft(), 0);
      }
    }
  }
}

function scheduleRefresh(delay = REFRESH_DELAY): void {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => void refresh(), delay);
}

function changed(): void {
  if (legacyReadOnly.value) return;
  saveState.value = 'dirty';
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void saveDraft(), AUTOSAVE_DELAY);
  scheduleRefresh();
}

function setSpec(next: BaseScreenMaterialSpec): void {
  spec.value = next;
  changed();
}

function updateFields(
  fields: readonly Field[],
  rename?: { readonly from: string; readonly to: string },
): Field[] {
  const sorted = sortBySection(fields, spec.value.customSections);
  // 状态外观键跟着字段走：改名同步、不再合格的（删掉 / 换到 props / 换成数字）去掉。
  setSpec(alignStatePresetKeys({ ...spec.value, fields: sorted }, rename));
  return sorted;
}

// ———————————————————————————————————— 引用同步 ————————————————————————————————————

/** 代码面板当前文本（面板未就绪时退回状态里的那一份）。 */
function codeText(): string {
  return (
    code.value?.getValue() ??
    templateText.value ??
    framework.value?.authoringSource ??
    renderBody.value
  );
}

/** 把新文本写回代码面板与状态：`setValue` 不触发 onChange，状态要自己同步。 */
function writeCodeText(next: string): void {
  if (templateText.value !== undefined) templateText.value = next;
  else if (framework.value !== undefined) {
    framework.value = { ...framework.value, authoringSource: next };
  } else renderBody.value = next;
  code.value?.setValue(next);
  codeRevision.value += 1;
  changed();
}

/**
 * 改名 / 换分组 / 改事件名之后同步代码引用：命中时先问作者，确认才改写；
 * 不改写时保留旧引用并高亮提示。解构写法与动态访问无法从文本判定，永远不改写。
 */
async function syncReferences(rewrites: readonly ReferenceRewrite[], title: string): Promise<void> {
  if (rewrites.length === 0) return;
  const handle = code.value;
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
    void nextTick(() => handle.highlightMatches(rewrites.map((item) => item.from)));
    showToast(`已保留 ${hits} 处旧引用，记得自己同步。`, 'info');
    return;
  }
  const applied = applyReferenceRewrites(source, rewrites);
  writeCodeText(applied.text);
  showToast(`已同步 ${applied.count} 处引用。`, 'success');
}

/** L2 模板里 `on` 绑定的事件名：按结构改写（模板是 JSON），同样先问作者。 */
async function syncTemplateEventName(from: string, to: string): Promise<void> {
  const applied = rewriteTemplateEventName(templateText.value ?? '', from, to);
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
}

/** 「代码里的名字」是身份：失焦 / 回车才提交，提交时一并同步代码引用。 */
async function commitFieldKey(input: HTMLInputElement): Promise<void> {
  const field = selectedField.value;
  keyNote.value = '';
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
  if (spec.value.fields.some((item) => item.key === next)) {
    input.value = field.key;
    showToast(`名字 ${next} 已被其它可调项占用。`, 'error');
    return;
  }
  const mode = codeMode.value;
  const rewrites = fieldReferenceRewrites(
    mode,
    spec.value,
    field,
    { key: next, section: field.section },
    mode === 'framework' ? 'vue' : undefined,
  );
  replaceSelectedField({ ...field, key: next });
  await syncReferences(rewrites, `改名「${field.label}」`);
}

/** 换分组会翻转代码访问点（props.名字 ↔ style.名字）：先问，再改。 */
async function setSelectedSection(value: string): Promise<void> {
  const field = selectedField.value;
  if (field === undefined) return;
  const section = selectedSections.value.find((item) => item.id === value)?.id ?? field.section;
  if (section === field.section) return;
  const mode = codeMode.value;
  const label = sectionOptions.value.find((item) => item.id === section)?.label ?? section;
  const rewrites = fieldReferenceRewrites(
    mode,
    spec.value,
    field,
    { key: field.key, section },
    mode === 'framework' ? 'vue' : undefined,
  );
  replaceSelectedField({ ...field, section });
  await syncReferences(rewrites, `把「${field.label}」移到「${label}」`);
}

/**
 * 数据角色的「代码里的名字」：失焦 / 回车才提交。示例行是数据、确定性同步；
 * 代码里的 `.<id>` 前面不一定是行数据，不能猜，只高亮 + 告知。
 */
async function commitRoleId(index: number, input: HTMLInputElement): Promise<void> {
  const data = spec.value.data;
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
  setSpec({
    ...spec.value,
    data: {
      ...data,
      roles: data.roles.map((item, at) => (at === index ? { ...item, id: next } : item)),
      sample: synced.sample,
    },
  });
  const hits = countRoleReferences(codeText(), role.id);
  if (hits > 0) {
    void nextTick(() => code.value?.highlightMatches([`.${role.id}`]));
    showToast(`示例行已同步；代码里有 ${hits} 处 .${role.id} 需要你确认（未自动改写）。`, 'info');
    return;
  }
  if (synced.count > 0) showToast(`已同步 ${synced.count} 行示例数据的列名。`, 'success');
}

/** 示例行单元格文本：列即角色，键自动对齐，不必手写 JSON。 */
function sampleCellText(row: ScreenJsonObject, roleId: string): string {
  const value = row[roleId];
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** 写回一个单元格：按这一列声明的类型归一，非法输入把输入框恢复成原值。 */
function setSampleCell(
  rowIndex: number,
  role: { readonly id: string; readonly valueType: 'string' | 'number' },
  input: HTMLInputElement,
): void {
  const data = spec.value.data;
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
  setSpec({
    ...spec.value,
    data: {
      ...data,
      sample: data.sample.map((item, at) =>
        at === rowIndex ? ({ ...item, [role.id]: next } as ScreenJsonObject) : item,
      ),
    },
  });
}

/** 新增一行示例：每一列按自己的类型给初值。 */
function addSampleRow(): void {
  const data = spec.value.data;
  if (data.kind !== 'rows') return;
  const row: Record<string, string | number> = {};
  for (const role of data.roles) row[role.id] = role.valueType === 'number' ? 0 : '';
  setSpec({ ...spec.value, data: { ...data, sample: [...data.sample, row as ScreenJsonObject] } });
}

function removeSampleRow(index: number): void {
  const data = spec.value.data;
  if (data.kind !== 'rows') return;
  setSpec({
    ...spec.value,
    data: { ...data, sample: data.sample.filter((_, at) => at !== index) },
  });
}

/** 回车提交放在 keyup：同一串按键不会顺带「确认」刚弹出的引用同步对话框。 */
function commitOnEnter(event: KeyboardEvent): void {
  const input = event.target as HTMLInputElement;
  input.addEventListener('keyup', () => input.blur(), { once: true });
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
  selected.value = at;
  announce.value = `已把「${moved.label}」移到第 ${at + 1} 位`;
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
  const fields = sortBySection([...spec.value.fields, field], spec.value.customSections);
  setSpec({ ...spec.value, fields });
  selected.value = fields.findIndex((item) => item.key === field.key);
}

/** 代码面板内容代际：CodeMirror 的编辑不进 Vue 响应式，改动后手动 +1 让派生读数重算。 */
const codeRevision = ref(0);

/** 在光标处长出某个字段的访问点（作者点「还没用到」时用）。 */
function insertFieldAccess(field: Field): void {
  const mode = codeMode.value;
  if (mode === 'template') return;
  const handle = code.value;
  if (handle === undefined) return;
  const insertion = fieldInsertion(
    mode,
    mode === 'framework' ? 'vue' : undefined,
    handle.getValue(),
    handle.cursorOffset(),
    field,
    spec.value,
  );
  if (insertion === undefined) return;
  handle.insertAt(insertion.position, insertion.text);
  codeRevision.value += 1;
}

/** 代码里还没用到的可调项：新建字段不再自动插码，改成在代码面板顶部点一下才插。 */
const unusedFields = computed(() => {
  if (codeMode.value === 'template') return [];
  const mode = codeMode.value;
  const source = codeText();
  if (source === '') return [];
  void codeRevision.value;
  return spec.value.fields.filter((field) => {
    const texts = renameHighlightTexts(
      mode,
      spec.value,
      field,
      mode === 'framework' ? 'vue' : undefined,
    );
    return !texts.some((text) => countReferenceMatches(source, [{ from: text, to: text }]) > 0);
  });
});

function removeField(index: number): void {
  const field = spec.value.fields[index];
  if (field === undefined) return;
  selected.value = undefined;
  const fields = spec.value.fields
    .filter((_, at) => at !== index)
    .map((item) => (item.visibleWhen?.key === field.key ? withoutWhen(item) : item));
  const format = spec.value.numberFormat;
  const sorted = sortBySection(fields, spec.value.customSections);
  const next =
    format?.visibleWhen?.key === field.key
      ? (() => {
          const { visibleWhen: _drop, ...rest } = format;
          return { ...spec.value, numberFormat: rest, fields: sorted };
        })()
      : { ...spec.value, fields: sorted };
  setSpec(alignStatePresetKeys(next));
  showToast(`已删除「${field.label}」`, 'info');
}

// ———————————————————————————————————— 分组管理 ————————————————————————————————————

function openSectionManager(): void {
  editingSectionId.value = undefined;
  newSectionLabel.value = '';
  newSectionTarget.value = 'props';
  sectionManagerOpen.value = true;
}

function beginEditCustomSection(id: string): void {
  const section = (spec.value.customSections ?? []).find((item) => item.id === id);
  if (section === undefined) return;
  editingSectionId.value = id;
  newSectionLabel.value = section.label;
  newSectionTarget.value = section.target;
  newSectionAdvanced.value = section.advanced === true;
}

function cancelCustomSectionEdit(): void {
  editingSectionId.value = undefined;
  newSectionLabel.value = '';
  newSectionAdvanced.value = false;
}

function addCustomSection(): void {
  const label = newSectionLabel.value.trim();
  if (label === '') return;
  const existing = new Set(sectionOptions.value.map((section) => section.id));
  const section = createCustomSection(
    label,
    newSectionTarget.value,
    existing,
    newSectionAdvanced.value,
  );
  setSpec({ ...spec.value, customSections: [...(spec.value.customSections ?? []), section] });
  newSectionLabel.value = '';
  newSectionAdvanced.value = false;
}

/** 编辑自定义分组：保留 id，更新 label / target / advanced（可编辑）。 */
function saveCustomSectionEdit(): void {
  const id = editingSectionId.value;
  if (id === undefined) {
    addCustomSection();
    return;
  }
  const label = newSectionLabel.value.trim();
  if (label === '') return;
  const customSections = (spec.value.customSections ?? []).map((section) =>
    section.id === id
      ? {
          id,
          label,
          target: newSectionTarget.value,
          ...(newSectionAdvanced.value ? { advanced: true as const } : {}),
        }
      : section,
  );
  setSpec({ ...spec.value, customSections });
  editingSectionId.value = undefined;
  newSectionLabel.value = '';
  newSectionAdvanced.value = false;
}

async function removeCustomSection(id: string): Promise<void> {
  const section = (spec.value.customSections ?? []).find((item) => item.id === id);
  if (section === undefined) return;
  const memberCount = spec.value.fields.filter((field) => field.section === id).length;
  if (memberCount > 0) {
    const ok = await confirm({
      title: `删除分组「${section.label}」`,
      lines: [`正在被 ${memberCount} 个可调项使用；删除后这些字段会移回内置的默认分组。`],
      confirm: '删除分组',
      danger: true,
    });
    if (!ok) return;
  }
  const fields =
    memberCount > 0
      ? reassignFieldsAfterCustomSectionRemoval(spec.value.fields, id, section.target)
      : spec.value.fields;
  setSpec({
    ...spec.value,
    customSections: (spec.value.customSections ?? []).filter((item) => item.id !== id),
    fields: sortBySection(
      fields,
      (spec.value.customSections ?? []).filter((item) => item.id !== id),
    ),
  });
  showToast(`已删除分组「${section.label}」`, 'info');
}

// ———————————————————————————————————— 事件编辑 ————————————————————————————————————

function addEvent(): void {
  const existing = new Set(spec.value.events?.map((event) => event.name) ?? []);
  const event = createSpecEvent('新事件', existing);
  setSpec({ ...spec.value, events: [...(spec.value.events ?? []), event] });
}

function removeEvent(name: string): void {
  const events = (spec.value.events ?? []).filter((event) => event.name !== name);
  setSpec({ ...spec.value, events });
}

function updateEvent(name: string, next: BaseScreenMaterialSpecEvent): void {
  setSpec({
    ...spec.value,
    events: (spec.value.events ?? []).map((event) => (event.name === name ? next : event)),
  });
}

function addPayloadToEvent(event: BaseScreenMaterialSpecEvent): void {
  const existing = new Set(Object.keys(event.payload ?? {}));
  const key = createEventPayloadKey(existing);
  updateEvent(event.name, addEventPayloadField(event, key, 'string'));
}

/**
 * 改事件名（`{ name, label, payload? }` 里 name 是作者可管理的身份）。
 * 提交后问作者是否一并改写代码里的触发调用；不改写时高亮旧引用，由作者自己同步。
 */
async function renameEvent(
  event: BaseScreenMaterialSpecEvent,
  input: HTMLInputElement,
): Promise<void> {
  const next = input.value.trim();
  if (next === event.name) return;
  const events = spec.value.events ?? [];
  if (!EVENT_KEY_PATTERN.test(next)) {
    input.value = event.name;
    showToast('事件名用小写字母开头，只能含字母和数字（最多 32 个字符）。', 'error');
    return;
  }
  if (events.some((item) => item.name === next)) {
    input.value = event.name;
    showToast(`事件名 ${next} 已被其它事件占用。`, 'error');
    return;
  }
  const mode = codeMode.value;
  setSpec({ ...spec.value, events: renameSpecEvent(events, event.name, next) });
  if (mode === 'template') {
    await syncTemplateEventName(event.name, next);
    return;
  }
  await syncReferences(
    eventCallRewrites(mode, event.name, next),
    `事件改名 ${event.name} → ${next}`,
  );
}

/** 改负载键名：只改声明；代码里构造 payload 的键无法从文本判定，只高亮 + 告知。 */
function renamePayloadKey(
  event: BaseScreenMaterialSpecEvent,
  from: string,
  input: HTMLInputElement,
): void {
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
    void nextTick(() => code.value?.highlightMatches([from]));
    showToast(
      `负载键已改名为 ${next}；代码里有 ${hits} 处 ${from} 需要你确认（未自动改写）。`,
      'info',
    );
  }
}

/** 复制触发代码到剪贴板：按当前编辑形态生成对应调用片段；L2 模板物料没有
 * 代码可触发（`codeMode === 'template'`），这种情况下不提供复制。 */
async function copyEventTrigger(event: BaseScreenMaterialSpecEvent): Promise<void> {
  if (codeMode.value === 'template') return;
  const snippet = eventTriggerSnippet(event, codeMode.value);
  await navigator.clipboard.writeText(snippet);
  showToast(`已复制：${snippet}`, 'success');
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

/** 草稿还没落库的状态：离开 / 刷新前都要先处理。 */
const UNSAVED_STATES: readonly SaveState[] = ['dirty', 'saving', 'failed', 'conflict'];
/** 作者已经确认「带着未保存的改动离开」，路由守卫不再重复问。 */
let leaveApproved = false;

/**
 * 离开前把草稿落库；落不进去（失败 / 冲突 / 编译未回）就问作者是否仍然离开，
 * 不再无声丢改动。
 */
async function guardLeave(): Promise<boolean> {
  if (leaveApproved) return true;
  if (saveState.value === 'dirty' || saveState.value === 'saving') await saveDraft();
  if (!UNSAVED_STATES.includes(saveState.value)) return true;
  const ok = await confirm({
    title: '草稿还没保存成功',
    lines: [
      saveState.value === 'conflict'
        ? '草稿已被其他会话修改，当前改动没有保存。'
        : '草稿保存失败，当前改动没有保存。',
      '现在离开会丢失这些改动。',
    ],
    confirm: '仍然离开',
    danger: true,
  });
  if (ok) leaveApproved = true;
  return ok;
}

async function leave(path: string): Promise<void> {
  if (await guardLeave()) void router.push(path);
}

/** 冲突态的重新载入：会覆盖这里未保存的改动，先问一次。 */
async function reloadPage(): Promise<void> {
  const ok = await confirm({
    title: '重新载入会丢弃当前改动',
    lines: ['草稿已被其他会话修改；重新载入会用服务器上的版本覆盖你在这里的改动。'],
    confirm: '重新载入',
    danger: true,
  });
  if (!ok) return;
  leaveApproved = true;
  window.location.reload();
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (!UNSAVED_STATES.includes(saveState.value)) return;
  event.preventDefault();
  event.returnValue = '';
}

onBeforeRouteLeave(async () => await guardLeave());

/** 从静态 MetricValue 示例开始：以它复制出一个全新的在线草稿，不覆盖当前组件。 */
async function useMetricSample(): Promise<void> {
  if (framework.value === undefined) return;
  if (saveState.value === 'dirty') {
    await saveDraft();
    if (['failed', 'conflict', 'dirty'].includes(String(saveState.value))) {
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
  const created = await createVueFrameworkMetricDraftSource(nextType);
  if (!created.ok) {
    showToast(created.message, 'error');
    return;
  }
  const saved = await saveAtomicDraft({ type: nextType, source: created.value, revision: 0 });
  if (!saved.ok) {
    showToast(`新建草稿失败：${saved.message}`, 'error');
    return;
  }
  window.clearTimeout(saveTimer);
  type.value = nextType;
  pkg.value = undefined;
  draft.value = saved.value;
  published.value = undefined;
  references.value = [];
  legacyReadOnly.value = false;
  applySource(created.value);
  savedAt.value = new Date();
  saveState.value = 'clean';
  history.replaceState(null, '', `#/components/atomic/${encodeURIComponent(nextType)}`);
  scheduleRefresh(0);
  showToast('已用 MetricValue 示例新建草稿', 'success');
}

async function confirmPublish(): Promise<void> {
  if (legacyReadOnly.value) return;
  await withBusy(async () => {
    window.clearTimeout(refreshTimer);
    await refresh();
    if (compileError.value !== undefined) {
      problemsOpen.value = true;
      showToast(`编译失败，修正后再发布：${compileError.value}`, 'error');
      return;
    }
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
      // L3：先在沙箱里试运行，通过了再进审核视图。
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
    await leave(`/components/atomic/${encodeURIComponent(nextType)}`);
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
      revealBlock('data');
      leftColumn.value?.querySelector('[data-component-data]')?.scrollIntoView({ block: 'start' });
      return;
    case 'format':
      revealBlock('format');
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
  const previous = spec.value.fields[index];
  const previousKey = previous?.key ?? '';
  const renamed = previousKey !== next.key;
  const fields = spec.value.fields.map((item, at) => {
    if (at === index) return next;
    // 改名：引用它的显示条件一起改，避免悬空。
    if (renamed && item.visibleWhen?.key === previousKey) {
      return { ...item, visibleWhen: retargetVisibleWhen(item.visibleWhen, next.key) };
    }
    return item;
  });
  const sorted = updateFields(fields, renamed ? { from: previousKey, to: next.key } : undefined);
  selected.value = sorted.findIndex((item) => item.key === next.key);
  // 改名后温和高亮源码里的旧引用，不强制重写。
  if (previous !== undefined && previousKey !== next.key && codeMode.value !== 'template') {
    const texts = renameHighlightTexts(
      codeMode.value,
      spec.value,
      previous,
      codeMode.value === 'framework' ? 'vue' : undefined,
    );
    void nextTick(() => code.value?.highlightMatches(texts));
  }
}

/** 默认尺寸输入：提交时夹到 8–4096 的整数。 */
function setDefaultSizeAxis(axis: 'width' | 'height', value: number): void {
  setSpec({
    ...spec.value,
    defaultSize: { ...spec.value.defaultSize, [axis]: clamp(Math.round(value), 8, 4096) },
  });
}

/**
 * 数字输入：打字过程中只改本地文本，失焦 / 回车才提交——清空不会被旧值顶回去，
 * 非法输入恢复成原值（不写 0）。
 */
const NumberInput = defineComponent({
  name: 'NumberInput',
  props: {
    value: { type: Number, required: true },
    min: { type: Number, default: undefined },
    max: { type: Number, default: undefined },
    step: { type: Number, default: undefined },
  },
  emits: ['commit'],
  setup(props, { emit }) {
    const text = ref(String(props.value));
    watch(
      () => props.value,
      (next) => {
        text.value = String(next);
      },
    );
    const commit = (): void => {
      const trimmed = text.value.trim();
      const numeric = Number(trimmed);
      if (trimmed === '' || !Number.isFinite(numeric)) {
        text.value = String(props.value);
        return;
      }
      emit('commit', numeric);
    };
    return () =>
      h('input', {
        class: 'field component-input component-input--number',
        type: 'number',
        value: text.value,
        min: props.min,
        max: props.max,
        step: props.step,
        onInput: (event: Event) => {
          text.value = (event.target as HTMLInputElement).value;
        },
        onBlur: commit,
        onKeydown: (event: KeyboardEvent) => {
          if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
        },
      });
  },
});

/** 可留空的数字输入（最小值 / 最大值 / 步长）：清空即提交 undefined，非法输入恢复原值。 */
const BoundNumberInput = defineComponent({
  name: 'BoundNumberInput',
  props: {
    value: { type: Number as PropType<number | undefined>, required: false },
  },
  emits: ['commit'],
  setup(props, { emit }) {
    const shown = (): string => (props.value === undefined ? '' : String(props.value));
    const text = ref(shown());
    watch(
      () => props.value,
      () => {
        text.value = shown();
      },
    );
    const commit = (): void => {
      const trimmed = text.value.trim();
      if (trimmed === '') {
        emit('commit', undefined);
        return;
      }
      const numeric = Number(trimmed);
      if (!Number.isFinite(numeric)) {
        text.value = shown();
        return;
      }
      emit('commit', numeric);
    };
    return () =>
      h('input', {
        class: 'field component-input component-input--number',
        type: 'number',
        step: 'any',
        value: text.value,
        onInput: (event: Event) => {
          text.value = (event.target as HTMLInputElement).value;
        },
        onBlur: commit,
        onKeydown: (event: KeyboardEvent) => {
          if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
        },
      });
  },
});

/** 已发布版本的源码文本（用于看差异）；L2 模板按当前 JSON 形态序列化。 */
function publishedSourceText(): string {
  const source = published.value;
  if (source === undefined) return '';
  if (source.framework !== undefined) return source.framework.authoringSource;
  if (isTemplateComponentSource(source)) return JSON.stringify(source.spec.template ?? {}, null, 2);
  return source.renderBody;
}

/** 只读查看当前代码与已发布版本的差异：不发布、不改任何东西。 */
async function showPublishedDiff(): Promise<void> {
  if (published.value === undefined) return;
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

/**
 * 换控件类型会丢掉这一项独有的定义（范围、单位、选项）并重置默认值，
 * 还会去掉依赖它的显示条件：有东西可丢时先问一次，取消则把下拉恢复原值。
 */
async function changeSelectedFieldKind(
  kind: Field['kind'],
  select: HTMLSelectElement,
): Promise<void> {
  const field = selectedField.value;
  if (field === undefined || field.kind === kind) return;
  const loses: string[] = [];
  if (field.kind === 'number' && (field.min !== undefined || field.max !== undefined)) {
    loses.push('取值范围');
  }
  if (field.kind === 'number' && field.unit !== undefined) loses.push('单位');
  if (field.kind === 'choice' && (field.options?.length ?? 0) > 0) loses.push('选项列表');
  if (spec.value.fields.some((item) => item.visibleWhen?.key === field.key)) {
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
  retypeSelectedField(retype(field, kind, spec.value.customSections));
}

/** 换数据形状会丢掉已配的列与示例数据：当前形状已改过时先问一次。 */
async function changeDataShape(kind: BaseScreenMaterialSpec['data']['kind']): Promise<void> {
  const data = spec.value.data;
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
  setSpec({ ...spec.value, data: defaultData(kind) });
}

/** 换值类型会重置示例值：示例值已改过时先问一次，取消则把下拉恢复原值。 */
async function changeScalarValueType(
  valueType: 'number' | 'string',
  select: HTMLSelectElement,
): Promise<void> {
  const data = spec.value.data;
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
  setSpec({
    ...spec.value,
    data: { kind: 'scalar', valueType, sample: valueType === 'string' ? '示例' : 0 },
  });
}

function setFieldDefault(index: number, value: string | number | boolean): void {
  setSpec({
    ...spec.value,
    fields: spec.value.fields.map((item, at) =>
      at === index ? ({ ...item, default: value } as Field) : item,
    ),
  });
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
  framework.value !== undefined
    ? 'framework'
    : templateText.value !== undefined
      ? 'template'
      : isolated.value
        ? 'isolated'
        : 'render',
);

const selectedField = computed(() =>
  selected.value === undefined ? undefined : spec.value.fields[selected.value],
);

/** 内置 6 项 + 当前规格的自定义分组，顺序即检查器分区顺序。 */
const sectionOptions = computed(() => componentSectionOptions(spec.value));

const fieldGroups = computed(() =>
  sectionOptions.value
    .map((section) => ({
      section,
      members: spec.value.fields
        .map((field, index) => ({ field, index }))
        .filter((item) => item.field.section === section.id),
    }))
    .filter((group) => group.members.length > 0),
);

/** 字段行上的完整访问点：把「检查器里的名字」和「代码里的名字」摆在一起。 */
function fieldAccess(field: Field): string {
  const mode = codeMode.value === 'template' ? 'render' : codeMode.value;
  return (
    renameHighlightTexts(mode, spec.value, field, mode === 'framework' ? 'vue' : undefined)[0] ?? ''
  );
}

/** 分组标题右侧的代码前缀：这一组在代码里从哪儿读。 */
function groupPrefix(target: 'props' | 'style'): string {
  const mode = codeMode.value;
  if (mode === 'isolated') return `env.${target}.`;
  if (mode === 'framework') return `${target === 'props' ? 'bsProps' : 'bsStyle'}.`;
  return `${target}.`;
}

/** 体检结论按可调项下标归组：问题就地标在字段行上，不用先开面板再点「定位」。 */
const fieldFindings = computed(() => {
  const map = new Map<number, (typeof findings.value)[number][]>();
  for (const finding of findings.value) {
    const target = findingTarget(finding);
    if (target.kind !== 'field') continue;
    const list = map.get(target.index);
    if (list === undefined) map.set(target.index, [finding]);
    else list.push(finding);
  }
  return map;
});

/** 体检结论的规格路径：下标写成 fields[2].min，开发者可据此检索。 */
function findingPath(finding: BaseScreenAuthoringFinding): string {
  return (finding.path ?? []).reduce<string>(
    (text, segment) =>
      typeof segment === 'number'
        ? `${text}[${segment}]`
        : text === ''
          ? segment
          : `${text}.${segment}`,
    '',
  );
}

const selectedSections = computed(() =>
  sectionOptions.value.filter(
    (section) => selectedField.value?.kind !== 'color' || section.target !== 'props',
  ),
);
/** 依赖字段候选：条件只能引用更早声明的字段；读数格式配置组只能引用读数格式分区里的字段。 */
const conditionCandidates = computed(() =>
  selected.value === undefined ? [] : spec.value.fields.slice(0, selected.value),
);
const formatConditionCandidates = computed(() =>
  spec.value.fields.filter((field) => field.section === 'format'),
);

function setFormatCondition(next: BaseScreenMaterialSpecVisibleWhen | undefined): void {
  const format = spec.value.numberFormat;
  if (format === undefined) return;
  const { visibleWhen: _drop, ...rest } = format;
  setSpec({
    ...spec.value,
    numberFormat: next === undefined ? rest : { ...rest, visibleWhen: next },
  });
}

function setSelectedCondition(next: BaseScreenMaterialSpecVisibleWhen | undefined): void {
  const field = selectedField.value;
  if (field === undefined) return;
  replaceSelectedField(next === undefined ? withoutWhen(field) : { ...field, visibleWhen: next });
}

/** 状态外观：能参与的样式项与当前勾选。 */
const stateCandidates = computed(() => statePresetCandidateFields(spec.value));
const stateChosen = computed(() => new Set(spec.value.statePresetKeys ?? []));
function toggleStatePresetKey(key: string, checked: boolean): void {
  setSpec(setStatePresetKey(spec.value, key, checked));
}

/**
 * 显示条件：依赖字段 + 操作符 + 取值。带取值的操作符只认开关 / 选项字段，
 * 存在性操作符可以依赖任意字段——操作符下拉因此按依赖字段的类型收窄，不会写出非法条件。
 */
const ConditionEditor = defineComponent({
  name: 'ConditionEditor',
  props: {
    condition: {
      type: Object as PropType<BaseScreenMaterialSpecVisibleWhen | undefined>,
      default: undefined,
    },
    candidates: { type: Array as PropType<readonly Field[]>, required: true },
  },
  emits: ['change'],
  setup(props, { emit }) {
    const draft = computed(() => readSpecCondition(props.condition));
    const dependency = computed(() =>
      props.candidates.find((field) => field.key === draft.value?.key),
    );
    const valuedDependency = computed(
      () => dependency.value?.kind === 'boolean' || dependency.value?.kind === 'choice',
    );
    const operators = computed(() =>
      COMPONENT_CONDITION_OPERATORS.filter((item) => valuedDependency.value || !item.valued),
    );
    const operator = computed(
      () =>
        operators.value.find((item) => item.id === draft.value?.operator)?.id ??
        operators.value[0]?.id ??
        'exists',
    );
    const meta = computed(() =>
      COMPONENT_CONDITION_OPERATORS.find((item) => item.id === operator.value),
    );
    const options = computed(() =>
      dependency.value === undefined ? [] : conditionValueOptions(dependency.value),
    );
    const values = computed(() =>
      (draft.value?.values ?? []).filter((value) =>
        options.value.some((option) => option.value === value),
      ),
    );
    const commit = (next: ComponentConditionDraft | undefined): void => {
      if (next === undefined) {
        emit('change', undefined);
        return;
      }
      const target = props.candidates.find((field) => field.key === next.key);
      emit('change', target === undefined ? undefined : writeSpecCondition(target, next));
    };
    // 结论句放在控件之后：作者改完操作符与取值，一句话确认这一项什么时候出现。
    const summary = computed(() => describeSpecCondition(props.condition, props.candidates));
    const done = (list: ReturnType<typeof h>[]): ReturnType<typeof h>[] =>
      summary.value === undefined
        ? list
        : [
            ...list,
            h('p', { class: 'component-condition__summary', key: 'summary' }, summary.value),
          ];
    return () => {
      const rows = [
        h('label', { class: 'component-row', key: 'dependency' }, [
          h('span', { class: 'component-row__label' }, '仅当……时显示'),
          h(
            'select',
            {
              class: 'field component-input',
              value: dependency.value?.key ?? '',
              onChange: (event: Event) => {
                const value = (event.target as HTMLSelectElement).value;
                const target = props.candidates.find((field) => field.key === value);
                if (target === undefined) {
                  commit(undefined);
                  return;
                }
                const targetValued = target.kind === 'boolean' || target.kind === 'choice';
                const nextOperator =
                  targetValued || meta.value?.valued !== true ? operator.value : 'exists';
                const nextMeta = COMPONENT_CONDITION_OPERATORS.find(
                  (item) => item.id === nextOperator,
                );
                commit({
                  key: target.key,
                  operator: nextOperator,
                  values:
                    nextMeta?.valued === true
                      ? [conditionValueOptions(target)[0]?.value ?? '']
                      : [],
                });
              },
            },
            [
              h('option', { value: '' }, '始终显示'),
              ...props.candidates.map((field) =>
                h('option', { value: field.key, key: field.key }, `「${field.label}」`),
              ),
            ],
          ),
        ]),
      ];
      const current = dependency.value;
      if (current === undefined) return done(rows);
      rows.push(
        h('label', { class: 'component-row', key: 'operator' }, [
          h('span', { class: 'component-row__label' }, '条件'),
          h(
            'select',
            {
              class: 'field component-input',
              value: operator.value,
              onChange: (event: Event) => {
                const nextMeta = COMPONENT_CONDITION_OPERATORS.find(
                  (item) => item.id === (event.target as HTMLSelectElement).value,
                );
                if (nextMeta === undefined) return;
                const first = options.value[0]?.value ?? '';
                commit({
                  key: current.key,
                  operator: nextMeta.id,
                  values:
                    nextMeta.valued !== true
                      ? []
                      : nextMeta.multiple
                        ? values.value.length > 0
                          ? values.value
                          : [first]
                        : [values.value[0] ?? first],
                });
              },
            },
            operators.value.map((item) =>
              h('option', { value: item.id, key: item.id }, item.label),
            ),
          ),
        ]),
      );
      if (meta.value?.valued !== true) {
        rows.push(
          h(
            'p',
            { class: 'component-hint', key: 'hint' },
            `这一项只在「${current.label}」有值 / 没有值时出现；预览里每个可调项都有默认值，所以「未设置」在预览中始终不成立。`,
          ),
        );
        return done(rows);
      }
      if (meta.value.multiple) {
        rows.push(
          h('div', { class: 'component-row', key: 'values' }, [
            h('span', { class: 'component-row__label' }, '取值'),
            h(
              'div',
              { class: 'component-check-list' },
              options.value.map((option) =>
                h('label', { class: 'component-check', key: option.value }, [
                  h('input', {
                    type: 'checkbox',
                    checked: values.value.includes(option.value),
                    onChange: (event: Event) => {
                      const next = new Set(values.value);
                      if ((event.target as HTMLInputElement).checked) next.add(option.value);
                      else next.delete(option.value);
                      commit({
                        key: current.key,
                        operator: operator.value,
                        values: options.value
                          .map((item) => item.value)
                          .filter((item) => next.has(item)),
                      });
                    },
                  }),
                  h('span', {}, option.label),
                ]),
              ),
            ),
          ]),
        );
        return done(rows);
      }
      rows.push(
        h('label', { class: 'component-row', key: 'value' }, [
          h('span', { class: 'component-row__label' }, '取值'),
          h(
            'select',
            {
              class: 'field component-input',
              value: values.value[0] ?? options.value[0]?.value ?? '',
              onChange: (event: Event) =>
                commit({
                  key: current.key,
                  operator: operator.value,
                  values: [(event.target as HTMLSelectElement).value],
                }),
            },
            options.value.map((option) =>
              h('option', { value: option.value, key: option.value }, option.label),
            ),
          ),
        ]),
      );
      return done(rows);
    };
  },
});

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

/** 从没有错误变成有错误时自动展开体检结论：问题不该默认收起。 */
watch(errorsCount, (count, previous) => {
  if (count > 0 && previous === 0) problemsOpen.value = true;
});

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

/** 状态圆点的色调：文字已经说明状态，颜色只是辅助。 */
const saveTone = computed(() => {
  const map: Record<SaveState, 'ok' | 'warning' | 'error' | 'busy'> = {
    clean: 'ok',
    dirty: 'busy',
    saving: 'busy',
    saved: 'ok',
    failed: 'error',
    conflict: 'error',
  };
  return map[saveState.value];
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
  window.addEventListener('beforeunload', onBeforeUnload);
  const abort = new AbortController();
  controller = abort;
  const start = async (): Promise<void> => {
    if (routeType === undefined && requestedFramework === 'vue') {
      // F 级新建入口：不走模板选择，用起步 Vue 源码生成草稿。
      // S5：sample=metric 时改为从构建期 MetricValue.vue 复制源码与规格，仍生成全新身份。
      const nextType = createAtomicComponentType(
        requestedSample === 'metric' ? 'metric-value' : 'vue-component',
      );
      const created =
        requestedSample === 'metric'
          ? await createVueFrameworkMetricDraftSource(nextType)
          : await createVueFrameworkDraftSource(nextType);
      if (disposed) return;
      if (!created.ok) {
        missing.value = created.message;
        return;
      }
      type.value = nextType;
      legacyReadOnly.value = false;
      applySource(created.value);
      saveState.value = 'dirty';
      scheduleRefresh(0);
      // 不在挂载时落库：作者放弃离开时组件库里不会留下「未发布」垃圾；
      // 首次编辑或离开（离开守卫会先存草稿）才写进后端。
      return;
    }
    if (routeType === undefined) {
      // Vue 案例只提供「新建 Vue 组件」一种入口，不再暴露原生 L1/L2/L3。
      missing.value =
        '此案例只支持新建 Vue 框架源码组件；原生 L1/L2/L3 组件请在 vanilla 案例中创建。';
      missingFix.value = {
        label: '新建 Vue 框架源码组件',
        path: '/components/atomic/new?framework=vue',
      };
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
    if (item.working.framework !== undefined && item.working.framework.kind !== 'vue-sfc') {
      missing.value = `这是 ${item.working.framework.kind} 来源的框架物料，请在对应框架的案例中编辑。`;
      return;
    }
    pkg.value = item.pkg;
    draft.value = item.draft;
    published.value = item.published;
    references.value = item.references;
    // 只读只针对 L1 原生渲染代码（宿主页面同源执行，编辑入口在 vanilla 案例）；
    // L2 模板、L3 隔离代码（沙箱运行）与 F 级框架源码都在本案例可编辑、可发布。
    legacyReadOnly.value = isNativeRenderSource(item.working);
    applySource(item.working);
    scheduleRefresh(0);
  };
  void start();

  const frame = stageFrame.value;
  if (frame !== null) {
    // 舞台被隐藏时尺寸是 0：记下 0 会让缩放按最小值算，切回来组件就变小。零尺寸一律不覆盖。
    const measure = (): void => {
      if (frame.clientWidth === 0 || frame.clientHeight === 0) return;
      frameSize.value = { width: frame.clientWidth, height: frame.clientHeight };
    };
    observer = new ResizeObserver(measure);
    observer.observe(frame);
    measure();
  }
});

onUnmounted(() => {
  window.removeEventListener('beforeunload', onBeforeUnload);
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
  () => [codeMode.value, type.value, legacyReadOnly.value] as const,
  () => {
    const host = codeHost.value;
    if (host === null || type.value === '') return;
    code.value?.destroy();
    const handle = createCodeEditor({
      value: templateText.value ?? framework.value?.authoringSource ?? renderBody.value,
      completions:
        codeMode.value === 'template'
          ? []
          : codeMode.value === 'isolated'
            ? ISOLATED_CONTEXT_COMPLETIONS
            : codeMode.value === 'framework'
              ? FRAMEWORK_CONTEXT_COMPLETIONS
              : RENDER_CONTEXT_COMPLETIONS,
      ...(codeMode.value === 'template'
        ? {}
        : {
            fieldCompletions: () =>
              fieldCompletionGroups(
                codeMode.value as 'render' | 'isolated' | 'framework',
                spec.value,
                codeMode.value === 'framework' ? 'vue' : undefined,
              ),
          }),
      language:
        codeMode.value === 'template'
          ? 'json'
          : codeMode.value === 'framework'
            ? 'html'
            : 'javascript',
      readOnly: legacyReadOnly.value,
      onChange: (value) => {
        if (templateText.value !== undefined) templateText.value = value;
        else if (framework.value !== undefined) {
          framework.value = { ...framework.value, authoringSource: value };
        } else renderBody.value = value;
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

// 预览：编译结果 / 尺寸 / 状态 / 状态外观 / 缩放变化时重画。
watch(
  () =>
    [
      compiled.value,
      compileError.value,
      previewSize.value,
      previewMode.value,
      stateTone.value,
      centerMode.value,
    ] as const,
  () => {
    const mount = stageMount.value;
    if (mount === null || compiled.value === undefined || compileError.value !== undefined) return;
    renderPreview(mount, {
      compiled: compiled.value,
      size: previewSize.value,
      mode: previewMode.value,
      animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      // 状态外观与画布上「按分级生成状态」同一套规则：只在选了分级时覆盖样式。
      ...(stateTone.value === 'none'
        ? {}
        : { style: stateToneStyle(compiled.value, stateTone.value) }),
    });
  },
  { flush: 'post' },
);

// 菜单：点页面其它位置收起；打开后焦点落到第一项，键盘用户不必再穿过整个顶栏。
watch(menuOpen, (open) => {
  if (!open) return;
  void nextTick(() => {
    menuAnchor.value?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  });
  const onDocumentClick = (event: MouseEvent): void => {
    const target = event.target;
    if (target instanceof Element && target.closest('.component-editor__menu-anchor') !== null)
      return;
    menuOpen.value = false;
  };
  document.addEventListener('click', onDocumentClick, { once: true });
});

/** 菜单键盘：方向键在项之间循环，Escape 收起并把焦点还给触发按钮。 */
function onMenuKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    menuOpen.value = false;
    menuTrigger.value?.focus();
    return;
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  const items = Array.from(
    (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="menuitem"]'),
  );
  if (items.length === 0) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next =
    event.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
  items[next]?.focus();
}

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

/** 缩放手柄的键盘微调：方向键 1px，按住 Shift 10px。 */
function onStageHandleKeydown(event: KeyboardEvent): void {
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
  previewSize.value = {
    width: clamp(previewSize.value.width + (delta[0] ?? 0), 8, 4096),
    height: clamp(previewSize.value.height + (delta[1] ?? 0), 8, 4096),
  };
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

/** 代码面板高度的上限：给舞台留出至少 160px。 */
const codeHeightMax = computed(() => Math.max(200, (center.value?.clientHeight ?? 600) - 160));

/** 分隔条的键盘调整：上下方向键每次 16px。 */
function onCodeSplitKeydown(event: KeyboardEvent): void {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  event.preventDefault();
  const next = clamp(
    codeHeight.value + (event.key === 'ArrowUp' ? 16 : -16),
    160,
    codeHeightMax.value,
  );
  codeHeight.value = next;
  writeCodeHeight(next);
}
</script>

<template>
  <div v-if="missing !== undefined" class="page ds-page">
    <div class="error-banner" role="alert">
      <span class="error-banner__message">{{ missing }}</span>
      <button
        v-if="missingFix !== undefined"
        type="button"
        class="button button--primary"
        @click="router.push(missingFix.path)"
      >
        {{ missingFix.label }}
      </button>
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
          {{
            framework !== undefined
              ? '原子 · Vue 源码'
              : isolated
                ? '原子 · 隔离代码'
                : templateText !== undefined
                  ? '原子 · 无代码'
                  : '原子'
          }}
        </span>
        <span
          class="component-editor__save"
          aria-live="polite"
          data-component-save-state=""
          :data-state="saveState"
        >
          <span class="component-dot" :data-tone="saveTone" aria-hidden="true" />
          {{ saveText }}
        </span>
        <span v-if="pkg !== undefined" class="component-editor__version">
          {{ `第 ${pkg.revision} 版${draft !== undefined ? ' · 有未发布改动' : ''}` }}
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
        <div v-if="!legacyReadOnly" ref="menuAnchor" class="component-editor__menu-anchor">
          <button
            ref="menuTrigger"
            type="button"
            class="button"
            aria-haspopup="menu"
            :aria-expanded="menuOpen"
            @click="menuOpen = !menuOpen"
          >
            更多
          </button>
          <div
            class="component-editor__menu"
            role="menu"
            :hidden="!menuOpen"
            @keydown="onMenuKeydown"
          >
            <div class="component-editor__menu-group">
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
                v-if="published !== undefined"
                type="button"
                role="menuitem"
                class="component-editor__menu-item"
                @click="
                  menuOpen = false;
                  void showPublishedDiff();
                "
              >
                查看与已发布版本的差异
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
                v-if="framework !== undefined"
                type="button"
                role="menuitem"
                class="component-editor__menu-item"
                @click="
                  menuOpen = false;
                  void useMetricSample();
                "
              >
                以 MetricValue 为起点新建
              </button>
            </div>
            <div class="component-editor__menu-group">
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
        </div>
        <button
          v-if="!legacyReadOnly"
          type="button"
          class="button button--primary component-editor__publish"
          data-component-publish=""
          :data-blocked="errorsCount > 0 ? 'true' : 'false'"
          :title="errorsCount > 0 ? `体检还有 ${errorsCount} 个错误，修完才能发布` : undefined"
          :disabled="busy || saveState === 'conflict'"
          @click="confirmPublish()"
        >
          {{
            errorsCount > 0
              ? `发布（${errorsCount} 个错误待修）`
              : pkg === undefined
                ? '发布'
                : '发布新版本'
          }}
        </button>
      </header>
      <p v-if="legacyReadOnly" class="component-readonly-banner" data-component-readonly="">
        此组件是原生渲染代码（在宿主页面同源执行），编辑入口在 vanilla 案例。这里只读可预览。
      </p>

      <div class="component-editor__workspace">
        <aside
          ref="leftColumn"
          class="component-editor__left"
          aria-label="结构"
          :inert="legacyReadOnly ? true : undefined"
        >
          <div class="component-spec-summary" data-component-summary="">
            <span class="component-spec-summary__item">
              <span class="component-spec-summary__key">可调项</span>
              <span class="component-spec-summary__value">{{ spec.fields.length }}</span>
            </span>
            <span class="component-spec-summary__item">
              <span class="component-spec-summary__key">数据</span>
              <span class="component-spec-summary__value">{{ specDataShapeLabel(spec.data) }}</span>
            </span>
            <span class="component-spec-summary__item">
              <span class="component-spec-summary__key">事件</span>
              <span class="component-spec-summary__value">{{ (spec.events ?? []).length }}</span>
            </span>
            <span class="component-spec-summary__item">
              <span class="component-spec-summary__key">状态外观</span>
              <span class="component-spec-summary__value">
                {{ (spec.statePresetKeys ?? []).length }}
              </span>
            </span>
          </div>
          <section
            v-if="isolated"
            class="component-block component-block--collapsible"
            data-block="isolated"
            data-component-isolated=""
          >
            <button
              type="button"
              class="component-block__toggle"
              :aria-expanded="openBlocks.isolated"
              @click="toggleBlock('isolated')"
            >
              <span class="component-block__chevron" aria-hidden="true">▾</span>
              <span class="component-block__title">运行环境</span>
              <span v-if="!openBlocks.isolated" class="component-block__summary">
                {{ `沙箱运行 · 预置库 ${(spec.isolated?.libraries ?? []).length} 项` }}
              </span>
            </button>
            <div class="component-block__body" :hidden="!openBlocks.isolated">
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
            </div>
          </section>

          <section
            class="component-block component-block--collapsible"
            data-block="data"
            data-component-data=""
          >
            <button
              type="button"
              class="component-block__toggle"
              :aria-expanded="openBlocks.data"
              @click="toggleBlock('data')"
            >
              <span class="component-block__chevron" aria-hidden="true">▾</span>
              <span class="component-block__title">数据</span>
              <span v-if="!openBlocks.data" class="component-block__summary">
                {{ COMPONENT_DATA_OPTIONS.find((item) => item.id === spec.data.kind)?.label ?? '' }}
              </span>
            </button>
            <div class="component-block__body" :hidden="!openBlocks.data">
            <div class="component-choice-list" role="group" aria-label="数据形状">
              <button
                v-for="option in COMPONENT_DATA_OPTIONS"
                :key="option.id"
                type="button"
                class="component-choice"
                :class="{ 'component-choice--active': spec.data.kind === option.id }"
                :aria-pressed="spec.data.kind === option.id"
                :title="option.hint"
                @click="void changeDataShape(option.id)"
              >
                <span class="component-choice__label">{{ option.label }}</span>
                <span class="component-choice__hint">{{ option.hint }}</span>
              </button>
            </div>
            <template v-if="spec.data.kind === 'scalar'">
              <label class="component-row">
                <span class="component-row__label">值的类型</span>
                <select
                  class="field component-input"
                  :value="spec.data.valueType"
                  @change="
                    void changeScalarValueType(
                      ($event.target as HTMLSelectElement).value === 'string' ? 'string' : 'number',
                      $event.target as HTMLSelectElement,
                    )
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
                    :aria-label="`第 ${index + 1} 列的名称`"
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
                    :aria-label="`第 ${index + 1} 列在代码里的名字`"
                    :value="role.id"
                    @change="commitRoleId(index, $event.target as HTMLInputElement)"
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
                <div class="component-sample-table" role="table" aria-label="示例行">
                  <div class="component-sample-table__row component-sample-table__row--head" role="row">
                    <span v-for="role in spec.data.roles" :key="role.id" role="columnheader">
                      {{ role.label }}
                    </span>
                    <span role="columnheader" class="component-sample-table__spacer" />
                  </div>
                  <div
                    v-for="(row, rowIndex) in spec.data.sample"
                    :key="rowIndex"
                    class="component-sample-table__row"
                    role="row"
                  >
                    <input
                      v-for="role in spec.data.roles"
                      :key="role.id"
                      class="field component-input"
                      type="text"
                      :aria-label="`第 ${rowIndex + 1} 行的${role.label}`"
                      :value="sampleCellText(row, role.id)"
                      @change="setSampleCell(rowIndex, role, $event.target as HTMLInputElement)"
                    />
                    <button
                      type="button"
                      class="button component-icon-button"
                      :aria-label="`删除第 ${rowIndex + 1} 行示例`"
                      @click="removeSampleRow(rowIndex)"
                    >
                      ×
                    </button>
                  </div>
                </div>
                <button type="button" class="button component-add" @click="addSampleRow()">
                  + 添加一行
                </button>
                <details class="component-sample-advanced">
                  <summary>直接编辑 JSON</summary>
                  <textarea
                    class="field component-sample"
                    rows="6"
                    spellcheck="false"
                    aria-label="示例行 JSON"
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
                </details>
              </div>
            </template>
            </div>
          </section>

          <section
            class="component-block component-block--collapsible"
            data-block="format"
            data-component-format=""
          >
            <button
              type="button"
              class="component-block__toggle"
              :aria-expanded="openBlocks.format"
              @click="toggleBlock('format')"
            >
              <span class="component-block__chevron" aria-hidden="true">▾</span>
              <span class="component-block__title">读数格式</span>
              <span v-if="!openBlocks.format" class="component-block__summary">
                {{
                  spec.numberFormat === undefined
                    ? '未启用'
                    : `小数位 ${spec.numberFormat.decimals ?? 0}`
                }}
              </span>
            </button>
            <div class="component-block__body" :hidden="!openBlocks.format">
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
                <NumberInput
                  :value="spec.numberFormat.decimals ?? 0"
                  :min="0"
                  :max="6"
                  :step="1"
                  @commit="
                    setSpec({
                      ...spec,
                      numberFormat: {
                        ...spec.numberFormat,
                        decimals: Math.max(0, Math.min(6, Math.trunc($event))),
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
              <ConditionEditor
                :condition="spec.numberFormat.visibleWhen"
                :candidates="formatConditionCandidates"
                @change="setFormatCondition($event)"
              />
            </template>
            </div>
          </section>

          <section
            class="component-block component-block--collapsible"
            data-block="states"
            data-component-states=""
          >
            <button
              type="button"
              class="component-block__toggle"
              :aria-expanded="openBlocks.states"
              @click="toggleBlock('states')"
            >
              <span class="component-block__chevron" aria-hidden="true">▾</span>
              <span class="component-block__title">状态外观</span>
              <span v-if="!openBlocks.states" class="component-block__summary">
                {{ stateChosen.size === 0 ? '由设计器推断' : `已选 ${stateChosen.size} 项` }}
              </span>
            </button>
            <div class="component-block__body" :hidden="!openBlocks.states">
              <p class="component-hint">
                画布上「按分级生成状态」时会改写勾选的样式键：颜色与文本写语义色，开关只在危险时打开。一个都不勾时由设计器按样式键推断；舞台工具栏可以逐个分级预览。
              </p>
              <div class="component-tone-legend">
                <span v-for="tone in COMPONENT_STATE_TONES" :key="tone.id" class="component-tone-chip">
                  <span
                    class="component-dot"
                    :data-tone="COMPONENT_STATE_TONE_DOTS[tone.id]"
                    aria-hidden="true"
                  />
                  {{ tone.label }}
                </span>
              </div>
              <span v-if="stateCandidates.length === 0" class="component-hint">
                没有可参与的样式项：颜色、文本与开关要放在外观类分组里才能参与。
              </span>
              <div v-else class="component-check-list">
                <label v-for="field in stateCandidates" :key="field.key" class="component-check">
                  <input
                    type="checkbox"
                    :checked="stateChosen.has(field.key)"
                    @change="
                      toggleStatePresetKey(field.key, ($event.target as HTMLInputElement).checked)
                    "
                  />
                  <span>{{ field.label }}</span>
                </label>
              </div>
              <p v-if="stateChosen.size >= MAX_STATE_PRESET_KEYS" class="component-hint">
                {{ `最多 ${MAX_STATE_PRESET_KEYS} 项。` }}
              </p>
            </div>
          </section>

          <section
            class="component-block component-block--collapsible"
            data-block="events"
            data-component-events=""
          >
            <button
              type="button"
              class="component-block__toggle"
              :aria-expanded="openBlocks.events"
              @click="toggleBlock('events')"
            >
              <span class="component-block__chevron" aria-hidden="true">▾</span>
              <span class="component-block__title">事件</span>
              <span v-if="!openBlocks.events" class="component-block__summary">
                {{
                  (spec.events ?? []).length === 0
                    ? '还没有事件'
                    : `${(spec.events ?? []).length} 个事件`
                }}
              </span>
            </button>
            <div class="component-block__body" :hidden="!openBlocks.events">
            <div class="component-block__head">
              <span
                v-if="(spec.events ?? []).length === 0 && codeMode === 'template'"
                class="component-hint"
              >
                无代码组件暂不支持触发
              </span>
              <button
                v-if="(spec.events ?? []).length === 0"
                type="button"
                class="button component-add"
                data-component-add-event=""
                @click="addEvent()"
              >
                + 新增事件
              </button>
            </div>
            <template v-if="(spec.events ?? []).length > 0">
              <p class="component-hint">
                组件可以向外派发的事件，进蓝图事件列表；
                {{
                  codeMode === 'framework'
                    ? '代码里用 bsEmit 触发。'
                    : codeMode === 'isolated'
                      ? '代码里用 env.emit 触发。'
                      : codeMode === 'template'
                        ? '无代码组件暂不支持触发，仅供蓝图侧声明。'
                        : '代码里用 emit 触发。'
                }}
              </p>
              <div
                v-for="event in spec.events ?? []"
              :key="event.name"
              class="component-event"
              :data-event="event.name"
            >
              <div class="component-event__head">
                <input
                  class="field component-input component-event__name"
                  type="text"
                  maxlength="40"
                  aria-label="事件名"
                  :value="event.name"
                  @keydown.enter.prevent="commitOnEnter($event)"
                  @change="renameEvent(event, $event.target as HTMLInputElement)"
                />
                <input
                  class="field component-input"
                  type="text"
                  maxlength="16"
                  aria-label="事件标签"
                  :value="event.label"
                  @input="updateEvent(event.name, { ...event, label: ($event.target as HTMLInputElement).value })"
                />
                <button
                  type="button"
                  class="button component-icon-button"
                  :aria-label="`删除事件「${event.label}」`"
                  @click="removeEvent(event.name)"
                >
                  ×
                </button>
              </div>
              <div
                v-for="field in eventPayloadFields(event)"
                :key="field.key"
                class="component-event__payload-row"
              >
                <input
                  class="field component-input component-event__payload-key"
                  type="text"
                  maxlength="40"
                  :aria-label="`负载字段名「${field.key}」`"
                  :value="field.key"
                  @change="renamePayloadKey(event, field.key, $event.target as HTMLInputElement)"
                />
                <select
                  class="field component-input"
                  :value="field.type"
                  @change="
                    updateEvent(
                      event.name,
                      setEventPayloadType(event, field.key, ($event.target as HTMLSelectElement).value as 'number' | 'string' | 'boolean'),
                    )
                  "
                >
                  <option v-for="kind in EVENT_PAYLOAD_KIND_OPTIONS" :key="kind.id" :value="kind.id">
                    {{ kind.label }}
                  </option>
                </select>
                <button
                  type="button"
                  class="button component-icon-button"
                  :aria-label="`删除负载字段「${field.key}」`"
                  @click="updateEvent(event.name, removeEventPayloadField(event, field.key))"
                >
                  ×
                </button>
              </div>
              <div
                v-if="
                  codeMode !== 'template' ||
                  Object.keys(event.payload ?? {}).length < MAX_EVENT_PAYLOAD_KEYS
                "
                class="component-event__actions"
              >
                <button
                  v-if="codeMode !== 'template'"
                  type="button"
                  class="button"
                  :title="`复制触发代码：${eventTriggerSnippet(event, codeMode)}`"
                  @click="copyEventTrigger(event)"
                >
                  复制触发代码
                </button>
                <button
                  v-if="Object.keys(event.payload ?? {}).length < MAX_EVENT_PAYLOAD_KEYS"
                  type="button"
                  class="button component-add"
                  @click="addPayloadToEvent(event)"
                >
                  + 负载字段
                </button>
              </div>
            </div>
            <button type="button" class="button component-add" data-component-add-event="" @click="addEvent()">
              + 新增事件
            </button>
            </template>
            </div>
          </section>

          <section class="component-block" data-block="fields">
            <div class="component-block__head">
              <h3 class="component-block__title">可调项</h3>
              <button
                type="button"
                class="button component-block__manage"
                data-component-manage-sections=""
                @click="openSectionManager()"
              >
                管理分组
              </button>
            </div>
            <p class="component-hint">
              每一项都会出现在检查器里；分组标题右侧是它在代码里的读取前缀，字段行右侧是这一项的完整访问点。
            </p>
            <div
              v-for="group in fieldGroups"
              :key="group.section.id"
              class="component-field-group"
              :data-section="group.section.id"
            >
              <div class="component-field-group__title">
                <span>{{ group.section.label }}</span>
                <span class="component-field-group__prefix">{{ groupPrefix(group.section.target) }}</span>
              </div>
              <template v-for="{ field, index } in group.members" :key="`${field.key}:${index}`">
              <button
                type="button"
                class="component-field"
                draggable="true"
                title="Alt + ↑ / ↓ 在组内移动"
                :data-selected="String(selected === index)"
                :aria-pressed="selected === index"
                :data-component-field="field.key"
                :data-drop="dropTarget?.index === index ? dropTarget.side : undefined"
                @click="selectField(index)"
                @keydown.alt.up.prevent="moveField(index, -1)"
                @keydown.alt.down.prevent="moveField(index, 1)"
                @dragstart="
                  (() => {
                    dragFrom = index;
                    ($event.dataTransfer as DataTransfer | null)?.setData(
                      'text/x-component-field',
                      String(index),
                    );
                  })()
                "
                @dragover.prevent="
                  (() => {
                    const from = dragFrom;
                    // 往下拖落在目标行之后，往上拖落在目标行之前——与 reorder 的插入位置一致。
                    dropTarget =
                      from === undefined || from === index
                        ? undefined
                        : { index, side: from < index ? 'after' : 'before' };
                  })()
                "
                @dragleave="
                  dropTarget?.index === index ? (dropTarget = undefined) : undefined
                "
                @dragend="
                  dragFrom = undefined;
                  dropTarget = undefined;
                "
                @drop.prevent="
                  (() => {
                    const from = Number(
                      ($event.dataTransfer as DataTransfer | null)?.getData('text/x-component-field'),
                    );
                    dragFrom = undefined;
                    dropTarget = undefined;
                    if (Number.isInteger(from) && from !== index) reorder(from, index);
                  })()
                "
              >
                <span class="component-field__glyph" aria-hidden="true">
                  {{ COMPONENT_FIELD_KIND_OPTIONS.find((item) => item.id === field.kind)?.glyph ?? '?' }}
                </span>
                <span class="component-field__label">{{ field.label }}</span>
                <span class="component-field__code">{{ fieldAccess(field) }}</span>
                <span class="component-field__default">{{ defaultSummary(field) }}</span>
                <span
                  v-if="field.visibleWhen !== undefined"
                  class="component-field__when"
                  title="仅在条件满足时显示"
                >
                  条件
                </span>
                <span
                  v-if="fieldFindings.get(index) !== undefined"
                  class="component-field__issue"
                  :data-severity="
                    fieldFindings.get(index)?.some((item) => item.severity === 'error')
                      ? 'error'
                      : 'warning'
                  "
                  :title="
                    fieldFindings
                      .get(index)
                      ?.map((item) => `${item.rule}：${item.message}`)
                      .join('\n')
                  "
                >
                  {{
                    fieldFindings.get(index)?.some((item) => item.severity === 'error')
                      ? '错误'
                      : '警告'
                  }}
                </span>
              </button>
              <div v-if="selected === index" class="component-field-detail">
          <div v-if="selectedField !== undefined" class="component-inspector" :data-component-field-form="selectedField.key">
            <div class="component-inspector__head">
              <button type="button" class="button" @click="selectField(undefined)">收起</button>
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
                  keyNote = KEY_PATTERN.test(($event.target as HTMLInputElement).value)
                    ? ''
                    : '小写字母开头，只用字母和数字（如 fillColor）。'
                "
                @keydown.enter.prevent="commitOnEnter($event)"
                @change="commitFieldKey($event.target as HTMLInputElement)"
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
                    void changeSelectedFieldKind(kind, $event.target as HTMLSelectElement);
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
                <BoundNumberInput
                  :value="selectedField.min"
                  @commit="replaceSelectedField(setBound(selectedField, 'min', $event))"
                />
              </label>
              <label class="component-row">
                <span class="component-row__label">最大值</span>
                <BoundNumberInput
                  :value="selectedField.max"
                  @commit="replaceSelectedField(setBound(selectedField, 'max', $event))"
                />
              </label>
              <label class="component-row">
                <span class="component-row__label">步长</span>
                <BoundNumberInput
                  :value="selectedField.step"
                  @commit="replaceSelectedField(setBound(selectedField, 'step', $event))"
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
            <ConditionEditor
              :condition="selectedField.visibleWhen"
              :candidates="conditionCandidates"
              @change="setSelectedCondition($event)"
            />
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

              </div>
              </template>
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
          <p class="component-hint" role="status" aria-live="polite">{{ announce }}</p>
        </aside>

        <div ref="center" class="component-editor__center">
          <div class="component-center__bar">
            <div class="component-segmented" role="group" aria-label="主区">
              <button
                v-for="option in [
                  { value: 'preview', label: '预览' },
                  { value: 'inspector', label: '检查器' },
                ]"
                :key="option.value"
                type="button"
                class="component-segmented__item"
                :aria-pressed="centerMode === option.value"
                @click="setCenterMode(option.value)"
              >
                {{ option.label }}
              </button>
            </div>
          </div>
          <section v-show="centerMode === 'preview'" class="component-stage">
            <div class="component-stage__toolbar">
              <div class="component-stage__group">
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
              <div class="component-segmented" role="group" aria-label="状态外观">
                <button
                  v-for="option in [
                    { value: 'none', label: '无' },
                    ...COMPONENT_STATE_TONES.map((tone) => ({
                      value: tone.id,
                      label: tone.label,
                    })),
                  ]"
                  :key="option.value"
                  type="button"
                  class="component-segmented__item"
                  :aria-pressed="stateTone === option.value"
                  @click="
                    stateTone =
                      COMPONENT_STATE_TONES.find((tone) => tone.id === option.value)?.id ?? 'none'
                  "
                >
                  {{ option.label }}
                </button>
              </div>
              </div>
              <span class="component-library__spacer" />
              <div class="component-stage__group">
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
              </div>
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
                <button
                  type="button"
                  class="component-stage__handle"
                  aria-label="改变预览尺寸：拖动，或用方向键微调（Shift 保持比例）"
                  title="拖动改变预览尺寸（Shift 保持比例）"
                  @keydown="onStageHandleKeydown"
                  @pointerdown="startSizeDrag"
                />
              </div>
              <p class="component-stage__note" role="status">
                {{ compileError ?? (scale < 1 ? `已缩放到 ${Math.round(scale * 100)}%` : '') }}
              </p>
            </div>
          </section>
          <section
            v-show="centerMode === 'inspector'"
            class="component-inspector-host"
            aria-label="检查器"
            :inert="legacyReadOnly ? true : undefined"
          >
          <div class="component-inspector" data-component-inspector="">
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
                  <NumberInput
                    :value="spec.defaultSize.width"
                    :min="8"
                    :max="4096"
                    :step="1"
                    @commit="setDefaultSizeAxis('width', $event)"
                  />
                  <span>×</span>
                  <NumberInput
                    :value="spec.defaultSize.height"
                    :min="8"
                    :max="4096"
                    :step="1"
                    @commit="setDefaultSizeAxis('height', $event)"
                  />
                </span>
              </label>
              <div v-if="previewCustom" class="component-row">
                <span class="component-row__label">预览尺寸</span>
                <span class="component-inspector__size">
                  <span class="component-hint">
                    {{
                      `预览 ${previewSize.width} × ${previewSize.height} ≠ 默认 ${spec.defaultSize.width} × ${spec.defaultSize.height}`
                    }}
                  </span>
                  <button
                    type="button"
                    class="button"
                    data-component-size-default=""
                    @click="setDefaultSize(previewSize)"
                  >
                    采用预览尺寸
                  </button>
                </span>
              </div>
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
                <span class="component-problems__rule">{{ finding.rule }}</span>
                <span class="component-problems__message">{{ finding.message }}</span>
                <span v-if="findingPath(finding) !== ''" class="component-problems__path">
                  {{ findingPath(finding) }}
                </span>
                <button
                  v-if="findingTarget(finding).kind !== 'general'"
                  type="button"
                  class="button component-problems__locate"
                  @click="locate(finding)"
                >
                  定位
                </button>
                <span v-else class="component-problems__general">整体问题，没有具体位置</span>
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
              tabindex="0"
              aria-orientation="horizontal"
              aria-label="调整代码面板高度：拖动，或用上下方向键"
              :aria-valuemin="160"
              :aria-valuemax="codeHeightMax"
              :aria-valuenow="Math.round(codeHeight)"
              @keydown="onCodeSplitKeydown"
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
            <div v-if="unusedFields.length > 0" class="component-code__unused">
              <span class="component-code__hint">还没在代码里用到（点一下在光标处插入）：</span>
              <button
                v-for="field in unusedFields"
                :key="field.key"
                type="button"
                class="button component-code__unused-item"
                :title="`在光标处插入 ${fieldAccess(field)}`"
                @click="insertFieldAccess(field)"
              >
                {{ fieldAccess(field) }}
              </button>
            </div>
            <div ref="codeHost" class="component-code__host" />
          </section>
        </div>

      </div>
    </div>
    <div
      v-if="sectionManagerOpen"
      class="ds-overlay"
      data-component-section-manager=""
      @click.self="sectionManagerOpen = false"
      @keydown.esc="sectionManagerOpen = false"
    >
      <div class="ds-dialog component-section-manager" role="dialog" aria-modal="true" aria-label="管理分组">
        <h2 class="ds-dialog__title">管理分组</h2>
        <p class="ds-desc">
          内置 6 个分区固定在前；最多可以新建 {{ MAX_CUSTOM_SECTIONS }} 个自己命名的分组，排在后面。
        </p>
        <ul class="component-section-manager__list">
          <li v-for="section in sectionOptions" :key="section.id" class="component-section-manager__item">
            <span class="component-section-manager__label">{{ section.label }}</span>
            <span class="component-section-manager__meta">
              {{ section.target === 'props' ? '结构类' : '外观类' }}
              {{ section.advanced === true ? '· 高级（默认收起）' : section.collapsed === true ? '· 默认收起' : '' }}
            </span>
            <span class="component-section-manager__prefix">{{ groupPrefix(section.target) }}</span>
            <template v-if="section.custom === true">
              <button
                type="button"
                class="button component-icon-button"
                :aria-label="`编辑分组「${section.label}」`"
                :title="`编辑分组「${section.label}」`"
                @click="beginEditCustomSection(section.id)"
              >
                编辑
              </button>
              <button
                type="button"
                class="button component-icon-button"
                :aria-label="`删除分组「${section.label}」`"
                :title="`删除分组「${section.label}」`"
                @click="removeCustomSection(section.id)"
              >
                ×
              </button>
            </template>
          </li>
        </ul>
        <div
          v-if="editingSectionId !== undefined || (spec.customSections ?? []).length < MAX_CUSTOM_SECTIONS"
          class="component-section-manager__new"
        >
          <input
            v-model="newSectionLabel"
            class="field component-input"
            type="text"
            maxlength="32"
            :placeholder="editingSectionId === undefined ? '新分组名称' : '分组名称'"
            aria-label="新分组名称"
            @keydown.enter="saveCustomSectionEdit()"
          />
          <div class="component-choice-list" role="group" aria-label="新分组落点">
            <button
              type="button"
              class="component-choice"
              :class="{ 'component-choice--active': newSectionTarget === 'props' }"
              :aria-pressed="newSectionTarget === 'props'"
              @click="newSectionTarget = 'props'"
            >
              结构类
            </button>
            <button
              type="button"
              class="component-choice"
              :class="{ 'component-choice--active': newSectionTarget === 'style' }"
              :aria-pressed="newSectionTarget === 'style'"
              @click="newSectionTarget = 'style'"
            >
              外观类
            </button>
          </div>
          <p class="component-hint">
            这一组里的可调项在代码里写作 <code>{{ groupPrefix(newSectionTarget) }}名字</code>。
          </p>
          <label class="component-check">
            <input v-model="newSectionAdvanced" type="checkbox" />
            高级分组（检查器里默认收起，仅在展开后可见）
          </label>
          <button type="button" class="button button--primary" @click="saveCustomSectionEdit()">
            {{ editingSectionId === undefined ? '新建分组' : '保存修改' }}
          </button>
          <button
            v-if="editingSectionId !== undefined"
            type="button"
            class="button"
            @click="cancelCustomSectionEdit()"
          >
            取消
          </button>
        </div>
        <div class="ds-dialog__actions">
          <button type="button" class="button" @click="sectionManagerOpen = false">完成</button>
        </div>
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
