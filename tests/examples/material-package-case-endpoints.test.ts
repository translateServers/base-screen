import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * ADR-0119 跨案例隔离：三端组件库各自查询 `case/<host>` 接口，
 * 不再共享旧的混合 `/material-packages` 列表。
 */
const HOSTS = [
  {
    name: 'vanilla',
    api: 'examples/vanilla-host/src/lib/api.ts',
    main: 'examples/vanilla-host/src/main.ts',
  },
  { name: 'vue', api: 'examples/vue-host/src/lib/api.ts', main: 'examples/vue-host/src/main.ts' },
  {
    name: 'react',
    api: 'examples/react-host/src/lib/api.ts',
    main: 'examples/react-host/src/main.tsx',
  },
] as const;

function read(path: string): string {
  return readFileSync(path, 'utf8');
}

describe('material package case endpoints (ADR-0119)', () => {
  it('keeps the three API clients identical and scoped by case', () => {
    const sources = HOSTS.map((host) => read(host.api));
    expect(sources[0]).toBe(sources[1]);
    expect(sources[1]).toBe(sources[2]);
    const source = sources[0] ?? '';
    expect(source).toContain('configureMaterialPackageCase');
    expect(source).toContain('`/material-packages/case/${materialPackageCase}`');
    // 旧的混合列表不能再作为组件库的读取路径。
    expect(source).not.toContain("request('/material-packages', signal");
  });

  it('configures each host with its own case', () => {
    for (const host of HOSTS) {
      expect(read(host.main)).toContain(`configureMaterialPackageCase('${host.name}')`);
    }
  });
});
