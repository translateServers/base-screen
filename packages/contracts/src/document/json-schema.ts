import { z } from 'zod';
import type { ScreenJsonObject } from '../types/json.js';
import {
  MAX_BACKGROUND_COLOR_CODE_POINTS,
  MAX_BACKGROUND_IMAGE_CODE_POINTS,
  MAX_BLUEPRINT_EXPRESSION_CONTAINERS,
  MAX_NAME_CODE_POINTS,
} from './limits.js';
import { documentSchema } from './schema.js';

export const SCREEN_DOCUMENT_JSON_SCHEMA_ID = 'urn:base-screen:schema:screen-document';

export function generateScreenDocumentJsonSchema(): ScreenJsonObject {
  const generated = z.toJSONSchema(documentSchema) as Record<string, unknown>;
  generated.$id = SCREEN_DOCUMENT_JSON_SCHEMA_ID;
  const properties = getObject(generated.properties);
  const canvas = getObject(getObject(properties.canvas).properties);
  getObject(canvas.backgroundColor).maxLength = MAX_BACKGROUND_COLOR_CODE_POINTS;
  getObject(canvas.backgroundImage).maxLength = MAX_BACKGROUND_IMAGE_CODE_POINTS;
  const components = getObject(properties.components);
  const component = getObject(components.items);
  const componentProperties = getObject(component.properties);
  getObject(componentProperties.name).maxLength = MAX_NAME_CODE_POINTS;
  const states = getObject(getObject(componentProperties.states).properties);
  const judge = getObject(getObject(states.judge).properties);
  const stateCase = getObject(getObject(judge.cases).items);
  stateCase.allOf = [
    {
      if: { properties: { operator: { const: 'exists' } }, required: ['operator'] },
      then: { not: { required: ['value'] } },
      else: { required: ['value'] },
    },
  ];
  // 数据源实例的刷新策略交叉约束：auto 必须带 intervalSeconds，其余模式禁止带；
  // fallbackIntervalSeconds 与 retain 只属于 push；url-query 来源禁止 push。
  const dataSourceItem = getObject(getObject(properties.dataSources).items);
  dataSourceItem.allOf = [
    {
      if: {
        properties: {
          source: { properties: { kind: { const: 'url-query' } }, required: ['kind'] },
        },
        required: ['source'],
      },
      then: {
        not: {
          properties: {
            updatePolicy: { properties: { mode: { const: 'push' } }, required: ['mode'] },
          },
          required: ['updatePolicy'],
        },
      },
    },
  ];
  const updatePolicy = getObject(getObject(dataSourceItem.properties).updatePolicy);
  updatePolicy.allOf = [
    {
      if: { properties: { mode: { const: 'auto' } }, required: ['mode'] },
      then: { required: ['intervalSeconds'] },
      else: { not: { required: ['intervalSeconds'] } },
    },
    {
      if: { properties: { mode: { const: 'push' } }, required: ['mode'] },
      else: {
        not: {
          anyOf: [{ required: ['fallbackIntervalSeconds'] }, { required: ['retain'] }],
        },
      },
    },
  ];
  const retain = getObject(getObject(updatePolicy.properties).retain);
  retain.dependentRequired = { seconds: ['timeField'], timeField: ['seconds'] };
  for (const conditionNode of findObjectsWithConst(generated, 'kind', 'condition')) {
    const condition = getObject(getObject(conditionNode.properties).condition);
    condition.allOf = [
      {
        if: { properties: { operator: { const: 'exists' } }, required: ['operator'] },
        then: { not: { required: ['right'] } },
        else: { required: ['right'] },
      },
    ];
  }
  const expression = findExpressionDefinition(generated);
  const objectExpression = (expression.anyOf as unknown[]).find(
    (branch) => getObject(getObject(getObject(branch).properties).kind).const === 'object',
  );
  const objectProperties = getObject(getObject(objectExpression).properties).properties;
  getObject(objectProperties).maxProperties = MAX_BLUEPRINT_EXPRESSION_CONTAINERS;
  return generated as ScreenJsonObject;
}

function findExpressionDefinition(generated: Record<string, unknown>): Record<string, unknown> {
  const definitions = getObject(generated.$defs);
  for (const value of Object.values(definitions)) {
    if (isExpressionSchema(value)) return getObject(value);
  }
  throw new Error('Blueprint expression definition is missing from the screen document schema.');
}

function isExpressionSchema(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  const anyOf = (value as { anyOf?: unknown }).anyOf;
  if (!Array.isArray(anyOf)) return false;
  return anyOf.some((branch) => {
    if (branch === null || typeof branch !== 'object') return false;
    const properties = (branch as { properties?: unknown }).properties;
    if (properties === null || typeof properties !== 'object') return false;
    const kind = (properties as { kind?: unknown }).kind;
    return (
      kind !== null && typeof kind === 'object' && (kind as { const?: unknown }).const === 'object'
    );
  });
}

function findObjectsWithConst(
  root: unknown,
  field: string,
  constant: string,
): readonly Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const visited = new Set<object>();
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== 'object' || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const record = value as Record<string, unknown>;
    const properties = record.properties;
    if (properties !== null && typeof properties === 'object' && !Array.isArray(properties)) {
      const discriminator = (properties as Record<string, unknown>)[field];
      if (
        discriminator !== null &&
        typeof discriminator === 'object' &&
        !Array.isArray(discriminator) &&
        (discriminator as { const?: unknown }).const === constant
      ) {
        found.push(record);
      }
    }
    for (const child of Object.values(record)) visit(child);
  };
  visit(root);
  if (found.length === 0) throw new Error(`Schema branch with ${field} "${constant}" is missing.`);
  return found;
}
function getObject(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid JSON Schema structure in screen document schema generation.');
  }
  return value as Record<string, unknown>;
}

export const SCREEN_DOCUMENT_JSON_SCHEMA: ScreenJsonObject = generateScreenDocumentJsonSchema();
