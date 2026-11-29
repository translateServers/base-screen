import type { BaseScreenMaterialPropSchema } from '@base-screen/plugin-core';
import { describe, expect, it } from 'vitest';
import { parsePropertyControlValue } from '../../../../src/browser/dom/panel/designer-panel-dom.js';

const objectSchema: BaseScreenMaterialPropSchema = {
  kind: 'object',
  properties: { enabled: { kind: 'boolean' } },
  required: ['enabled'],
};

describe('parsePropertyControlValue', () => {
  it('accepts schema-valid JSON object drafts', () => {
    expect(parsePropertyControlValue({ value: '{"enabled":true}' }, objectSchema)).toEqual({
      enabled: true,
    });
  });

  it('rejects JSON drafts containing unsafe object keys', () => {
    expect(
      parsePropertyControlValue(
        { value: '{"enabled":true,"__proto__":{"polluted":true}}' },
        objectSchema,
      ),
    ).toBeUndefined();
  });
});
