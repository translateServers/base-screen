import { describe, expect, it } from 'vitest';
import {
  generateScreenDocumentJsonSchema,
  SCREEN_DOCUMENT_JSON_SCHEMA,
} from '../../src/document/json-schema.js';
import {
  MAX_BACKGROUND_COLOR_CODE_POINTS,
  MAX_BACKGROUND_IMAGE_CODE_POINTS,
  MAX_BLUEPRINT_EXPRESSION_CONTAINERS,
  MAX_NAME_CODE_POINTS,
} from '../../src/document/limits.js';
import {
  BLUEPRINT_PATH_SEGMENT_PATTERN,
  COMPONENT_ID_PATTERN,
  MATERIAL_TYPE_PATTERN,
  VARIABLE_NAME_PATTERN,
} from '../../src/document/schema.js';
import goldenSchema from '../../src/screen-document.schema.json';

const schema = SCREEN_DOCUMENT_JSON_SCHEMA as unknown as Record<string, unknown>;

function propertiesOf(node: unknown): Record<string, unknown> {
  return (node as { properties: Record<string, unknown> }).properties;
}

describe('SCREEN_DOCUMENT_JSON_SCHEMA', () => {
  it('matches the committed golden artifact', () => {
    expect(goldenSchema).toEqual(SCREEN_DOCUMENT_JSON_SCHEMA);
  });

  it('is deterministic', () => {
    expect(generateScreenDocumentJsonSchema()).toEqual(SCREEN_DOCUMENT_JSON_SCHEMA);
  });

  it('declares the draft and document id', () => {
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(schema.$id).toBe('urn:base-screen:schema:screen-document');
  });

  it('lists the current document fields', () => {
    expect(Object.keys(propertiesOf(schema))).toEqual([
      'canvas',
      'components',
      'subCanvases',
      'canvasScopes',
      'startCanvasId',
      'dataSources',
      'variables',
      'blueprint',
      'theme',
    ]);
  });

  it('marks every canonical object as strict', () => {
    const canvas = propertiesOf(schema).canvas as Record<string, unknown>;
    const components = propertiesOf(schema).components as { items: unknown };
    const component = components.items as Record<string, unknown>;
    const componentFields = propertiesOf(component);
    const position = componentFields.position as Record<string, unknown>;
    const size = componentFields.size as Record<string, unknown>;
    const status = componentFields.status as Record<string, unknown>;
    const dataSource = (componentFields.dataSource as { anyOf: unknown[] }).anyOf.find(
      (entry) => (entry as { type?: string }).type === 'object',
    );
    const variables = propertiesOf(schema).variables as { items: unknown };
    const variableSchemas = (variables.items as { anyOf: Record<string, unknown>[] }).anyOf;
    expect(schema.additionalProperties).toBe(false);
    expect(canvas.additionalProperties).toBe(false);
    expect(component.additionalProperties).toBe(false);
    expect(position.additionalProperties).toBe(false);
    expect(size.additionalProperties).toBe(false);
    expect(status.additionalProperties).toBe(false);
    expect((dataSource as Record<string, unknown>).additionalProperties).toBe(false);
    for (const variable of variableSchemas) expect(variable.additionalProperties).toBe(false);
  });

  it('expresses patterns and geometry bounds', () => {
    const components = propertiesOf(schema).components as { items: unknown };
    const component = propertiesOf(components.items as Record<string, unknown>);
    const id = component.id as { pattern: string };
    const type = component.type as { pattern: string };
    const rotation = component.rotation as { minimum: number; exclusiveMaximum: number };
    const zIndex = component.zIndex as { minimum: number; maximum: number };
    expect(id.pattern).toBe(COMPONENT_ID_PATTERN);
    expect(type.pattern).toBe(new RegExp(MATERIAL_TYPE_PATTERN).source);
    expect(rotation.minimum).toBe(-180);
    expect(rotation.exclusiveMaximum).toBe(180);
    expect(zIndex.minimum).toBe(0);
    expect(zIndex.maximum).toBe(1_000_000);
    const variables = propertiesOf(schema).variables as { items: unknown };
    const variable = propertiesOf(
      (variables.items as { anyOf: Record<string, unknown>[] }).anyOf[0]!,
    );
    expect((variable.name as { pattern: string }).pattern).toBe(VARIABLE_NAME_PATTERN);
  });

  it('allows each sub-canvas target to own an isolated blueprint', () => {
    const subCanvases = propertiesOf(schema).subCanvases as {
      items: { oneOf: Array<Record<string, unknown>> };
    };
    for (const target of subCanvases.items.oneOf) {
      const fields = propertiesOf(target);
      const blueprint = fields.blueprint as {
        type?: string;
        properties?: Record<string, unknown>;
        required?: string[];
        additionalProperties?: boolean;
      };
      expect(blueprint.type).toBe('object');
      expect(Object.keys(blueprint.properties ?? {})).toEqual(['nodes', 'edges', 'layout']);
      expect(blueprint.required).toEqual(['nodes', 'edges']);
      expect(blueprint.additionalProperties).toBe(false);
    }
  });

  it('applies code point length limits to unicode fields', () => {
    const canvasFields = propertiesOf(propertiesOf(schema).canvas as Record<string, unknown>);
    const backgroundColor = canvasFields.backgroundColor as {
      minLength: number;
      maxLength: number;
    };
    expect(backgroundColor.minLength).toBe(1);
    expect(backgroundColor.maxLength).toBe(MAX_BACKGROUND_COLOR_CODE_POINTS);
    const components = propertiesOf(schema).components as { items: unknown };
    const componentFields = propertiesOf(components.items as Record<string, unknown>);
    const name = componentFields.name as { minLength: number; maxLength: number };
    expect(name.minLength).toBe(1);
    expect(name.maxLength).toBe(MAX_NAME_CODE_POINTS);
  });

  it('declares the optional structured canvas background palette', () => {
    const canvas = propertiesOf(schema).canvas as Record<string, unknown>;
    const background = propertiesOf(canvas).background as { anyOf: Array<Record<string, unknown>> };
    expect(
      background.anyOf.map((branch) => (branch.properties as Record<string, unknown>).type),
    ).toEqual([
      { type: 'string', const: 'solid' },
      { type: 'string', const: 'linear-gradient' },
      { type: 'string', const: 'radial-gradient' },
    ]);
    expect((background.anyOf[1]!.properties as Record<string, unknown>).angle).toEqual({
      type: 'number',
      minimum: 0,
      maximum: 360,
    });
    expect(canvas.required).toEqual(['width', 'height', 'backgroundColor']);
  });

  it('declares optional canvas background image fields', () => {
    const canvas = propertiesOf(schema).canvas as Record<string, unknown>;
    const canvasFields = propertiesOf(canvas);
    const backgroundImage = canvasFields.backgroundImage as {
      type: string;
      minLength: number;
      maxLength: number;
    };
    expect(backgroundImage).toEqual({
      type: 'string',
      minLength: 1,
      maxLength: MAX_BACKGROUND_IMAGE_CODE_POINTS,
    });
    const backgroundImageFit = canvasFields.backgroundImageFit as {
      type: string;
      enum: string[];
    };
    expect(backgroundImageFit).toEqual({ type: 'string', enum: ['cover', 'contain'] });
    expect(canvas.required).toEqual(['width', 'height', 'backgroundColor']);
  });

  it('expresses Blueprint condition and expression limits', () => {
    const blueprint = propertiesOf(schema).blueprint as Record<string, unknown>;
    const nodes = propertiesOf(blueprint).nodes as { items: { oneOf: unknown[] } };
    const conditionNode = nodes.items.oneOf.find(
      (branch) =>
        (propertiesOf(branch).kind as { const?: string } | undefined)?.const === 'condition',
    ) as Record<string, unknown>;
    const condition = propertiesOf(conditionNode).condition as { allOf: unknown[] };
    expect(condition.allOf).toEqual([
      {
        if: { properties: { operator: { const: 'exists' } }, required: ['operator'] },
        then: { not: { required: ['right'] } },
        else: { required: ['right'] },
      },
    ]);
    const canvasScopes = propertiesOf(schema).canvasScopes as { items: Record<string, unknown> };
    const scopedBlueprint = propertiesOf(canvasScopes.items).blueprint as Record<string, unknown>;
    const scopedCondition = propertiesOf(scopedBlueprint).nodes as { items: { oneOf: unknown[] } };
    const scopedConditionNode = scopedCondition.items.oneOf.find(
      (branch) =>
        (propertiesOf(branch).kind as { const?: string } | undefined)?.const === 'condition',
    ) as Record<string, unknown>;
    expect((propertiesOf(scopedConditionNode).condition as { allOf?: unknown[] }).allOf).toEqual(
      condition.allOf,
    );

    const definitions = schema.$defs as Record<string, unknown>;
    const expressions = definitions.__schema0 as { anyOf: Array<Record<string, unknown>> };
    const eventPayload = expressions.anyOf[1]!;
    const path = propertiesOf(eventPayload).path as { items: { pattern: string } };
    expect(path.items.pattern).toBe(BLUEPRINT_PATH_SEGMENT_PATTERN);
    const object = expressions.anyOf[4]!;
    const expressionProperties = propertiesOf(object).properties as { maxProperties: number };
    expect(expressionProperties.maxProperties).toBe(MAX_BLUEPRINT_EXPRESSION_CONTAINERS);
  });

  it('contains no zod-specific metadata', () => {
    const serialized = JSON.stringify(SCREEN_DOCUMENT_JSON_SCHEMA);
    expect(serialized).not.toContain('__zod');
    expect(serialized).not.toContain('$type');
  });
});

describe('SCREEN_DOCUMENT_JSON_SCHEMA push update policy', () => {
  const dataSource = (propertiesOf(schema).dataSources as { items: Record<string, unknown> }).items;
  const updatePolicy = propertiesOf(dataSource).updatePolicy as Record<string, unknown>;

  it('lists push as a mode and declares push-only fields', () => {
    const fields = propertiesOf(updatePolicy);
    expect((fields.mode as { enum: unknown[] }).enum).toEqual(['once', 'manual', 'auto', 'push']);
    expect(Object.keys(fields)).toEqual([
      'mode',
      'intervalSeconds',
      'fallbackIntervalSeconds',
      'retain',
    ]);
    const retain = fields.retain as Record<string, unknown>;
    expect(retain.additionalProperties).toBe(false);
    expect(retain.dependentRequired).toEqual({ seconds: ['timeField'], timeField: ['seconds'] });
  });

  it('forbids push-only fields outside push and push on url-query sources', () => {
    expect(updatePolicy.allOf).toHaveLength(2);
    expect((updatePolicy.allOf as unknown[])[1]).toEqual({
      if: { properties: { mode: { const: 'push' } }, required: ['mode'] },
      else: {
        not: { anyOf: [{ required: ['fallbackIntervalSeconds'] }, { required: ['retain'] }] },
      },
    });
    expect(dataSource.allOf).toHaveLength(1);
  });
});
