<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useScreensStore } from '../composables/use-stores';
import { api } from '../lib/api';
import { formatDateTime, formatNumber } from '../lib/format';
import { showToast } from '../lib/toast';
import {
  downloadScreenBundle,
  previewScreenBundle,
  type ScreenBundlePreview,
} from '../screen/screen-bundle';
import { screensStore } from '../store/screens-store';
import type { ScreenBundleImportResultShape, ScreenSummaryShape } from '../types';
import ErrorBanner from './ErrorBanner.vue';
import ScreenBundleImportDialog from './ScreenBundleImportDialog.vue';
import SkeletonGrid from './SkeletonGrid.vue';

const router = useRouter();
// store 是真源；composable 提供响应式快照。
const state = useScreensStore();
const newName = ref('');
const topic = ref('');
const generating = ref(false);
const pendingDeleteId = ref<string | null>(null);
const bundleInput = ref<HTMLInputElement | null>(null);
const bundleDialogOpen = ref(false);
const bundlePreview = ref<ScreenBundlePreview | null>(null);
const bundleResult = ref<ScreenBundleImportResultShape | null>(null);
const bundleBusy = ref(false);
const exportingId = ref<string | null>(null);

// 生成会在后端新建一张屏，重复提交会得到多张重复的屏，所以生成期间整体锁住。
async function generateFromTopic(): Promise<void> {
  const trimmed = topic.value.trim();
  if (trimmed.length === 0) {
    showToast('请先描述要生成的大屏主题', 'error');
    return;
  }
  generating.value = true;
  try {
    const id = await screensStore.getState().generate(trimmed);
    if (id === null) {
      showToast(`生成失败：${screensStore.getState().error ?? '未知错误'}`, 'error');
      return;
    }
    topic.value = '';
    showToast('已生成，正在打开编辑页', 'success');
    await router.push(`/screens/${id}/edit`);
  } finally {
    generating.value = false;
  }
}

async function createScreen(): Promise<void> {
  const trimmed = newName.value.trim();
  if (trimmed.length === 0) {
    showToast('请先填写大屏名称', 'error');
    return;
  }
  const id = await screensStore.getState().create(trimmed);
  if (id === null) {
    showToast(`新建失败：${screensStore.getState().error ?? '未知错误'}`, 'error');
    return;
  }
  newName.value = '';
  showToast(`已创建「${trimmed}」`, 'success');
  await router.push(`/screens/${id}/edit`);
}

async function removeScreen(id: string, name: string): Promise<void> {
  pendingDeleteId.value = null;
  const removed = await screensStore.getState().remove(id);
  if (!removed) {
    showToast(`删除失败：${screensStore.getState().error ?? '未知错误'}`, 'error');
    return;
  }
  showToast(`已删除「${name}」`, 'success');
}

function pickBundle(): void {
  bundleInput.value?.click();
}

async function onBundleFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file === undefined) return;
  const preview = await previewScreenBundle(file);
  if (!preview.ok) {
    showToast(preview.message, 'error');
    return;
  }
  bundlePreview.value = preview.preview;
  bundleResult.value = null;
  bundleDialogOpen.value = true;
}

function closeBundleDialog(): void {
  if (bundleBusy.value) return;
  bundleDialogOpen.value = false;
  bundlePreview.value = null;
  bundleResult.value = null;
}

async function confirmBundleImport(): Promise<void> {
  const preview = bundlePreview.value;
  if (preview === null || bundleBusy.value) return;
  bundleBusy.value = true;
  try {
    const result = await screensStore.getState().importBundle(preview.normalizedFile);
    if (result === null) {
      showToast(`导入失败：${screensStore.getState().error ?? '未知错误'}`, 'error');
      return;
    }
    bundleResult.value = result;
    showToast(`已导入「${result.screen.name}」`, 'success');
  } finally {
    bundleBusy.value = false;
  }
}

function openImportedScreen(id: string): void {
  closeBundleDialog();
  router.push(`/screens/${id}/edit`);
}

async function exportScreen(screen: ScreenSummaryShape): Promise<void> {
  if (exportingId.value !== null) return;
  exportingId.value = screen.id;
  try {
    const result = await api.getScreenBundle(screen.id);
    if (!result.ok) {
      showToast(`导出失败：${result.error.message}`, 'error');
      return;
    }
    downloadScreenBundle(result.data, screen.name);
    showToast(`已导出「${screen.name}」`, 'success');
  } finally {
    exportingId.value = null;
  }
}

onMounted(() => {
  void screensStore.getState().load();
});
</script>

<template>
  <div class="page">
    <header class="list-header">
      <div class="list-header__title">
        <h1>数据可视化工作台</h1>
        <p class="list-header__subtitle">BASE SCREEN · 成品大屏示例</p>
      </div>
      <!-- 新建与删除都走页面内控件：window.prompt / window.confirm 在嵌入式浏览器里会被
           直接抑制并返回 null，那样点按钮就只剩「没有反应」。 -->
      <div class="list-header__actions">
        <form class="create-screen" @submit.prevent="createScreen">
          <input
            v-model="newName"
            class="field"
            type="text"
            placeholder="新大屏名称"
            aria-label="新大屏名称"
          />
          <button type="submit" class="button button--primary">新建大屏</button>
        </form>
        <form class="create-screen create-screen--generate" @submit.prevent="generateFromTopic">
          <input
            v-model="topic"
            class="field"
            type="text"
            placeholder="一句话描述，例如：华东渠道库存与周转的经营会大屏"
            aria-label="一句话生成大屏的主题"
          />
          <button type="submit" class="button" :disabled="generating">
            {{ generating ? '生成中…' : '智能生成' }}
          </button>
        </form>
        <button type="button" class="button" :disabled="bundleBusy" @click="pickBundle">
          导入资产
        </button>
        <input
          ref="bundleInput"
          type="file"
          accept=".zip,.bsasset,application/zip"
          hidden
          @change="onBundleFile"
        />
      </div>
    </header>

    <ErrorBanner
      v-if="state.status === 'error'"
      :message="state.error ?? '加载失败'"
      @retry="screensStore.getState().load()"
    />
    <SkeletonGrid v-else-if="state.status !== 'ready'" />
    <p v-else-if="state.screens.length === 0" class="empty-state">
      还没有大屏，输入名称后点「新建大屏」开始。
    </p>
    <div v-else class="screen-grid">
      <article v-for="screen in state.screens" :key="screen.id" class="screen-card">
        <div class="screen-cover">
          <span class="screen-cover__mark">DATA SCREEN</span>
          <span class="screen-cover__badge">1920 × 1080</span>
          <h2 class="screen-card__name">{{ screen.name }}</h2>
        </div>
        <div class="screen-card__body">
          <dl class="screen-card__meta">
            <div>
              <dt>版本</dt>
              <dd>{{ formatNumber(screen.revision) }}</dd>
            </div>
            <div>
              <dt>更新于</dt>
              <dd>{{ formatDateTime(screen.updatedAt) }}</dd>
            </div>
          </dl>
          <footer class="screen-card__actions">
            <button type="button" class="button" @click="router.push(`/screens/${screen.id}/edit`)">
              编辑
            </button>
            <button type="button" class="button" @click="router.push(`/screens/${screen.id}/view`)">
              查看
            </button>
            <details class="screen-card__more">
              <summary class="button">更多</summary>
              <div class="screen-card__more-menu">
                <button
                  type="button"
                  class="button"
                  :disabled="exportingId !== null"
                  @click="exportScreen(screen)"
                >
                  {{ exportingId === screen.id ? '导出中…' : '导出资产' }}
                </button>
                <button
                  v-if="pendingDeleteId !== screen.id"
                  type="button"
                  class="button button--danger"
                  @click="pendingDeleteId = screen.id"
                >
                  删除
                </button>
              </div>
            </details>
            <template v-if="pendingDeleteId === screen.id">
              <span class="screen-card__confirm">删除后不可撤销</span>
              <button type="button" class="button button--danger" @click="removeScreen(screen.id, screen.name)">
                确认删除
              </button>
              <button type="button" class="button" @click="pendingDeleteId = null">取消</button>
            </template>
          </footer>
        </div>
      </article>
    </div>

    <ScreenBundleImportDialog
      :open="bundleDialogOpen"
      :preview="bundlePreview"
      :result="bundleResult"
      :busy="bundleBusy"
      @cancel="closeBundleDialog"
      @confirm="confirmBundleImport"
      @open-screen="openImportedScreen"
    />
  </div>
</template>
