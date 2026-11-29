<script setup lang="ts">
import type { BaseScreenDesignerElement } from 'base-screen';
import {
  BASE_SCREEN_FRAGMENT_SAVE_REQUEST_EVENT,
  type BaseScreenFragmentSaveRequestEventDetail,
} from 'base-screen/designer';
import { auditBaseScreenFragment, hasBaseScreenAuthoringErrors } from 'base-screen/plugins';
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { trapModalFocus } from '../lib/modal-focus';
import { showToast } from '../lib/toast';
import {
  createFragmentId,
  loadHostFragmentDefinitions,
  rememberComponentReturn,
  saveFragmentDefinition,
} from '../screen/component-library';
import { loadHostRuntime } from '../screen/host-runtime';

/**
 * 大屏编辑页里的组件库入口（ADR-0106 §2.2 / brief P4）。取代 ADR-0105 的右下角悬浮工坊：
 *
 * - 物料库里的组合来自后端（宿主预置的「指标卡」只读排在最前），原子组件经 `host-runtime` 照常装载；
 * - 设计器右键「存为组合」只派发保存请求：这里弹一个只填名称与分类的对话框，存到后端后刷新物料库；
 * - 左栏「组件库」分组：一句说明 + 「管理组件」，跳到 `#/components` 并记住返回线索。
 *
 * 面板挂在设计器 light DOM 的 slot 上，内容由 Vue 渲染；对话框与提示 Teleport 到 body，
 * 不进入设计器的 Shadow DOM。
 */
const props = defineProps<{
  designer: BaseScreenDesignerElement;
  screenId: string;
}>();

const request = ref<BaseScreenFragmentSaveRequestEventDetail | undefined>();
const editLink = ref<string | undefined>();
const name = ref('');
const category = ref('我的组合');
const status = ref('');
const busy = ref(false);
const panel = ref<HTMLFormElement | null>(null);
let disposed = false;
let release: (() => void) | undefined;
let linkTimer: number | undefined;

async function refreshFragments(): Promise<void> {
  const definitions = await loadHostFragmentDefinitions();
  if (!disposed) props.designer.materialLibraryFragments = definitions;
}

function openLibrary(): void {
  rememberComponentReturn(`#/screens/${encodeURIComponent(props.screenId)}/edit`);
  window.location.hash = '#/components';
}

function onSaveRequest(event: Event): void {
  const detail = (event as CustomEvent<BaseScreenFragmentSaveRequestEventDetail>).detail;
  name.value = detail.suggestedName.trim() === '' ? '我的组合' : detail.suggestedName;
  category.value = '我的组合';
  status.value = '';
  busy.value = false;
  request.value = detail;
}

function close(): void {
  if (busy.value) return;
  request.value = undefined;
}

async function submit(): Promise<void> {
  const detail = request.value;
  if (detail === undefined) return;
  const trimmed = name.value.trim();
  if (trimmed === '') {
    status.value = '请填写名称。';
    return;
  }
  busy.value = true;
  const id = createFragmentId();
  const definition = {
    id,
    name: trimmed,
    category: category.value.trim() || '我的组合',
    keywords: [trimmed],
    ...detail.fragment,
  };
  const runtime = await loadHostRuntime();
  const findings = auditBaseScreenFragment(definition, runtime.catalog);
  if (hasBaseScreenAuthoringErrors(findings)) {
    status.value = findings.find((item) => item.severity === 'error')?.message ?? '组合不合规。';
    busy.value = false;
    return;
  }
  const saved = await saveFragmentDefinition({ definition, revision: undefined });
  if (!saved.ok) {
    status.value = `保存失败：${saved.message}`;
    busy.value = false;
    return;
  }
  request.value = undefined;
  await refreshFragments();
  showToast(`组合「${trimmed}」已保存到组件库`, 'success');
  editLink.value = id;
  window.clearTimeout(linkTimer);
  linkTimer = window.setTimeout(() => {
    editLink.value = undefined;
  }, 6000);
}

onMounted(() => {
  void refreshFragments();
  props.designer.addEventListener(BASE_SCREEN_FRAGMENT_SAVE_REQUEST_EVENT, onSaveRequest);
});

onUnmounted(() => {
  disposed = true;
  release?.();
  window.clearTimeout(linkTimer);
  props.designer.removeEventListener(BASE_SCREEN_FRAGMENT_SAVE_REQUEST_EVENT, onSaveRequest);
  for (const node of document.querySelectorAll(
    '[data-host-component-dialog], .host-component-toast-link',
  )) {
    node.remove();
  }
});

// 对话框出现后再挂焦点陷阱（Teleport 的目标元素此时才在文档里）。
watch(request, async (value) => {
  if (value === undefined) {
    release?.();
    release = undefined;
    return;
  }
  await nextTick();
  if (panel.value === null) return;
  release?.();
  release = trapModalFocus(panel.value, { initialFocus: 'input', onEscape: close });
});

function openEditLink(): void {
  if (editLink.value === undefined) return;
  rememberComponentReturn(`#/screens/${encodeURIComponent(props.screenId)}/edit`);
  window.location.hash = `#/components/fragment/${encodeURIComponent(editLink.value)}`;
  editLink.value = undefined;
}
</script>

<template>
  <p class="host-component-entry__intro">
    在线组件与组合已经在物料库里，可以直接拖入画布。到组件库制作新组件、修改或下架已有组件。
  </p>
  <button
    type="button"
    class="host-component-entry__button"
    data-host-component-manage=""
    @click="openLibrary"
  >
    管理组件
  </button>
  <p class="host-component-entry__tip">
    提示：在画布上选中几个组件，右键「存为组合」，即可存进组件库。
  </p>

  <Teleport to="body">
    <div v-if="request !== undefined" class="host-component-dialog bs-host" data-host-component-dialog="">
      <form
        ref="panel"
        class="host-component-dialog__panel"
        role="dialog"
        aria-modal="true"
        aria-label="存为组合"
        @submit.prevent="submit"
      >
        <h2>存为组合</h2>
        <label class="host-component-dialog__row">
          <span>名称</span>
          <input v-model="name" type="text" maxlength="64" />
        </label>
        <label class="host-component-dialog__row">
          <span>分类</span>
          <input v-model="category" type="text" maxlength="64" />
        </label>
        <p class="host-component-dialog__note">
          {{
            request.diagnostics.length > 0
              ? `有 ${request.diagnostics.length} 项不会随组合保存（例如条件样式、锁定状态）。`
              : '保存后出现在物料库与组件库；插入时展开为普通组件。'
          }}
        </p>
        <p class="host-component-dialog__status" role="status">{{ status }}</p>
        <div class="host-component-dialog__actions">
          <button type="button" @click="close">取消</button>
          <button type="submit" data-primary="true" :disabled="busy">保存</button>
        </div>
      </form>
    </div>
  </Teleport>

  <Teleport to="body">
    <button
      v-if="editLink !== undefined"
      type="button"
      class="host-component-toast-link bs-host"
      @click="openEditLink"
    >
      在组件库中编辑这个组合 →
    </button>
  </Teleport>
</template>
