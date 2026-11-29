<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { formatDateTime } from '../lib/format';
import { trapModalFocus } from '../lib/modal-focus';
import { showToast } from '../lib/toast';
import {
  ATOMIC_COMPONENT_TEMPLATES,
  type AtomicComponentItem,
  type ComponentItem,
  type ComponentLibrarySnapshot,
  clearComponentReturn,
  createAtomicComponentType,
  createFragmentId,
  deleteAtomicComponent,
  deleteFragment,
  draftAtomicComponentWithAgent,
  draftIsolatedAtomicComponentWithAgent,
  loadComponentLibrary,
  readComponentReturn,
  saveAtomicDraft,
  saveFragmentDefinition,
  setAtomicVisibility,
} from '../screen/component-library';
import { loadHostRuntime } from '../screen/host-runtime';
import type { ComponentScreenReferenceShape } from '../types';
import ComponentAgentDialog from './ComponentAgentDialog.vue';
import ComponentCover from './ComponentCover.vue';
import ComponentTemplateCover from './ComponentTemplateCover.vue';

/**
 * 组件库（ADR-0106 §2.2 / brief P1）：案例项目的一级页面，与大屏、数据源、素材同级。
 *
 * 原子组件与组合同库混排（ADR-0100 决议 3），按类型 / 状态筛选；删除被引用的原子组件由后端阻断，
 * 页面列出引用它的大屏并建议下架。编辑在两个全页编辑器里进行，这一页只做浏览与管理。
 */
type KindFilter = 'all' | 'atomic' | 'fragment';
type StatusFilter = 'all' | 'listed' | 'unlisted' | 'unpublished' | 'draft';
type Layout = 'grid' | 'list';

const router = useRouter();
const KIND_FILTERS: readonly { readonly id: KindFilter; readonly label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'atomic', label: '原子组件' },
  { id: 'fragment', label: '组合' },
];
const STATUS_FILTERS: readonly { readonly id: StatusFilter; readonly label: string }[] = [
  { id: 'all', label: '全部状态' },
  { id: 'listed', label: '已上架' },
  { id: 'unlisted', label: '已下架' },
  { id: 'unpublished', label: '未发布' },
  { id: 'draft', label: '有未发布改动' },
];
const LAYOUT_KEY = 'base-screen.host.component-library.layout';

const status = ref<'loading' | 'ready' | 'error'>('loading');
const error = ref('');
const snapshot = ref<ComponentLibrarySnapshot | undefined>();
const query = ref('');
const kind = ref<KindFilter>('all');
const statusFilter = ref<StatusFilter>('all');
const layout = ref<Layout>(readLayout());
const pendingDelete = ref<string | undefined>();
const blocked = ref<
  | { readonly key: string; readonly references: readonly ComponentScreenReferenceShape[] }
  | undefined
>();
const busy = ref<string | undefined>();
const templatesOpen = ref(false);
const templatePanel = ref<HTMLDivElement | null>(null);
let releaseTemplates: (() => void) | undefined;
const agentOpen = ref(false);
const catalog = ref<Awaited<ReturnType<typeof loadHostRuntime>>['catalog'] | undefined>();
const returnTarget = readComponentReturn();
let controller: AbortController | undefined;

async function load(): Promise<void> {
  controller?.abort();
  const next = new AbortController();
  controller = next;
  if (status.value !== 'ready') status.value = 'loading';
  const [result, runtime] = await Promise.all([
    loadComponentLibrary(next.signal),
    loadHostRuntime().catch(() => undefined),
  ]);
  if (next.signal.aborted) return;
  catalog.value = runtime?.catalog;
  if (!result.ok) {
    status.value = 'error';
    error.value = result.diagnostics[0]?.message ?? '组件库读取失败。';
    return;
  }
  snapshot.value = result.value;
  status.value = 'ready';
}

onMounted(() => void load());

watch(templatesOpen, async (open) => {
  releaseTemplates?.();
  releaseTemplates = undefined;
  if (!open) return;
  await nextTick();
  if (templatePanel.value === null) return;
  releaseTemplates = trapModalFocus(templatePanel.value, {
    initialFocus: '[data-component-template]',
    onEscape: () => {
      templatesOpen.value = false;
    },
  });
});

onUnmounted(() => releaseTemplates?.());

const total = computed(
  () => (snapshot.value?.atomic.length ?? 0) + (snapshot.value?.fragments.length ?? 0),
);

const items = computed((): readonly ComponentItem[] => {
  const current = snapshot.value;
  if (current === undefined) return [];
  const needle = query.value.trim().toLocaleLowerCase();
  const all: ComponentItem[] = [
    ...(kind.value === 'fragment' ? [] : current.atomic),
    ...(kind.value === 'atomic' ? [] : current.fragments),
  ];
  return all.filter((item) => {
    if (statusFilter.value !== 'all') {
      if (item.kind === 'fragment') return false;
      if (statusFilter.value === 'draft' ? !item.hasDraft : item.status !== statusFilter.value) {
        return false;
      }
    }
    if (needle === '') return true;
    return [item.name, item.category, ...item.keywords].some((text) =>
      text.toLocaleLowerCase().includes(needle),
    );
  });
});

async function withBusy(key: string, work: () => Promise<void>): Promise<void> {
  if (busy.value !== undefined) return;
  busy.value = key;
  try {
    await work();
  } finally {
    busy.value = undefined;
  }
}

function openItem(item: ComponentItem): void {
  void router.push(
    item.kind === 'atomic'
      ? `/components/atomic/${encodeURIComponent(item.type)}`
      : `/components/fragment/${encodeURIComponent(item.id)}`,
  );
}

function toggleVisibility(item: AtomicComponentItem): void {
  void withBusy(item.type, async () => {
    if (item.pkg === undefined) return;
    const visible = item.status !== 'listed';
    const result = await setAtomicVisibility(item.pkg, visible);
    if (!result.ok) {
      showToast(`${visible ? '上架' : '下架'}失败：${result.message}`, 'error');
      return;
    }
    showToast(
      visible ? `「${item.name}」已上架` : `「${item.name}」已下架：已有大屏照常渲染`,
      'success',
    );
    await load();
  });
}

function duplicate(item: ComponentItem): void {
  void withBusy(itemKey(item), async () => {
    if (item.kind === 'atomic') {
      if (item.working === undefined) {
        showToast('源码无法读取，不能复制。', 'error');
        return;
      }
      const name = `${item.name} 副本`;
      const type = createAtomicComponentType(item.type.slice('host.online.'.length));
      const saved = await saveAtomicDraft({
        type,
        source: { ...item.working, spec: { ...item.working.spec, type, name } },
        revision: 0,
      });
      if (!saved.ok) {
        showToast(`复制失败：${saved.message}`, 'error');
        return;
      }
      void router.push(`/components/atomic/${encodeURIComponent(type)}`);
      return;
    }
    const id = createFragmentId();
    const saved = await saveFragmentDefinition({
      definition: { ...item.definition, id, name: `${item.name} 副本` },
      revision: undefined,
    });
    if (!saved.ok) {
      showToast(`复制失败：${saved.message}`, 'error');
      return;
    }
    void router.push(`/components/fragment/${encodeURIComponent(id)}`);
  });
}

function remove(item: ComponentItem): void {
  void withBusy(itemKey(item), async () => {
    pendingDelete.value = undefined;
    if (item.kind === 'fragment') {
      const result = await deleteFragment(item.id);
      if (!result.ok) {
        showToast(`删除失败：${result.message}`, 'error');
        return;
      }
      showToast(`已删除组合「${item.name}」`, 'success');
      await load();
      return;
    }
    const result = await deleteAtomicComponent(item);
    if (!result.ok) {
      if (result.code === 'MATERIAL_IN_USE') {
        blocked.value = { key: itemKey(item), references: result.references ?? [] };
      } else {
        showToast(`删除失败：${result.message}`, 'error');
      }
      return;
    }
    showToast(`已删除「${item.name}」`, 'success');
    await load();
  });
}

function clearFilters(): void {
  query.value = '';
  kind.value = 'all';
  statusFilter.value = 'all';
}

function itemKey(item: ComponentItem): string {
  return item.kind === 'atomic' ? `atomic:${item.type}` : `fragment:${item.id}`;
}

function metaLine(item: ComponentItem): string {
  const parts = [item.category];
  if (item.kind === 'atomic') parts.push(`被 ${item.references.length} 张大屏引用`);
  else if (!item.preset) parts.push('插入后展开，不随修改更新');
  if (item.updatedAt !== '') parts.push(formatDateTime(item.updatedAt));
  return parts.join(' · ');
}

function setLayout(next: Layout): void {
  layout.value = next;
  try {
    localStorage.setItem(LAYOUT_KEY, next);
  } catch {
    // 只是少了一次记忆。
  }
}

function readLayout(): Layout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function goNewAtomic(templateId: string): void {
  void router.push(`/components/atomic/new?template=${encodeURIComponent(templateId)}`);
}
</script>

<template>
  <div class="page ds-page component-library">
    <header class="list-header">
      <div class="list-header__title">
        <h1>组件库</h1>
        <p class="list-header__subtitle">
          在线制作原子组件与组合；发布后出现在所有大屏的物料库里
        </p>
      </div>
      <div class="ds-toolbar">
        <a
          v-if="returnTarget !== null"
          class="button ds-return-link"
          :href="returnTarget.href"
          data-component-return=""
          @click="clearComponentReturn()"
        >
          返回大屏
        </a>
        <button
          type="button"
          class="button"
          data-component-new-fragment=""
          @click="router.push('/components/fragment/new')"
        >
          新建组合
        </button>
        <button
          type="button"
          class="button"
          data-component-agent-draft=""
          @click="agentOpen = true"
        >
          让智能体起草
        </button>
        <button
          type="button"
          class="button button--primary"
          data-component-new-atomic=""
          @click="templatesOpen = true"
        >
          新建原子组件
        </button>
      </div>
    </header>

    <div class="ds-toolbar component-library__filters">
      <input
        v-model="query"
        class="field ds-toolbar__search"
        type="search"
        placeholder="搜索名称、分类、关键词"
        aria-label="搜索组件"
        data-component-search=""
      />
      <div class="ds-toolbar__filters" role="group" aria-label="按类型筛选">
        <button
          v-for="option in KIND_FILTERS"
          :key="option.id"
          type="button"
          class="button ds-filter"
          :class="{ 'ds-filter--active': kind === option.id }"
          :data-filter-value="option.id"
          :aria-pressed="kind === option.id"
          @click="kind = option.id"
        >
          {{ option.label }}
        </button>
      </div>
      <div
        v-if="kind !== 'fragment'"
        class="ds-toolbar__filters"
        role="group"
        aria-label="按状态筛选"
      >
        <button
          v-for="option in STATUS_FILTERS"
          :key="option.id"
          type="button"
          class="button ds-filter"
          :class="{ 'ds-filter--active': statusFilter === option.id }"
          :data-filter-value="option.id"
          :aria-pressed="statusFilter === option.id"
          @click="statusFilter = option.id"
        >
          {{ option.label }}
        </button>
      </div>
      <span class="component-library__spacer" />
      <div class="ds-toolbar__filters" role="group" aria-label="视图">
        <button
          v-for="option in [
            { id: 'grid' as const, label: '卡片' },
            { id: 'list' as const, label: '列表' },
          ]"
          :key="option.id"
          type="button"
          class="button ds-filter"
          :class="{ 'ds-filter--active': layout === option.id }"
          :data-filter-value="option.id"
          :aria-pressed="layout === option.id"
          @click="setLayout(option.id)"
        >
          {{ option.label }}
        </button>
      </div>
    </div>

    <div class="ds-meta">
      <span v-if="status === 'ready'" data-component-total="">
        {{ `原子组件 ${snapshot?.atomic.length ?? 0} · 组合 ${snapshot?.fragments.length ?? 0}` }}
      </span>
      <span v-if="status === 'ready' && items.length !== total" class="ds-meta__hint">
        {{ `筛选后 ${items.length} 个` }}
      </span>
    </div>

    <div>
      <ul
        v-if="(snapshot?.warnings ?? []).length > 0"
        class="component-library__warnings"
        role="status"
      >
        <li v-for="text in snapshot?.warnings ?? []" :key="text">{{ text }}</li>
      </ul>
    </div>

    <div class="component-library__body">
      <div v-if="status === 'loading'" class="component-grid">
        <article
          v-for="index in 6"
          :key="index"
          class="component-card component-card--skeleton"
          aria-hidden="true"
        />
      </div>
      <div v-else-if="status === 'error'" class="error-banner" role="alert">
        <span class="error-banner__message">{{ error }}</span>
        <button type="button" class="button" @click="load()">重试</button>
      </div>
      <div v-else-if="items.length === 0" class="empty-state component-library__empty" data-component-empty="">
        <p>
          {{
            total === 0 && query === '' && kind !== 'fragment'
              ? '还没有在线组件。从一个模板开始，几分钟就能做出第一个。'
              : '没有符合条件的组件。'
          }}
        </p>
        <button
          v-if="total === 0 && query === '' && kind !== 'fragment'"
          type="button"
          class="button button--primary"
          @click="templatesOpen = true"
        >
          从模板新建
        </button>
        <button v-else type="button" class="button" @click="clearFilters()">清除筛选</button>
      </div>
      <div v-else-if="layout === 'grid'" class="component-grid">
        <article
          v-for="item in items"
          :key="itemKey(item)"
          class="component-card"
          :data-component-key="itemKey(item)"
        >
          <ComponentCover
            :name="item.name"
            :source="item.kind === 'atomic' ? item.working : undefined"
            :definition="item.kind === 'fragment' ? item.definition : undefined"
            :catalog="catalog"
            @open="openItem(item)"
          />
          <div class="component-card__body">
            <div class="component-card__head">
              <h2 class="component-card__name">{{ item.name }}</h2>
              <span
                class="ds-badge component-badge"
                :class="`component-badge--${item.kind}`"
              >
                {{ item.kind === 'atomic' ? '原子' : '组合' }}
              </span>
              <template v-if="item.kind === 'fragment'">
                <span v-if="item.preset" class="ds-badge ds-badge--draft">预置</span>
              </template>
              <template v-else>
                <span
                  class="ds-badge"
                  :class="item.status === 'listed' ? 'ds-badge--ready' : 'ds-badge--draft'"
                >
                  {{
                    item.status === 'listed'
                      ? '已上架'
                      : item.status === 'unlisted'
                        ? '已下架'
                        : '未发布'
                  }}
                </span>
                <span
                  v-if="item.hasDraft && item.status !== 'unpublished'"
                  class="ds-badge component-badge--changed"
                >
                  有未发布改动
                </span>
              </template>
            </div>
            <p class="component-card__meta">{{ metaLine(item) }}</p>
            <div class="component-card__actions">
              <template v-if="pendingDelete === itemKey(item)">
                <span class="component-card__confirm">
                  {{ item.kind === 'fragment' ? '已插入大屏的组合不受影响' : '删除后不可恢复' }}
                </span>
                <button
                  type="button"
                  class="button button--danger"
                  data-component-confirm-delete=""
                  @click="remove(item)"
                >
                  确认删除
                </button>
                <button type="button" class="button" @click="pendingDelete = undefined">
                  取消
                </button>
              </template>
              <template v-else>
                <button type="button" class="button" @click="openItem(item)">
                  {{ item.kind === 'fragment' && item.preset ? '查看' : '编辑' }}
                </button>
                <button
                  v-if="item.kind === 'atomic' && item.pkg !== undefined"
                  type="button"
                  class="button"
                  :disabled="busy !== undefined"
                  @click="toggleVisibility(item)"
                >
                  {{ item.status === 'listed' ? '下架' : '上架' }}
                </button>
                <button
                  type="button"
                  class="button"
                  :disabled="busy !== undefined"
                  @click="duplicate(item)"
                >
                  复制
                </button>
                <button
                  v-if="!(item.kind === 'fragment' && item.preset)"
                  type="button"
                  class="button button--danger"
                  :disabled="busy !== undefined"
                  @click="pendingDelete = itemKey(item)"
                >
                  删除
                </button>
              </template>
            </div>
            <div
              v-if="blocked !== undefined && blocked.key === itemKey(item)"
              class="component-card__blocked"
              role="alert"
            >
              <p>
                {{
                  `仍被 ${blocked.references.length} 张大屏引用，不能删除。可以先下架：物料库不再显示，已有大屏照常渲染。`
                }}
              </p>
              <ul class="ds-ref-list">
                <li v-for="screen in blocked.references" :key="screen.id" class="ds-ref-list__item">
                  <button
                    type="button"
                    class="ds-ref-list__link"
                    @click="router.push(`/screens/${encodeURIComponent(screen.id)}/edit`)"
                  >
                    {{ screen.name }}
                  </button>
                </li>
              </ul>
            </div>
          </div>
        </article>
      </div>
      <div v-else class="ds-table-wrap">
        <table class="ds-table component-table">
          <thead>
            <tr>
              <th v-for="label in ['名称', '类型与状态', '分类', '引用', '更新于', '操作']" :key="label" scope="col">
                {{ label }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in items" :key="itemKey(item)" :data-component-key="itemKey(item)">
              <td>
                <button type="button" class="component-table__name" @click="openItem(item)">
                  {{ item.name }}
                </button>
              </td>
              <td>
                <span class="ds-badge component-badge" :class="`component-badge--${item.kind}`">
                  {{ item.kind === 'atomic' ? '原子' : '组合' }}
                </span>
                <template v-if="item.kind === 'fragment'">
                  <span v-if="item.preset" class="ds-badge ds-badge--draft">预置</span>
                </template>
                <template v-else>
                  <span
                    class="ds-badge"
                    :class="item.status === 'listed' ? 'ds-badge--ready' : 'ds-badge--draft'"
                  >
                    {{
                      item.status === 'listed'
                        ? '已上架'
                        : item.status === 'unlisted'
                          ? '已下架'
                          : '未发布'
                    }}
                  </span>
                  <span
                    v-if="item.hasDraft && item.status !== 'unpublished'"
                    class="ds-badge component-badge--changed"
                  >
                    有未发布改动
                  </span>
                </template>
              </td>
              <td>{{ item.category }}</td>
              <td>{{ item.kind === 'atomic' ? `${item.references.length} 张大屏` : '—' }}</td>
              <td>{{ item.updatedAt === '' ? '预置' : formatDateTime(item.updatedAt) }}</td>
              <td class="ds-actions">
                <div class="component-card__actions">
                  <template v-if="pendingDelete === itemKey(item)">
                    <span class="component-card__confirm">
                      {{ item.kind === 'fragment' ? '已插入大屏的组合不受影响' : '删除后不可恢复' }}
                    </span>
                    <button
                      type="button"
                      class="button button--danger"
                      data-component-confirm-delete=""
                      @click="remove(item)"
                    >
                      确认删除
                    </button>
                    <button type="button" class="button" @click="pendingDelete = undefined">
                      取消
                    </button>
                  </template>
                  <template v-else>
                    <button type="button" class="button" @click="openItem(item)">
                      {{ item.kind === 'fragment' && item.preset ? '查看' : '编辑' }}
                    </button>
                    <button
                      v-if="item.kind === 'atomic' && item.pkg !== undefined"
                      type="button"
                      class="button"
                      :disabled="busy !== undefined"
                      @click="toggleVisibility(item)"
                    >
                      {{ item.status === 'listed' ? '下架' : '上架' }}
                    </button>
                    <button
                      type="button"
                      class="button"
                      :disabled="busy !== undefined"
                      @click="duplicate(item)"
                    >
                      复制
                    </button>
                    <button
                      v-if="!(item.kind === 'fragment' && item.preset)"
                      type="button"
                      class="button button--danger"
                      :disabled="busy !== undefined"
                      @click="pendingDelete = itemKey(item)"
                    >
                      删除
                    </button>
                  </template>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div
      v-if="templatesOpen"
      class="ds-overlay"
      data-component-templates=""
      @click.self="templatesOpen = false"
    >
      <div
        ref="templatePanel"
        class="ds-dialog component-template-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="选择模板"
      >
        <h2 class="ds-dialog__title">从模板新建原子组件</h2>
        <p class="ds-desc">模板都已符合组件范式；进入编辑器后可以改可调项、数据与代码。</p>
        <div class="component-template-grid">
          <button
            v-for="template in ATOMIC_COMPONENT_TEMPLATES"
            :key="template.id"
            type="button"
            class="component-template"
            :data-component-template="template.id"
            @click="
              templatesOpen = false;
              goNewAtomic(template.id);
            "
          >
            <ComponentTemplateCover :source="template.build('host.online.template-preview')" />
            <strong>{{ template.name }}</strong>
            <span class="component-template__hint">{{ template.hint }}</span>
          </button>
        </div>
        <div class="ds-dialog__actions">
          <button type="button" class="button" @click="templatesOpen = false">取消</button>
        </div>
      </div>
    </div>

    <ComponentAgentDialog v-if="agentOpen" @close="agentOpen = false" @done="(type) => {
      agentOpen = false;
      void router.push(`/components/atomic/${encodeURIComponent(type)}`);
    }" />
  </div>
</template>
