import type {
  ScreenComponentNode,
  ScreenDiagnostic,
  ScreenDocument,
  ScreenJsonObject,
  ScreenJsonValue,
  ScreenParseResult,
} from '@base-screen/contracts';
import { parseScreenJsonValue } from '@base-screen/contracts';
import {
  getScreenJsonPath,
  insertScreenJsonArrayItem,
  moveScreenJsonArrayItem,
  removeScreenJsonArrayItem,
  type ScreenDocumentTransaction,
  type ScreenInteractionState,
  setScreenJsonPath,
} from '@base-screen/core';
import {
  type BaseScreenMaterialCatalog,
  type BaseScreenMaterialManifest,
  type BaseScreenMaterialObjectSchema,
  type BaseScreenMaterialPropSchema,
  type BaseScreenPluginInspectorControlElement,
} from '@base-screen/plugin-core';
import {
  createValidatedPropsTransaction,
  createValidatedStyleTransaction,
} from '../../../common/operations/element/designer-layout-operations.js';
import { createDesignerStyleFieldPatch } from '../../../common/operations/style/designer-style-field.js';
import { DESIGNER_UI_TEXT } from '../../../common/ui-text/designer-ui-text.js';
import { readDesignerColorPaletteValue } from '../color/designer-color-palette-dom.js';

interface DescriptorFieldDataset {
  readonly fieldId: string | undefined;
  readonly target: string | undefined;
  readonly path: readonly (string | number)[] | undefined;
  readonly control: string | undefined;
}

export function createDescriptorFieldTransaction(
  target: EventTarget | null,
  document: ScreenDocument | undefined,
  interaction: ScreenInteractionState,
  catalog: BaseScreenMaterialCatalog | undefined,
): ScreenParseResult<ScreenDocumentTransaction> | undefined {
  const control = descriptorControlFrom(target);
  if (control === undefined || control.fieldId === undefined) return undefined;
  const component = document?.components.find((item) => item.id === interaction.focusedComponentId);
  const manifest = component === undefined ? undefined : catalog?.get(component.type)?.manifest;
  if (component === undefined || manifest === undefined || control.path === undefined) {
    return descriptorFailure(
      'PLUGIN_CORE_CONTRIBUTION_UNKNOWN',
      [],
      DESIGNER_UI_TEXT.propertiesPanel.dataSourceInvalid,
    );
  }
  const topLevelKey =
    control.path.length === 1 && typeof control.path[0] === 'string' ? control.path[0] : undefined;
  if (
    (control.target === 'props' || control.target === 'style') &&
    topLevelKey !== undefined &&
    control.control !== 'custom'
  ) {
    return writeTopLevelField(component, manifest, control.target, topLevelKey, control, target);
  }
  if (control.target === 'props') {
    return writeObjectPath(
      component,
      control.path,
      descriptorFieldValue(control, target, manifest.propsSchema, control.path),
      manifest.propsSchema,
      'props',
    );
  }
  if (control.target === 'style') {
    return writeObjectPath(
      component,
      control.path,
      descriptorFieldValue(control, target, manifest.styleSchema, control.path),
      manifest.styleSchema,
      'style',
    );
  }
  if (control.target === 'interaction') {
    const projection = (target as HTMLElement).dataset.descriptorProjection;
    if (projection === 'style') {
      return writeObjectPath(
        component,
        control.path,
        parseControlValue(
          control,
          target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
          manifest.styleSchema,
          control.path,
        ),
        manifest.styleSchema,
        'style',
      );
    }
    return writeObjectPath(
      component,
      control.path,
      parseControlValue(
        control,
        target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
        manifest.propsSchema,
        control.path,
      ),
      manifest.propsSchema,
      'props',
    );
  }
  return target === null ? undefined : writeDataSourcePath(component, control.path, target);
}

export function createDescriptorArrayTransaction(
  target: EventTarget | null,
  document: ScreenDocument | undefined,
  interaction: ScreenInteractionState,
  catalog: BaseScreenMaterialCatalog | undefined,
): ScreenParseResult<ScreenDocumentTransaction> | undefined {
  const button = target as HTMLButtonElement | null;
  const path = parsePath(button?.dataset.descriptorArrayPath);
  const action = button?.dataset.descriptorArrayAction;
  const index = Number(button?.dataset.descriptorArrayIndex ?? '');
  if (
    action !== 'add' &&
    action !== 'remove' &&
    action !== 'set' &&
    action !== 'move-up' &&
    action !== 'move-down'
  ) {
    return undefined;
  }
  if (path === undefined || !Number.isInteger(index) || index < 0) {
    return undefined;
  }
  const component = document?.components.find((item) => item.id === interaction.focusedComponentId);
  const manifest = component === undefined ? undefined : catalog?.get(component.type)?.manifest;
  if (component === undefined || manifest === undefined) {
    return descriptorFailure(
      'PLUGIN_CORE_CONTRIBUTION_UNKNOWN',
      [],
      DESIGNER_UI_TEXT.propertiesPanel.dataSourceInvalid,
    );
  }
  const root = component.props;
  const resolvedArray = resolveArraySchema(path, manifest.propsSchema);
  if (resolvedArray === undefined || resolvedArray.kind !== 'array') {
    return descriptorFailure(
      'PLUGIN_CORE_MANIFEST_FIELD_INVALID',
      ['path'],
      DESIGNER_UI_TEXT.propertiesPanel.dataSourceInvalid,
    );
  }
  const arraySchema = resolvedArray;
  let next: ScreenJsonObject | undefined;
  if (action === 'add') {
    const item = defaultForSchema(arraySchema.items);
    if (item === undefined) {
      return descriptorFailure(
        'PLUGIN_CORE_MANIFEST_FIELD_INVALID',
        ['items'],
        DESIGNER_UI_TEXT.propertiesPanel.dataSourceInvalid,
      );
    }
    next = insertScreenJsonArrayItem(root, path, index, item);
  } else if (action === 'set') {
    // 标签数组的悬浮窗在「应用」时把整项作为 JSON 载荷交回来：
    // 一次事务替换 / 追加一项，草稿过程完全不写文档。
    const item = parseArrayItem(button?.dataset.descriptorArrayItem);
    if (item === undefined) {
      return descriptorFailure(
        'CORE_COMMAND_INVALID',
        ['items'],
        DESIGNER_UI_TEXT.propertiesPanel.dataSourceInvalid,
      );
    }
    const current = getScreenJsonPath(component.props, path);
    const list = Array.isArray(current) ? [...current] : [];
    if (index > list.length) {
      return descriptorFailure(
        'CORE_COMMAND_INVALID',
        ['path'],
        DESIGNER_UI_TEXT.propertiesPanel.dataSourceInvalid,
      );
    }
    list[index] = item;
    next = setScreenJsonPath(root, path, list);
  } else if (action === 'remove') {
    const minItems = arraySchema.minItems;
    const current = getScreenJsonPath(component.props, path);
    if (minItems !== undefined && Array.isArray(current) && current.length <= minItems) {
      return descriptorFailure(
        'CORE_COMMAND_INVALID',
        ['items'],
        DESIGNER_UI_TEXT.propertiesPanel.dataSourceInvalid,
      );
    }
    next = removeScreenJsonArrayItem(root, path, index);
  } else if (action === 'move-up' || action === 'move-down') {
    next = moveScreenJsonArrayItem(root, path, index, action === 'move-up' ? index - 1 : index + 1);
  }
  if (next === undefined) {
    return descriptorFailure(
      'CORE_COMMAND_INVALID',
      ['path'],
      DESIGNER_UI_TEXT.propertiesPanel.dataSourceInvalid,
    );
  }
  return createValidatedPropsTransaction(component.id, next, manifest.propsSchema);
}

function writeObjectPath(
  component: ScreenComponentNode,
  path: readonly (string | number)[],
  value: ScreenJsonValue | undefined,
  schema: BaseScreenMaterialObjectSchema,
  target: 'props' | 'style',
): ScreenParseResult<ScreenDocumentTransaction> | undefined {
  if (value === undefined) return undefined;
  const root = target === 'props' ? component.props : component.style;
  const next = setScreenJsonPath(root, path, value);
  if (next === undefined) {
    return descriptorFailure(
      'CORE_COMMAND_INVALID',
      ['path'],
      DESIGNER_UI_TEXT.propertiesPanel.dataSourceInvalid,
    );
  }
  return target === 'props'
    ? createValidatedPropsTransaction(component.id, next, schema)
    : createValidatedStyleTransaction(component.id, next, schema);
}

const NUMERIC_CONTROLS: ReadonlySet<string> = new Set(['number', 'unit-number', 'stepper']);

/**
 * 顶层 props/style 键：与扁平面板同一套提交语义，外观区换成描述符不改变写入结果——
 * 清空可选数值即删除该键；style 写入经 `createDesignerStyleFieldPatch`（例如改边框色时
 * 自动启用零宽边框）。嵌套路径仍走 `writeObjectPath`。
 */
function writeTopLevelField(
  component: ScreenComponentNode,
  manifest: BaseScreenMaterialManifest,
  target: 'props' | 'style',
  key: string,
  control: DescriptorFieldDataset,
  eventTarget: EventTarget | null,
): ScreenParseResult<ScreenDocumentTransaction> | undefined {
  const schema = target === 'props' ? manifest.propsSchema : manifest.styleSchema;
  const root = target === 'props' ? component.props : component.style;
  const input = eventTarget as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
  if (input === null) return undefined;
  const commit = (next: ScreenJsonObject) =>
    target === 'props'
      ? createValidatedPropsTransaction(component.id, next, schema)
      : createValidatedStyleTransaction(component.id, next, schema);
  if (
    schema.properties[key]?.kind === 'number' &&
    NUMERIC_CONTROLS.has(control.control ?? '') &&
    typeof input.value === 'string' &&
    input.value.trim() === '' &&
    !schema.required.includes(key)
  ) {
    const next = { ...root };
    delete next[key];
    return commit(next);
  }
  const value = parseControlValue(control, input, schema, [key]);
  if (value === undefined) return undefined;
  return commit(
    target === 'style'
      ? createDesignerStyleFieldPatch(root, key, value, manifest)
      : { ...root, [key]: value },
  );
}

function writeDataSourcePath(
  component: ScreenComponentNode,
  path: readonly (string | number)[],
  target: EventTarget,
): ScreenParseResult<ScreenDocumentTransaction> | undefined {
  const source = component.dataSource;
  if (source?.type !== 'host-resource' && source?.type !== 'dataset') {
    return descriptorFailure(
      'HOST_DATASET_BINDING_INVALID',
      ['dataSource'],
      DESIGNER_UI_TEXT.propertiesPanel.dataSourceInvalid,
    );
  }
  const root = path[0];
  const control = target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  if (root === 'params') {
    const name = String(path[1]);
    const value = parseScalarControlValue(control);
    if (value === undefined) return undefined;
    const nextSource = {
      ...source,
      params: { ...source.params, [name]: { kind: 'literal' as const, value } },
    };
    return dataSourceTransaction(component.id, nextSource);
  }
  if (root === 'binding') {
    if (path[1] !== 'fields') return undefined;
    const role = String(path[2]);
    const index = path[3];
    const fields = source.binding?.fields ?? {};
    const current = fields[role] ?? [];
    const nextFields =
      typeof index === 'number'
        ? { ...fields, [role]: current.map((field, i) => (i === index ? control.value : field)) }
        : { ...fields, [role]: [control.value] };
    const nextSource = { ...source, binding: { fields: nextFields } };
    return dataSourceTransaction(component.id, nextSource);
  }
  return undefined;
}

function dataSourceTransaction(
  componentId: string,
  dataSource: ScreenComponentNode['dataSource'],
): ScreenParseResult<ScreenDocumentTransaction> {
  return {
    ok: true,
    value: {
      commands: [
        {
          type: 'update-components',
          componentIds: [componentId],
          patch: { dataSource: dataSource as NonNullable<ScreenComponentNode['dataSource']> },
        },
      ],
    },
    diagnostics: [],
  };
}

function descriptorFieldValue(
  control: DescriptorFieldDataset,
  target: EventTarget | null,
  schema: BaseScreenMaterialObjectSchema | undefined,
  path: readonly (string | number)[],
): ScreenJsonValue | undefined {
  if (control.control !== 'custom') {
    return parseControlValue(
      control,
      target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
      schema,
      path,
    );
  }
  const value = (target as Partial<BaseScreenPluginInspectorControlElement> | null)?.value;
  if (value === undefined) return undefined;
  // 插件返回的东西必须是 JSON-safe：不能把 DOM 节点、函数或类实例写进 canonical 文档。
  const parsed = parseScreenJsonValue(value);
  return parsed.ok ? parsed.value : undefined;
}

function parseControlValue(
  control: DescriptorFieldDataset,
  target: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  schema: BaseScreenMaterialObjectSchema | undefined,
  path: readonly (string | number)[],
): ScreenJsonValue | undefined {
  const resolved = schema === undefined ? undefined : resolveSchemaAt(path, schema);
  if (control.control === 'color') {
    return readDesignerColorPaletteValue(target) ?? target.value;
  }
  if (control.control === 'boolean') {
    return (target as HTMLInputElement).checked === true;
  }
  if (
    control.control === 'number' ||
    control.control === 'unit-number' ||
    control.control === 'stepper'
  ) {
    const value = Number(target.value);
    return Number.isFinite(value) ? value : undefined;
  }
  if (
    (control.control === 'select' || control.control === 'segmented') &&
    resolved?.kind === 'enum'
  ) {
    // segmented 与 select 共用原生 select 作为值载体（值一律字符串化），
    // 因此还原原始枚举值必须走同一条映射，否则数字/布尔枚举会写回字符串。
    return resolved.values.find((candidate) => String(candidate) === target.value);
  }
  if (control.control === 'json' || control.control === 'spacing') {
    try {
      const parsed = parseScreenJsonValue(JSON.parse(target.value));
      return parsed.ok ? parsed.value : undefined;
    } catch {
      return undefined;
    }
  }
  return target.value;
}

function parseScalarControlValue(
  target: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
): ScreenJsonValue | undefined {
  const inputType = (target as { type?: string }).type;
  if (inputType === 'checkbox') {
    return (target as { checked?: boolean }).checked === true;
  }
  if (inputType === 'number') {
    const value = Number(target.value);
    return Number.isFinite(value) ? value : target.value;
  }
  return target.value;
}

function descriptorControlFrom(target: EventTarget | null): DescriptorFieldDataset | undefined {
  const element = target as
    | (Partial<HTMLInputElement> & { readonly dataset?: DOMStringMap })
    | null;
  if (element?.dataset?.descriptorFieldId === undefined) return undefined;
  return {
    fieldId: element.dataset.descriptorFieldId,
    target: element.dataset.descriptorTarget,
    path: parsePath(element.dataset.descriptorPath),
    control: element.dataset.descriptorControl,
  };
}

function parsePath(value: string | undefined): readonly (string | number)[] | undefined {
  if (value === undefined) return undefined;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return undefined;
    return parsed as readonly (string | number)[];
  } catch {
    return undefined;
  }
}

function parseArrayItem(raw: string | undefined): ScreenJsonValue | undefined {
  if (raw === undefined || raw === '') return undefined;
  try {
    const parsed = parseScreenJsonValue(JSON.parse(raw));
    return parsed.ok ? parsed.value : undefined;
  } catch {
    return undefined;
  }
}

function resolveArraySchema(
  path: readonly (string | number)[],
  schema: BaseScreenMaterialObjectSchema,
): BaseScreenMaterialPropSchema | undefined {
  const resolved = resolveSchemaAt(path, schema);
  return resolved?.kind === 'array' ? resolved : undefined;
}

function resolveSchemaAt(
  path: readonly (string | number)[],
  schema: BaseScreenMaterialObjectSchema,
): BaseScreenMaterialPropSchema | undefined {
  let current: BaseScreenMaterialPropSchema | undefined = schema;
  for (const segment of path) {
    if (current?.kind === 'object' && typeof segment === 'string') {
      current = current.properties[segment];
      continue;
    }
    if (current?.kind === 'array' && typeof segment === 'number') {
      current = current.items;
      continue;
    }
    return undefined;
  }
  return current;
}

function defaultForSchema(schema: BaseScreenMaterialPropSchema): ScreenJsonValue | undefined {
  switch (schema.kind) {
    case 'string':
      return '';
    case 'number':
      return Math.max(schema.minimum ?? -Infinity, Math.min(schema.maximum ?? Infinity, 0));
    case 'boolean':
      return false;
    case 'enum':
      return schema.values[0] ?? '';
    case 'array':
      return [];
    case 'object': {
      const value: Record<string, ScreenJsonValue> = {};
      for (const key of Object.keys(schema.properties)) {
        const item = defaultForSchema(schema.properties[key]!);
        if (item !== undefined && schema.required.includes(key)) value[key] = item;
      }
      return value;
    }
  }
}

function descriptorFailure(
  code: ScreenDiagnostic['code'],
  path: readonly (string | number)[],
  message: string,
): ScreenParseResult<ScreenDocumentTransaction> {
  return { ok: false, diagnostics: [{ severity: 'error', code, path, message }] };
}
