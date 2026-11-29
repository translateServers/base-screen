<script setup lang="ts">
import type {
  BaseScreenFragmentDefinition,
  BaseScreenMaterialCatalog,
} from 'base-screen/plugin-core';
import { onMounted, onUnmounted, ref, watch } from 'vue';
import type { AtomicComponentSource } from '../screen/component-library';
import { renderCover, renderFragmentCover } from '../screen/component-preview';

/** 组件库卡片封面：走与编辑器同一条预览路径，失败只显示一行说明。 */
const props = defineProps<{
  name: string;
  source?: AtomicComponentSource | undefined;
  definition?: BaseScreenFragmentDefinition | undefined;
  catalog?: BaseScreenMaterialCatalog | undefined;
}>();
const emit = defineEmits<{ open: [] }>();
const box = ref<HTMLButtonElement | null>(null);

const paint = (): void => {
  const element = box.value;
  if (element === null) return;
  if (props.definition !== undefined) {
    renderFragmentCover(element, props.definition, props.catalog);
  } else {
    void renderCover(element, props.source);
  }
};

onMounted(paint);
onUnmounted(() => box.value?.replaceChildren());
watch(() => props.source, paint);
watch(() => props.definition, paint);
watch(() => props.catalog, paint);
</script>

<template>
  <button
    ref="box"
    type="button"
    class="component-cover"
    :aria-label="`编辑「${name}」`"
    @click="emit('open')"
  />
</template>
