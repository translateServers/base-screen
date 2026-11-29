<script setup lang="ts">
import type { BaseScreenMaterialSpecField } from 'base-screen/plugins';
import { computed } from 'vue';

/** 按控件类型编辑一个可调项的默认值（字段表单与检查器共用同一套控件）。 */
const props = defineProps<{ field: BaseScreenMaterialSpecField }>();
const emit = defineEmits<{ change: [value: string | number | boolean] }>();

const colorValue = computed(() =>
  /^#[0-9a-fA-F]{6}$/.test(String(props.field.default)) ? String(props.field.default) : '#000000',
);
</script>

<template>
  <input
    v-if="field.kind === 'number'"
    class="field component-input component-input--number"
    type="number"
    :value="typeof field.default === 'number' ? field.default : 0"
    :min="field.min"
    :max="field.max"
    :step="field.step"
    @input="emit('change', Number(($event.target as HTMLInputElement).value))"
  />
  <input
    v-else-if="field.kind === 'boolean'"
    type="checkbox"
    :checked="field.default === true"
    @change="emit('change', ($event.target as HTMLInputElement).checked)"
  />
  <select
    v-else-if="field.kind === 'choice'"
    class="field component-input"
    :value="String(field.default)"
    @change="emit('change', ($event.target as HTMLSelectElement).value)"
  >
    <option v-for="option in field.options ?? []" :key="option" :value="option">
      {{ option }}
    </option>
  </select>
  <span v-else-if="field.kind === 'color'" class="component-color-field">
    <input
      class="component-color"
      type="color"
      :aria-label="`${field.label}取色`"
      :value="colorValue"
      @input="emit('change', ($event.target as HTMLInputElement).value)"
    />
    <input
      class="field component-input"
      type="text"
      :value="String(field.default)"
      @input="emit('change', ($event.target as HTMLInputElement).value)"
    />
  </span>
  <input
    v-else
    class="field component-input"
    type="text"
    :value="String(field.default)"
    @input="emit('change', ($event.target as HTMLInputElement).value)"
  />
</template>
