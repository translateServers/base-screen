<script setup lang="ts">
import { BaseScreenDesigner } from '@base-screen/vue';
import type {
  BaseScreenDesignerElement,
  BaseScreenDesignerMountOptions,
  BaseScreenMountHandle,
  BaseScreenRuntime,
} from 'base-screen';
import type {
  ScreenDocument,
  ScreenParseResult,
  ScreenProjectAdapter,
  ScreenProjectEnvelope,
  ScreenSize,
} from 'base-screen/contracts';
import type { BaseScreenFragmentBody, BaseScreenFragmentDefinition } from 'base-screen/plugin-core';
import {
  auditBaseScreenFragment,
  type BaseScreenAuthoringFinding,
  hasBaseScreenAuthoringErrors,
} from 'base-screen/plugins';
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { createLogger } from '../lib/logger';
import { showToast } from '../lib/toast';
import {
  createFragmentId,
  deleteFragment,
  type FragmentComponentItem,
  loadComponentLibrary,
  saveFragmentDefinition,
} from '../screen/component-library';
import { loadHostRuntime } from '../screen/host-runtime';
import { TOOL_MATERIAL_TYPES } from '../screen/register';

/**
 * 组合编辑器：主区内嵌一个独立的 `<base-screen-designer>` 作为组合画布，
 * 只装这一个组合的展开结果；作者在里面摆放、改属性、调层级，交互与大屏画布完全相同。
 *
 * 只用既有公共 API：打开时 `insertComponentFragment` 展开，保存时对全部根组件
 * `createComponentFragment` 回写分片，再经 SDK 体检与后端存储。组合画布的文档只在内存里，不是一张大屏。
 */
const PROJECT_ID = 'component-fragment-canvas';
const CANVAS_MARGIN = 80;
const MIN_CANVAS: ScreenSize = { width: 960, height: 540 };
const OUTLINE_INTERVAL = 800;
const logger = createLogger('component-fragment-edit');

/** 新建组合的起点：一个空容器外壳，作者把组件拖进去。 */
const STARTER_BODY: BaseScreenFragmentBody = {
  shell: {
    key: 'shell',
    materialType: 'base.container',
    name: '卡片',
    size: { width: 320, height: 180 },
  },
  nodes: [
    {
      key: 'title',
      materialType: 'base.text',
      name: '标题',
      offset: { x: 16, y: 12 },
      size: { width: 200, height: 28 },
    },
  ],
};

const route = useRoute();
const router = useRouter();
const routeId =
  typeof route.params.id === 'string' && route.params.id !== 'new' ? route.params.id : undefined;

const id = ref(routeId ?? createFragmentId());
const revision = ref<number | undefined>();
const preset = ref(false);
const name = ref('新组合');
const category = ref('我的组合');
const keywords = ref<readonly string[]>([]);
const body = shallowRef<BaseScreenFragmentBody>(STARTER_BODY);
const runtime = ref<BaseScreenRuntime | undefined>();
const findings = ref<readonly BaseScreenAuthoringFinding[]>([]);
const dirty = ref(routeId === undefined);
const busy = ref(false);
const missing = ref(false);

let designer: BaseScreenDesignerElement | undefined;
let lastDocument: ScreenDocument | undefined;
let expanded = false;
let disposed = false;
let controller: AbortController | undefined;
let outlineTimer: number | undefined;

const errors = computed(() => findings.value.filter((item) => item.severity === 'error').length);
const statusText = computed(() =>
  preset.value
    ? '宿主预置组合，只读；可以复制为新组合'
    : dirty.value
      ? revision.value === undefined
        ? '尚未保存'
        : '有未保存的改动'
      : '已保存',
);

/** 左栏折叠块：首屏只暴露当前用得到的概念，其余折成一行摘要。 */
type BlockKey = 'meta' | 'outline' | 'usage';

const openBlocks = ref<Record<BlockKey, boolean>>({ meta: true, outline: true, usage: false });
const problemsOpen = ref(true);
const menuOpen = ref(false);
const menuAnchor = ref<HTMLDivElement | null>(null);
const menuTrigger = ref<HTMLButtonElement | null>(null);

function toggleBlock(key: BlockKey): void {
  openBlocks.value = { ...openBlocks.value, [key]: !openBlocks.value[key] };
}

const nodeCount = computed(
  () => body.value.nodes.length + (body.value.shell === undefined ? 0 : 1),
);

const canvasSize = computed(() =>
  runtime.value === undefined ? undefined : canvasSizeState(body.value, runtime.value.catalog),
);

/** 状态圆点的色调：文字本身已经说明状态，颜色只是辅助。 */
const saveTone = computed<'ok' | 'warning' | 'busy'>(() =>
  preset.value ? 'busy' : dirty.value ? 'warning' : 'ok',
);

const saveState = computed(() =>
  preset.value
    ? 'preset'
    : dirty.value
      ? revision.value === undefined
        ? 'new'
        : 'dirty'
      : 'clean',
);

const problemsText = computed(() =>
  findings.value.length === 0
    ? '体检通过'
    : `体检 ${errors.value} 错误 · ${findings.value.length - errors.value} 警告`,
);

const problemsTone = computed(() =>
  errors.value > 0 ? 'error' : findings.value.length > 0 ? 'warning' : 'ok',
);

const problemsSummary = computed(() => {
  if (findings.value.length === 0) return '通过';
  return errors.value > 0 ? `${errors.value} 错误` : `${findings.value.length} 警告`;
});

function setKeywords(value: string): void {
  keywords.value = value
    .split(/[,，、\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 16);
  dirty.value = true;
}

/** 从没有错误变成有错误时自动展开体检结论：问题不该默认收起。 */
watch(errors, (count, previous) => {
  if (count > 0 && previous === 0) problemsOpen.value = true;
});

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

function definition(): BaseScreenFragmentDefinition {
  return {
    id: id.value,
    name: name.value.trim() === '' ? '未命名组合' : name.value.trim(),
    category: category.value.trim() === '' ? '我的组合' : category.value.trim(),
    keywords: keywords.value,
    ...body.value,
  };
}

function applyItem(item: FragmentComponentItem): void {
  id.value = item.id;
  revision.value = item.preset ? undefined : item.revision;
  preset.value = item.preset;
  name.value = item.name;
  category.value = item.category;
  keywords.value = item.keywords;
  const {
    id: _id,
    name: _name,
    category: _category,
    keywords: _keywords,
    cover: _cover,
    ...rest
  } = item.definition;
  body.value = rest;
  dirty.value = false;
}

function syncFromCanvas(): void {
  const element = designer;
  if (element === undefined) return;
  const current = element.getDocument();
  if (current === undefined || current === lastDocument) return;
  lastDocument = current;
  const extracted = extract(element);
  if (!extracted.ok) {
    findings.value = [
      {
        rule: 'SPEC',
        severity: 'error',
        message: extracted.diagnostics[0]?.message ?? '画布内容不能存为组合。',
      },
    ];
    return;
  }
  if (expanded && JSON.stringify(extracted.value) !== JSON.stringify(body.value))
    dirty.value = true;
  expanded = true;
  body.value = extracted.value;
  void loadHostRuntime().then((next) => {
    if (disposed) return;
    findings.value = auditBaseScreenFragment(definition(), next.catalog);
  });
}

// 只在 runtime 就绪时建一次：画布改动不能重建设计器（所以用 ref 快照而不是 computed）。
const mountOptions = ref<BaseScreenDesignerMountOptions | null>(null);

function createMountOptions(current: BaseScreenRuntime): BaseScreenDesignerMountOptions {
  const canvas = canvasSizeState(body.value, current.catalog);
  return {
    projectId: PROJECT_ID,
    projectAdapter: createMemoryProjectAdapter(emptyDocument(canvas)),
    toolMaterialTypes: TOOL_MATERIAL_TYPES,
    backButton: false,
    fragmentSaveAction: false,
  };
}

function onMountedDesigner(handle: BaseScreenMountHandle<BaseScreenDesignerElement>): void {
  const element = handle.element;
  designer = element;
  handle.onDispose(() => {
    if (designer === element) designer = undefined;
  });
  const inserted = element.insertComponentFragment({
    anchor: { x: CANVAS_MARGIN, y: CANVAS_MARGIN },
    ...body.value,
  });
  if (!inserted.ok) {
    showToast(`组合无法展开：${inserted.diagnostics[0]?.message ?? '未知错误'}`, 'error');
  }
  lastDocument = undefined;
  syncFromCanvas();
  // 展开本身不算作者改动：之后画布再变才标脏。
  expanded = true;
  dirty.value = routeId === undefined;
  outlineTimer = window.setInterval(syncFromCanvas, OUTLINE_INTERVAL);
}

async function save(): Promise<void> {
  if (busy.value) return;
  if (preset.value) {
    // 预置组合只读：复制为新组合后进入它的编辑器。
    busy.value = true;
    const copyId = createFragmentId();
    const result = await saveFragmentDefinition({
      definition: {
        ...definition(),
        id: copyId,
        name: `${definition().name} 副本`,
        category: '我的组合',
      },
      revision: undefined,
    });
    busy.value = false;
    if (!result.ok) {
      showToast(`复制失败：${result.message}`, 'error');
      return;
    }
    void router.push(`/components/fragment/${encodeURIComponent(copyId)}`);
    return;
  }
  lastDocument = undefined;
  syncFromCanvas();
  const next = await loadHostRuntime();
  findings.value = auditBaseScreenFragment(definition(), next.catalog);
  if (hasBaseScreenAuthoringErrors(findings.value)) {
    showToast('体检有错误，修正后再保存。', 'error');
    return;
  }
  busy.value = true;
  const result = await saveFragmentDefinition({
    definition: definition(),
    revision: revision.value,
  });
  busy.value = false;
  if (disposed) return;
  if (!result.ok) {
    showToast(`保存失败：${result.message}`, 'error');
    return;
  }
  revision.value = result.value.revision;
  dirty.value = false;
  if (routeId === undefined) {
    history.replaceState(null, '', `#/components/fragment/${encodeURIComponent(id.value)}`);
  }
  showToast(`组合「${definition().name}」已保存，物料库下次打开大屏时可用`, 'success');
}

async function remove(): Promise<void> {
  if (busy.value || revision.value === undefined) return;
  if (!window.confirm(`删除组合「${definition().name}」？已插入大屏的副本不受影响。`)) return;
  busy.value = true;
  const result = await deleteFragment(id.value);
  busy.value = false;
  if (!result.ok) {
    showToast(`删除失败：${result.message}`, 'error');
    return;
  }
  dirty.value = false;
  showToast('已删除组合', 'success');
  void router.push('/components');
}

onMounted(() => {
  disposed = false;
  const abort = new AbortController();
  controller = abort;
  const start = async (): Promise<void> => {
    if (routeId !== undefined) {
      const library = await loadComponentLibrary(abort.signal);
      if (disposed) return;
      const item = library.ok
        ? library.value.fragments.find((candidate) => candidate.id === routeId)
        : undefined;
      if (item === undefined) {
        missing.value = true;
        return;
      }
      applyItem(item);
    }
    const nextRuntime = await loadHostRuntime();
    if (disposed) return;
    mountOptions.value = createMountOptions(nextRuntime);
    runtime.value = nextRuntime;
  };
  void start().catch((error: unknown) => {
    logger.error('fragment editor bootstrap failed', error);
    showToast('组合画布初始化失败，请返回组件库重试。', 'error');
  });
});

onUnmounted(() => {
  disposed = true;
  controller?.abort();
  window.clearInterval(outlineTimer);
});

/** 组合画布里的全部根组件（连同后代）提取为分片：单个可容纳子节点的根成为外壳。 */
function extract(element: BaseScreenDesignerElement): ScreenParseResult<BaseScreenFragmentBody> {
  const document = element.getDocument();
  const roots = (document?.components ?? [])
    .filter((component) => component.parentId === null)
    .map((component) => component.id);
  if (roots.length === 0) {
    return {
      ok: false,
      diagnostics: [
        {
          severity: 'error',
          code: 'AUTHORING_SOURCE_INVALID',
          path: [],
          message: '画布是空的：至少放一个组件。',
        },
      ],
    };
  }
  return element.createComponentFragment(roots);
}

function canvasSizeState(
  current: BaseScreenFragmentBody,
  catalog: {
    get(type: string): { readonly manifest: { readonly defaultSize: ScreenSize } } | undefined;
  },
): ScreenSize {
  const entries = [...(current.shell === undefined ? [] : [current.shell]), ...current.nodes];
  let width = 0;
  let height = 0;
  for (const entry of entries) {
    const size = entry.size ??
      catalog.get(entry.materialType)?.manifest.defaultSize ?? { width: 80, height: 32 };
    width = Math.max(width, (entry.offset?.x ?? 0) + size.width);
    height = Math.max(height, (entry.offset?.y ?? 0) + size.height);
  }
  return {
    width: Math.max(MIN_CANVAS.width, Math.ceil(width + CANVAS_MARGIN * 2)),
    height: Math.max(MIN_CANVAS.height, Math.ceil(height + CANVAS_MARGIN * 2)),
  };
}

function emptyDocument(size: ScreenSize): ScreenDocument {
  return {
    canvas: { width: size.width, height: size.height, backgroundColor: '#0b1020' },
    components: [],
    variables: [],
    blueprint: { nodes: [], edges: [] },
  };
}

/** 组合画布的项目适配器：文档只在内存里（保存走组合自己的「保存」，不是一张大屏）。 */
function createMemoryProjectAdapter(initial: ScreenDocument): ScreenProjectAdapter {
  let document = initial;
  let revisionNumber = 1;
  const envelope = (): ScreenProjectEnvelope => ({
    projectId: PROJECT_ID,
    revision: String(revisionNumber),
    name: '组合画布',
    description: null,
    document,
    metadata: {},
  });
  return {
    capabilities: { publish: false },
    load: async () => ({ ok: true, value: envelope(), diagnostics: [] }),
    save: async (request) => {
      document = request.document;
      revisionNumber += 1;
      return { ok: true, value: envelope(), diagnostics: [] };
    },
  };
}
</script>

<template>
  <div v-if="missing" class="page ds-page">
    <div class="error-banner" role="alert">
      <span class="error-banner__message">组合不存在或已被删除。</span>
      <button type="button" class="button" @click="router.push('/components')">
        返回组件库
      </button>
    </div>
  </div>
  <div v-else class="component-editor-host">
    <div class="component-editor component-editor--fragment">
      <header class="component-editor__topbar">
        <button
          type="button"
          class="button component-editor__back"
          @click="router.push('/components')"
        >
          ← 组件库
        </button>
        <input
          v-model="name"
          class="component-editor__name"
          type="text"
          aria-label="组合名称"
          maxlength="64"
          data-fragment-name=""
          :readonly="preset"
          @input="dirty = true"
        />
        <span class="ds-badge component-badge component-badge--fragment">组合</span>
        <span class="component-editor__save" aria-live="polite" :data-state="saveState">
          <span class="component-dot" :data-tone="saveTone" aria-hidden="true" />
          {{ statusText }}
        </span>
        <span class="component-library__spacer" />
        <button
          type="button"
          class="button component-editor__problems-toggle"
          :aria-expanded="problemsOpen"
          :data-tone="problemsTone"
          @click="problemsOpen = !problemsOpen"
        >
          {{ problemsText }}
        </button>
        <div
          v-if="!preset && revision !== undefined"
          ref="menuAnchor"
          class="component-editor__menu-anchor"
        >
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
                class="component-editor__menu-item component-editor__menu-item--danger"
                @click="
                  menuOpen = false;
                  remove();
                "
              >
                删除组合
              </button>
            </div>
          </div>
        </div>
        <button
          type="button"
          class="button button--primary"
          data-fragment-save=""
          :disabled="busy"
          @click="save()"
        >
          {{ preset ? '复制为新组合' : '保存' }}
        </button>
      </header>
      <p v-if="preset" class="component-readonly-banner">
        宿主预置组合：这里可以试摆，保存会复制成新组合，不会改动预置本体。
      </p>
      <div class="component-editor__workspace">
        <aside class="component-editor__left" aria-label="组合">
          <div class="component-spec-summary">
            <span class="component-spec-summary__item">
              <span class="component-spec-summary__key">节点</span>
              <span class="component-spec-summary__value">{{ nodeCount }}</span>
            </span>
            <span class="component-spec-summary__item">
              <span class="component-spec-summary__key">外壳</span>
              <span class="component-spec-summary__value">
                {{ body.shell === undefined ? '无' : '有' }}
              </span>
            </span>
            <span class="component-spec-summary__item">
              <span class="component-spec-summary__key">分类</span>
              <span class="component-spec-summary__value">{{ category }}</span>
            </span>
            <span class="component-spec-summary__item">
              <span class="component-spec-summary__key">体检</span>
              <span class="component-spec-summary__value">{{ problemsSummary }}</span>
            </span>
          </div>

          <section class="component-block component-block--collapsible" data-block="meta">
            <button
              type="button"
              class="component-block__toggle"
              :aria-expanded="openBlocks.meta"
              @click="toggleBlock('meta')"
            >
              <span class="component-block__chevron" aria-hidden="true">▾</span>
              <span class="component-block__title">组合信息</span>
              <span v-if="!openBlocks.meta" class="component-block__summary">{{ category }}</span>
            </button>
            <div class="component-block__body" :hidden="!openBlocks.meta">
              <label class="component-row">
                <span class="component-row__label">分类</span>
                <input
                  v-model="category"
                  class="field component-input"
                  type="text"
                  :readonly="preset"
                  @input="dirty = true"
                />
              </label>
              <label class="component-row">
                <span class="component-row__label">关键词</span>
                <input
                  class="field component-input"
                  type="text"
                  :value="keywords.join('，')"
                  :readonly="preset"
                  @input="setKeywords(($event.target as HTMLInputElement).value)"
                />
              </label>
            </div>
          </section>

          <section class="component-block component-block--collapsible" data-block="outline">
            <button
              type="button"
              class="component-block__toggle"
              :aria-expanded="openBlocks.outline"
              @click="toggleBlock('outline')"
            >
              <span class="component-block__chevron" aria-hidden="true">▾</span>
              <span class="component-block__title">组成</span>
              <span v-if="!openBlocks.outline" class="component-block__summary">
                {{ `${nodeCount} 个节点` }}
              </span>
            </button>
            <div class="component-block__body" :hidden="!openBlocks.outline">
              <ol class="component-fragment__nodes">
                <li
                  v-if="body.shell !== undefined"
                  class="component-fragment__node"
                  data-shell="true"
                >
                  <span class="component-fragment__node-name">{{ body.shell.name ?? '外壳' }}</span>
                  <span class="component-fragment__node-tag">外壳</span>
                  <span class="component-fragment__node-type">{{ body.shell.materialType }}</span>
                </li>
                <li
                  v-for="(node, index) in body.nodes"
                  :key="`${node.key}:${index}`"
                  class="component-fragment__node"
                  :data-nested="String(node.parent !== undefined || body.shell !== undefined)"
                >
                  <span class="component-fragment__node-name">{{ node.name ?? '（未命名）' }}</span>
                  <span class="component-fragment__node-type">{{ node.materialType }}</span>
                </li>
              </ol>
            </div>
          </section>

          <section class="component-block component-block--collapsible" data-block="usage">
            <button
              type="button"
              class="component-block__toggle"
              :aria-expanded="openBlocks.usage"
              @click="toggleBlock('usage')"
            >
              <span class="component-block__chevron" aria-hidden="true">▾</span>
              <span class="component-block__title">用法</span>
            </button>
            <div class="component-block__body" :hidden="!openBlocks.usage">
              <p class="component-hint">
                插入大屏后展开为普通组件；修改组合不会影响已插入的副本。
              </p>
              <p class="component-hint">
                在右侧画布里直接编辑：拖入物料、改属性、调层级。组合的边界是全部组件的包围盒。
              </p>
            </div>
          </section>
        </aside>

        <div class="component-editor__center">
          <section class="component-fragment__stage" aria-label="组合画布">
            <div class="component-stage__toolbar">
              <div class="component-stage__group">
                <span class="component-stage__size">
                  {{
                    canvasSize === undefined
                      ? '画布'
                      : `${canvasSize.width} × ${canvasSize.height}`
                  }}
                </span>
                <span class="component-hint">画布里直接编辑：拖入物料、改属性、调层级</span>
              </div>
              <span class="component-library__spacer" />
              <div class="component-stage__group">
                <span class="component-stage__size">{{ `${nodeCount} 个节点` }}</span>
              </div>
            </div>
            <div class="component-fragment__canvas" data-fragment-canvas="">
              <BaseScreenDesigner
                :runtime="runtime ?? null"
                :mount-options="mountOptions"
                :on-mounted="onMountedDesigner"
              />
            </div>
          </section>

          <section
            v-show="problemsOpen"
            class="component-problems"
            aria-label="体检结论"
            data-fragment-audit=""
          >
            <div class="component-problems__head">
              <strong>体检</strong>
              <span>
                {{
                  findings.length === 0
                    ? '符合组合范式，可以保存。'
                    : '错误会阻止保存，警告只提示。'
                }}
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
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  </div>
</template>
