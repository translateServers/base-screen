<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { trapModalFocus } from '../lib/modal-focus';

/**
 * 组件库的宿主对话框：确认 / 危险操作 / L3 发布前审核。
 *
 * 三个页面共用同一层 `ds-overlay` + `ds-dialog` 原语；Escape 与焦点陷阱走宿主自己的
 * `trapModalFocus`，与数据源、素材页的弹层行为一致。这里的文案与 DOM 钩子
 * （`data-component-dialog`、`data-component-dialog-confirm`、`data-component-review-*`）
 * 三端同名，冒烟与读屏都按同一契约判断。
 */
export interface ConfirmOptions {
  readonly title: string;
  readonly lines: readonly string[];
  readonly confirm: string;
  readonly danger?: boolean;
  readonly cancel?: boolean;
  readonly links?: readonly { readonly label: string; readonly run: () => void }[];
  /** 只读查看用：把一段代码差异渲染在说明下面（与审核弹层同一套行样式）。 */
  readonly diff?: readonly { readonly kind: 'same' | 'add' | 'remove'; readonly text: string }[];
}

export interface ReviewOptions {
  readonly title: string;
  readonly lines: readonly string[];
  readonly diff: readonly { readonly kind: 'same' | 'add' | 'remove'; readonly text: string }[];
  readonly firstVersion: boolean;
  readonly snapshots: readonly {
    readonly label: string;
    readonly size: { readonly width: number; readonly height: number };
    readonly image?: string | undefined;
    readonly firstFrameMs?: number | undefined;
  }[];
  readonly libraries: readonly string[];
  readonly events: readonly string[];
}

const props = defineProps<{
  kind: 'confirm' | 'review';
  options: ConfirmOptions | ReviewOptions;
}>();
const emit = defineEmits<{ resolve: [value: boolean] }>();
const panel = ref<HTMLDivElement | null>(null);
let release: (() => void) | undefined;

onMounted(() => {
  const element = panel.value;
  if (element === null) return;
  release = trapModalFocus(element, {
    initialFocus: '[data-component-dialog-confirm]',
    onEscape: () => emit('resolve', false),
  });
});
onUnmounted(() => release?.());

const review = computed(() =>
  props.kind === 'review' ? (props.options as ReviewOptions) : undefined,
);
const confirm = computed(() =>
  props.kind === 'confirm' ? (props.options as ConfirmOptions) : undefined,
);
const added = computed(() => review.value?.diff.filter((line) => line.kind === 'add').length ?? 0);
const removed = computed(
  () => review.value?.diff.filter((line) => line.kind === 'remove').length ?? 0,
);

/** 只显示改动附近 2 行；首个版本整段都是新增。 */
function trimDiff(
  lines: readonly { readonly kind: 'same' | 'add' | 'remove'; readonly text: string }[],
) {
  const keep = lines.map((_line, index) =>
    lines.slice(Math.max(0, index - 2), index + 3).some((near) => near.kind !== 'same'),
  );
  const result: { readonly kind: string; readonly text: string; readonly gap: boolean }[] = [];
  lines.forEach((line, index) => {
    if (keep[index] === true) {
      result.push({ kind: line.kind, text: line.text, gap: false });
    } else if (index > 0 && keep[index - 1] === true) {
      result.push({ kind: 'gap', text: '  …', gap: true });
    }
  });
  return result;
}

const visibleDiff = computed(() => trimDiff(review.value?.diff ?? []));

const confirmDiff = computed(() =>
  confirm.value?.diff === undefined ? undefined : trimDiff(confirm.value.diff),
);
const confirmAdded = computed(
  () => confirm.value?.diff?.filter((line) => line.kind === 'add').length ?? 0,
);
const confirmRemoved = computed(
  () => confirm.value?.diff?.filter((line) => line.kind === 'remove').length ?? 0,
);
</script>

<template>
  <div class="ds-overlay" data-component-dialog="">
    <div
      ref="panel"
      class="ds-dialog"
      :class="{ 'component-review': kind === 'review' }"
      :role="kind === 'review' ? 'dialog' : 'alertdialog'"
      aria-modal="true"
      :aria-label="options.title"
    >
      <h2 class="ds-dialog__title">{{ options.title }}</h2>
      <div class="ds-dialog__body">
        <p v-for="line in options.lines" :key="line">{{ line }}</p>
        <template v-if="confirmDiff !== undefined">
          <h3 class="component-review__heading">
            {{ `代码改动（+${confirmAdded} / -${confirmRemoved} 行）` }}
          </h3>
          <p v-if="confirmAdded + confirmRemoved === 0" class="component-hint">
            代码与已发布版本相同。
          </p>
          <pre v-else class="component-review__diff" data-component-confirm-diff=""><span
            v-for="(line, index) in confirmDiff"
            :key="index"
            class="component-review__line"
            :class="line.gap ? 'component-review__line--gap' : `component-review__line--${line.kind}`"
          >{{ line.gap ? line.text : `${line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '} ${line.text}` }}</span></pre>
        </template>
        <template v-if="review !== undefined">
          <h3 class="component-review__heading">沙箱试运行（示例数据）</h3>
          <div class="component-review__shots" data-component-review-shots="">
            <figure
              v-for="shot in review.snapshots"
              :key="shot.label"
              class="component-review__shot"
            >
              <img
                v-if="shot.image !== undefined"
                :src="shot.image"
                :alt="`${shot.label}试运行画面`"
              />
              <span v-else class="component-review__missing">没有画面</span>
              <figcaption>
                {{ `${shot.label} ${shot.size.width} × ${shot.size.height} · 首帧 ${shot.firstFrameMs ?? '—'} ms` }}
              </figcaption>
            </figure>
          </div>
          <h3 class="component-review__heading">
            {{
              review.firstVersion
                ? `组件代码（首个版本，${added} 行）`
                : `代码改动（+${added} / -${removed} 行）`
            }}
          </h3>
          <p v-if="added + removed === 0" class="component-hint">代码与已发布版本相同。</p>
          <pre v-else class="component-review__diff" data-component-review-diff=""><span
            v-for="(line, index) in visibleDiff"
            :key="index"
            class="component-review__line"
            :class="line.gap ? 'component-review__line--gap' : `component-review__line--${line.kind}`"
          >{{ line.gap ? line.text : `${line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '} ${line.text}` }}</span></pre>
          <dl class="component-review__facts">
            <dt>预置库</dt>
            <dd>{{ review.libraries.length === 0 ? '无' : review.libraries.join('、') }}</dd>
            <dt>事件</dt>
            <dd>{{ review.events.length === 0 ? '无' : review.events.join('、') }}</dd>
            <dt>网络</dt>
            <dd>无（沙箱断网）</dd>
          </dl>
        </template>
      </div>
      <ul v-if="confirm?.links !== undefined && confirm.links.length > 0" class="ds-ref-list">
        <li v-for="link in confirm.links" :key="link.label" class="ds-ref-list__item">
          <button
            type="button"
            class="ds-ref-list__link"
            @click="
              emit('resolve', false);
              link.run();
            "
          >
            {{ link.label }}
          </button>
        </li>
      </ul>
      <div class="ds-dialog__actions">
        <button
          v-if="confirm?.cancel !== false"
          type="button"
          class="button"
          @click="emit('resolve', false)"
        >
          取消
        </button>
        <button
          type="button"
          class="button"
          :class="
            kind === 'review'
              ? 'button--primary'
              : confirm?.danger === true
                ? 'button--danger'
                : 'button--primary'
          "
          data-component-dialog-confirm=""
          @click="emit('resolve', true)"
        >
          {{ kind === 'review' ? '确认发布' : (confirm?.confirm ?? '确定') }}
        </button>
      </div>
    </div>
  </div>
</template>
