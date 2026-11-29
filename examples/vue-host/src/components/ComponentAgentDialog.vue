<script lang="ts">
import { defineComponent, onBeforeUnmount, onMounted, ref as vueRef } from 'vue';
import { trapModalFocus } from '../lib/modal-focus';
import { showToast } from '../lib/toast';
import {
  draftAtomicComponentWithAgent,
  draftIsolatedAtomicComponentWithAgent,
} from '../screen/component-library';

/**
 * 让智能体起草（ADR-0116 D7 / ADR-0117 D12）：一句话 → 后端起草 → 宿主体检与最多 2 轮修复 →
 * 存成草稿并打开编辑器。智能体只写规格与受限模板 / 沙箱代码，不能发布；修不好如实列出体检结论。
 */
export default defineComponent({
  name: 'ComponentAgentDialog',
  emits: ['close', 'done'],
  setup(_props, { emit }) {
    const draftKind = vueRef<'template' | 'isolated'>('template');
    const instruction = vueRef('');
    const status = vueRef('');
    const tone = vueRef<'info' | 'error'>('info');
    const findings = vueRef<readonly { readonly rule: string; readonly message: string }[]>([]);
    const running = vueRef(false);
    const panel = vueRef<HTMLElement | null>(null);
    let controller: AbortController | undefined;
    let release: (() => void) | undefined;

    onMounted(() => {
      if (panel.value === null) return;
      release = trapModalFocus(panel.value, {
        initialFocus: '[data-component-agent-input]',
        onEscape: () => {
          controller?.abort();
          emit('close');
        },
      });
    });
    onBeforeUnmount(() => release?.());

    const run = async (): Promise<void> => {
      const text = instruction.value.trim();
      if (text.length < 2) {
        tone.value = 'error';
        status.value = '先用一句话说说要什么组件。';
        return;
      }
      controller = new AbortController();
      running.value = true;
      findings.value = [];
      const draft =
        draftKind.value === 'template'
          ? draftAtomicComponentWithAgent
          : draftIsolatedAtomicComponentWithAgent;
      const result = await draft({
        instruction: text,
        signal: controller.signal,
        onProgress: ({ phase, round }) => {
          status.value =
            phase === 'drafting'
              ? '智能体起草中…（一般要半分钟到一分钟）'
              : phase === 'trial'
                ? '体检通过，沙箱里试运行中…'
                : `体检或试运行没通过，智能体第 ${round} 轮修复中…`;
        },
      });
      controller = undefined;
      running.value = false;
      if (result.ok) {
        const rounds = result.outcome.repairRounds;
        const warnings = result.outcome.findings.length;
        const suggestReason =
          'suggestReason' in result.outcome && typeof result.outcome.suggestReason === 'string'
            ? result.outcome.suggestReason
            : '';
        const suggest =
          'suggestTemplate' in result.outcome && result.outcome.suggestTemplate === true
            ? `；智能体觉得这个用模板物料（L2）就能表达${suggestReason === '' ? '' : `（${suggestReason}）`}，仅供参考`
            : '';
        showToast(
          `已起草并存为草稿${rounds > 0 ? `（修复 ${rounds} 轮）` : ''}${warnings > 0 ? `，${warnings} 条警告` : ''}：看过再发布${suggest}`,
          'success',
        );
        emit('done', result.type);
        return;
      }
      tone.value = 'error';
      status.value = result.message;
      findings.value = (result.outcome?.findings ?? [])
        .filter((item) => item.severity === 'error')
        .slice(0, 8);
    };

    return {
      panel,
      draftKind,
      instruction,
      status,
      tone,
      findings,
      running,
      run,
      close: (): void => {
        controller?.abort();
        emit('close');
      },
    };
  },
});
</script>



<template>
  <div
    class="ds-overlay"
    data-component-agent-dialog=""
    @click.self="running ? undefined : close()"
  >
    <div
      ref="panel"
      class="ds-dialog component-agent-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="让智能体起草组件"
    >
      <h2 class="ds-dialog__title">让智能体起草原子组件</h2>
      <div class="ds-toolbar__filters" role="group" aria-label="起草哪一种">
        <button
          type="button"
          class="button ds-filter"
          :class="{ 'ds-filter--active': draftKind === 'template' }"
          :aria-pressed="draftKind === 'template'"
          :disabled="running"
          @click="draftKind = 'template'"
        >
          模板物料（L2）
        </button>
        <button
          type="button"
          class="button ds-filter"
          :class="{ 'ds-filter--active': draftKind === 'isolated' }"
          :aria-pressed="draftKind === 'isolated'"
          :disabled="running"
          @click="draftKind = 'isolated'"
        >
          代码组件（隔离）
        </button>
      </div>
      <p class="ds-desc">
        {{
          draftKind === 'template'
            ? '智能体只写组件规格与受限图元模板，不写代码；结果存成草稿，体检与发布仍由你决定。'
            : '智能体写组件规格与组件代码，代码只在沙箱里跑；每轮都会在沙箱里试运行一次，比模板慢一些；结果存成草稿，体检、试运行与发布仍由你决定。'
        }}
      </p>
      <label class="ds-field">
        <span>要什么组件</span>
        <textarea
          v-model="instruction"
          class="ds-field__area component-agent__input"
          rows="3"
          maxlength="300"
          placeholder="例如：环形进度，中间显示百分比，超过 90 变红"
          data-component-agent-input=""
          :disabled="running"
          @keydown.enter.ctrl.prevent="run()"
          @keydown.enter.meta.prevent="run()"
        />
      </label>
      <p
        class="component-agent__status"
        role="status"
        aria-live="polite"
        data-component-agent-status=""
        :data-tone="tone"
      >
        {{ status }}
      </p>
      <ul class="component-agent__findings" data-component-agent-findings="">
        <li v-for="item in findings" :key="`${item.rule}:${item.message}`" :data-rule="item.rule">
          <span class="component-agent__rule">{{ item.rule }}</span>
          <span>{{ item.message }}</span>
        </li>
      </ul>
      <div class="ds-dialog__actions">
        <button type="button" class="button" :disabled="running" @click="close()">取消</button>
        <button
          type="button"
          class="button button--primary"
          data-component-agent-submit=""
          :disabled="running"
          @click="run()"
        >
          起草
        </button>
      </div>
    </div>
  </div>
</template>
