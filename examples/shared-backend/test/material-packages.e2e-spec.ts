// 独立测试库：本 spec 建/删物料包与大屏，避免并行 e2e 共享 test.db 时互相污染。
process.env.DATABASE_URL = 'file:../data/test.material-packages.db';

import { createHash, randomUUID } from 'node:crypto';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

const TYPE = 'host.online.kpi-e2e';
const CODE = 'class OnlineKpi extends HTMLElement {}\nexport default OnlineKpi;\n';

/**
 * F 级框架源码物料的包格式（ADR-0119 §3.4，2026-12-01 方向 A）：与前端
 * `component-workshop.ts` 的 `buildFrameworkMaterialModule` 逐字同构，独立在这里构造，
 * 验证后端是真的按格式契约识别，不是依赖前端产出。
 */
const FRAMEWORK_AUTHORING_SOURCE = '<script setup></script><template><div /></template>';

function frameworkBuild(
  kind: 'vue-sfc' | 'react-tsx',
  spec: Record<string, unknown>,
  compiledComponent: string,
): string {
  return (
    `// base-screen online material (authoring-source: ${kind})\n` +
    `export const spec = /*spec:begin*/${JSON.stringify(spec)}/*spec:end*/;\n` +
    `export const authoringSource = /*authoring-source:begin*/${JSON.stringify(
      FRAMEWORK_AUTHORING_SOURCE,
    )}/*authoring-source:end*/;\n` +
    `export const authoringDigest = /*authoring-digest:begin*/${JSON.stringify(
      `sha256:${createHash('sha256').update(FRAMEWORK_AUTHORING_SOURCE, 'utf8').digest('hex')}`,
    )}/*authoring-digest:end*/;\n` +
    `export const compiledComponent = /*compiled-component:begin*/${JSON.stringify(compiledComponent)}/*compiled-component:end*/;\n`
  );
}

function frameworkCode(options: {
  readonly kind: 'vue-sfc' | 'react-tsx';
  readonly spec: Record<string, unknown>;
  readonly compiledComponent: string;
}): string {
  return frameworkBuild(options.kind, options.spec, options.compiledComponent);
}

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: TYPE,
    tagName: 'host-online-kpi-e2e-build1',
    name: '在线 KPI 测试',
    libraryVisible: true,
    ...overrides,
  };
}

describe('online material packages (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let packageId = '';
  let screenId = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
    prisma = app.get(PrismaService, { strict: false });
    await prisma.materialPackage.deleteMany();
  });

  afterAll(async () => {
    if (screenId !== '') await prisma.screen.deleteMany({ where: { id: screenId } });
    await prisma.materialPackage.deleteMany();
    await app.close();
  });

  it('rejects reserved types, mismatched manifests, and non-module code', async () => {
    const server = app.getHttpServer();
    const reserved = await request(server)
      .post('/api/material-packages')
      .send({
        type: 'base.image',
        name: '保留类型',
        manifest: manifest({ type: 'base.image', name: '保留类型' }),
        code: CODE,
      })
      .expect(400);
    expect(reserved.body.error).toBe('INVALID_REQUEST');

    const mismatch = await request(server)
      .post('/api/material-packages')
      .send({
        type: TYPE,
        name: '在线 KPI 测试',
        manifest: manifest({ type: 'host.online.other' }),
        code: CODE,
      })
      .expect(400);
    expect(mismatch.body.error).toBe('MATERIAL_MANIFEST_INVALID');

    const noExport = await request(server)
      .post('/api/material-packages')
      .send({
        type: TYPE,
        name: '在线 KPI 测试',
        manifest: manifest(),
        code: 'class OnlineKpi extends HTMLElement {}',
      })
      .expect(400);
    expect(noExport.body.error).toBe('MATERIAL_CODE_INVALID');
  });

  it('creates, updates with revision lock, and toggles visibility', async () => {
    const server = app.getHttpServer();
    const created = await request(server)
      .post('/api/material-packages')
      .send({
        type: TYPE,
        name: '在线 KPI 测试',
        manifest: manifest(),
        code: CODE,
      })
      .expect(201);
    packageId = created.body.package.id as string;
    expect(created.body.package).toMatchObject({
      type: TYPE,
      revision: 1,
      manifest: expect.objectContaining({ libraryVisible: true }),
    });

    const duplicate = await request(server)
      .post('/api/material-packages')
      .send({
        type: TYPE,
        name: '在线 KPI 测试',
        manifest: manifest(),
        code: CODE,
      })
      .expect(409);
    expect(duplicate.body.error).toBe('MATERIAL_TYPE_EXISTS');

    const stale = await request(server)
      .put(`/api/material-packages/${packageId}`)
      .send({
        type: TYPE,
        name: '在线 KPI 测试',
        manifest: manifest(),
        code: CODE,
        revision: 99,
      })
      .expect(409);
    expect(stale.body.error).toBe('REVISION_CONFLICT');

    const updated = await request(server)
      .put(`/api/material-packages/${packageId}`)
      .send({
        type: TYPE,
        name: '在线 KPI 测试',
        manifest: manifest({ tagName: 'host-online-kpi-e2e-build2' }),
        code: CODE.replace('OnlineKpi', 'OnlineKpiV2'),
        revision: 1,
      })
      .expect(200);
    expect(updated.body.package.revision).toBe(2);
    expect(updated.body.package.manifest.tagName).toBe('host-online-kpi-e2e-build2');

    const hidden = await request(server)
      .patch(`/api/material-packages/${packageId}/visibility`)
      .send({ visible: false })
      .expect(200);
    expect(hidden.body.package.manifest.libraryVisible).toBe(false);

    const shown = await request(server)
      .patch(`/api/material-packages/${packageId}/visibility`)
      .send({ visible: true })
      .expect(200);
    expect(shown.body.package.manifest.libraryVisible).toBe(true);

    const list = await request(server).get('/api/material-packages').expect(200);
    expect(list.body.packages).toHaveLength(1);
  });

  it('blocks deletion while a screen references the material type', async () => {
    const server = app.getHttpServer();
    screenId = randomUUID();
    await prisma.screen.create({
      data: {
        id: screenId,
        name: '引用在线物料的大屏',
        document: JSON.stringify({
          canvas: { width: 100, height: 100, backgroundColor: '#000000' },
          components: [{ id: 'online-1', type: TYPE }],
          variables: [],
          blueprint: { nodes: [], edges: [] },
        }),
      },
    });

    const blocked = await request(server).delete(`/api/material-packages/${packageId}`).expect(409);
    expect(blocked.body.error).toBe('MATERIAL_IN_USE');
    expect(blocked.body.refScreens).toEqual([{ id: screenId, name: '引用在线物料的大屏' }]);

    await prisma.screen.delete({ where: { id: screenId } });
    screenId = '';

    await request(server).delete(`/api/material-packages/${packageId}`).expect(200);
    await request(server).get('/api/material-packages').expect(200).expect({ packages: [] });
  });

  it('accepts a well-formed F-level framework package and signs it (ADR-0119 §3.4/§3.5)', async () => {
    const server = app.getHttpServer();
    const type = 'host.online.framework-e2e-1';
    const spec = {
      type,
      name: '框架源码包测试',
      category: '测试',
      keywords: ['测试'],
      defaultSize: { width: 160, height: 120 },
      fields: [],
      data: { kind: 'none' },
    };
    const code = frameworkCode({
      kind: 'vue-sfc',
      spec,
      compiledComponent: 'export function create(runtime) { return {}; }',
    });
    const created = await request(server)
      .post('/api/material-packages')
      .send({
        type,
        name: '框架源码包测试',
        manifest: manifest({
          type,
          name: '框架源码包测试',
          tagName: 'host-online-framework-e2e-1',
        }),
        code,
      })
      .expect(201);
    expect(created.body.package.type).toBe(type);
    // 与 L3 一致：代码以文本形式存在包里的物料会被签名留痕（ADR-0119 §3.5 扩展 signIfCodeBearing）。
    expect(created.body.package.attestation).toMatchObject({
      alg: 'ECDSA-P256-SHA256',
      reviewer: 'component-workshop',
      toolchain: '@vue/compiler-sfc@3.5.40',
    });
    await request(server).delete(`/api/material-packages/${created.body.package.id}`).expect(200);
  });

  it('rejects a framework package that is not canonical or whose digest does not match (ADR-0119 §3.4)', async () => {
    const server = app.getHttpServer();
    const type = 'host.online.framework-e2e-3';
    const spec = {
      type,
      name: '规范重建测试',
      category: '测试',
      keywords: ['测试'],
      defaultSize: { width: 160, height: 120 },
      fields: [],
      data: { kind: 'none' },
    };
    const code = frameworkCode({
      kind: 'vue-sfc',
      spec,
      compiledComponent: 'export function create(runtime) { return {}; }',
    });
    const tampered = [
      `${code}export const extra = 1;\n`,
      code.replace(
        /\/\*authoring-digest:begin\*\/[\s\S]*?\/\*authoring-digest:end\*\//,
        `/*authoring-digest:begin*/"sha256:${'0'.repeat(64)}"/*authoring-digest:end*/`,
      ),
    ];
    for (const [index, item] of tampered.entries()) {
      const rejected = await request(server)
        .post('/api/material-packages')
        .send({
          type: `${type}-${index}`,
          name: '规范重建测试',
          manifest: manifest({
            type: `${type}-${index}`,
            name: '规范重建测试',
            tagName: `host-online-framework-e2e-3-${index}`,
          }),
          code: item,
        })
        .expect(400);
      expect(rejected.body.error).toBe('MATERIAL_CODE_INVALID');
    }
  });

  it('rejects framework packages with dangerous calls in the compiled component (ADR-0119 §3.6)', async () => {
    const server = app.getHttpServer();
    const dangerous = [
      "export function create(runtime) { fetch('/steal'); return {}; }",
      "export function create(runtime) { return import('evil-module'); }",
      "export function create(runtime) { navigator.sendBeacon('/steal', 'x'); return {}; }",
    ];
    for (const [index, compiledComponent] of dangerous.entries()) {
      const type = `host.online.framework-e2e-danger-${index}`;
      const name = `危险编译产物测试 ${index}`;
      const spec = {
        type,
        name,
        category: '测试',
        keywords: ['测试'],
        defaultSize: { width: 160, height: 120 },
        fields: [],
        data: { kind: 'none' },
      };
      const code = frameworkCode({ kind: 'vue-sfc', spec, compiledComponent });
      const rejected = await request(server)
        .post('/api/material-packages')
        .send({
          type,
          name,
          manifest: manifest({ type, name, tagName: `host-online-framework-e2e-danger-${index}` }),
          code,
        })
        .expect(400);
      expect(rejected.body.error).toBe('MATERIAL_CODE_DANGEROUS');
    }
  });

  it('splits online component queries by case framework (ADR-0119 cross-case isolation)', async () => {
    const server = app.getHttpServer();
    const suffix = randomUUID().slice(0, 8);
    const neutralType = `host.online.case-vanilla-${suffix}`;
    const vueType = `host.online.case-vue-${suffix}`;
    const reactType = `host.online.case-react-${suffix}`;
    const specFor = (type: string): Record<string, unknown> => ({
      type,
      name: '案例过滤测试',
      category: '测试',
      keywords: ['测试'],
      defaultSize: { width: 120, height: 80 },
      fields: [],
      data: { kind: 'none' },
    });
    const createdIds: string[] = [];
    try {
      const neutral = await request(server)
        .post('/api/material-packages')
        .send({
          type: neutralType,
          name: 'Vanilla 过滤测试',
          manifest: manifest({
            type: neutralType,
            name: 'Vanilla 过滤测试',
            tagName: `host-online-case-vanilla-${suffix}`,
          }),
          code: CODE,
        })
        .expect(201);
      createdIds.push(neutral.body.package.id);
      const vue = await request(server)
        .post('/api/material-packages')
        .send({
          type: vueType,
          name: 'Vue 过滤测试',
          manifest: manifest({
            type: vueType,
            name: 'Vue 过滤测试',
            tagName: `host-online-case-vue-${suffix}`,
          }),
          code: frameworkCode({
            kind: 'vue-sfc',
            spec: specFor(vueType),
            compiledComponent: 'export function create(runtime) { return {}; }',
          }),
        })
        .expect(201);
      createdIds.push(vue.body.package.id);
      const react = await request(server)
        .post('/api/material-packages')
        .send({
          type: reactType,
          name: 'React 过滤测试',
          manifest: manifest({
            type: reactType,
            name: 'React 过滤测试',
            tagName: `host-online-case-react-${suffix}`,
          }),
          code: frameworkCode({
            kind: 'react-tsx',
            spec: specFor(reactType),
            compiledComponent: 'export function create(runtime) { return {}; }',
          }),
        })
        .expect(201);
      createdIds.push(react.body.package.id);

      const [vanillaRes, vueRes, reactRes, legacyRes] = await Promise.all([
        request(server).get('/api/material-packages/case/vanilla').expect(200),
        request(server).get('/api/material-packages/case/vue').expect(200),
        request(server).get('/api/material-packages/case/react').expect(200),
        request(server).get('/api/material-packages').expect(200),
      ]);
      const typesOf = (res: {
        readonly body: { readonly packages: readonly { readonly type: string }[] };
      }) => res.body.packages.map((pkg) => pkg.type);
      const vanillaTypes = typesOf(vanillaRes);
      const vueTypes = typesOf(vueRes);
      const reactTypes = typesOf(reactRes);
      const legacyTypes = typesOf(legacyRes);

      expect(vanillaTypes).toContain(neutralType);
      expect(vanillaTypes).not.toContain(vueType);
      expect(vanillaTypes).not.toContain(reactType);

      // 框架包只回到自己的案例；框架中立的历史包三端都可见（ADR-0119 §6）。
      expect(vueTypes).toContain(vueType);
      expect(vueTypes).toContain(neutralType);
      expect(vueTypes).not.toContain(reactType);

      expect(reactTypes).toContain(reactType);
      expect(reactTypes).toContain(neutralType);
      expect(reactTypes).not.toContain(vueType);

      // 旧接口是 vanilla 兼容别名，不再混合返回其它框架。
      expect(legacyTypes).toContain(neutralType);
      expect(legacyTypes).not.toContain(vueType);
      expect(legacyTypes).not.toContain(reactType);
    } finally {
      for (const id of createdIds) {
        await request(server).delete(`/api/material-packages/${id}`);
      }
    }
  });
});
