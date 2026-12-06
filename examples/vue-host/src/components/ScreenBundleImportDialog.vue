<script setup lang="ts">
import { computed } from 'vue';
import type { ScreenBundlePreview } from '../screen/screen-bundle';
import type { ScreenBundleImportResultShape } from '../types';

const props = defineProps<{
  readonly open: boolean;
  readonly preview: ScreenBundlePreview | null;
  readonly result: ScreenBundleImportResultShape | null;
  readonly busy: boolean;
}>();

const emit = defineEmits<{
  (event: 'cancel'): void;
  (event: 'confirm'): void;
  (event: 'open-screen', id: string): void;
}>();

const assetBytes = computed(() =>
  (props.preview?.manifest.assets ?? []).reduce((sum, asset) => sum + asset.byteSize, 0),
);

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function onBackdrop(event: MouseEvent): void {
  if (event.target === event.currentTarget && !props.busy) emit('cancel');
}
</script>

<template>
  <div
    v-if="open"
    class="bundle-dialog"
    role="dialog"
    aria-modal="true"
    :aria-label="result === null ? '导入资产包预览' : '资产包导入结果'"
    @click="onBackdrop"
  >
    <div class="bundle-dialog__card">
      <header class="bundle-dialog__header">
        <div>
          <h2>{{ result === null ? '导入资产包' : '导入完成' }}</h2>
          <p v-if="result === null" class="bundle-dialog__subtitle">
            确认依赖与内容后再创建新大屏。
          </p>
          <p v-else class="bundle-dialog__subtitle">资产包已作为一张新大屏导入。</p>
        </div>
        <button
          type="button"
          class="bundle-dialog__close"
          aria-label="关闭"
          :disabled="busy"
          @click="emit('cancel')"
        >
          ×
        </button>
      </header>

      <template v-if="result === null && preview !== null">
        <section class="bundle-dialog__summary">
          <div>
            <span>页面</span>
            <strong>{{ preview.screenName }}</strong>
          </div>
          <div>
            <span>来源宿主</span>
            <strong>{{ preview.sourceCase }}</strong>
          </div>
          <div>
            <span>在线组件</span>
            <strong>{{ preview.manifest.materials.length }} 个</strong>
          </div>
          <div>
            <span>图片素材</span>
            <strong>{{ preview.manifest.assets.length }} 张 · {{ formatBytes(assetBytes) }}</strong>
          </div>
        </section>

        <section v-if="preview.manifest.materials.length > 0" class="bundle-dialog__section">
          <h3>在线组件</h3>
          <ul>
            <li v-for="item in preview.manifest.materials" :key="item.type">
              <code>{{ item.type }}</code>
              <span>{{ item.name }}</span>
            </li>
          </ul>
        </section>

        <section v-if="preview.manifest.datasets.length > 0" class="bundle-dialog__section">
          <h3>数据集依赖</h3>
          <p class="bundle-dialog__hint">
            导入时只检查目标宿主是否存在这些数据集；不包含连接配置或密钥。
          </p>
          <ul>
            <li v-for="item in preview.manifest.datasets" :key="item.datasetId">
              <code>{{ item.datasetId }}</code>
            </li>
          </ul>
        </section>

        <section v-if="preview.warnings.length > 0" class="bundle-dialog__section">
          <h3>预览提示</h3>
          <ul class="bundle-dialog__warnings">
            <li v-for="warning in preview.warnings" :key="warning">{{ warning }}</li>
          </ul>
        </section>

        <footer class="bundle-dialog__actions">
          <button type="button" class="button" :disabled="busy" @click="emit('cancel')">
            取消
          </button>
          <button
            type="button"
            class="button button--primary"
            :disabled="busy"
            @click="emit('confirm')"
          >
            {{ busy ? '导入中…' : '确认导入' }}
          </button>
        </footer>
      </template>

      <template v-else-if="result !== null">
        <section class="bundle-dialog__summary">
          <div>
            <span>新大屏</span>
            <strong>{{ result.screen.name }}</strong>
          </div>
          <div>
            <span>在线组件</span>
            <strong>安装 {{ result.installedMaterials.length }} · 复用 {{ result.reusedMaterials.length }}</strong>
          </div>
          <div>
            <span>图片素材</span>
            <strong>{{ result.importedAssets }} 张</strong>
          </div>
        </section>

        <section v-if="result.warnings.length > 0" class="bundle-dialog__section">
          <h3>导入提示</h3>
          <ul class="bundle-dialog__warnings">
            <li v-for="warning in result.warnings" :key="warning.code + warning.message">
              {{ warning.message }}
            </li>
          </ul>
        </section>

        <footer class="bundle-dialog__actions">
          <button type="button" class="button" @click="emit('cancel')">关闭</button>
          <button
            type="button"
            class="button button--primary"
            @click="emit('open-screen', result.screen.id)"
          >
            进入编辑
          </button>
        </footer>
      </template>
    </div>
  </div>
</template>
