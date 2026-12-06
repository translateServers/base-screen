import type { ScreenJsonObject, ScreenLevelTone, ScreenSize } from 'base-screen/contracts';
import type {
  BaseScreenAuthoringFinding,
  BaseScreenMaterialSpec,
  BaseScreenMaterialSpecData,
  BaseScreenMaterialSpecEvent,
  BaseScreenMaterialSpecField,
  BaseScreenMaterialSpecNumberFormat,
  BaseScreenMaterialSpecRole,
  BaseScreenMaterialSpecVisibleWhen,
} from 'base-screen/plugins';
import { createAppShell } from '../components/app-shell';
import { showToast } from '../components/toast';
import { el } from '../lib/dom';
import { trapModalFocus } from '../lib/modal-focus';
import { goToAtomicComponent, goToComponents, goToEdit } from '../lib/navigation';
import type { Route, ViewModule } from '../router';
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
  type ComponentSectionOption,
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
  fieldCompletionGroups,
  fieldInsertion,
  fieldReferenceRewrites,
  findingTarget,
  ISOLATED_CONTEXT_COMPLETIONS,
  isIsolatedComponentSource,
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
import type { ComponentDraftShape, OnlineMaterialPackageShape } from '../types';

/**
 * 原子组件编辑器：全页三栏 + 底部代码面板。
 *
 * - 左栏「结构」：数据形状、读数格式、可调项列表（按检查器分组、可拖动排序）；
 * - 中栏「预览」：可拖拽改尺寸的实时预览，四态 / 背景 / 缩放切换，下方是 CodeMirror 代码面板；
 * - 右栏「检查器」：选中可调项时编辑它的定义；否则按编译出的描述符呈现检查器，并直接改默认值。
 *
 * 改动自动存为草稿，不影响已发布版本；「发布」先体检，再写在线物料包并热刷新。
 * L2 模板物料（规格带 `template`）没有渲染代码：底部面板换成模板 JSON，体检的 TPL 结论定位到这里。
 * L3 隔离代码组件（规格带 `isolated`）：底部面板是组件代码（导出 `create(env)`），预览跑在沙箱里；
 * 发布前在沙箱里试运行，再经审核视图（代码差异、试运行画面、预置库、事件）确认。
 * 规格词汇（section / kind / visibleWhen …）不出现在界面上，作者用语见 `component-library.ts`。
 */
type Field = BaseScreenMaterialSpecField;
type DiffLine = { readonly kind: 'same' | 'add' | 'remove'; readonly text: string };

/** 编译出的检查器字段里本页用到的部分（结构类型：只读，不依赖描述符的完整形状）。 */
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
type Backdrop = 'dark' | 'light' | 'screen';
type SaveState = 'clean' | 'dirty' | 'saving' | 'saved' | 'failed' | 'conflict';
type BlockKey = 'isolated' | 'data' | 'events' | 'format' | 'states';

const AUTOSAVE_DELAY = 1200;
const REFRESH_DELAY = 500;
const CODE_HEIGHT_KEY = 'base-screen.host.component-editor.code-height';
const KEY_PATTERN = /^[a-z][A-Za-z0-9]{0,39}$/;
/** 草稿还没落库的状态：离开 / 刷新前都要先处理。 */
const UNSAVED_STATES: readonly SaveState[] = ['dirty', 'saving', 'failed', 'conflict'];

export const componentAtomicEditView: ViewModule = {
  mount(container, route: Route): () => void {
    const main = el('div', { class: 'shell__main component-editor-host' });
    container.append(createAppShell(main, 'components').root);
    const controller = new AbortController();
    const routeType = route.name === 'component-atomic' ? route.type : undefined;
    const template =
      ATOMIC_COMPONENT_TEMPLATES.find((item) => item.id === readHashParam('template')) ??
      ATOMIC_COMPONENT_TEMPLATES[0]!;

    // ———————— 状态 ————————
    let type = '';
    let spec: BaseScreenMaterialSpec = template.build('host.online.pending').spec;
    let renderBody = '';
    /** L2 模板的 JSON 文本；undefined 表示这是代码物料。组件的形态在打开时定下，页面内不切换。 */
    let templateText: string | undefined;
    /** L3 隔离代码组件：`renderBody` 是组件代码全文，只在沙箱里运行。打开时定下，页面内不切换。 */
    let isolated = false;
    let pkg: OnlineMaterialPackageShape | undefined;
    let draft: ComponentDraftShape | undefined;
    let published: AtomicComponentSource | undefined;
    let references: AtomicComponentItem['references'] = [];
    let saveState: SaveState = 'clean';
    let savedAt: Date | undefined;
    let findings: readonly BaseScreenAuthoringFinding[] = [];
    let selected: number | undefined;
    let previewMode: PreviewDataMode = 'ready';
    /** 主区频道：预览（舞台）或检查器（使用者看到的检查器）。入参定义只在左栏一处。 */
    let centerMode: 'preview' | 'inspector' = 'preview';
    /** 舞台上的状态外观预览：'none' 表示不套用状态外观（组件自己的默认值）。 */
    let stateTone: ScreenLevelTone | 'none' = 'none';
    let backdrop: Backdrop = 'screen';
    let zoom: 'fit' | 'actual' = 'fit';
    let previewSize: ScreenSize = { ...spec.defaultSize };
    let compiled: CompiledPreview | undefined;
    let compileError: string | undefined;
    let busy = false;
    let disposed = false;
    let saveTimer: number | undefined;
    let refreshTimer: number | undefined;
    let refreshToken = 0;
    let menuOpen = false;
    let problemsOpen = false;
    let previousErrors = 0;
    let code: CodeEditorHandle | undefined;
    let codeHeight = readCodeHeight();
    let sectionManagerOpen = false;
    let sectionManagerOverlay: HTMLElement | undefined;
    let sectionManagerRelease: (() => void) | undefined;
    let editingSectionId: string | undefined;
    /** 作者已经确认「带着未保存的改动离开」，之后的离开不再重复问。 */
    let leaveApproved = false;
    /** 左栏折叠状态：首屏只留「数据 + 可调项」，其余按当前规格决定展开还是折叠。 */
    const openBlocks: Record<BlockKey, boolean> = {
      isolated: false,
      data: true,
      events: (spec.events ?? []).length > 0,
      format: spec.numberFormat !== undefined,
      states: (spec.statePresetKeys ?? []).length > 0,
    };
    /** 每个可折叠块当前挂载的开关回调：折叠 / 展开只改这一块，不重建整栏。 */
    const blockSync = new Map<BlockKey, (open: boolean) => void>();
    /** 字段行按可调项下标索引：体检角标与拖拽落点只改行内属性，不重建整栏。 */
    let fieldRows = new Map<number, HTMLElement>();
    let dragFrom: number | undefined;
    let dropTarget: { readonly index: number; readonly side: 'before' | 'after' } | undefined;

    /** 内置 6 项 + 当前规格自定义分组，每次调用都按当前 spec 重新算。 */
    const sectionOptions = (): readonly ComponentSectionOption[] => componentSectionOptions(spec);
    /** 代码面板当前形态（复制触发代码用得到）：组件的形态打开时定下，页面内不切换。 */
    const codeMode = (): 'render' | 'isolated' | 'template' =>
      templateText !== undefined ? 'template' : isolated ? 'isolated' : 'render';
    /** 访问点形态：L2 模板的绑定表达式与 L1 同形。 */
    const accessMode = (): 'render' | 'isolated' => (isolated ? 'isolated' : 'render');

    // ———————— 骨架 ————————
    const back = el('button', {
      class: 'button component-editor__back',
      text: '← 组件库',
      attrs: { type: 'button' },
      on: { click: () => void leave(goToComponents) },
    });
    const nameInput = el('input', {
      class: 'component-editor__name',
      attrs: { type: 'text', 'aria-label': '组件名称', maxlength: '64', 'data-component-name': '' },
    });
    nameInput.addEventListener('input', () => {
      spec = { ...spec, name: nameInput.value };
      changed({ left: false, right: selected === undefined });
    });
    const saveDot = el('span', { class: 'component-dot', attrs: { 'aria-hidden': 'true' } });
    const saveText = el('span');
    const saveBadge = el(
      'span',
      {
        class: 'component-editor__save',
        attrs: { 'aria-live': 'polite', 'data-component-save-state': '' },
      },
      [saveDot, saveText],
    );
    const versionBadge = el('span', { class: 'component-editor__version' });
    const problemsButton = el('button', {
      class: 'button component-editor__problems-toggle',
      attrs: { type: 'button', 'aria-expanded': 'false', 'data-component-problems': '' },
      on: {
        click: () => {
          problemsOpen = !problemsOpen;
          renderProblems();
        },
      },
    });
    const menuButton = el('button', {
      class: 'button',
      text: '更多',
      attrs: { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
      on: {
        click: () => {
          menuOpen = !menuOpen;
          renderMenu();
          // 打开后焦点落到第一项：键盘用户不必再穿过整个顶栏。
          if (menuOpen) menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
        },
      },
    });
    const menu = el('div', { class: 'component-editor__menu', attrs: { role: 'menu' } });
    menu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        menuOpen = false;
        renderMenu();
        menuButton.focus();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
      if (items.length === 0) return;
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next =
        event.key === 'ArrowDown'
          ? (at + 1) % items.length
          : (at - 1 + items.length) % items.length;
      items[next]?.focus();
    });
    const kindBadge = el('span', {
      class: 'ds-badge component-badge component-badge--atomic',
      text: '原子',
    });
    const publishButton = el('button', {
      class: 'button button--primary component-editor__publish',
      text: '发布',
      attrs: { type: 'button', 'data-component-publish': '' },
      on: { click: () => void confirmPublish() },
    });
    const topbar = el('header', { class: 'component-editor__topbar' }, [
      back,
      nameInput,
      kindBadge,
      saveBadge,
      versionBadge,
      el('span', { class: 'component-library__spacer' }),
      problemsButton,
      el('div', { class: 'component-editor__menu-anchor' }, [menuButton, menu]),
      publishButton,
    ]);

    const left = el('aside', { class: 'component-editor__left', attrs: { 'aria-label': '结构' } });
    /** 主区频道条：预览 / 检查器是整个主区的两种读法。 */
    const centerBar = el('div', { class: 'component-center__bar' });
    /** 检查器频道的容器：使用者看到的检查器居中成一张卡片，不再是右栏窄条。 */
    const inspectorHost = el('section', {
      class: 'component-inspector-host',
      attrs: { 'aria-label': '检查器' },
    });
    /** 重排后的读屏播报：拖拽没有可见的落点结果，靠这条告诉作者字段去了哪儿。 */
    const announce = el('p', {
      class: 'component-hint',
      attrs: { role: 'status', 'aria-live': 'polite' },
    });

    const stageFrame = el('div', { class: 'component-stage__frame' });
    const stageBox = el('div', {
      class: 'component-stage__box',
      attrs: { 'data-component-preview': '' },
    });
    const stageMount = el('div', { class: 'component-stage__mount' });
    const sizeHandle = el('button', {
      class: 'component-stage__handle',
      attrs: {
        type: 'button',
        'aria-label': '改变预览尺寸：拖动，或用方向键微调（Shift 保持比例）',
        title: '拖动改变预览尺寸（Shift 保持比例）',
      },
    });
    const sizeLabel = el('span', { class: 'component-stage__size' });
    const previewNote = el('p', { class: 'component-stage__note', attrs: { role: 'status' } });
    stageBox.append(stageMount, sizeHandle);
    stageFrame.append(stageBox, previewNote);
    const stageToolbar = el('div', { class: 'component-stage__toolbar' });
    const stage = el('section', { class: 'component-stage' }, [stageToolbar, stageFrame]);

    const codeHost = el('div', { class: 'component-code__host' });
    const codeSplit = el('div', {
      class: 'component-code__split',
      attrs: {
        role: 'separator',
        tabindex: '0',
        'aria-orientation': 'horizontal',
        'aria-label': '调整代码面板高度：拖动，或用上下方向键',
      },
    });
    const codeHead = el('div', { class: 'component-code__head' }, [
      el('strong', { text: '渲染代码' }),
      el('span', {
        class: 'component-code__hint',
        text: '只在 root 里绘制 · Ctrl/⌘+S 保存草稿 · Ctrl/⌘+Enter 刷新预览',
      }),
    ]);
    /** 「还没在代码里用到」芯片行：新建字段不再自动插码，改成在这里点一下才插。 */
    const unusedHost = el('div', { class: 'component-code__unused' });
    const codePanel = el('section', { class: 'component-code' }, [
      codeSplit,
      codeHead,
      unusedHost,
      codeHost,
    ]);
    codePanel.style.height = `${codeHeight}px`;
    const problems = el('section', {
      class: 'component-problems',
      attrs: { 'aria-label': '体检结论', 'data-component-problem-list': '' },
    });
    const center = el('div', { class: 'component-editor__center' }, [
      centerBar,
      stage,
      inspectorHost,
      problems,
      codePanel,
    ]);
    const workspace = el('div', { class: 'component-editor__workspace' }, [left, center]);
    const page = el('div', { class: 'component-editor' }, [topbar, workspace]);
    main.append(page);

    // ———————— 改动管线 ————————

    const source = (): AtomicComponentSource =>
      templateText === undefined
        ? { spec, renderBody }
        : {
            // 不合法的 JSON 原样交给规格解析：体检会如实报「template 不是对象」，不阻止继续编辑。
            spec: {
              ...spec,
              template: readTemplateText(templateText).value as NonNullable<
                BaseScreenMaterialSpec['template']
              >,
            },
            renderBody: '',
          };

    /** 一次改动：标脏 → 排草稿保存 → 排预览与体检；按需重画左右栏（正在输入的那一栏不重画）。 */
    const changed = (options: { readonly left: boolean; readonly right: boolean }): void => {
      if (options.left) renderLeft();
      if (options.right) renderRight();
      saveState = 'dirty';
      renderSaveBadge();
      renderUnused();
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => void saveDraft(), AUTOSAVE_DELAY);
      scheduleRefresh();
    };

    const scheduleRefresh = (delay = REFRESH_DELAY): void => {
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => void refresh(), delay);
    };

    const refresh = async (): Promise<void> => {
      const token = ++refreshToken;
      const current = source();
      const [nextCompiled, nextFindings] = await Promise.all([
        compilePreview(current),
        auditAtomicComponent(current),
      ]);
      if (disposed || token !== refreshToken) return;
      findings = nextFindings;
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
        findings = [...findings, ...runtime];
      }
      if (nextCompiled.ok) {
        compiled = nextCompiled.value;
        compileError = undefined;
      } else {
        compileError = nextCompiled.message;
      }
      // 从没有错误变成有错误时自动展开体检结论：问题不该默认收起。
      const errors = findings.filter((item) => item.severity === 'error').length;
      if (errors > 0 && previousErrors === 0) problemsOpen = true;
      previousErrors = errors;
      paintPreview();
      syncFieldIssues();
      renderProblems();
      renderSaveBadge();
      renderUnused();
      if (selected === undefined) renderRight();
    };

    const saveDraft = async (): Promise<void> => {
      window.clearTimeout(saveTimer);
      if (saveState !== 'dirty' || type === '') return;
      saveState = 'saving';
      renderSaveBadge();
      const result = await saveAtomicDraft({
        type,
        source: source(),
        revision: draft?.revision ?? 0,
      });
      if (disposed) return;
      if (!result.ok) {
        saveState = result.code === 'REVISION_CONFLICT' ? 'conflict' : 'failed';
        renderSaveBadge();
        renderMenu();
        if (saveState === 'failed') {
          // 网络抖动：5 秒后重试一次；期间的新改动会让它重新变成「有改动」。
          saveTimer = window.setTimeout(() => {
            if (saveState !== 'failed') return;
            saveState = 'dirty';
            void saveDraft();
          }, 5000);
        }
        return;
      }
      draft = result.value;
      savedAt = new Date();
      // 别的改动在保存期间进来了：保持「有改动」，下一轮再存。
      saveState = saveState === 'saving' ? 'saved' : saveState;
      if (routeType === undefined && !window.location.hash.endsWith(encodeURIComponent(type))) {
        // 新建的组件第一次落库：地址换成它自己的，刷新后仍能回到这里（不触发路由重挂）。
        history.replaceState(null, '', `#/components/atomic/${encodeURIComponent(type)}`);
      }
      renderSaveBadge();
      renderMenu();
    };

    /**
     * 离开前把草稿落库；落不进去（失败 / 冲突）就问作者是否仍然离开，不再无声丢改动。
     */
    const guardLeave = async (): Promise<boolean> => {
      if (leaveApproved) return true;
      if (saveState === 'dirty' || saveState === 'saving') await saveDraft();
      if (!UNSAVED_STATES.includes(saveState)) return true;
      const ok = await confirmDialog({
        title: '草稿还没保存成功',
        lines: [
          saveState === 'conflict'
            ? '草稿已被其他会话修改，当前改动没有保存。'
            : '草稿保存失败，当前改动没有保存。',
          '现在离开会丢失这些改动。',
        ],
        confirm: '仍然离开',
        danger: true,
      });
      if (ok) leaveApproved = true;
      return ok;
    };

    const leave = async (go: () => void): Promise<void> => {
      if (await guardLeave()) go();
    };

    /** 冲突态的重新载入：会覆盖这里未保存的改动，先问一次。 */
    const reloadPage = async (): Promise<void> => {
      const ok = await confirmDialog({
        title: '重新载入会丢弃当前改动',
        lines: ['草稿已被其他会话修改；重新载入会用服务器上的版本覆盖你在这里的改动。'],
        confirm: '重新载入',
        danger: true,
      });
      if (!ok) return;
      leaveApproved = true;
      window.location.reload();
    };

    // ———————— 顶栏 ————————

    const renderSaveBadge = (): void => {
      const text: Record<SaveState, string> = {
        clean: pkg === undefined ? '未发布' : draft === undefined ? '已发布' : '有未发布改动',
        dirty: '有改动…',
        saving: '保存中…',
        saved: `草稿已保存 ${savedAt?.toLocaleTimeString() ?? ''}`.trim(),
        failed: '草稿保存失败，稍后重试',
        conflict: '已被其他会话修改，请重新载入',
      };
      /** 状态圆点的色调：文字已经说明状态，颜色只是辅助。 */
      const tone: Record<SaveState, 'ok' | 'warning' | 'error' | 'busy'> = {
        clean: 'ok',
        dirty: 'busy',
        saving: 'busy',
        saved: 'ok',
        failed: 'error',
        conflict: 'error',
      };
      saveText.textContent = text[saveState];
      saveDot.dataset.tone = tone[saveState];
      saveBadge.dataset.state = saveState;
      versionBadge.hidden = pkg === undefined;
      versionBadge.textContent =
        pkg === undefined
          ? ''
          : `第 ${pkg.revision} 版${draft !== undefined ? ' · 有未发布改动' : ''}`;
      const errors = findings.filter((item) => item.severity === 'error').length;
      publishButton.disabled = busy || saveState === 'conflict';
      publishButton.dataset.blocked = errors > 0 ? 'true' : 'false';
      publishButton.title = errors > 0 ? `体检还有 ${errors} 个错误，修完才能发布` : '';
      publishButton.textContent =
        errors > 0 ? `发布（${errors} 个错误待修）` : pkg === undefined ? '发布' : '发布新版本';
    };

    const renderMenu = (): void => {
      menuButton.setAttribute('aria-expanded', String(menuOpen));
      menu.hidden = !menuOpen;
      const regular: HTMLElement[] = [
        menuItem('复制为新组件', () => void duplicate()),
        ...(pkg === undefined
          ? []
          : [
              menuItem(
                pkg.manifest.libraryVisible === false ? '上架' : '下架',
                () => void toggleVisibility(),
              ),
            ]),
        ...(published === undefined
          ? []
          : [menuItem('查看与已发布版本的差异', () => void showPublishedDiff())]),
        ...(pkg !== undefined && draft !== undefined
          ? [menuItem('放弃改动，回到已发布版本', () => void discard())]
          : []),
        ...(saveState === 'conflict' ? [menuItem('重新载入', () => void reloadPage())] : []),
      ];
      menu.replaceChildren(
        el('div', { class: 'component-editor__menu-group' }, regular),
        el('div', { class: 'component-editor__menu-group' }, [
          menuItem('删除组件', () => void remove(), true),
        ]),
      );
    };

    const menuItem = (text: string, run: () => void, danger = false): HTMLElement =>
      el('button', {
        class: `component-editor__menu-item${danger ? ' component-editor__menu-item--danger' : ''}`,
        text,
        attrs: { type: 'button', role: 'menuitem' },
        on: {
          click: () => {
            menuOpen = false;
            renderMenu();
            run();
          },
        },
      });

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

    const renderProblems = (): void => {
      const errors = findings.filter((item) => item.severity === 'error').length;
      const warnings = findings.length - errors;
      problemsButton.textContent =
        findings.length === 0 ? '体检通过' : `体检 ${errors} 错误 · ${warnings} 警告`;
      problemsButton.dataset.tone = errors > 0 ? 'error' : warnings > 0 ? 'warning' : 'ok';
      problemsButton.setAttribute('aria-expanded', String(problemsOpen));
      problems.hidden = !problemsOpen;
      problems.replaceChildren(
        el('div', { class: 'component-problems__head' }, [
          el('strong', { text: '体检' }),
          el('span', {
            text:
              findings.length === 0 ? '符合组件范式，可以发布。' : '错误会阻止发布，警告只提示。',
          }),
          el('button', {
            class: 'button',
            text: '收起',
            attrs: { type: 'button' },
            on: {
              click: () => {
                problemsOpen = false;
                renderProblems();
              },
            },
          }),
        ]),
        el(
          'ul',
          { class: 'component-problems__list' },
          findings.map((finding) => {
            const path = findingPath(finding);
            return el(
              'li',
              { class: 'component-problems__item', attrs: { 'data-severity': finding.severity } },
              [
                el('span', {
                  class: 'component-problems__severity',
                  text: finding.severity === 'error' ? '错误' : '警告',
                }),
                el('span', { class: 'component-problems__rule', text: finding.rule }),
                el('span', { class: 'component-problems__message', text: finding.message }),
                ...(path === ''
                  ? []
                  : [el('span', { class: 'component-problems__path', text: path })]),
                findingTarget(finding).kind === 'general'
                  ? el('span', {
                      class: 'component-problems__general',
                      text: '整体问题，没有具体位置',
                    })
                  : el('button', {
                      class: 'button component-problems__locate',
                      text: '定位',
                      attrs: { type: 'button' },
                      on: { click: () => locate(finding) },
                    }),
              ],
            );
          }),
        ),
      );
    };

    const toggleBlock = (key: BlockKey): void => {
      openBlocks[key] = !openBlocks[key];
      blockSync.get(key)?.(openBlocks[key]);
    };

    /** 定位到某个块之前先把它展开：折叠起来的块滚不过去。 */
    const revealBlock = (key: BlockKey): void => {
      if (openBlocks[key]) return;
      openBlocks[key] = true;
      blockSync.get(key)?.(true);
    };

    const locate = (finding: BaseScreenAuthoringFinding): void => {
      const target = findingTarget(finding);
      switch (target.kind) {
        case 'field':
          if (target.index < spec.fields.length) {
            selected = target.index;
            renderLeft();
            renderRight();
          }
          return;
        case 'code': {
          code?.focus();
          codePanel.scrollIntoView({ block: 'nearest' });
          return;
        }
        case 'data':
          revealBlock('data');
          left.querySelector('[data-component-data]')?.scrollIntoView({ block: 'start' });
          return;
        case 'format':
          revealBlock('format');
          left.querySelector('[data-component-format]')?.scrollIntoView({ block: 'start' });
          return;
        default:
          selected = undefined;
          renderRight();
      }
    };

    // ———————— 左栏：结构 ————————

    const renderLeft = (): void => {
      blockSync.clear();
      fieldRows = new Map();
      dragFrom = undefined;
      dropTarget = undefined;
      left.replaceChildren(
        renderSpecSummary(),
        ...(isolated ? [renderIsolatedBlock()] : []),
        renderDataBlock(),
        renderEventsBlock(),
        renderFormatBlock(),
        renderStateBlock(),
        renderFieldList(),
        announce,
      );
    };

    /** 左栏顶部的规格摘要：可调项 / 数据形状 / 事件 / 状态外观各一个读数。 */
    const renderSpecSummary = (): HTMLElement => {
      const item = (key: string, value: string): HTMLElement =>
        el('span', { class: 'component-spec-summary__item' }, [
          el('span', { class: 'component-spec-summary__key', text: key }),
          el('span', { class: 'component-spec-summary__value', text: value }),
        ]);
      return el(
        'div',
        { class: 'component-spec-summary', attrs: { 'data-component-summary': '' } },
        [
          item('可调项', String(spec.fields.length)),
          item('数据', specDataShapeLabel(spec.data)),
          item('事件', String((spec.events ?? []).length)),
          item('状态外观', String((spec.statePresetKeys ?? []).length)),
        ],
      );
    };

    /** L3：运行环境——说明沙箱的限制，勾选要用的宿主预置库。 */
    const renderIsolatedBlock = (): HTMLElement => {
      const { block, body, setOpen } = collapsibleBlock({
        title: '运行环境',
        block: 'isolated',
        hook: 'data-component-isolated',
        open: openBlocks.isolated,
        summary: `沙箱运行 · 预置库 ${(spec.isolated?.libraries ?? []).length} 项`,
        onToggle: () => toggleBlock('isolated'),
      });
      blockSync.set('isolated', setOpen);
      body.append(
        el('p', {
          class: 'component-hint',
          text: '代码只在沙箱 iframe 里运行：不能联网、不能读写页面和浏览器存储；数据和可调项由页面注入，事件用 env.emit 派发。',
        }),
      );
      const chosen = new Set(spec.isolated?.libraries ?? []);
      const names = listIsolatedLibraryNames();
      body.append(
        row(
          '预置库',
          el(
            'div',
            { class: 'component-check-list' },
            names.length === 0
              ? [el('span', { class: 'component-hint', text: '宿主没有提供预置库' })]
              : names.map((name) =>
                  checkbox(name, chosen.has(name), (checked) => {
                    const next = new Set(chosen);
                    if (checked) next.add(name);
                    else next.delete(name);
                    spec = {
                      ...spec,
                      isolated: { libraries: names.filter((item) => next.has(item)) },
                    };
                    changed({ left: true, right: false });
                  }),
                ),
          ),
        ),
      );
      return block;
    };

    /** 换数据形状会丢掉已配的列与示例数据：当前形状已改过时先问一次。 */
    const changeDataShape = async (kind: BaseScreenMaterialSpecData['kind']): Promise<void> => {
      const data = spec.data;
      if (data.kind === kind) return;
      if (JSON.stringify(data) !== JSON.stringify(defaultData(data.kind))) {
        const label = COMPONENT_DATA_OPTIONS.find((item) => item.id === kind)?.label ?? kind;
        const ok = await confirmDialog({
          title: `把数据形状换成「${label}」`,
          lines: ['当前已配置的列与示例数据会被新形状的默认值替换。', '这一步不能撤销。'],
          confirm: '仍然更换',
          danger: true,
        });
        if (!ok) return;
      }
      spec = { ...spec, data: defaultData(kind) };
      changed({ left: true, right: true });
    };

    /** 换值类型会重置示例值：示例值已改过时先问一次，取消则把下拉恢复原值。 */
    const changeScalarValueType = async (
      valueType: 'number' | 'string',
      control: HTMLSelectElement,
    ): Promise<void> => {
      const data = spec.data;
      if (data.kind !== 'scalar' || data.valueType === valueType) return;
      if (JSON.stringify(data) !== JSON.stringify(defaultData('scalar'))) {
        const ok = await confirmDialog({
          title: `把值的类型换成${valueType === 'string' ? '文字' : '数字'}`,
          lines: ['示例值会换成新类型的初值。', '这一步不能撤销。'],
          confirm: '仍然更换',
          danger: true,
        });
        if (!ok) {
          control.value = data.valueType;
          return;
        }
      }
      spec = {
        ...spec,
        data: { kind: 'scalar', valueType, sample: valueType === 'string' ? '示例' : 0 },
      };
      changed({ left: true, right: false });
    };

    const renderDataBlock = (): HTMLElement => {
      const data = spec.data;
      const shape = COMPONENT_DATA_OPTIONS.find((item) => item.id === data.kind);
      const { block, body, setOpen } = collapsibleBlock({
        title: '数据',
        block: 'data',
        hook: 'data-component-data',
        open: openBlocks.data,
        summary: shape?.label ?? '',
        onToggle: () => toggleBlock('data'),
      });
      blockSync.set('data', setOpen);
      body.append(
        el(
          'div',
          { class: 'component-choice-list', attrs: { role: 'group', 'aria-label': '数据形状' } },
          COMPONENT_DATA_OPTIONS.map((option) =>
            el(
              'button',
              {
                class: 'component-choice',
                attrs: {
                  type: 'button',
                  'aria-pressed': String(data.kind === option.id),
                },
                on: { click: () => void changeDataShape(option.id) },
              },
              [
                el('span', { class: 'component-choice__label', text: option.label }),
                el('span', { class: 'component-choice__hint', text: option.hint }),
              ],
            ),
          ),
        ),
      );
      if (data.kind === 'scalar') {
        const valueTypeSelect = select(
          [
            { value: 'number', label: '数字' },
            { value: 'string', label: '文字' },
          ],
          data.valueType,
          (value) =>
            void changeScalarValueType(value === 'string' ? 'string' : 'number', valueTypeSelect),
        );
        body.append(
          row('值的类型', valueTypeSelect),
          row(
            '示例值',
            textInput(String(data.sample), (value) => {
              spec = {
                ...spec,
                data: {
                  kind: 'scalar',
                  valueType: data.valueType,
                  sample: data.valueType === 'number' ? Number(value) : value,
                },
              };
              changed({ left: false, right: false });
            }),
          ),
        );
      }
      if (data.kind === 'rows') {
        body.append(renderRoles(data), renderRowsSample(data));
      }
      return block;
    };

    // ———————— 左栏：事件 ————————

    const renderEventsBlock = (): HTMLElement => {
      const events = spec.events ?? [];
      const { block, body, setOpen } = collapsibleBlock({
        title: '事件',
        block: 'events',
        hook: 'data-component-events',
        open: openBlocks.events,
        summary: events.length === 0 ? '还没有事件' : `${events.length} 个事件`,
        onToggle: () => toggleBlock('events'),
      });
      blockSync.set('events', setOpen);
      const mode = codeMode();
      body.append(
        el('p', {
          class: 'component-hint',
          text: `组件可以向外派发的事件，进蓝图事件列表；${
            mode === 'isolated'
              ? '代码里用 env.emit 触发。'
              : mode === 'template'
                ? '无代码组件暂不支持触发，仅供蓝图侧声明。'
                : '代码里用 emit 触发。'
          }`,
        }),
      );
      for (const event of events) {
        body.append(renderEventRow(event, mode));
      }
      body.append(
        el('button', {
          class: 'button component-add',
          text: '+ 新增事件',
          attrs: { type: 'button', 'data-component-add-event': '' },
          on: { click: () => addEvent() },
        }),
      );
      return block;
    };

    const renderEventRow = (
      event: BaseScreenMaterialSpecEvent,
      mode: 'render' | 'isolated' | 'template',
    ): HTMLElement => {
      const wrapper = el('div', { class: 'component-event', attrs: { 'data-event': event.name } });
      const nameInput = el('input', {
        class: 'field component-input component-event__name',
        attrs: {
          type: 'text',
          maxlength: '40',
          'aria-label': '事件名',
        },
      });
      nameInput.value = event.name;
      nameInput.addEventListener('blur', () => void renameEvent(event, nameInput));
      nameInput.addEventListener('keydown', (keyEvent) => {
        if (keyEvent.key !== 'Enter') return;
        keyEvent.preventDefault();
        // 回车提交放在 keyup：同一串按键不会顺带「确认」刚弹出的引用同步对话框。
        nameInput.addEventListener('keyup', () => nameInput.blur(), { once: true });
      });
      const label = textInput(event.label, (value) =>
        updateEvent(event.name, { ...event, label: value }, false),
      );
      label.maxLength = 16;
      label.setAttribute('aria-label', '事件标签');
      const head = el('div', { class: 'component-event__head' }, [
        nameInput,
        label,
        el('button', {
          class: 'button component-icon-button',
          text: '×',
          attrs: { type: 'button', 'aria-label': `删除事件「${event.label}」` },
          on: { click: () => removeEvent(event.name) },
        }),
      ]);
      wrapper.append(head);
      for (const field of eventPayloadFields(event)) {
        const keyInput = el('input', {
          class: 'field component-input component-event__payload-key',
          attrs: {
            type: 'text',
            maxlength: '40',
            'aria-label': `负载字段名「${field.key}」`,
          },
        });
        keyInput.value = field.key;
        keyInput.addEventListener('blur', () => renamePayloadKey(event, field.key, keyInput));
        keyInput.addEventListener('keydown', (keyEvent) => {
          if (keyEvent.key === 'Enter') keyInput.blur();
        });
        wrapper.append(
          el('div', { class: 'component-event__payload-row' }, [
            keyInput,
            select(
              EVENT_PAYLOAD_KIND_OPTIONS.map((kind) => ({ value: kind.id, label: kind.label })),
              field.type,
              (value) => {
                const type = value === 'number' || value === 'boolean' ? value : 'string';
                updateEvent(event.name, setEventPayloadType(event, field.key, type));
              },
              `负载字段「${field.key}」的类型`,
            ),
            el('button', {
              class: 'button component-icon-button',
              text: '×',
              attrs: { type: 'button', 'aria-label': `删除负载字段「${field.key}」` },
              on: {
                click: () => updateEvent(event.name, removeEventPayloadField(event, field.key)),
              },
            }),
          ]),
        );
      }
      const canCopy = mode !== 'template';
      const canAddPayload = Object.keys(event.payload ?? {}).length < MAX_EVENT_PAYLOAD_KEYS;
      if (canCopy || canAddPayload) {
        const actions = el('div', { class: 'component-event__actions' });
        if (canCopy) {
          actions.append(
            el('button', {
              class: 'button',
              text: '复制触发代码',
              attrs: { type: 'button', title: `复制触发代码：${eventTriggerSnippet(event, mode)}` },
              on: { click: () => void copyEventTrigger(event, mode) },
            }),
          );
        }
        if (canAddPayload) {
          actions.append(
            el('button', {
              class: 'button component-add',
              text: '+ 负载字段',
              attrs: { type: 'button' },
              on: {
                click: () => {
                  const existing = new Set(Object.keys(event.payload ?? {}));
                  const key = createEventPayloadKey(existing);
                  updateEvent(event.name, addEventPayloadField(event, key, 'string'));
                },
              },
            }),
          );
        }
        wrapper.append(actions);
      }
      return wrapper;
    };

    const addEvent = (): void => {
      const existing = new Set(spec.events?.map((event) => event.name) ?? []);
      const event = createSpecEvent('新事件', existing);
      spec = { ...spec, events: [...(spec.events ?? []), event] };
      changed({ left: true, right: false });
    };

    const removeEvent = (name: string): void => {
      spec = { ...spec, events: (spec.events ?? []).filter((event) => event.name !== name) };
      changed({ left: true, right: false });
    };

    const updateEvent = (name: string, next: BaseScreenMaterialSpecEvent, redraw = true): void => {
      spec = {
        ...spec,
        events: (spec.events ?? []).map((event) => (event.name === name ? next : event)),
      };
      changed({ left: redraw, right: false });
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
      if (next === from) {
        input.value = from;
        return;
      }
      const events = spec.events ?? [];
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
      spec = { ...spec, events: renameSpecEvent(events, from, next) };
      changed({ left: true, right: false });
      const mode = codeMode();
      if (mode === 'template') {
        await syncTemplateEventName(from, next);
        return;
      }
      await syncReferences(eventCallRewrites(mode, from, next), `事件改名 ${from} → ${next}`);
    };

    /** 改负载键名：只改声明；代码里构造 payload 的键无法从文本判定，只高亮 + 告知。 */
    const renamePayloadKey = (
      event: BaseScreenMaterialSpecEvent,
      from: string,
      input: HTMLInputElement,
    ): void => {
      const next = input.value.trim();
      if (next === from) {
        input.value = from;
        return;
      }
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
        code?.highlightMatches([from]);
        showToast(
          `负载键已改名为 ${next}；代码里有 ${hits} 处 ${from} 需要你确认（未自动改写）。`,
          'info',
        );
      }
    };

    /** 复制触发代码到剪贴板：L2 模板物料没有代码可触发，调用方已经把按钮藏起来了。 */
    const copyEventTrigger = async (
      event: BaseScreenMaterialSpecEvent,
      mode: 'render' | 'isolated',
    ): Promise<void> => {
      const snippet = eventTriggerSnippet(event, mode);
      await navigator.clipboard.writeText(snippet);
      showToast(`已复制：${snippet}`, 'success');
    };

    // ———————— 自定义分组管理弹层 ————————

    const addCustomSectionAction = (
      label: string,
      target: 'props' | 'style',
      advanced = false,
    ): void => {
      const existing = new Set(sectionOptions().map((section) => section.id));
      const section = createCustomSection(label, target, existing, advanced);
      spec = { ...spec, customSections: [...(spec.customSections ?? []), section] };
      changed({ left: true, right: false });
      renderSectionManager();
    };

    const updateCustomSectionAction = (
      id: string,
      label: string,
      target: 'props' | 'style',
      advanced: boolean,
    ): void => {
      spec = {
        ...spec,
        customSections: (spec.customSections ?? []).map((section) =>
          section.id === id
            ? { id, label, target, ...(advanced ? { advanced: true as const } : {}) }
            : section,
        ),
      };
      editingSectionId = undefined;
      changed({ left: true, right: false });
      renderSectionManager();
    };

    const removeCustomSectionAction = async (id: string): Promise<void> => {
      const section = (spec.customSections ?? []).find((item) => item.id === id);
      if (section === undefined) return;
      const memberCount = spec.fields.filter((field) => field.section === id).length;
      if (memberCount > 0) {
        const ok = await confirmDialog({
          title: `删除分组「${section.label}」`,
          lines: [`正在被 ${memberCount} 个可调项使用；删除后这些字段会移回内置的默认分组。`],
          confirm: '删除分组',
          danger: true,
        });
        if (!ok) return;
      }
      const fields = reassignFieldsAfterCustomSectionRemoval(spec.fields, id, section.target);
      const customSections = (spec.customSections ?? []).filter((item) => item.id !== id);
      spec = { ...spec, customSections, fields: sortBySection(fields, customSections) };
      changed({ left: true, right: false });
      renderSectionManager();
    };

    const openSectionManager = (): void => {
      editingSectionId = undefined;
      sectionManagerOpen = true;
      renderSectionManager();
    };

    const closeSectionManager = (): void => {
      editingSectionId = undefined;
      sectionManagerOpen = false;
      sectionManagerOverlay?.remove();
      sectionManagerOverlay = undefined;
      sectionManagerRelease?.();
      sectionManagerRelease = undefined;
    };

    /** 弹层内容按当前 spec 重新画一遍：新建/删除分组后即时反映，不是一次性对话框。 */
    const renderSectionManager = (): void => {
      if (!sectionManagerOpen) return;
      sectionManagerOverlay?.remove();
      sectionManagerRelease?.();
      const editing = editingSectionId
        ? (spec.customSections ?? []).find((section) => section.id === editingSectionId)
        : undefined;
      let newLabel = editing?.label ?? '';
      let newTarget: 'props' | 'style' = editing?.target ?? 'props';
      let newAdvanced = editing?.advanced === true;
      const list = el('ul', { class: 'component-section-manager__list' });
      for (const section of sectionOptions()) {
        const item = el('li', { class: 'component-section-manager__item' }, [
          el('span', { class: 'component-section-manager__label', text: section.label }),
          el('span', {
            class: 'component-section-manager__meta',
            text: `${section.target === 'props' ? '结构类' : '外观类'}${
              section.advanced === true ? ' · 高级（默认收起）' : ''
            }`,
          }),
        ]);
        if (section.custom === true) {
          item.append(
            el('button', {
              class: 'button component-icon-button',
              text: '编辑',
              attrs: {
                type: 'button',
                'aria-label': `编辑分组「${section.label}」`,
                title: `编辑分组「${section.label}」`,
              },
              on: {
                click: () => {
                  editingSectionId = section.id;
                  renderSectionManager();
                },
              },
            }),
            el('button', {
              class: 'button component-icon-button',
              text: '×',
              attrs: {
                type: 'button',
                'aria-label': `删除分组「${section.label}」`,
                title: `删除分组「${section.label}」`,
              },
              on: { click: () => void removeCustomSectionAction(section.id) },
            }),
          );
        }
        list.append(item);
      }
      const children: HTMLElement[] = [
        el('h2', { class: 'ds-dialog__title', text: '管理分组' }),
        el('p', {
          class: 'ds-desc',
          text: `内置 6 个分区固定在前；最多可以新建 ${MAX_CUSTOM_SECTIONS} 个自己命名的分组，排在后面。`,
        }),
        list,
      ];
      if (
        editingSectionId !== undefined ||
        (spec.customSections ?? []).length < MAX_CUSTOM_SECTIONS
      ) {
        const labelInput = textInput(newLabel, (value) => {
          newLabel = value;
        });
        labelInput.maxLength = 32;
        labelInput.placeholder = editingSectionId === undefined ? '新分组名称' : '分组名称';
        labelInput.setAttribute('aria-label', '新分组名称');
        const submit = (): void => {
          const label = newLabel.trim();
          if (label === '') return;
          if (editingSectionId === undefined) {
            addCustomSectionAction(label, newTarget, newAdvanced);
          } else {
            updateCustomSectionAction(editingSectionId, label, newTarget, newAdvanced);
          }
        };
        labelInput.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') submit();
        });
        const propsChoice = el('button', {
          class: `component-choice${newTarget === 'props' ? ' component-choice--active' : ''}`,
          text: '结构类（props）',
          attrs: {
            type: 'button',
            'aria-pressed': newTarget === 'props' ? 'true' : 'false',
          },
        });
        const styleChoice = el('button', {
          class: `component-choice${newTarget === 'style' ? ' component-choice--active' : ''}`,
          text: '外观类（style）',
          attrs: {
            type: 'button',
            'aria-pressed': newTarget === 'style' ? 'true' : 'false',
          },
        });
        propsChoice.addEventListener('click', () => {
          newTarget = 'props';
          propsChoice.classList.add('component-choice--active');
          propsChoice.setAttribute('aria-pressed', 'true');
          styleChoice.classList.remove('component-choice--active');
          styleChoice.setAttribute('aria-pressed', 'false');
        });
        styleChoice.addEventListener('click', () => {
          newTarget = 'style';
          styleChoice.classList.add('component-choice--active');
          styleChoice.setAttribute('aria-pressed', 'true');
          propsChoice.classList.remove('component-choice--active');
          propsChoice.setAttribute('aria-pressed', 'false');
        });
        children.push(
          el('div', { class: 'component-section-manager__new' }, [
            labelInput,
            el(
              'div',
              {
                class: 'component-choice-list',
                attrs: { role: 'group', 'aria-label': '新分组落点' },
              },
              [propsChoice, styleChoice],
            ),
            (() => {
              const box = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
              box.checked = newAdvanced;
              box.addEventListener('change', () => {
                newAdvanced = box.checked;
              });
              return el('label', { class: 'component-check' }, [
                box,
                el('span', { text: '高级分组（检查器里默认收起，仅在展开后可见）' }),
              ]);
            })(),
            el('button', {
              class: 'button component-add',
              text: editingSectionId === undefined ? '新建分组' : '保存修改',
              attrs: { type: 'button' },
              on: { click: submit },
            }),
            ...(editingSectionId === undefined
              ? []
              : [
                  el('button', {
                    class: 'button',
                    text: '取消',
                    attrs: { type: 'button' },
                    on: {
                      click: () => {
                        editingSectionId = undefined;
                        renderSectionManager();
                      },
                    },
                  }),
                ]),
          ]),
        );
      }
      children.push(
        el('div', { class: 'ds-dialog__actions' }, [
          el('button', {
            class: 'button',
            text: '关闭',
            attrs: { type: 'button' },
            on: { click: () => closeSectionManager() },
          }),
        ]),
      );
      const dialog = el(
        'div',
        {
          class: 'ds-dialog component-section-manager',
          attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': '管理分组' },
        },
        children,
      );
      const overlay = el(
        'div',
        { class: 'ds-overlay', attrs: { 'data-component-section-manager': '' } },
        [dialog],
      );
      overlay.addEventListener('click', (event) => {
        if (event.target === overlay) closeSectionManager();
      });
      sectionManagerRelease = trapModalFocus(dialog, { onEscape: closeSectionManager });
      document.body.append(overlay);
      sectionManagerOverlay = overlay;
    };

    /**
     * 数据角色的「代码里的名字」：失焦 / 回车才提交。示例行是数据、确定性同步；
     * 代码里的 `.<id>` 前面不一定是行数据，不能猜，只高亮 + 告知。
     */
    const commitRoleId = (index: number, input: HTMLInputElement): void => {
      const data = spec.data;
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
      spec = {
        ...spec,
        data: {
          ...data,
          roles: data.roles.map((item, at) => (at === index ? { ...item, id: next } : item)),
          sample: synced.sample,
        },
      };
      changed({ left: true, right: false });
      const hits = countRoleReferences(codeText(), role.id);
      if (hits > 0) {
        code?.highlightMatches([`.${role.id}`]);
        showToast(
          `示例行已同步；代码里有 ${hits} 处 .${role.id} 需要你确认（未自动改写）。`,
          'info',
        );
        return;
      }
      if (synced.count > 0) showToast(`已同步 ${synced.count} 行示例数据的列名。`, 'success');
    };

    const renderRoles = (
      data: Extract<BaseScreenMaterialSpecData, { readonly kind: 'rows' }>,
    ): HTMLElement => {
      const update = (roles: readonly BaseScreenMaterialSpecRole[], redraw = true): void => {
        spec = { ...spec, data: { ...data, roles } };
        changed({ left: redraw, right: false });
      };
      const list = el('div', { class: 'component-roles' }, [
        el('div', { class: 'component-roles__head' }, [
          el('span', { text: '表格的列' }),
          el('span', { text: '代码里的名字' }),
          el('span', { text: '类型' }),
          el('span'),
        ]),
        ...data.roles.map((role, index) => {
          const idInput = el('input', {
            class: 'field component-input',
            attrs: {
              type: 'text',
              'aria-label': `第 ${index + 1} 列在代码里的名字`,
            },
          });
          idInput.value = role.id;
          idInput.addEventListener('blur', () => commitRoleId(index, idInput));
          idInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') idInput.blur();
          });
          return el('div', { class: 'component-roles__row' }, [
            textInput(
              role.label,
              (value) =>
                update(
                  data.roles.map((item, at) => (at === index ? { ...item, label: value } : item)),
                  false,
                ),
              `第 ${index + 1} 列的名称`,
            ),
            idInput,
            select(
              [
                { value: 'number', label: '数字' },
                { value: 'string', label: '文字' },
              ],
              role.valueType,
              (value) =>
                update(
                  data.roles.map((item, at) =>
                    at === index
                      ? {
                          ...item,
                          valueType: value === 'string' ? ('string' as const) : ('number' as const),
                        }
                      : item,
                  ),
                ),
              `第 ${index + 1} 列的类型`,
            ),
            iconButton('×', `删除列「${role.label}」`, () =>
              update(data.roles.filter((_, at) => at !== index)),
            ),
          ]);
        }),
        el('button', {
          class: 'button component-add',
          text: '+ 添加一列',
          attrs: { type: 'button' },
          on: {
            click: () =>
              update([
                ...data.roles,
                {
                  id: uniqueKey('column', new Set(data.roles.map((role) => role.id))),
                  label: '新列',
                  valueType: 'string',
                },
              ]),
          },
        }),
      ]);
      return list;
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
      role: BaseScreenMaterialSpecRole,
      input: HTMLInputElement,
    ): void => {
      const data = spec.data;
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
      spec = {
        ...spec,
        data: {
          ...data,
          sample: data.sample.map((item, at) =>
            at === rowIndex ? ({ ...item, [role.id]: next } as ScreenJsonObject) : item,
          ),
        },
      };
      changed({ left: false, right: false });
    };

    /** 新增一行示例：每一列按自己的类型给初值。 */
    const addSampleRow = (): void => {
      const data = spec.data;
      if (data.kind !== 'rows') return;
      const row: Record<string, string | number> = {};
      for (const role of data.roles) row[role.id] = role.valueType === 'number' ? 0 : '';
      spec = { ...spec, data: { ...data, sample: [...data.sample, row as ScreenJsonObject] } };
      changed({ left: true, right: false });
    };

    const removeSampleRow = (index: number): void => {
      const data = spec.data;
      if (data.kind !== 'rows') return;
      spec = { ...spec, data: { ...data, sample: data.sample.filter((_, at) => at !== index) } };
      changed({ left: true, right: false });
    };

    const renderRowsSample = (
      data: Extract<BaseScreenMaterialSpecData, { readonly kind: 'rows' }>,
    ): HTMLElement => {
      const head = el('div', {
        class: 'component-sample-table__row component-sample-table__row--head',
        attrs: { role: 'row' },
      });
      for (const role of data.roles) {
        head.append(el('span', { text: role.label, attrs: { role: 'columnheader' } }));
      }
      head.append(
        el('span', { class: 'component-sample-table__spacer', attrs: { role: 'columnheader' } }),
      );
      const table = el(
        'div',
        { class: 'component-sample-table', attrs: { role: 'table', 'aria-label': '示例行' } },
        [head],
      );
      data.sample.forEach((row, rowIndex) => {
        const line = el('div', { class: 'component-sample-table__row', attrs: { role: 'row' } });
        for (const role of data.roles) {
          const cell = el('input', {
            class: 'field component-input',
            attrs: {
              type: 'text',
              'aria-label': `第 ${rowIndex + 1} 行的${role.label}`,
            },
          });
          cell.value = sampleCellText(row, role.id);
          cell.addEventListener('blur', () => setSampleCell(rowIndex, role, cell));
          cell.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') cell.blur();
          });
          line.append(cell);
        }
        line.append(
          iconButton('×', `删除第 ${rowIndex + 1} 行示例`, () => removeSampleRow(rowIndex)),
        );
        table.append(line);
      });
      const area = el('textarea', {
        class: 'field component-sample',
        attrs: { rows: '6', spellcheck: 'false', 'aria-label': '示例行 JSON' },
      });
      area.value = JSON.stringify(data.sample, null, 2);
      const note = el('p', { class: 'component-hint' });
      area.addEventListener('input', () => {
        try {
          const sample: unknown = JSON.parse(area.value);
          if (!Array.isArray(sample)) throw new Error('not array');
          note.textContent = '';
          spec = { ...spec, data: { ...data, sample: sample as ScreenJsonObject[] } };
          changed({ left: false, right: false });
        } catch {
          note.textContent = '示例行需要是 JSON 数组，例如 [{ "name": "华东", "value": 120 }]。';
        }
      });
      return el('div', { class: 'component-row component-row--stack' }, [
        el('span', { class: 'component-row__label', text: '示例行（预览与新插入组件用）' }),
        table,
        el('button', {
          class: 'button component-add',
          text: '+ 添加一行',
          attrs: { type: 'button' },
          on: { click: () => addSampleRow() },
        }),
        el('details', { class: 'component-sample-advanced' }, [
          el('summary', { text: '直接编辑 JSON' }),
          area,
          note,
        ]),
      ]);
    };

    const renderFormatBlock = (): HTMLElement => {
      const format = spec.numberFormat;
      const { block, body, setOpen } = collapsibleBlock({
        title: '读数格式',
        block: 'format',
        hook: 'data-component-format',
        open: openBlocks.format,
        summary: format === undefined ? '未启用' : `小数位 ${format.decimals ?? 0}`,
        onToggle: () => toggleBlock('format'),
      });
      blockSync.set('format', setOpen);
      body.append(
        checkbox('提供读数格式（小数位、单位、千分位）', format !== undefined, (checked) => {
          const { numberFormat: _drop, ...rest } = spec;
          spec = checked ? { ...rest, numberFormat: { decimals: 0 } } : rest;
          changed({ left: true, right: true });
        }),
      );
      if (format === undefined) return block;
      const patch = (next: BaseScreenMaterialSpecNumberFormat): void => {
        spec = { ...spec, numberFormat: next };
        changed({ left: false, right: true });
      };
      const affix = (key: 'prefix' | 'unit', label: string): HTMLElement => {
        const current = format[key];
        const text = textInput(
          typeof current === 'string' ? current : '',
          (value) => patch(setAffix(format, key, value === '' ? true : value)),
          `${label}内容`,
        );
        text.disabled = current === undefined;
        return el('div', { class: 'component-row' }, [
          checkbox(label, current !== undefined, (checked) => {
            patch(setAffix(format, key, checked ? true : undefined));
            renderLeft();
          }),
          text,
        ]);
      };
      const followable = spec.fields.filter((field) => field.section === 'format');
      body.append(
        row(
          '默认小数位',
          numberInput(format.decimals ?? 0, { min: 0, max: 6, step: 1 }, (value) =>
            patch({ ...format, decimals: Math.max(0, Math.min(6, Math.trunc(value))) }),
          ),
        ),
        affix('prefix', '前缀'),
        affix('unit', '单位'),
        checkbox('千分位', format.thousandsSeparator !== undefined, (checked) => {
          const { thousandsSeparator: _drop, ...rest } = format;
          patch(checked ? { ...rest, thousandsSeparator: true } : rest);
        }),
        ...conditionEditor(format.visibleWhen, followable, (next) => {
          const { visibleWhen: _drop, ...rest } = format;
          patch(next === undefined ? rest : { ...rest, visibleWhen: next });
          // 条件行本身在左栏：操作符 / 取值变了要重画这一块。
          renderLeft();
        }),
      );
      return block;
    };

    /** 状态外观：勾选哪些样式键参与「按分级生成状态」的预置覆盖。 */
    const renderStateBlock = (): HTMLElement => {
      const candidates = statePresetCandidateFields(spec);
      const chosen = new Set(spec.statePresetKeys ?? []);
      const { block, body, setOpen } = collapsibleBlock({
        title: '状态外观',
        block: 'states',
        hook: 'data-component-states',
        open: openBlocks.states,
        summary: chosen.size === 0 ? '由设计器推断' : `已选 ${chosen.size} 项`,
        onToggle: () => toggleBlock('states'),
      });
      blockSync.set('states', setOpen);
      body.append(
        el('p', {
          class: 'component-hint',
          text: '画布上「按分级生成状态」时会改写勾选的样式键：颜色与文本写语义色，开关只在危险时打开。一个都不勾时由设计器按样式键推断；舞台工具栏可以逐个分级预览。',
        }),
        el(
          'div',
          { class: 'component-tone-legend' },
          COMPONENT_STATE_TONES.map((tone) =>
            el('span', { class: 'component-tone-chip' }, [
              el('span', {
                class: 'component-dot',
                attrs: { 'data-tone': COMPONENT_STATE_TONE_DOTS[tone.id], 'aria-hidden': 'true' },
              }),
              el('span', { text: tone.label }),
            ]),
          ),
        ),
      );
      if (candidates.length === 0) {
        body.append(
          el('span', {
            class: 'component-hint',
            text: '没有可参与的样式项：颜色、文本与开关要放在外观类分组里才能参与。',
          }),
        );
        return block;
      }
      body.append(
        el(
          'div',
          { class: 'component-check-list' },
          candidates.map((field) =>
            checkbox(field.label, chosen.has(field.key), (checked) => {
              spec = setStatePresetKey(spec, field.key, checked);
              changed({ left: true, right: false });
            }),
          ),
        ),
      );
      if (chosen.size >= MAX_STATE_PRESET_KEYS) {
        body.append(
          el('p', { class: 'component-hint', text: `最多 ${MAX_STATE_PRESET_KEYS} 项。` }),
        );
      }
      return block;
    };

    /** 字段行上的完整访问点：把「检查器里的名字」和「代码里的名字」摆在一起。 */
    const fieldAccess = (field: Field): string =>
      renameHighlightTexts(accessMode(), spec, field)[0] ?? '';

    /** 分组标题右侧的代码前缀：这一组在代码里从哪儿读。 */
    const groupPrefix = (target: 'props' | 'style'): string =>
      isolated ? `env.${target}.` : `${target}.`;

    /** 体检结论按可调项下标归组：问题就地标在字段行上，不用先开面板再点「定位」。 */
    const fieldFindings = (): Map<number, BaseScreenAuthoringFinding[]> => {
      const map = new Map<number, BaseScreenAuthoringFinding[]>();
      for (const finding of findings) {
        const target = findingTarget(finding);
        if (target.kind !== 'field') continue;
        const list = map.get(target.index);
        if (list === undefined) map.set(target.index, [finding]);
        else list.push(finding);
      }
      return map;
    };

    const issueBadge = (
      issues: readonly BaseScreenAuthoringFinding[] | undefined,
    ): HTMLElement | undefined => {
      if (issues === undefined) return undefined;
      const hasError = issues.some((item) => item.severity === 'error');
      return el('span', {
        class: 'component-field__issue',
        text: hasError ? '错误' : '警告',
        attrs: {
          'data-severity': hasError ? 'error' : 'warning',
          title: issues.map((item) => `${item.rule}：${item.message}`).join('\n'),
        },
      });
    };

    /** 体检结论变了：只改字段行上的角标，不重建整栏（正在输入的控件不能被打断）。 */
    const syncFieldIssues = (): void => {
      const map = fieldFindings();
      for (const [index, row] of fieldRows) {
        const current = row.querySelector<HTMLElement>('.component-field__issue');
        const next = issueBadge(map.get(index));
        if (next === undefined) current?.remove();
        else if (current === null) row.append(next);
        else current.replaceWith(next);
      }
    };

    const setDropTarget = (
      next: { readonly index: number; readonly side: 'before' | 'after' } | undefined,
    ): void => {
      if (dropTarget?.index === next?.index && dropTarget?.side === next?.side) return;
      const previous = dropTarget;
      dropTarget = next;
      if (previous !== undefined) fieldRows.get(previous.index)?.removeAttribute('data-drop');
      if (next !== undefined) fieldRows.get(next.index)?.setAttribute('data-drop', next.side);
    };

    const renderFieldList = (): HTMLElement => {
      const block = el('section', { class: 'component-block', attrs: { 'data-block': 'fields' } }, [
        el('div', { class: 'component-block__head' }, [
          el('h3', { class: 'component-block__title', text: '可调项' }),
          el('button', {
            class: 'button component-block__manage',
            text: '管理分组',
            attrs: { type: 'button', 'data-component-manage-sections': '' },
            on: { click: () => openSectionManager() },
          }),
        ]),
        el('p', {
          class: 'component-hint',
          text: '每一项都会出现在检查器里；分组标题右侧是它在代码里的读取前缀，字段行右侧是这一项的完整访问点。',
        }),
      ]);
      const issues = fieldFindings();
      for (const section of sectionOptions()) {
        const members = spec.fields
          .map((field, index) => ({ field, index }))
          .filter((item) => item.field.section === section.id);
        if (members.length === 0) continue;
        const group = el(
          'div',
          { class: 'component-field-group', attrs: { 'data-section': section.id } },
          [
            el('div', { class: 'component-field-group__title' }, [
              el('span', { text: section.label }),
              el('span', {
                class: 'component-field-group__prefix',
                text: groupPrefix(section.target),
              }),
            ]),
          ],
        );
        for (const { field, index } of members) {
          group.append(fieldRow(field, index, issues));
          // 入参定义就在这一行下面展开：不再跳到另一栏。
          if (selected === index) {
            group.append(
              el('div', { class: 'component-field-detail' }, [renderFieldForm(field, index)]),
            );
          }
        }
        block.append(group);
      }
      const add = el('div', { class: 'component-add-row' }, [
        el('span', { class: 'component-row__label', text: '添加' }),
        ...COMPONENT_FIELD_KIND_OPTIONS.map((kind) =>
          el('button', {
            class: 'button component-add-kind',
            attrs: {
              type: 'button',
              title: `添加${kind.label}`,
              'data-component-add-field': kind.id,
            },
            text: `${kind.glyph} ${kind.label}`,
            on: { click: () => addField(kind.id) },
          }),
        ),
      ]);
      block.append(add);
      return block;
    };

    const fieldRow = (
      field: Field,
      index: number,
      issues: ReadonlyMap<number, readonly BaseScreenAuthoringFinding[]>,
    ): HTMLElement => {
      const kind = COMPONENT_FIELD_KIND_OPTIONS.find((item) => item.id === field.kind);
      const badge = issueBadge(issues.get(index));
      const item = el(
        'button',
        {
          class: 'component-field',
          attrs: {
            type: 'button',
            draggable: 'true',
            title: 'Alt + ↑ / ↓ 在组内移动',
            'data-selected': String(selected === index),
            'aria-pressed': String(selected === index),
            'data-component-field': field.key,
          },
          on: {
            click: () => selectField(index),
            keydown: (event) => {
              const key = (event as KeyboardEvent).key;
              if ((event as KeyboardEvent).altKey && (key === 'ArrowUp' || key === 'ArrowDown')) {
                event.preventDefault();
                moveField(index, key === 'ArrowUp' ? -1 : 1);
              }
            },
            dragstart: (event) => {
              dragFrom = index;
              (event as DragEvent).dataTransfer?.setData('text/x-component-field', String(index));
            },
            dragover: (event) => {
              event.preventDefault();
              // 往下拖落在目标行之后，往上拖落在目标行之前——与 reorder 的插入位置一致。
              setDropTarget(
                dragFrom === undefined || dragFrom === index
                  ? undefined
                  : { index, side: dragFrom < index ? 'after' : 'before' },
              );
            },
            dragleave: () => setDropTarget(dropTarget?.index === index ? undefined : dropTarget),
            dragend: () => {
              dragFrom = undefined;
              setDropTarget(undefined);
            },
            drop: (event) => {
              event.preventDefault();
              const from = Number(
                (event as DragEvent).dataTransfer?.getData('text/x-component-field'),
              );
              dragFrom = undefined;
              setDropTarget(undefined);
              if (Number.isInteger(from) && from !== index) reorder(from, index);
            },
          },
        },
        [
          el('span', {
            class: 'component-field__glyph',
            text: kind?.glyph ?? '?',
            attrs: { 'aria-hidden': 'true' },
          }),
          el('span', { class: 'component-field__label', text: field.label }),
          el('span', { class: 'component-field__code', text: fieldAccess(field) }),
          el('span', { class: 'component-field__default', text: defaultSummary(field) }),
          ...(field.visibleWhen === undefined
            ? []
            : [
                el('span', {
                  class: 'component-field__when',
                  text: '条件',
                  attrs: { title: '仅在条件满足时显示' },
                }),
              ]),
          ...(badge === undefined ? [] : [badge]),
        ],
      );
      fieldRows.set(index, item);
      return item;
    };

    const selectField = (index: number | undefined): void => {
      selected = index;
      renderLeft();
      renderRight();
      if (index !== undefined) {
        left
          .querySelector<HTMLElement>(`[data-component-field="${spec.fields[index]?.key ?? ''}"]`)
          ?.focus();
      }
    };

    const setFields = (
      fields: readonly Field[],
      redraw: { left: boolean; right: boolean },
      rename?: { readonly from: string; readonly to: string },
    ): void => {
      // 状态外观键跟着字段走：改名同步、不再合格的（删掉 / 换到 props / 换成数字）去掉。
      spec = alignStatePresetKeys(
        { ...spec, fields: sortBySection(fields, spec.customSections) },
        rename,
      );
      changed(redraw);
    };

    const addField = (kind: Field['kind']): void => {
      const keys = new Set(spec.fields.map((field) => field.key));
      const field = retype(
        {
          key: uniqueKey(kind === 'color' ? 'color' : 'option', keys),
          label: '新可调项',
          section: 'structure',
          kind: 'text',
          default: '',
        },
        kind,
        spec.customSections,
      );
      const fields = sortBySection([...spec.fields, field], spec.customSections);
      spec = { ...spec, fields };
      selected = fields.findIndex((item) => item.key === field.key);
      changed({ left: true, right: true });
    };

    /** 在光标处长出某个字段的访问点（作者点「还没用到」时用）。 */
    const insertFieldAccess = (field: Field): void => {
      if (code === undefined || templateText !== undefined) return;
      const insertion = fieldInsertion(
        accessMode(),
        undefined,
        code.getValue(),
        code.cursorOffset(),
        field,
        spec,
      );
      if (insertion !== undefined) code.insertAt(insertion.position, insertion.text);
    };

    const removeField = (index: number): void => {
      const field = spec.fields[index];
      if (field === undefined) return;
      selected = undefined;
      const fields = spec.fields
        .filter((_, at) => at !== index)
        .map((item) => (item.visibleWhen?.key === field.key ? withoutWhen(item) : item));
      const format = spec.numberFormat;
      if (format?.visibleWhen?.key === field.key) {
        const { visibleWhen: _drop, ...rest } = format;
        spec = { ...spec, numberFormat: rest };
      }
      setFields(fields, { left: true, right: true });
      showToast(`已删除「${field.label}」`, 'info');
    };

    const moveField = (index: number, delta: number): void => {
      const target = index + delta;
      const field = spec.fields[index];
      const other = spec.fields[target];
      if (field === undefined || other === undefined || other.section !== field.section) return;
      reorder(index, target);
    };

    const reorder = (from: number, to: number): void => {
      const fields = [...spec.fields];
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
      const next = sortBySection(fields, spec.customSections);
      const at = next.findIndex((field) => field.key === moved.key);
      selected = at;
      setFields(next, { left: true, right: true });
      announce.textContent = `已把「${moved.label}」移到第 ${at + 1} 位`;
    };

    // ———————— 主区：检查器频道 ————————

    const renderRight = (): void => {
      inspectorHost.replaceChildren(renderInspector());
    };

    /** 替换一个可调项；改名时让引用它的显示条件一起改，避免悬空。 */
    const replaceField = (index: number, next: Field, redrawRight = false): void => {
      const previousKey = spec.fields[index]?.key ?? '';
      const renamed = previousKey !== next.key;
      const fields = spec.fields.map((item, at) => {
        if (at === index) return next;
        if (renamed && item.visibleWhen?.key === previousKey) {
          return { ...item, visibleWhen: retargetVisibleWhen(item.visibleWhen, next.key) };
        }
        return item;
      });
      const sorted = sortBySection(fields, spec.customSections);
      if (redrawRight) selected = sorted.findIndex((item) => item.key === next.key);
      spec = alignStatePresetKeys(
        { ...spec, fields: sorted },
        renamed ? { from: previousKey, to: next.key } : undefined,
      );
      changed({ left: true, right: redrawRight });
    };

    /** 「代码里的名字」是身份：失焦 / 回车才提交，提交时一并同步代码引用。 */
    const commitFieldKey = async (index: number, input: HTMLInputElement): Promise<void> => {
      const field = spec.fields[index];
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
      if (spec.fields.some((item) => item.key === next)) {
        input.value = field.key;
        showToast(`名字 ${next} 已被其它可调项占用。`, 'error');
        return;
      }
      const rewrites = fieldReferenceRewrites(codeMode(), spec, field, {
        key: next,
        section: field.section,
      });
      replaceField(index, { ...field, key: next }, true);
      await syncReferences(rewrites, `改名「${field.label}」`);
    };

    /** 换分组会翻转代码访问点（props.名字 ↔ style.名字）：先问，再改。 */
    const commitFieldSection = async (index: number, value: string): Promise<void> => {
      const field = spec.fields[index];
      if (field === undefined) return;
      const options = sectionOptions();
      const section = options.find((item) => item.id === value)?.id ?? field.section;
      if (section === field.section) return;
      const label = options.find((item) => item.id === section)?.label ?? section;
      const rewrites = fieldReferenceRewrites(codeMode(), spec, field, {
        key: field.key,
        section,
      });
      replaceField(index, { ...field, section }, true);
      await syncReferences(rewrites, `把「${field.label}」移到「${label}」`);
    };

    /**
     * 换控件类型会丢掉这一项独有的定义（范围、单位、选项）并重置默认值，
     * 还会去掉依赖它的显示条件：有东西可丢时先问一次，取消则把下拉恢复原值。
     */
    const changeSelectedFieldKind = async (
      index: number,
      kind: Field['kind'],
      control: HTMLSelectElement,
    ): Promise<void> => {
      const field = spec.fields[index];
      if (field === undefined || field.kind === kind) return;
      const loses: string[] = [];
      if (field.kind === 'number' && (field.min !== undefined || field.max !== undefined)) {
        loses.push('取值范围');
      }
      if (field.kind === 'number' && field.unit !== undefined) loses.push('单位');
      if (field.kind === 'choice' && (field.options?.length ?? 0) > 0) loses.push('选项列表');
      if (spec.fields.some((item) => item.visibleWhen?.key === field.key)) {
        loses.push('依赖它的显示条件');
      }
      if (loses.length > 0) {
        const label = COMPONENT_FIELD_KIND_OPTIONS.find((item) => item.id === kind)?.label ?? kind;
        const ok = await confirmDialog({
          title: `把「${field.label}」换成${label}`,
          lines: [`会丢掉：${loses.join('、')}。`, '默认值会换成新类型的初值；这一步不能撤销。'],
          confirm: '仍然更换',
          danger: true,
        });
        if (!ok) {
          control.value = field.kind;
          return;
        }
      }
      const next = retype(field, kind, spec.customSections);
      const fields = spec.fields.map((item, at) =>
        at === index ? next : item.visibleWhen?.key === field.key ? withoutWhen(item) : item,
      );
      const sorted = sortBySection(fields, spec.customSections);
      selected = sorted.findIndex((item) => item.key === next.key);
      spec = alignStatePresetKeys({ ...spec, fields: sorted });
      changed({ left: true, right: true });
    };

    const renderFieldForm = (field: Field, index: number): HTMLElement => {
      const replace = (next: Field, redrawRight = false): void =>
        replaceField(index, next, redrawRight);
      const keyInput = el('input', {
        class: 'field component-input',
        attrs: { type: 'text' },
      });
      keyInput.value = field.key;
      const keyNote = el('p', { class: 'component-hint component-hint--warn' });
      keyInput.addEventListener('input', () => {
        keyNote.textContent = KEY_PATTERN.test(keyInput.value)
          ? ''
          : '小写字母开头，只用字母和数字（如 fillColor）。';
      });
      keyInput.addEventListener('blur', () => void commitFieldKey(index, keyInput));
      keyInput.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        // 回车提交放在 keyup：同一串按键不会顺带「确认」刚弹出的引用同步对话框。
        keyInput.addEventListener('keyup', () => keyInput.blur(), { once: true });
      });
      const sections = sectionOptions().filter(
        (section) => field.kind !== 'color' || section.target !== 'props',
      );
      const kindSelect = select(
        COMPONENT_FIELD_KIND_OPTIONS.map((kind) => ({
          value: kind.id,
          label: `${kind.glyph} ${kind.label}`,
        })),
        field.kind,
        (value) => {
          const kind =
            COMPONENT_FIELD_KIND_OPTIONS.find((item) => item.id === value)?.id ?? field.kind;
          void changeSelectedFieldKind(index, kind, kindSelect);
        },
      );
      const form = el(
        'div',
        { class: 'component-inspector', attrs: { 'data-component-field-form': field.key } },
        [
          el('div', { class: 'component-inspector__head' }, [
            el('button', {
              class: 'button',
              text: '← 检查器',
              attrs: { type: 'button' },
              on: { click: () => selectField(undefined) },
            }),
            el('strong', { text: '可调项' }),
            el('span', { class: 'component-library__spacer' }),
            el('button', {
              class: 'button button--danger',
              text: '删除',
              attrs: { type: 'button' },
              on: { click: () => removeField(index) },
            }),
          ]),
          row(
            '名称',
            textInput(field.label, (value) => replace({ ...field, label: value })),
          ),
          row('代码里的名字', keyInput),
          keyNote,
          row('控件类型', kindSelect),
          row(
            '放在检查器的哪一组',
            select(
              sections.map((section) => ({ value: section.id, label: section.label })),
              field.section,
              (value) => void commitFieldSection(index, value),
            ),
          ),
          row(
            '默认值',
            defaultEditor(field, (value) => replace({ ...field, default: value } as Field)),
          ),
          ...kindSpecificRows(field, (next) => replace(next, true)),
          ...conditionEditor(field.visibleWhen, spec.fields.slice(0, index), (next) =>
            replace(
              next === undefined ? withoutWhen(field) : { ...field, visibleWhen: next },
              true,
            ),
          ),
          row(
            '说明（悬停显示）',
            textInput(field.help ?? '', (value) => {
              const { help: _drop, ...rest } = field;
              replace(value === '' ? (rest as Field) : { ...field, help: value });
            }),
          ),
        ],
      );
      return form;
    };

    const kindSpecificRows = (field: Field, replace: (next: Field) => void): HTMLElement[] => {
      if (field.kind === 'number') {
        const bound = (key: 'min' | 'max' | 'step', label: string): HTMLElement =>
          row(
            label,
            boundNumberInput(field[key], (value) => replace(setBound(field, key, value))),
          );
        return [
          bound('min', '最小值'),
          bound('max', '最大值'),
          bound('step', '步长'),
          row(
            '单位',
            textInput(field.unit ?? '', (value) => {
              const { unit: _drop, ...rest } = field;
              replace(value === '' ? (rest as Field) : { ...field, unit: value });
            }),
          ),
        ];
      }
      if (field.kind === 'choice') {
        const area = el('textarea', {
          class: 'field component-options',
          attrs: { rows: '4', 'aria-label': '选项，每行一个' },
        });
        area.value = (field.options ?? []).join('\n');
        area.addEventListener('change', () => {
          const options = [
            ...new Set(
              area.value
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean),
            ),
          ];
          const fallback = options[0] ?? '';
          replace({
            ...field,
            options,
            default: options.includes(String(field.default)) ? field.default : fallback,
          });
        });
        return [row('选项（每行一个）', area)];
      }
      if (field.kind === 'color') {
        return [
          checkbox('允许渐变', field.allowGradient === true, (checked) => {
            const { allowGradient: _drop, ...rest } = field;
            replace(checked ? { ...field, allowGradient: true } : (rest as Field));
          }),
        ];
      }
      return [];
    };

    /** 「设为默认尺寸」收敛到检查器：预览尺寸 ≠ 默认尺寸时才出现「采用预览尺寸」。 */
    const adoptSizeNote = el('span', { class: 'component-hint' });
    const adoptSizeRow = el('div', { class: 'component-row' }, [
      el('span', { class: 'component-row__label', text: '预览尺寸' }),
      el('span', { class: 'component-inspector__size' }, [
        adoptSizeNote,
        el('button', {
          class: 'button',
          text: '采用预览尺寸',
          attrs: { type: 'button', 'data-component-size-default': '' },
          on: { click: () => setDefaultSize(previewSize) },
        }),
      ]),
    ]);
    const syncAdoptSizeRow = (): void => {
      const custom =
        previewSize.width !== spec.defaultSize.width ||
        previewSize.height !== spec.defaultSize.height;
      adoptSizeRow.hidden = !custom;
      adoptSizeNote.textContent = `预览 ${previewSize.width} × ${previewSize.height} ≠ 默认 ${spec.defaultSize.width} × ${spec.defaultSize.height}`;
    };

    /** 检查器预览：按编译出的描述符分组呈现，作者在这里直接改默认值（所见即所用）。 */
    const renderInspector = (): HTMLElement => {
      const panel = el('div', {
        class: 'component-inspector',
        attrs: { 'data-component-inspector': '' },
      });
      panel.append(
        el('div', { class: 'component-inspector__head' }, [
          el('strong', { text: '检查器' }),
          el('span', { class: 'component-hint', text: '使用者看到的就是这里；改动即默认值' }),
        ]),
        renderBasics(),
      );
      if (compiled === undefined) {
        panel.append(el('p', { class: 'component-hint', text: compileError ?? '正在生成…' }));
        return panel;
      }
      panel.append(
        el('div', {
          class: 'component-inspector__common',
          text: '公共区：位置、尺寸、旋转、不透明度、翻转（设计器统一提供）',
        }),
      );
      const defaults = {
        props: compiled.manifest.defaultProps,
        style: compiled.manifest.defaultStyle,
      };
      for (const section of compiled.manifest.editorDescriptor?.appearance ?? []) {
        const visibleFields = section.fields.filter((field) => conditionHolds(field, defaults));
        if (visibleFields.length === 0) continue;
        const group = el('details', { class: 'component-inspector__section' });
        group.open = section.collapsed !== true && section.advanced !== true;
        group.append(
          el('summary', {
            text: `${section.label}${section.advanced === true ? ' · 高级' : section.collapsed === true ? ' · 默认收起' : ''}`,
          }),
        );
        for (const field of visibleFields) {
          const key = String(field.path[0] ?? field.id);
          group.append(row(field.label, inspectorControl(key, field)));
        }
        panel.append(group);
      }
      if (spec.data.kind !== 'none') {
        panel.append(
          el('div', {
            class: 'component-inspector__common',
            text:
              spec.data.kind === 'scalar'
                ? '数据页：静态值 / 变量 / 数据集（绑定一列）'
                : `数据页：静态表 / 数据集；按列绑定：${spec.data.roles.map((role) => role.label).join('、')}`,
          }),
        );
      }
      return panel;
    };

    const renderBasics = (): HTMLElement => {
      const block = el('details', { class: 'component-inspector__section' });
      block.open = true;
      block.append(
        el('summary', { text: '组件信息' }),
        row(
          '分类',
          textInput(spec.category, (value) => {
            spec = { ...spec, category: value };
            changed({ left: false, right: false });
          }),
        ),
        row(
          '关键词',
          textInput(spec.keywords.join('，'), (value) => {
            spec = {
              ...spec,
              keywords: value
                .split(/[,，、\s]+/)
                .map((item) => item.trim())
                .filter(Boolean)
                .slice(0, 16),
            };
            changed({ left: false, right: false });
          }),
        ),
        row(
          '默认尺寸',
          el('span', { class: 'component-inspector__size' }, [
            numberInput(spec.defaultSize.width, { min: 8, max: 4096, step: 1 }, (value) => {
              spec = { ...spec, defaultSize: { ...spec.defaultSize, width: value } };
              changed({ left: false, right: false });
              syncAdoptSizeRow();
            }),
            el('span', { text: '×' }),
            numberInput(spec.defaultSize.height, { min: 8, max: 4096, step: 1 }, (value) => {
              spec = { ...spec, defaultSize: { ...spec.defaultSize, height: value } };
              changed({ left: false, right: false });
              syncAdoptSizeRow();
            }),
          ]),
        ),
        adoptSizeRow,
        checkbox('允许旋转', spec.rotate !== false, (checked) => {
          const { rotate: _drop, ...rest } = spec;
          spec = checked ? rest : { ...rest, rotate: false };
          changed({ left: false, right: false });
        }),
      );
      return block;
    };

    const inspectorControl = (key: string, field: DescriptorFieldView): HTMLElement => {
      const index = spec.fields.findIndex((item) => item.key === key);
      const own = spec.fields[index];
      if (own !== undefined) {
        const editor = defaultEditor(own, (value) => {
          spec = {
            ...spec,
            fields: spec.fields.map((item, at) =>
              at === index ? ({ ...item, default: value } as Field) : item,
            ),
          };
          changed({ left: true, right: false });
        });
        editor.title = own.help ?? '';
        return editor;
      }
      // 读数格式配置组的字段：默认值写回 numberFormat。
      const format = spec.numberFormat ?? {};
      const writeFormat = (next: BaseScreenMaterialSpecNumberFormat): void => {
        spec = { ...spec, numberFormat: next };
        changed({ left: true, right: false });
      };
      if (key === 'decimals') {
        return numberInput(format.decimals ?? 0, { min: 0, max: 6, step: 1 }, (value) =>
          writeFormat({ ...format, decimals: Math.max(0, Math.min(6, Math.trunc(value))) }),
        );
      }
      if (key === 'prefix' || key === 'unit') {
        const affixValue = format[key];
        return textInput(typeof affixValue === 'string' ? affixValue : '', (value) =>
          writeFormat(setAffix(format, key, value === '' ? true : value)),
        );
      }
      if (key === 'thousandsSeparator') {
        const box = el('input', { attrs: { type: 'checkbox', 'aria-label': field.label } });
        box.checked = format.thousandsSeparator === true;
        box.addEventListener('change', () =>
          writeFormat({ ...format, thousandsSeparator: box.checked }),
        );
        return box;
      }
      return el('span', { class: 'component-hint', text: field.control ?? field.label });
    };

    const setDefaultSize = (size: ScreenSize): void => {
      const width = clamp(Math.round(size.width), 8, 4096);
      const height = clamp(Math.round(size.height), 8, 4096);
      spec = { ...spec, defaultSize: { width, height } };
      previewSize = { width, height };
      changed({ left: false, right: false });
      paintPreview();
    };

    // ———————— 中栏：预览 ————————

    const syncCenterMode = (): void => {
      stage.hidden = centerMode !== 'preview';
      inspectorHost.hidden = centerMode !== 'inspector';
      if (centerMode === 'preview') paintPreview();
    };

    const renderCenterBar = (): void => {
      centerBar.replaceChildren(
        segmented(
          '主区',
          [
            { value: 'preview', label: '预览' },
            { value: 'inspector', label: '检查器' },
          ],
          centerMode,
          (value) => {
            centerMode = value === 'inspector' ? 'inspector' : 'preview';
            renderCenterBar();
            syncCenterMode();
          },
        ),
      );
    };

    const renderStageToolbar = (): void => {
      stageToolbar.replaceChildren(
        el('div', { class: 'component-stage__group' }, [
          segmented(
            '数据状态',
            [
              { value: 'ready', label: '就绪' },
              { value: 'loading', label: '加载中' },
              { value: 'empty', label: '空数据' },
              { value: 'error', label: '出错' },
            ],
            previewMode,
            (value) => {
              previewMode = value as PreviewDataMode;
              renderStageToolbar();
              paintPreview();
            },
          ),
          segmented(
            '状态外观',
            [
              { value: 'none', label: '无' },
              ...COMPONENT_STATE_TONES.map((tone) => ({ value: tone.id, label: tone.label })),
            ],
            stateTone,
            (value) => {
              stateTone = COMPONENT_STATE_TONES.find((tone) => tone.id === value)?.id ?? 'none';
              renderStageToolbar();
              paintPreview();
            },
          ),
        ]),
        el('span', { class: 'component-library__spacer' }),
        el('div', { class: 'component-stage__group' }, [
          segmented(
            '背景',
            [
              { value: 'screen', label: '大屏' },
              { value: 'dark', label: '深色' },
              { value: 'light', label: '浅色' },
            ],
            backdrop,
            (value) => {
              backdrop = value as Backdrop;
              renderStageToolbar();
              paintPreview();
            },
          ),
          segmented(
            '缩放',
            [
              { value: 'fit', label: '适应' },
              { value: 'actual', label: '100%' },
            ],
            zoom,
            (value) => {
              zoom = value === 'actual' ? 'actual' : 'fit';
              renderStageToolbar();
              paintPreview();
            },
          ),
          sizeLabel,
        ]),
      );
    };

    const paintPreview = (): void => {
      stageFrame.dataset.backdrop = backdrop;
      sizeLabel.textContent = `${previewSize.width} × ${previewSize.height}`;
      const sameAsDefault =
        previewSize.width === spec.defaultSize.width &&
        previewSize.height === spec.defaultSize.height;
      sizeLabel.dataset.custom = String(!sameAsDefault);
      syncAdoptSizeRow();
      stageBox.style.width = `${previewSize.width}px`;
      stageBox.style.height = `${previewSize.height}px`;
      const available = {
        width: Math.max(80, stageFrame.clientWidth - 64),
        height: Math.max(80, stageFrame.clientHeight - 64),
      };
      const scale =
        zoom === 'actual'
          ? 1
          : Math.min(1, available.width / previewSize.width, available.height / previewSize.height);
      stageBox.style.transform = `scale(${scale})`;
      previewNote.textContent = scale < 1 ? `已缩放到 ${Math.round(scale * 100)}%` : '';
      if (compiled === undefined || compileError !== undefined) {
        stageBox.dataset.broken = 'true';
        previewNote.textContent = compileError ?? '正在生成预览…';
        // 保留上一帧：出错时不闪白，只标出状态。
        return;
      }
      stageBox.dataset.broken = 'false';
      renderPreview(stageMount, {
        compiled,
        size: previewSize,
        mode: previewMode,
        animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        // 状态外观与画布上「按分级生成状态」同一套规则：只在选了分级时覆盖样式。
        ...(stateTone === 'none' ? {} : { style: stateToneStyle(compiled, stateTone) }),
      });
    };

    // 缩放手柄：方向键微调（Shift 步长 10），拖拽时 Shift 保持比例。
    sizeHandle.addEventListener('keydown', (event) => {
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
      previewSize = {
        width: clamp(previewSize.width + (delta[0] ?? 0), 8, 4096),
        height: clamp(previewSize.height + (delta[1] ?? 0), 8, 4096),
      };
      paintPreview();
    });

    sizeHandle.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      sizeHandle.setPointerCapture(event.pointerId);
      const start = { x: event.clientX, y: event.clientY, ...previewSize };
      const ratio = start.width / start.height;
      const scale = stageBox.getBoundingClientRect().width / previewSize.width || 1;
      const move = (next: PointerEvent): void => {
        const width = clamp(Math.round(start.width + (next.clientX - start.x) / scale), 8, 4096);
        const free = clamp(Math.round(start.height + (next.clientY - start.y) / scale), 8, 4096);
        const height = next.shiftKey ? clamp(Math.round(width / ratio), 8, 4096) : free;
        if (width === previewSize.width && height === previewSize.height) return;
        previewSize = { width, height };
        paintPreview();
      };
      const up = (): void => {
        sizeHandle.removeEventListener('pointermove', move);
        sizeHandle.removeEventListener('pointerup', up);
      };
      sizeHandle.addEventListener('pointermove', move);
      sizeHandle.addEventListener('pointerup', up);
    });

    // 代码面板高度：拖动分隔条或上下方向键，记在本机。
    const codeHeightBounds = (): { readonly min: number; readonly max: number } => ({
      min: 160,
      max: Math.max(200, center.clientHeight - 160),
    });
    const syncCodeSplit = (): void => {
      const { min, max } = codeHeightBounds();
      codeSplit.setAttribute('aria-valuemin', String(min));
      codeSplit.setAttribute('aria-valuemax', String(Math.round(max)));
      codeSplit.setAttribute('aria-valuenow', String(Math.round(codeHeight)));
    };
    const applyCodeHeight = (height: number, remember: boolean): void => {
      codeHeight = height;
      codePanel.style.height = `${height}px`;
      syncCodeSplit();
      if (remember) writeCodeHeight(height);
    };
    syncCodeSplit();

    codeSplit.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const { min, max } = codeHeightBounds();
      applyCodeHeight(clamp(codeHeight + (event.key === 'ArrowUp' ? 16 : -16), min, max), true);
      paintPreview();
    });

    codeSplit.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      codeSplit.setPointerCapture(event.pointerId);
      const startY = event.clientY;
      const startHeight = codePanel.getBoundingClientRect().height;
      const move = (next: PointerEvent): void => {
        const { min, max } = codeHeightBounds();
        applyCodeHeight(clamp(startHeight - (next.clientY - startY), min, max), false);
      };
      const up = (): void => {
        codeSplit.removeEventListener('pointermove', move);
        codeSplit.removeEventListener('pointerup', up);
        writeCodeHeight(codePanel.getBoundingClientRect().height);
        paintPreview();
      };
      codeSplit.addEventListener('pointermove', move);
      codeSplit.addEventListener('pointerup', up);
    });

    const resizeObserver = new ResizeObserver(() => {
      syncCodeSplit();
      if (zoom === 'fit') paintPreview();
    });
    resizeObserver.observe(stageFrame);

    // ———————— 引用同步 ————————

    /** 代码面板里的当前文本（面板未就绪时退回状态里的那一份）。 */
    const codeText = (): string => code?.getValue() ?? templateText ?? renderBody;

    /** 把新文本写回代码面板与状态：`setValue` 不触发 onChange，状态要自己同步。 */
    const writeCodeText = (next: string): void => {
      if (templateText !== undefined) templateText = next;
      else renderBody = next;
      code?.setValue(next);
      changed({ left: false, right: false });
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
      const handle = code;
      if (handle === undefined) return;
      const text = handle.getValue();
      const hits = countReferenceMatches(text, rewrites);
      if (hits === 0) return;
      const first = rewrites[0] as ReferenceRewrite;
      const ok = await confirmDialog({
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
      const applied = applyReferenceRewrites(text, rewrites);
      writeCodeText(applied.text);
      showToast(`已同步 ${applied.count} 处引用。`, 'success');
    };

    /** L2 模板里 `on` 绑定的事件名：按结构改写（模板是 JSON），同样先问作者。 */
    const syncTemplateEventName = async (from: string, to: string): Promise<void> => {
      const applied = rewriteTemplateEventName(templateText ?? '', from, to);
      if (applied.count === 0) return;
      const ok = await confirmDialog({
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

    /** 代码里还没用到的可调项：新建字段不再自动插码，改成在代码面板顶部点一下才插。 */
    const renderUnused = (): void => {
      const mode = codeMode();
      const text = codeText();
      const fields =
        mode === 'template' || text === ''
          ? []
          : spec.fields.filter(
              (field) =>
                !renameHighlightTexts(mode, spec, field).some(
                  (access) => countReferenceMatches(text, [{ from: access, to: access }]) > 0,
                ),
            );
      unusedHost.hidden = fields.length === 0;
      unusedHost.replaceChildren(
        el('span', {
          class: 'component-code__hint',
          text: '还没在代码里用到（点一下在光标处插入）：',
        }),
        ...fields.map((field) =>
          el('button', {
            class: 'button component-code__unused-item',
            text: fieldAccess(field),
            attrs: { type: 'button', title: `在光标处插入 ${fieldAccess(field)}` },
            on: { click: () => insertFieldAccess(field) },
          }),
        ),
      );
    };

    /** 已发布版本的源码文本（用于看差异）；L2 模板按当前 JSON 形态序列化。 */
    const publishedSourceText = (): string => {
      if (published === undefined) return '';
      if (isTemplateComponentSource(published)) {
        return JSON.stringify(published.spec.template ?? {}, null, 2);
      }
      return published.renderBody;
    };

    /** 只读查看当前代码与已发布版本的差异：不发布、不改任何东西。 */
    const showPublishedDiff = async (): Promise<void> => {
      if (published === undefined) return;
      const before = publishedSourceText();
      const after = codeText();
      await confirmDialog({
        title: '与已发布版本的差异',
        lines: [
          before === after ? '当前代码与已发布版本相同。' : '下面是当前代码相对已发布版本的改动。',
        ],
        confirm: '关闭',
        cancel: false,
        diff: diffSourceLines(before, after),
      });
    };

    // ———————— 发布与管理 ————————

    const withBusy = async (work: () => Promise<void>): Promise<void> => {
      if (busy) return;
      busy = true;
      renderSaveBadge();
      try {
        await work();
      } finally {
        busy = false;
        if (!disposed) renderSaveBadge();
      }
    };

    const confirmPublish = (): Promise<void> =>
      withBusy(async () => {
        window.clearTimeout(refreshTimer);
        await refresh();
        const errors = findings.filter((item) => item.severity === 'error');
        if (errors.length > 0) {
          problemsOpen = true;
          renderProblems();
          const first = errors[0];
          if (first !== undefined) locate(first);
          showToast(`体检有 ${errors.length} 个错误，修正后再发布。`, 'error');
          return;
        }
        const warnings = findings.length - errors.length;
        let trial: IsolatedTrialResult | undefined;
        if (isolated) {
          // L3：先在沙箱里试运行，通过了再进审核视图。
          publishButton.textContent = '试运行中…';
          try {
            trial = await trialRunIsolatedMaterial(spec, renderBody);
          } finally {
            renderSaveBadge();
          }
          if (disposed) return;
          const trialErrors = trial.findings.filter((item) => item.severity === 'error');
          if (trialErrors.length > 0) {
            findings = [...findings, ...trial.findings];
            problemsOpen = true;
            renderProblems();
            renderSaveBadge();
            showToast(
              `沙箱试运行没有通过（${trialErrors.length} 个错误），修正后再发布。`,
              'error',
            );
            return;
          }
          const approved = await reviewIsolatedDialog({
            title:
              pkg === undefined
                ? `审核并发布「${spec.name}」`
                : `审核并发布「${spec.name}」的新版本`,
            lines: [
              pkg === undefined
                ? '发布后出现在所有大屏的物料库里。'
                : `正在被 ${references.length} 张大屏使用；打开这些大屏时会用新代码渲染，已有组件的配置保留。`,
              ...(warnings + trial.findings.length > 0
                ? [`体检与试运行共有 ${warnings + trial.findings.length} 条警告（不阻止发布）。`]
                : []),
            ],
            diff: diffSourceLines(
              published !== undefined && isIsolatedComponentSource(published)
                ? published.renderBody
                : '',
              renderBody,
            ),
            firstVersion: published === undefined || !isIsolatedComponentSource(published),
            snapshots: trial.snapshots,
            libraries: spec.isolated?.libraries ?? [],
            events: (spec.events ?? []).map((event) => `${event.label}（${event.name}）`),
          });
          if (!approved) return;
        }
        const ok = isolated
          ? true
          : await confirmDialog({
              title: pkg === undefined ? `发布「${spec.name}」` : `发布「${spec.name}」的新版本`,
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
          type,
          source: source(),
          pkg,
          ...(trial === undefined ? {} : { trial }),
        });
        if (!result.ok) {
          if (result.findings !== undefined) {
            findings = result.findings;
            problemsOpen = true;
            renderProblems();
            renderSaveBadge();
          }
          showToast(`发布失败：${result.message}`, 'error');
          return;
        }
        pkg = result.value;
        draft = undefined;
        published = source();
        window.clearTimeout(saveTimer);
        saveState = 'clean';
        if (routeType === undefined)
          history.replaceState(null, '', `#/components/atomic/${encodeURIComponent(type)}`);
        renderSaveBadge();
        renderMenu();
        showToast(`「${spec.name}」已发布，物料库已更新`, 'success');
      });

    const toggleVisibility = (): Promise<void> =>
      withBusy(async () => {
        if (pkg === undefined) return;
        const visible = pkg.manifest.libraryVisible === false;
        const result = await setAtomicVisibility(pkg, visible);
        if (!result.ok) {
          showToast(`${visible ? '上架' : '下架'}失败：${result.message}`, 'error');
          return;
        }
        pkg = result.value;
        renderMenu();
        showToast(visible ? '已上架' : '已下架：物料库不再显示，已有大屏照常渲染', 'success');
      });

    const discard = (): Promise<void> =>
      withBusy(async () => {
        if (published === undefined) return;
        const ok = await confirmDialog({
          title: '放弃未发布的改动',
          lines: ['回到已发布版本，草稿会被删除。'],
          confirm: '放弃改动',
          danger: true,
        });
        if (!ok) return;
        const result = await discardAtomicDraft(type);
        if (!result.ok) {
          showToast(`操作失败：${result.message}`, 'error');
          return;
        }
        draft = undefined;
        window.clearTimeout(saveTimer);
        applySource(published);
        saveState = 'clean';
        renderAll();
      });

    const duplicate = (): Promise<void> =>
      withBusy(async () => {
        const nextType = createAtomicComponentType(type.slice('host.online.'.length) || spec.name);
        const result = await saveAtomicDraft({
          type: nextType,
          source: {
            ...source(),
            spec: { ...source().spec, type: nextType, name: `${spec.name} 副本` },
          },
          revision: 0,
        });
        if (!result.ok) {
          showToast(`复制失败：${result.message}`, 'error');
          return;
        }
        await leave(() => goToAtomicComponent(nextType));
      });

    const remove = (): Promise<void> =>
      withBusy(async () => {
        const ok = await confirmDialog({
          title: `删除「${spec.name}」`,
          lines: [
            pkg === undefined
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
          type,
          name: spec.name,
          category: spec.category,
          keywords: spec.keywords,
          status: pkg === undefined ? 'unpublished' : 'listed',
          hasDraft: draft !== undefined,
          pkg,
          draft,
          references,
          updatedAt: '',
          working: source(),
          published,
        });
        if (!result.ok) {
          const screens = result.references ?? [];
          await confirmDialog({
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
              run: () => goToEdit(screen.id),
            })),
          });
          return;
        }
        window.clearTimeout(saveTimer);
        saveState = 'clean';
        showToast(`已删除「${spec.name}」`, 'success');
        goToComponents();
      });

    // ———————— 载入 ————————

    const applySource = (next: AtomicComponentSource): void => {
      const { template, ...rest } = next.spec;
      spec = isTemplateComponentSource(next) ? (rest as BaseScreenMaterialSpec) : next.spec;
      renderBody = next.renderBody;
      isolated = isIsolatedComponentSource(next);
      templateText =
        template === undefined
          ? undefined
          : typeof template === 'string'
            ? template
            : JSON.stringify(template, null, 2);
      previewSize = isSize(spec.defaultSize)
        ? { ...spec.defaultSize }
        : { width: 240, height: 120 };
      code?.setValue(templateText ?? renderBody);
      selected = undefined;
    };

    const renderAll = (): void => {
      nameInput.value = typeof spec.name === 'string' ? spec.name : '';
      renderSaveBadge();
      renderMenu();
      renderLeft();
      renderRight();
      renderCenterBar();
      syncCenterMode();
      renderStageToolbar();
      renderProblems();
      renderUnused();
      scheduleRefresh(0);
    };

    const start = async (): Promise<void> => {
      if (routeType === undefined) {
        // 中文名 slug 为空：用模板 id 作类型前缀，类型更可读（host.online.ring-xxxx）。
        type = createAtomicComponentType(template.id);
        applySource(template.build(type));
        saveState = 'dirty';
        mountCode();
        renderAll();
        renderSaveBadge();
        // 新建即存一份草稿：组件库里马上能看到它，刷新也不丢。
        void saveDraft();
        return;
      }
      type = routeType;
      const library = await loadComponentLibrary(controller.signal);
      if (disposed) return;
      const item = library.ok
        ? library.value.atomic.find((candidate) => candidate.type === type)
        : undefined;
      if (item === undefined || item.working === undefined) {
        page.replaceChildren(
          el('div', { class: 'page ds-page' }, [
            el('div', { class: 'error-banner', attrs: { role: 'alert' } }, [
              el('span', {
                class: 'error-banner__message',
                text: library.ok
                  ? '组件不存在、已被删除或源码无法读取。'
                  : (library.diagnostics[0]?.message ?? '读取失败。'),
              }),
              el('button', { class: 'button', text: '返回组件库', on: { click: goToComponents } }),
            ]),
          ]),
        );
        return;
      }
      pkg = item.pkg;
      draft = item.draft;
      published = item.published;
      references = item.references;
      applySource(item.working);
      mountCode();
      renderAll();
    };

    const mountCode = (): void => {
      if (code !== undefined) return;
      const template = templateText !== undefined;
      kindBadge.textContent = isolated ? '原子 · 隔离代码' : template ? '原子 · 无代码' : '原子';
      codeHead.replaceChildren(
        el('strong', {
          text: template ? '模板（JSON）' : isolated ? '组件代码（沙箱运行）' : '渲染代码',
        }),
        el('span', {
          class: 'component-code__hint',
          text: template
            ? '受限 SVG 图元 + 绑定表达式，不含代码 · Ctrl/⌘+S 保存草稿 · Ctrl/⌘+Enter 刷新预览'
            : isolated
              ? '导出 create(env)，只在沙箱里运行，不能联网 · Ctrl/⌘+S 保存草稿 · Ctrl/⌘+Enter 刷新预览'
              : '只在 root 里绘制 · Ctrl/⌘+S 保存草稿 · Ctrl/⌘+Enter 刷新预览',
        }),
      );
      codePanel.dataset.componentCodeMode = template
        ? 'template'
        : isolated
          ? 'isolated'
          : 'render';
      code = createCodeEditor({
        value: templateText ?? renderBody,
        completions: template
          ? []
          : isolated
            ? ISOLATED_CONTEXT_COMPLETIONS
            : RENDER_CONTEXT_COMPLETIONS,
        ...(template
          ? {}
          : {
              fieldCompletions: () => fieldCompletionGroups(accessMode(), spec),
            }),
        language: template ? 'json' : 'javascript',
        onChange: (value) => {
          if (templateText !== undefined) templateText = value;
          else renderBody = value;
          changed({ left: false, right: false });
        },
        onSave: () => void saveDraft(),
        onRun: () => scheduleRefresh(0),
      });
      codeHost.replaceChildren(code.element);
    };

    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (!UNSAVED_STATES.includes(saveState)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const onDocumentClick = (event: MouseEvent): void => {
      if (
        menuOpen &&
        !(event.target instanceof Node && menu.parentElement?.contains(event.target))
      ) {
        menuOpen = false;
        renderMenu();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onDocumentClick);

    renderCenterBar();
    syncCenterMode();
    renderStageToolbar();
    void start();

    return () => {
      if (saveState === 'dirty') void saveDraft();
      disposed = true;
      controller.abort();
      window.clearTimeout(refreshTimer);
      resizeObserver.disconnect();
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onDocumentClick);
      code?.destroy();
      for (const overlay of document.querySelectorAll('[data-component-dialog]')) overlay.remove();
      closeSectionManager();
    };
  },
};

// ———————————————————————————— 规格小工具 ————————————————————————————

function readHashParam(name: string): string | undefined {
  const hash = window.location.hash;
  const index = hash.indexOf('?');
  if (index < 0) return undefined;
  return new URLSearchParams(hash.slice(index + 1)).get(name) ?? undefined;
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

// ———————————————————————————— 表单小工具 ————————————————————————————

interface CollapsibleBlock {
  readonly block: HTMLElement;
  readonly body: HTMLElement;
  readonly setOpen: (open: boolean) => void;
}

/** 左栏的可折叠块：标题行整行可点，折叠后只留一行摘要，首屏因此只暴露当前用得到的概念。 */
function collapsibleBlock(options: {
  readonly title: string;
  readonly block: string;
  readonly hook?: string;
  readonly open: boolean;
  readonly summary?: string;
  readonly onToggle: () => void;
}): CollapsibleBlock {
  const chevron = el('span', {
    class: 'component-block__chevron',
    text: '▾',
    attrs: { 'aria-hidden': 'true' },
  });
  const title = el('span', { class: 'component-block__title', text: options.title });
  const summary =
    options.summary === undefined
      ? undefined
      : el('span', { class: 'component-block__summary', text: options.summary });
  const toggle = el(
    'button',
    {
      class: 'component-block__toggle',
      attrs: { type: 'button', 'aria-expanded': String(options.open) },
      on: { click: () => options.onToggle() },
    },
    [chevron, title, ...(summary === undefined ? [] : [summary])],
  );
  const body = el('div', { class: 'component-block__body' });
  const block = el(
    'section',
    {
      class: 'component-block component-block--collapsible',
      attrs: {
        'data-block': options.block,
        ...(options.hook === undefined ? {} : { [options.hook]: '' }),
      },
    },
    [toggle, body],
  );
  const setOpen = (open: boolean): void => {
    toggle.setAttribute('aria-expanded', String(open));
    body.hidden = !open;
    if (summary !== undefined) summary.hidden = open;
  };
  setOpen(options.open);
  return { block, body, setOpen };
}

function row(label: string, control: HTMLElement): HTMLElement {
  const wrapper = el('label', { class: 'component-row' }, [
    el('span', { class: 'component-row__label', text: label }),
  ]);
  wrapper.append(control);
  return wrapper;
}

/**
 * 显示条件：依赖字段 + 操作符 + 取值。带取值的操作符只认开关 / 选项字段，
 * 存在性操作符可以依赖任意字段——操作符下拉因此按依赖字段的类型收窄，不会写出非法条件。
 */
function conditionEditor(
  condition: BaseScreenMaterialSpecVisibleWhen | undefined,
  candidates: readonly Field[],
  onChange: (next: BaseScreenMaterialSpecVisibleWhen | undefined) => void,
): HTMLElement[] {
  const draft = readSpecCondition(condition);
  const dependency = candidates.find((field) => field.key === draft?.key);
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
  // 结论句放在控件之后：作者改完操作符与取值，一句话确认这一项什么时候出现。
  const summary = describeSpecCondition(condition, candidates);
  const done = (list: HTMLElement[]): HTMLElement[] =>
    summary === undefined
      ? list
      : [...list, el('p', { class: 'component-condition__summary', text: summary })];
  const rows: HTMLElement[] = [
    row(
      '仅当……时显示',
      select(
        [
          { value: '', label: '始终显示' },
          ...candidates.map((field) => ({ value: field.key, label: `「${field.label}」` })),
        ],
        dependency?.key ?? '',
        (value) => {
          const target = candidates.find((field) => field.key === value);
          if (target === undefined) {
            commit(undefined);
            return;
          }
          const targetValued = target.kind === 'boolean' || target.kind === 'choice';
          const nextOperator = targetValued || meta?.valued !== true ? operator : 'exists';
          const nextMeta = COMPONENT_CONDITION_OPERATORS.find((item) => item.id === nextOperator);
          commit({
            key: target.key,
            operator: nextOperator,
            values:
              nextMeta?.valued === true ? [conditionValueOptions(target)[0]?.value ?? ''] : [],
          });
        },
      ),
    ),
  ];
  if (dependency === undefined) return done(rows);
  rows.push(
    row(
      '条件',
      select(
        operators.map((item) => ({ value: item.id, label: item.label })),
        operator,
        (value) => {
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
        },
      ),
    ),
  );
  if (meta?.valued !== true) {
    rows.push(
      el('p', {
        class: 'component-hint',
        text: `这一项只在「${dependency.label}」有值 / 没有值时出现；预览里每个可调项都有默认值，所以「未设置」在预览中始终不成立。`,
      }),
    );
    return done(rows);
  }
  if (meta.multiple) {
    rows.push(
      el('div', { class: 'component-row' }, [
        el('span', { class: 'component-row__label', text: '取值' }),
        el(
          'div',
          { class: 'component-check-list' },
          options.map((option) =>
            checkbox(option.label, values.includes(option.value), (checked) => {
              const next = new Set(values);
              if (checked) next.add(option.value);
              else next.delete(option.value);
              commit({
                key: dependency.key,
                operator,
                values: options.map((item) => item.value).filter((item) => next.has(item)),
              });
            }),
          ),
        ),
      ]),
    );
    return done(rows);
  }
  rows.push(
    row(
      '取值',
      select(options, values[0] ?? options[0]?.value ?? '', (value) =>
        commit({ key: dependency.key, operator, values: [value] }),
      ),
    ),
  );
  return done(rows);
}

function textInput(
  value: string,
  onInput: (value: string) => void,
  ariaLabel?: string,
): HTMLInputElement {
  const input = el('input', {
    class: 'field component-input',
    attrs: { type: 'text', ...(ariaLabel === undefined ? {} : { 'aria-label': ariaLabel }) },
  });
  input.value = value;
  input.addEventListener('input', () => onInput(input.value));
  return input;
}

/**
 * 数字输入：打字过程中只改本地文本，失焦 / 回车才提交——清空不会被旧值顶回去，
 * 非法输入恢复成原值（不写 0）。
 */
function numberInput(
  value: number,
  bounds: { readonly min?: number; readonly max?: number; readonly step?: number },
  onChange: (value: number) => void,
): HTMLInputElement {
  const input = el('input', {
    class: 'field component-input component-input--number',
    attrs: { type: 'number' },
  });
  if (bounds.min !== undefined) input.min = String(bounds.min);
  if (bounds.max !== undefined) input.max = String(bounds.max);
  if (bounds.step !== undefined) input.step = String(bounds.step);
  let text = String(value);
  /** 上一次提交成功的值：非法输入恢复成它，而不是回到控件创建时的初值。 */
  let committed = value;
  input.value = text;
  const commit = (): void => {
    const trimmed = text.trim();
    const numeric = Number(trimmed);
    if (trimmed === '' || !Number.isFinite(numeric)) {
      text = String(committed);
      input.value = text;
      return;
    }
    committed = numeric;
    onChange(numeric);
  };
  input.addEventListener('input', () => {
    text = input.value;
  });
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') input.blur();
  });
  return input;
}

/** 可留空的数字输入（最小值 / 最大值 / 步长）：清空即提交 undefined，非法输入恢复原值。 */
function boundNumberInput(
  value: number | undefined,
  onCommit: (value: number | undefined) => void,
): HTMLInputElement {
  const input = el('input', {
    class: 'field component-input component-input--number',
    attrs: { type: 'number', step: 'any' },
  });
  let text = value === undefined ? '' : String(value);
  /** 上一次提交成功的值：非法输入恢复成它，而不是回到控件创建时的初值。 */
  let committed = value;
  input.value = text;
  const commit = (): void => {
    const trimmed = text.trim();
    if (trimmed === '') {
      committed = undefined;
      onCommit(undefined);
      return;
    }
    const numeric = Number(trimmed);
    if (!Number.isFinite(numeric)) {
      text = committed === undefined ? '' : String(committed);
      input.value = text;
      return;
    }
    committed = numeric;
    onCommit(numeric);
  };
  input.addEventListener('input', () => {
    text = input.value;
  });
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') input.blur();
  });
  return input;
}

function select(
  options: readonly { readonly value: string; readonly label: string }[],
  value: string,
  onChange: (value: string) => void,
  ariaLabel?: string,
): HTMLSelectElement {
  const control = el(
    'select',
    {
      class: 'field component-input',
      attrs: ariaLabel === undefined ? {} : { 'aria-label': ariaLabel },
    },
    options.map((option) => {
      const item = el('option', { text: option.label, attrs: { value: option.value } });
      item.selected = option.value === value;
      return item;
    }),
  );
  control.addEventListener('change', () => onChange(control.value));
  return control;
}

function checkbox(
  label: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
): HTMLElement {
  const box = el('input', { attrs: { type: 'checkbox' } });
  box.checked = checked;
  box.addEventListener('change', () => onChange(box.checked));
  return el('label', { class: 'component-check' }, [box, el('span', { text: label })]);
}

function segmented(
  label: string,
  options: readonly { readonly value: string; readonly label: string }[],
  value: string,
  onChange: (value: string) => void,
): HTMLElement {
  return el(
    'div',
    { class: 'component-segmented', attrs: { role: 'group', 'aria-label': label } },
    options.map((option) =>
      el('button', {
        class: 'component-segmented__item',
        text: option.label,
        attrs: { type: 'button', 'aria-pressed': String(option.value === value) },
        on: { click: () => onChange(option.value) },
      }),
    ),
  );
}

function iconButton(text: string, label: string, onClick: () => void): HTMLButtonElement {
  return el('button', {
    class: 'button component-icon-button',
    text,
    attrs: { type: 'button', 'aria-label': label, title: label },
    on: { click: onClick },
  });
}

/** 按控件类型编辑默认值（左栏定义表单与右栏检查器共用）。 */
function defaultEditor(
  field: Field,
  onChange: (value: string | number | boolean) => void,
): HTMLElement {
  switch (field.kind) {
    case 'number':
      return numberInput(
        typeof field.default === 'number' ? field.default : 0,
        {
          ...(field.min === undefined ? {} : { min: field.min }),
          ...(field.max === undefined ? {} : { max: field.max }),
          ...(field.step === undefined ? {} : { step: field.step }),
        },
        onChange,
      );
    case 'boolean': {
      const box = el('input', { attrs: { type: 'checkbox' } });
      box.checked = field.default === true;
      box.addEventListener('change', () => onChange(box.checked));
      return box;
    }
    case 'choice':
      return select(
        (field.options ?? []).map((option) => ({ value: option, label: option })),
        String(field.default),
        onChange,
      );
    case 'color': {
      const text = textInput(String(field.default), (value) => {
        if (/^#[0-9a-fA-F]{6}$/.test(value)) picker.value = value;
        onChange(value);
      });
      const picker = el('input', {
        class: 'component-color',
        attrs: { type: 'color', 'aria-label': `${field.label}取色` },
      });
      picker.value = /^#[0-9a-fA-F]{6}$/.test(String(field.default))
        ? String(field.default)
        : '#000000';
      picker.addEventListener('input', () => {
        text.value = picker.value;
        onChange(picker.value);
      });
      return el('span', { class: 'component-color-field' }, [picker, text]);
    }
    default:
      return textInput(String(field.default), onChange);
  }
}

// ———————————————————————————— 对话框 ————————————————————————————

/** 只显示改动附近 2 行，中间折叠成一行省略号。 */
function diffBlock(
  diff: readonly DiffLine[],
  hook: string,
  heading?: string,
): readonly HTMLElement[] {
  const added = diff.filter((line) => line.kind === 'add').length;
  const removed = diff.filter((line) => line.kind === 'remove').length;
  const keep = diff.map((_line, index) =>
    diff.slice(Math.max(0, index - 2), index + 3).some((near) => near.kind !== 'same'),
  );
  return [
    el('h3', {
      class: 'component-review__heading',
      text: heading ?? `代码改动（+${added} / -${removed} 行）`,
    }),
    added + removed === 0
      ? el('p', { class: 'component-hint', text: '代码与已发布版本相同。' })
      : el(
          'pre',
          { class: 'component-review__diff', attrs: { [hook]: '' } },
          diff.flatMap((line, index) =>
            keep[index] === true
              ? [
                  el('span', {
                    class: `component-review__line component-review__line--${line.kind}`,
                    text: `${line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '} ${line.text}`,
                  }),
                ]
              : index > 0 && keep[index - 1] === true
                ? [
                    el('span', {
                      class: 'component-review__line component-review__line--gap',
                      text: '  …',
                    }),
                  ]
                : [],
          ),
        ),
  ];
}

/**
 * L3 发布前的人工审核：代码差异、沙箱试运行画面、用到的预置库与事件。
 * 审核人看完点「确认发布」才写包；智能体不能走到这一步。
 */
function reviewIsolatedDialog(options: {
  readonly title: string;
  readonly lines: readonly string[];
  readonly diff: readonly DiffLine[];
  readonly firstVersion: boolean;
  readonly snapshots: IsolatedTrialResult['snapshots'];
  readonly libraries: readonly string[];
  readonly events: readonly string[];
}): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = el('div', { class: 'ds-overlay', attrs: { 'data-component-dialog': '' } });
    const done = (value: boolean): void => {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      resolve(value);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') done(false);
    };
    const added = options.diff.filter((line) => line.kind === 'add').length;
    const shots = el(
      'div',
      { class: 'component-review__shots', attrs: { 'data-component-review-shots': '' } },
      options.snapshots.map((shot) =>
        el('figure', { class: 'component-review__shot' }, [
          shot.image === undefined
            ? el('span', { class: 'component-review__missing', text: '没有画面' })
            : el('img', { attrs: { src: shot.image, alt: `${shot.label}试运行画面` } }),
          el('figcaption', {
            text: `${shot.label} ${shot.size.width} × ${shot.size.height} · 首帧 ${shot.firstFrameMs ?? '—'} ms`,
          }),
        ]),
      ),
    );
    const confirmButton = el('button', {
      class: 'button button--primary',
      text: '确认发布',
      attrs: { type: 'button', 'data-component-dialog-confirm': '' },
      on: { click: () => done(true) },
    });
    overlay.append(
      el(
        'div',
        {
          class: 'ds-dialog component-review',
          attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': options.title },
        },
        [
          el('h2', { class: 'ds-dialog__title', text: options.title }),
          el('div', { class: 'ds-dialog__body' }, [
            ...options.lines.map((line) => el('p', { text: line })),
            el('h3', { class: 'component-review__heading', text: '沙箱试运行（示例数据）' }),
            shots,
            ...diffBlock(
              options.diff,
              'data-component-review-diff',
              options.firstVersion ? `组件代码（首个版本，${added} 行）` : undefined,
            ),
            el('dl', { class: 'component-review__facts' }, [
              el('dt', { text: '预置库' }),
              el('dd', {
                text: options.libraries.length === 0 ? '无' : options.libraries.join('、'),
              }),
              el('dt', { text: '事件' }),
              el('dd', { text: options.events.length === 0 ? '无' : options.events.join('、') }),
              el('dt', { text: '网络' }),
              el('dd', { text: '无（沙箱断网）' }),
            ]),
          ]),
          el('div', { class: 'ds-dialog__actions' }, [
            el('button', {
              class: 'button',
              text: '取消',
              attrs: { type: 'button' },
              on: { click: () => done(false) },
            }),
            confirmButton,
          ]),
        ],
      ),
    );
    document.addEventListener('keydown', onKey);
    document.body.append(overlay);
    confirmButton.focus();
  });
}

function confirmDialog(options: {
  readonly title: string;
  readonly lines: readonly string[];
  readonly confirm: string;
  readonly danger?: boolean;
  readonly cancel?: boolean;
  readonly links?: readonly { readonly label: string; readonly run: () => void }[];
  /** 只读查看差异时附带的代码改动；不带就不显示。 */
  readonly diff?: readonly DiffLine[];
}): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = el('div', { class: 'ds-overlay', attrs: { 'data-component-dialog': '' } });
    const done = (value: boolean): void => {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      resolve(value);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') done(false);
    };
    const confirmButton = el('button', {
      class: `button ${options.danger === true ? 'button--danger' : 'button--primary'}`,
      text: options.confirm,
      attrs: { type: 'button', 'data-component-dialog-confirm': '' },
      on: { click: () => done(true) },
    });
    overlay.append(
      el(
        'div',
        {
          class: 'ds-dialog',
          attrs: { role: 'alertdialog', 'aria-modal': 'true', 'aria-label': options.title },
        },
        [
          el('h2', { class: 'ds-dialog__title', text: options.title }),
          el('div', { class: 'ds-dialog__body' }, [
            ...options.lines.map((line) => el('p', { text: line })),
            ...(options.diff === undefined
              ? []
              : diffBlock(options.diff, 'data-component-confirm-diff')),
          ]),
          ...(options.links === undefined || options.links.length === 0
            ? []
            : [
                el(
                  'ul',
                  { class: 'ds-ref-list' },
                  options.links.map((link) =>
                    el('li', { class: 'ds-ref-list__item' }, [
                      el('button', {
                        class: 'ds-ref-list__link',
                        text: link.label,
                        attrs: { type: 'button' },
                        on: {
                          click: () => {
                            done(false);
                            link.run();
                          },
                        },
                      }),
                    ]),
                  ),
                ),
              ]),
          el('div', { class: 'ds-dialog__actions' }, [
            ...(options.cancel === false
              ? []
              : [
                  el('button', {
                    class: 'button',
                    text: '取消',
                    attrs: { type: 'button' },
                    on: { click: () => done(false) },
                  }),
                ]),
            confirmButton,
          ]),
        ],
      ),
    );
    document.addEventListener('keydown', onKey);
    document.body.append(overlay);
    confirmButton.focus();
  });
}
