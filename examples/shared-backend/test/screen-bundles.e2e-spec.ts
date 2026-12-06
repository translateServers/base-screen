// 独立测试库：本 spec 建/删大屏、素材与物料包，避免并行 e2e 互相污染。
process.env.DATABASE_URL = 'file:../data/test.screen-bundles.db';
process.env.ASSET_DIR = 'data/assets/test-screen-bundles';

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { createAssetPng } from '../src/assets/asset-images';
import { AssetsService } from '../src/assets/assets.service';
import { MaterialPackagesService } from '../src/material-packages/material-packages.service';
import { PrismaService } from '../src/prisma/prisma.service';

jest.setTimeout(30_000);

const ASSET_DIR = resolve(process.env.ASSET_DIR ?? 'data/assets/test-screen-bundles');
const PNG = createAssetPng({
  width: 32,
  height: 24,
  top: [12, 32, 52],
  bottom: [206, 222, 228],
  accent: [245, 227, 189],
});

const TYPE = 'host.online.bundle-e2e';
const NAME = '资产包测试组件';
const CODE = `// base-screen spec material module
export const spec = /*spec:begin*/{"type":"${TYPE}","name":"${NAME}","category":"图表","keywords":["e2e"],"defaultSize":{"width":100,"height":100},"fields":[],"data":{"kind":"none"}}/*spec:end*/;
`;
const MANIFEST = {
  type: TYPE,
  name: NAME,
  tagName: 'host-online-bundle-e2e',
  libraryVisible: true,
};

const VUE_FRAMEWORK_TYPE = 'host.online.bundle-vue-e2e';
const VUE_FRAMEWORK_NAME = 'Vue 框架包测试';
const VUE_AUTHORING_SOURCE = '<script setup></script><template><div /></template>';
const VUE_FRAMEWORK_CODE = `// base-screen online material (authoring-source: vue-sfc)
export const spec = /*spec:begin*/{"type":"${VUE_FRAMEWORK_TYPE}","name":"${VUE_FRAMEWORK_NAME}","category":"图表","keywords":["e2e"],"defaultSize":{"width":100,"height":100},"fields":[],"data":{"kind":"none"}}/*spec:end*/;
export const authoringSource = /*authoring-source:begin*/${JSON.stringify(
  VUE_AUTHORING_SOURCE,
)}/*authoring-source:end*/;
export const authoringDigest = /*authoring-digest:begin*/${JSON.stringify(
  `sha256:${createHash('sha256').update(VUE_AUTHORING_SOURCE, 'utf8').digest('hex')}`,
)}/*authoring-digest:end*/;
export const compiledComponent = /*compiled-component:begin*/"export default {}"/*compiled-component:end*/;
`;
const VUE_FRAMEWORK_MANIFEST = {
  type: VUE_FRAMEWORK_TYPE,
  name: VUE_FRAMEWORK_NAME,
  tagName: 'host-online-bundle-vue-e2e',
  libraryVisible: true,
};

function binaryParser(res: any, callback: (error: Error | null, body: any) => void): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

function makeDocument(assetId: string, materialType = TYPE): Record<string, unknown> {
  return {
    canvas: {
      width: 1920,
      height: 1080,
      backgroundColor: '#000000',
      backgroundImage: `http://localhost:3000/api/assets/${assetId}/content`,
    },
    components: [
      {
        id: 'online',
        type: materialType,
        name: '在线组件',
        parentId: null,
        position: { x: 0, y: 0 },
        size: { width: 100, height: 100 },
        rotation: 0,
        zIndex: 1,
        status: { locked: false, hidden: false },
        props: {},
        style: {},
        dataSource: null,
      },
      {
        id: 'image',
        type: 'base.image',
        name: '图片',
        parentId: null,
        position: { x: 0, y: 100 },
        size: { width: 100, height: 100 },
        rotation: 0,
        zIndex: 2,
        status: { locked: false, hidden: false },
        props: {},
        style: {},
        dataSource: {
          type: 'host-resource',
          resourceType: 'host_image',
          resourceId: assetId,
          params: {},
          binding: null,
        },
      },
      {
        id: 'host',
        type: 'host-app.metric-value',
        name: '宿主指标',
        parentId: null,
        position: { x: 0, y: 200 },
        size: { width: 100, height: 100 },
        rotation: 0,
        zIndex: 3,
        status: { locked: false, hidden: false },
        props: {},
        style: {},
        dataSource: null,
      },
    ],
    variables: [],
    dataSources: [
      {
        id: 'ds-1',
        name: '产线概览',
        source: { kind: 'dataset', datasetId: 'monitor.lines' },
        params: {},
      },
    ],
    blueprint: { nodes: [], edges: [] },
  };
}

describe('screen asset bundles (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let assets: AssetsService;
  let materials: MaterialPackagesService;
  let server: any;
  let screenId = '';
  let assetId = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
    );
    await app.init();
    prisma = app.get(PrismaService, { strict: false });
    assets = app.get(AssetsService);
    materials = app.get(MaterialPackagesService);
    server = app.getHttpServer();
  });

  beforeEach(async () => {
    await prisma.screen.deleteMany();
    await prisma.asset.deleteMany();
    await prisma.materialPackage.deleteMany();
    await rm(ASSET_DIR, { recursive: true, force: true });
    await mkdir(ASSET_DIR, { recursive: true });
    await mkdir(resolve(ASSET_DIR, '.uploads'), { recursive: true });
    await materials.create({
      type: TYPE,
      name: NAME,
      manifest: MANIFEST,
      code: CODE,
    });
    const asset = await assets.importAsset({
      name: '测试图片',
      mimeType: 'image/png',
      buffer: PNG,
      temporary: false,
    });
    assetId = asset.id;
    screenId = randomUUID();
    await prisma.screen.create({
      data: {
        id: screenId,
        name: '资产包测试屏',
        caseName: 'vue',
        document: JSON.stringify(makeDocument(assetId)),
      },
    });
  });

  afterAll(async () => {
    await prisma.screen.deleteMany();
    await prisma.asset.deleteMany();
    await prisma.materialPackage.deleteMany();
    await rm(ASSET_DIR, { recursive: true, force: true });
    await app.close();
  });

  async function exportZip(): Promise<Buffer> {
    const response = await request(server)
      .get(`/api/screens/${screenId}/bundle?case=vue`)
      .buffer(true)
      .parse(binaryParser)
      .expect(200)
      .expect('Content-Type', /application\/zip/);
    return response.body as Buffer;
  }

  async function removeSourceScreenAndDependencies(): Promise<void> {
    await prisma.screen.delete({ where: { id: screenId } });
    await prisma.materialPackage.delete({ where: { type: TYPE } });
    await assets.remove(assetId);
  }

  it('exports document, online material and image bytes in a zip', async () => {
    const zip = await exportZip();
    const entries = unzipSync(new Uint8Array(zip));
    expect(entries['bundle.json']).toBeDefined();
    expect(entries['document.json']).toBeDefined();
    expect(entries[`materials/${TYPE}.json`]).toBeDefined();
    expect(entries[`assets/${assetId}.png`]).toBeDefined();
    const manifest = JSON.parse(strFromU8(entries['bundle.json']!)) as {
      format: string;
      version: number;
      source: { hostCase: string; screenId: string };
      materials: Array<{ type: string }>;
      assets: Array<{ id: string; byteSize: number }>;
      hostMaterials: Array<{ type: string }>;
    };
    expect(manifest.format).toBe('base-screen.asset-bundle');
    expect(manifest.version).toBe(1);
    expect(manifest.source.hostCase).toBe('vue');
    expect(manifest.source.screenId).toBe(screenId);
    expect(manifest.materials.map((item) => item.type)).toContain(TYPE);
    expect(manifest.assets).toContainEqual(
      expect.objectContaining({ id: assetId, byteSize: PNG.length }),
    );
    expect(manifest.hostMaterials.map((item) => item.type)).toContain('host-app.metric-value');
    expect(Buffer.from(entries[`assets/${assetId}.png`]!).equals(PNG)).toBe(true);
  });

  it('imports into a fresh library, remaps asset ids and rewrites urls', async () => {
    const zip = await exportZip();
    await removeSourceScreenAndDependencies();

    const imported = await request(server)
      .post('/api/screens/import-bundle?case=vue&assetBaseUrl=/api')
      .attach('file', zip, { filename: 'asset.bsasset.zip', contentType: 'application/zip' });
    expect(imported.status).toBe(201);

    expect(imported.body.screen.name).toBe('资产包测试屏');
    expect(imported.body.screen.caseName).toBe('vue');
    expect(imported.body.importedAssets).toBe(1);
    expect(imported.body.installedMaterials).toContain(TYPE);
    expect(imported.body.requiredHostMaterials).toEqual(
      expect.arrayContaining(['base.image', 'host-app.metric-value']),
    );
    expect(imported.body.warnings).toEqual([]);

    const material = await prisma.materialPackage.findUnique({ where: { type: TYPE } });
    expect(material).not.toBeNull();
    const importedAssets = await prisma.asset.findMany();
    expect(importedAssets).toHaveLength(1);
    const newAssetId = importedAssets[0]!.id;
    expect(newAssetId).not.toBe(assetId);

    const document = imported.body.screen.document as {
      canvas: { backgroundImage: string };
      components: Array<{ id: string; dataSource: { resourceId?: string } | null }>;
    };
    expect(document.canvas.backgroundImage).toBe(`/api/assets/${newAssetId}/content`);
    expect(document.components.find((item) => item.id === 'image')?.dataSource?.resourceId).toBe(
      newAssetId,
    );
  });

  it('reuses identical material and reports conflicts without overwriting', async () => {
    const zip = await exportZip();
    await removeSourceScreenAndDependencies();
    const destinationCode = `${CODE}// destination variant\n`;
    await materials.create({
      type: TYPE,
      name: NAME,
      manifest: MANIFEST,
      code: destinationCode,
    });

    const imported = await request(server)
      .post('/api/screens/import-bundle?case=vue&assetBaseUrl=/api')
      .attach('file', zip, { filename: 'asset.bsasset.zip', contentType: 'application/zip' })
      .expect(201);
    expect(imported.body.warnings).toContainEqual(
      expect.objectContaining({ code: 'MATERIAL_CONFLICT' }),
    );
    const material = await prisma.materialPackage.findUnique({ where: { type: TYPE } });
    expect(material?.code).toBe(destinationCode);
  });

  it('skips framework packages incompatible with the destination case', async () => {
    await prisma.materialPackage.create({
      data: {
        type: VUE_FRAMEWORK_TYPE,
        name: VUE_FRAMEWORK_NAME,
        code: VUE_FRAMEWORK_CODE,
        manifest: JSON.stringify(VUE_FRAMEWORK_MANIFEST),
      },
    });
    await prisma.screen.update({
      where: { id: screenId },
      data: { document: JSON.stringify(makeDocument(assetId, VUE_FRAMEWORK_TYPE)) },
    });
    const zip = await exportZip();
    await removeSourceScreenAndDependencies();
    await prisma.materialPackage.delete({ where: { type: VUE_FRAMEWORK_TYPE } });

    const imported = await request(server)
      .post('/api/screens/import-bundle?case=react&assetBaseUrl=/api')
      .attach('file', zip, { filename: 'asset.bsasset.zip', contentType: 'application/zip' })
      .expect(201);
    expect(imported.body.warnings).toContainEqual(
      expect.objectContaining({ code: 'MATERIAL_CASE_INCOMPATIBLE' }),
    );
    expect(imported.body.warnings).toContainEqual(
      expect.objectContaining({ code: 'HOST_CASE_DIFFERENT' }),
    );
    expect(imported.body.installedMaterials).not.toContain(VUE_FRAMEWORK_TYPE);
  });

  it('rejects invalid zips and unsupported versions', async () => {
    await request(server)
      .post('/api/screens/import-bundle?case=vue')
      .attach('file', Buffer.from('not a zip'), { filename: 'bad.bsasset.zip' })
      .expect(400)
      .expect((response) => expect(response.body.error).toBe('BUNDLE_INVALID'));

    const zip = await exportZip();
    const entries = unzipSync(new Uint8Array(zip));
    const manifest = JSON.parse(strFromU8(entries['bundle.json']!)) as Record<string, unknown>;
    manifest.version = 99;
    entries['bundle.json'] = strToU8(JSON.stringify(manifest));
    const future = Buffer.from(zipSync(entries));
    await request(server)
      .post('/api/screens/import-bundle?case=vue')
      .attach('file', future, { filename: 'future.bsasset.zip' })
      .expect(400)
      .expect((response) => expect(response.body.error).toBe('BUNDLE_VERSION_UNSUPPORTED'));
  });
});
