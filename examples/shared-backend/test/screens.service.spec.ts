import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AssetsService } from '../src/assets/assets.service';
import { HOST_CASES } from '../src/common/host-case';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { ScreensModule } from '../src/screens/screens.module';
import { ScreensService } from '../src/screens/screens.service';
import { SEED_SCREENS } from '../src/screens/starter-document';

interface ScreenRow {
  id: string;
  caseName: string;
  name: string;
  document: string;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
}

const SEED_NAMES = [
  '默认销售大屏',
  '系统监控大屏',
  '生产监控大屏',
  '实时告警演示大屏',
  '空气质量监测大屏',
] as const;

const DOCUMENT_INPUT = {
  canvas: { width: 1920, height: 1080, backgroundColor: '#000000' },
  components: [],
  variables: [],
  blueprint: { nodes: [], edges: [] },
};

const DOCUMENT_TEXT = JSON.stringify(DOCUMENT_INPUT);

function createPrismaMock() {
  const findFirst = jest.fn<Promise<{ id: string } | null>, [unknown]>();
  findFirst.mockResolvedValue(null);
  return {
    screen: {
      count: jest.fn<Promise<number>, []>(),
      createMany: jest.fn<Promise<{ count: number }>, [{ data: unknown[] }]>(),
      create: jest.fn<Promise<ScreenRow>, [{ data: unknown }]>(),
      // 播种只读 `name`，列表读整行：mock 用 Partial 覆盖两种调用形状。
      findMany: jest.fn<Promise<Array<Partial<ScreenRow>>>, [unknown]>(),
      findFirst,
      findUnique: jest.fn<Promise<ScreenRow | null>, [unknown]>(),
      update: jest.fn<Promise<ScreenRow>, [{ data: Record<string, unknown> }]>(),
      delete: jest.fn<Promise<ScreenRow>, [unknown]>(),
    },
  };
}

function row(overrides: Partial<ScreenRow> = {}): ScreenRow {
  return {
    id: 'screen-1',
    caseName: 'vanilla',
    name: '测试大屏',
    document: DOCUMENT_TEXT,
    revision: 3,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    ...overrides,
  };
}

function createAssetsMock() {
  return {
    renewTemporaryAssets: jest.fn<Promise<void>, [unknown]>(),
    deleteTemporaryAssetsForScreen: jest.fn<Promise<number>, [string]>(),
  };
}

async function createService(
  prisma: ReturnType<typeof createPrismaMock>,
  assets = createAssetsMock(),
): Promise<{ service: ScreensService; assets: ReturnType<typeof createAssetsMock> }> {
  const moduleRef = await Test.createTestingModule({
    imports: [PrismaModule, ScreensModule],
  })
    .overrideProvider(PrismaService)
    .useValue(prisma as unknown as PrismaService)
    .overrideProvider(AssetsService)
    .useValue(assets)
    .compile();
  return { service: moduleRef.get(ScreensService), assets };
}

describe('ScreensService', () => {
  it('seeds five starter screens per host case on an empty database', async () => {
    const prisma = createPrismaMock();
    prisma.screen.findMany.mockResolvedValue([]);
    prisma.screen.createMany.mockResolvedValue({ count: 15 });
    const { service } = await createService(prisma);

    await service.ensureSeed();

    expect(prisma.screen.createMany).toHaveBeenCalledTimes(1);
    const argument = prisma.screen.createMany.mock.calls[0]?.[0];
    const seeded = (argument?.data ?? []) as {
      caseName: string;
      name: string;
      document: string;
    }[];
    // 三端各播种同一套演示大屏，行数 = 种子数 × 案例数，且每个案例的名称顺序一致。
    expect(seeded).toHaveLength(SEED_SCREENS.length * HOST_CASES.length);
    expect(new Set(seeded.map((item) => item.caseName))).toEqual(new Set(HOST_CASES));
    expect(
      seeded.filter((item) => item.caseName === 'vanilla').map((item) => item.name),
    ).toEqual([...SEED_NAMES]);
    const demo = JSON.parse(seeded[0]!.document) as {
      canvas: { width: number; height: number };
      components: Array<{ type: string }>;
    };
    const starter = JSON.parse(seeded[1]!.document) as {
      components: Array<{ type: string }>;
    };
    expect(demo.canvas).toMatchObject({ width: 1920, height: 1080 });
    // 成品文档是密集版式：约 50 个组件，含四类插件物料与宿主读数。
    expect(demo.components.length).toBeGreaterThan(40);
    expect(demo.components.filter((item) => item.type === 'board.digital-flop')).toHaveLength(4);
    expect(demo.components.some((item) => item.type === 'plugin.echarts')).toBe(true);
    expect(demo.components.some((item) => item.type === 'board.scroll-board')).toBe(true);
    // 第二个种子保留最小卡片文档，继续覆盖宿主自有物料这条路径。
    expect(starter.components.some((item) => item.type === 'host-app.metric-value')).toBe(true);
    // 第三个种子是数据层成品：数据集物料与四个 dataSource 类型都必须在场。
    const monitor = JSON.parse(seeded[2]!.document) as {
      canvas: { width: number; height: number };
      components: Array<{ type: string; dataSource: { type: string } | null }>;
      variables: Array<{ id: string }>;
    };
    expect(monitor.canvas).toMatchObject({ width: 1920, height: 1080 });
    expect(monitor.components.length).toBeGreaterThan(40);
    expect(monitor.components.some((item) => item.type === 'board.status-grid')).toBe(true);
    expect(monitor.components.some((item) => item.type === 'board.pipeline')).toBe(true);
    expect(
      new Set(
        monitor.components
          .map((item) => item.dataSource?.type)
          .filter((type): type is string => type !== undefined),
      ),
    ).toEqual(new Set(['static', 'dataset', 'variable', 'host-resource']));
    expect(monitor.variables.map((item) => item.id)).toEqual([
      'line',
      'window',
      'severity',
      'clock',
      'notice',
      'status',
    ]);
    // 第四个种子是告警演示屏：流水 + KPI + 等级色块，且组件 id 对齐宿主 alarm 绑定。
    const alarm = JSON.parse(seeded[3]!.document) as {
      canvas: { width: number; height: number };
      components: Array<{
        id: string;
        type: string;
        dataSource: { type: string; datasetId?: string; resourceId?: string } | null;
      }>;
      blueprint: { edges: Array<{ id: string }> };
    };
    expect(alarm.canvas).toMatchObject({ width: 1920, height: 1080 });
    expect(alarm.components.filter((item) => item.type === 'board.digital-flop')).toHaveLength(4);
    expect(
      alarm.components.filter(
        (item) => item.type === 'board.digital-flop' && item.dataSource?.type === 'host-resource',
      ),
    ).toHaveLength(4);
    expect(alarm.components.find((item) => item.id === 'alarm-stream')?.dataSource?.datasetId).toBe(
      'monitor.alarms',
    );
    // 这两个 id 是宿主 `alarm.open` 绑定的落点，改名等于让告警推送失去目标。
    expect(alarm.components.some((item) => item.id === 'kpi-alarm-value')).toBe(true);
    expect(alarm.components.some((item) => item.id === 'top-notice')).toBe(true);
    expect(alarm.blueprint.edges.map((edge) => edge.id)).toEqual(['rule-line', 'rule-severity']);
    // 第五个种子是真实数据案例：三个共享 SQLite 实例 + 三处蓝图联动。
    const air = JSON.parse(seeded[4]!.document) as {
      canvas: { width: number; height: number };
      components: Array<{
        type: string;
        dataSource: { type: string } | null;
        dataValue?: { kind: string; dataSourceId?: string };
      }>;
      dataSources?: Array<{
        id: string;
        source: { kind: string; datasetId?: string };
        params: Record<string, unknown>;
      }>;
      variables: Array<{ id: string }>;
      blueprint: { edges: Array<{ from: { node: string } }> };
    };
    expect(air.canvas).toMatchObject({ width: 1920, height: 1080 });
    expect(air.components.length).toBeGreaterThan(40);
    expect(air.components.some((item) => item.type === 'board.scroll-board')).toBe(true);
    expect(air.components.some((item) => item.type === 'board.digital-flop')).toBe(true);
    expect(air.components.some((item) => item.type === 'board.capsule-progress')).toBe(true);
    expect(air.components.some((item) => item.type === 'plugin.echarts')).toBe(true);
    expect(
      new Set(
        air.components
          .map((item) => item.dataSource?.type)
          .filter((type): type is string => type !== undefined),
      ),
    ).toEqual(new Set(['static', 'variable']));
    expect(air.dataSources?.map((item) => item.source.datasetId)).toEqual([
      'custom.air-live',
      'custom.air-trend',
      'custom.air-rank',
    ]);
    expect(
      new Set(
        air.components
          .map((item) => item.dataValue?.dataSourceId)
          .filter((id): id is string => id !== undefined),
      ),
    ).toEqual(new Set(['live', 'trend', 'rank']));
    expect(
      air.components.filter((item) => item.dataValue?.kind === 'data-source-field').length,
    ).toBeGreaterThanOrEqual(15);
    expect(air.variables.map((item) => item.id)).toEqual(['city', 'hours']);
    expect(air.blueprint.edges.map((edge) => edge.from.node)).toEqual([
      'component:city-board',
      'component:window-24-text',
      'component:window-48-text',
    ]);
  });

  // 旧实现是「空库才播种」，新增种子在已有开发库里永远不出现。现在按名字补齐：
  // 只插缺失的那几张，已有行（可能被用户改过）一律不碰。
  it('tops up only the starter screens a case is missing', async () => {
    const prisma = createPrismaMock();
    // vanilla 已有前两张：只补它缺的 3 张，vue / react 各补整 5 张。
    prisma.screen.findMany.mockResolvedValue([
      { caseName: 'vanilla', name: '默认销售大屏' },
      { caseName: 'vanilla', name: '系统监控大屏' },
    ]);
    prisma.screen.createMany.mockResolvedValue({ count: 13 });
    const { service } = await createService(prisma);

    await service.ensureSeed();

    expect(prisma.screen.createMany).toHaveBeenCalledTimes(1);
    const argument = prisma.screen.createMany.mock.calls[0]?.[0];
    const seeded = (argument?.data ?? []) as { caseName: string; name: string }[];
    expect(seeded).toHaveLength(13);
    expect(
      seeded.filter((item) => item.caseName === 'vanilla').map((item) => item.name),
    ).toEqual(['生产监控大屏', '实时告警演示大屏', '空气质量监测大屏']);
    expect(seeded.filter((item) => item.caseName === 'vue')).toHaveLength(5);
    expect(seeded.filter((item) => item.caseName === 'react')).toHaveLength(5);
  });

  it('does not seed when every seed already exists in every case', async () => {
    const prisma = createPrismaMock();
    prisma.screen.findMany.mockResolvedValue(
      HOST_CASES.flatMap((caseName) =>
        SEED_SCREENS.map((screen) => ({ caseName, name: screen.name })),
      ),
    );
    const { service } = await createService(prisma);

    await service.ensureSeed();

    expect(prisma.screen.createMany).not.toHaveBeenCalled();
  });

  // B 类改名（ADR-0099 / ADR-0102 / ADR-0110）只改写种子源码；老库里从未保存过的种子要跟上，
  // 否则查看页会因未知 props / styleRules 整块渲染失败。
  it('refreshes seed rows that were never saved when the seed document changed', async () => {
    const prisma = createPrismaMock();
    // 三端都已完整播种退化为「不补种」，只让 vanilla 的第三个种子过期来验证刷新只命中它。
    const current = HOST_CASES.flatMap((caseName) =>
      SEED_SCREENS.map((screen) => ({
        id: `id-${caseName}-${screen.name}`,
        caseName,
        name: screen.name,
        revision: 1,
        document: screen.serialize(),
      })),
    );
    const staleIndex = current.findIndex(
      (item) => item.caseName === 'vanilla' && item.name === SEED_SCREENS[2]!.name,
    );
    current[staleIndex] = { ...current[staleIndex]!, document: '{"stale":true}' };
    prisma.screen.findMany.mockResolvedValue(current);
    const { service } = await createService(prisma);

    await service.ensureSeed();

    expect(prisma.screen.createMany).not.toHaveBeenCalled();
    expect(prisma.screen.update).toHaveBeenCalledTimes(1);
    const call = prisma.screen.update.mock.calls[0]?.[0] as {
      where: { id: string };
      data: Record<string, unknown>;
    };
    expect(call.where).toEqual({ id: `id-vanilla-${SEED_SCREENS[2]!.name}` });
    // 只换文档：id 原样保留，revision 不 +1（它仍是「从未保存过」的种子）。
    expect(call.data).toEqual({ document: SEED_SCREENS[2]!.serialize() });
  });

  it('never rewrites seeds a user has saved or screens that are not seeds', async () => {
    const prisma = createPrismaMock();
    prisma.screen.findMany.mockResolvedValue([
      ...SEED_SCREENS.map((screen) => ({
        id: `id-${screen.name}`,
        name: screen.name,
        revision: 2,
        document: '{"edited":true}',
      })),
      { id: 'mine', name: '测试', revision: 1, document: '{"mine":true}' },
    ]);
    const { service } = await createService(prisma);

    await service.ensureSeed();

    expect(prisma.screen.update).not.toHaveBeenCalled();
  });

  it('lists summaries without documents', async () => {
    const prisma = createPrismaMock();
    prisma.screen.findMany.mockResolvedValue([row()]);
    const { service } = await createService(prisma);

    await expect(service.list()).resolves.toEqual([
      {
        id: 'screen-1',
        name: '测试大屏',
        revision: 3,
        updatedAt: '2026-01-02T00:00:00.000Z',
      },
    ]);
  });

  it('rejects a stale revision with a conflict', async () => {
    const prisma = createPrismaMock();
    prisma.screen.findUnique.mockResolvedValue(row({ revision: 4 }));
    const { service } = await createService(prisma);

    await expect(service.update('screen-1', DOCUMENT_INPUT, 3)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('rejects an invalid canonical document', async () => {
    const prisma = createPrismaMock();
    prisma.screen.findUnique.mockResolvedValue(row());
    const { service } = await createService(prisma);

    await expect(service.update('screen-1', { canvas: 'nope' }, 3)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('stores the canonical serialization, increments the revision, and renews temporary assets', async () => {
    const prisma = createPrismaMock();
    prisma.screen.findUnique.mockResolvedValue(row());
    prisma.screen.update.mockImplementation((argument) =>
      Promise.resolve(row({ revision: 4, document: String(argument.data.document) })),
    );
    const { service, assets } = await createService(prisma);

    await service.update('screen-1', DOCUMENT_INPUT, 3);

    const argument = prisma.screen.update.mock.calls[0]?.[0];
    expect(argument?.data.revision).toEqual({ increment: 1 });
    expect(JSON.parse(String(argument?.data.document))).toMatchObject({ canvas: { width: 1920 } });
    expect(assets.renewTemporaryAssets).toHaveBeenCalledWith(DOCUMENT_INPUT);
  });

  it('does not fail a successful save when temporary asset renewal fails', async () => {
    const prisma = createPrismaMock();
    const assets = createAssetsMock();
    assets.renewTemporaryAssets.mockRejectedValue(new Error('db down'));
    prisma.screen.findUnique.mockResolvedValue(row());
    prisma.screen.update.mockResolvedValue(row({ revision: 4 }));
    const { service } = await createService(prisma, assets);

    await expect(service.update('screen-1', DOCUMENT_INPUT, 3)).resolves.toMatchObject({
      revision: 4,
    });
  });

  it('cleans temporary assets after deleting a screen', async () => {
    const prisma = createPrismaMock();
    prisma.screen.delete.mockResolvedValue(row());
    const { service, assets } = await createService(prisma);

    await service.remove('screen-1');

    expect(assets.deleteTemporaryAssetsForScreen).toHaveBeenCalledWith('screen-1');
  });

  it('does not fail a successful delete when temporary asset cleanup fails', async () => {
    const prisma = createPrismaMock();
    const assets = createAssetsMock();
    assets.deleteTemporaryAssetsForScreen.mockRejectedValue(new Error('db down'));
    prisma.screen.delete.mockResolvedValue(row());
    const { service } = await createService(prisma, assets);

    await expect(service.remove('screen-1')).resolves.toBeUndefined();
  });

  it('maps an unknown id to not found on read and delete', async () => {
    const prisma = createPrismaMock();
    prisma.screen.findUnique.mockResolvedValue(null);
    prisma.screen.delete.mockRejectedValue({ code: 'P2025' });
    const { service, assets } = await createService(prisma);

    await expect(service.get('missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove('missing')).rejects.toBeInstanceOf(NotFoundException);
    expect(assets.deleteTemporaryAssetsForScreen).not.toHaveBeenCalled();
  });
});
