<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { renderCover } from '../screen/component-preview';

/** 模板选择器的封面：与组件库卡片同一条预览路径。 */
const props = defineProps<{
  source: Parameters<typeof renderCover>[1];
}>();
const box = ref<HTMLSpanElement | null>(null);

onMounted(() => {
  const element = box.value;
  if (element === null) return;
  void renderCover(element, props.source);
});
onUnmounted(() => box.value?.replaceChildren());
</script>

<template>
  <span ref="box" class="component-template__cover" />
</template>
