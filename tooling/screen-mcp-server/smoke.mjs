import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const index = process.argv.indexOf('--screen');
const screen =
  index === -1 ? resolve(import.meta.dirname, 'fixture-screen.json') : process.argv[index + 1];
if (screen === undefined) throw new Error('--screen requires a file path.');
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [resolve(import.meta.dirname, 'server.mjs'), '--screen', resolve(screen)],
  stderr: 'pipe',
});
const client = new Client({ name: 'base-screen-screen-mcp-smoke', version: '0.0.0' });
try {
  await client.connect(transport);
  const [tools, resources, templates] = await Promise.all([
    client.listTools(),
    client.listResources(),
    client.listResourceTemplates(),
  ]);
  const expectedTools = [
    'get_screen',
    'validate_screen',
    'check_a11y',
    'apply_screen_commands',
    'diff_screens',
    'propose_layout',
    'audit_screen',
    'estimate_perf',
    'fit_resolution',
    'diff_against_baseline',
    'compile_screen_intent',
    'profile_dataset',
    'enumerate_data_candidates',
    'simulate_blueprint',
    'solve_layout',
    'export_screen',
    'import_screen',
    'audit_material_spec',
  ];
  const actualTools = tools.tools.map((tool) => tool.name).sort();
  const actualResources = resources.resources.map((resource) => resource.uri).sort();
  if (
    JSON.stringify(actualTools) !== JSON.stringify([...expectedTools].sort()) ||
    JSON.stringify(actualResources) !==
      JSON.stringify([
        'base-screen://screen/document',
        'base-screen://screen/schema',
        'base-screen://screen/summary',
      ]) ||
    templates.resourceTemplates.length !== 0
  )
    throw new Error('Screen MCP capability surface is incomplete.');

  const [documentResource, summaryResource, schema] = await Promise.all([
    client.readResource({ uri: 'base-screen://screen/document' }),
    client.readResource({ uri: 'base-screen://screen/summary' }),
    client.readResource({ uri: 'base-screen://screen/schema' }),
  ]);
  const resourceDocument = JSON.parse(documentResource.contents[0]?.text ?? 'null');
  const resourceSummary = JSON.parse(summaryResource.contents[0]?.text ?? 'null');
  const resourceSchema = JSON.parse(schema.contents[0]?.text ?? 'null');
  const before = await client.callTool({ name: 'get_screen', arguments: { view: 'summary' } });
  const beforeFull = await client.callTool({ name: 'get_screen', arguments: { view: 'full' } });
  const imported = await client.callTool({
    name: 'import_screen',
    arguments: { document: beforeFull.structuredContent?.data },
  });
  const applied = await client.callTool({
    name: 'apply_screen_commands',
    arguments: {
      commands: [
        { type: 'update-canvas', patch: { width: 1280 } },
        {
          type: 'add-component',
          component: {
            id: 'note',
            type: 'base.text',
            name: 'Note',
            parentId: null,
            position: { x: 64, y: 160 },
            size: { width: 320, height: 48 },
            rotation: 0,
            zIndex: 2,
            status: { locked: false, hidden: false },
            props: { text: 'Note' },
            style: {},
            dataSource: null,
          },
        },
      ],
    },
  });
  const appliedAgain = await client.callTool({
    name: 'apply_screen_commands',
    arguments: {
      document: applied.structuredContent?.document,
      commands: [{ type: 'update-canvas', patch: { height: 900 } }],
    },
  });
  const chainedDocument = appliedAgain.structuredContent?.document;
  const a11y = await client.callTool({
    name: 'check_a11y',
    arguments: {
      samples: [
        { componentId: 'note', textColor: '#5c6675', backgroundColor: '#0d1117', fontSizePx: 14 },
      ],
    },
  });
  if (a11y.structuredContent?.failed !== 1)
    throw new Error('check_a11y did not report the failing sample.');
  const diffed = await client.callTool({
    name: 'diff_screens',
    arguments: { after: chainedDocument },
  });
  const proposed = await client.callTool({
    name: 'propose_layout',
    arguments: {
      document: chainedDocument,
      componentIds: ['title', 'note'],
      operation: 'align-right',
    },
  });
  const audited = await client.callTool({
    name: 'audit_screen',
    arguments: { target: { width: 1280, height: 720 }, minComponentPx: 100 },
  });
  const estimated = await client.callTool({ name: 'estimate_perf', arguments: {} });
  const fitted = await client.callTool({
    name: 'fit_resolution',
    arguments: { target: { width: 1280, height: 720 }, minComponentPx: 50 },
  });
  const baselineDiff = await client.callTool({
    name: 'diff_against_baseline',
    arguments: {
      baseline: beforeFull.structuredContent?.data,
      document: chainedDocument,
    },
  });
  const exported = await client.callTool({
    name: 'export_screen',
    arguments: { document: chainedDocument },
  });
  const after = await client.callTool({ name: 'get_screen', arguments: { view: 'summary' } });
  const validated = await client.callTool({ name: 'validate_screen', arguments: {} });
  const materialAudit = await client.callTool({
    name: 'audit_material_spec',
    arguments: {
      tagName: 'base-screen-audit-box',
      spec: {
        type: 'host.online.audit-box',
        name: '装饰底板',
        category: '装饰',
        keywords: ['底板'],
        defaultSize: { width: 160, height: 80 },
        fields: [],
        data: { kind: 'none' },
        template: {
          viewBox: [0, 0, 160, 80],
          nodes: [
            {
              kind: 'rect',
              id: 'background',
              x: 0,
              y: 0,
              width: 160,
              height: 80,
              fill: '#102030',
            },
          ],
        },
      },
    },
  });
  const invalidMaterialAudit = await client.callTool({
    name: 'audit_material_spec',
    arguments: { spec: { type: '', name: '坏规格' } },
  });
  const isolatedMaterialAudit = await client.callTool({
    name: 'audit_material_spec',
    arguments: {
      tagName: 'base-screen-audit-canvas',
      spec: {
        type: 'host.online.audit-canvas-a1b2',
        name: '画布读数',
        category: '指标',
        keywords: ['读数'],
        defaultSize: { width: 160, height: 80 },
        fields: [],
        data: { kind: 'none' },
        isolated: { libraries: [] },
      },
    },
  });
  const blockedMaterialAudit = await client.callTool({
    name: 'audit_material_spec',
    arguments: {
      tagName: 'base-screen-audit-blocked',
      spec: {
        type: 'host.online.audit-blocked',
        name: '阻断体检示例',
        category: '装饰',
        keywords: ['装饰'],
        defaultSize: { width: 160, height: 80 },
        fields: [
          {
            key: 'title',
            label: '标题',
            section: 'structure',
            kind: 'text',
            default: '装饰底板',
          },
        ],
        data: { kind: 'none' },
      },
    },
  });
  const warningMaterialAudit = await client.callTool({
    name: 'audit_material_spec',
    arguments: {
      spec: {
        type: 'host.online.audit-warning',
        name: '警告体检示例',
        category: '装饰',
        keywords: ['装饰'],
        defaultSize: { width: 160, height: 80 },
        fields: [
          {
            key: 'accentShade',
            label: '强调色',
            section: 'semantic',
            kind: 'color',
            default: '#39a8ff',
          },
        ],
        data: { kind: 'none' },
      },
    },
  });
  if (
    schema.contents.length !== 1 ||
    resourceDocument?.data?.canvas?.width !== 1920 ||
    resourceSummary?.data?.counts?.components !== 1 ||
    typeof resourceSchema?.$schema !== 'string' ||
    before.isError === true ||
    beforeFull.isError === true ||
    beforeFull.structuredContent?.data?.components?.length !== 1 ||
    imported.isError === true ||
    imported.structuredContent?.document?.canvas?.width !== 1920 ||
    applied.structuredContent?.applied !== true ||
    appliedAgain.structuredContent?.applied !== true ||
    chainedDocument?.canvas?.width !== 1280 ||
    chainedDocument?.canvas?.height !== 900 ||
    chainedDocument?.components?.some((item) => item.id === 'note') !== true ||
    diffed.structuredContent?.changes?.canvas?.changedFields?.includes('width') !== true ||
    proposed.structuredContent?.proposed !== true ||
    proposed.structuredContent?.document?.components?.find((item) => item.id === 'note')?.position
      ?.x !== 384 ||
    audited.structuredContent?.fit?.fitScale !== 0.67 ||
    audited.structuredContent?.fit?.belowMinComponentPx?.count !== 1 ||
    audited.structuredContent?.geometry?.outsideCanvas?.length !== 0 ||
    estimated.isError === true ||
    estimated.structuredContent?.metrics?.components !== 1 ||
    fitted.isError === true ||
    fitted.structuredContent?.commands?.[0]?.patch?.width !== 1280 ||
    fitted.structuredContent?.fit?.below?.length !== 1 ||
    baselineDiff.isError === true ||
    baselineDiff.structuredContent?.equal !== false ||
    baselineDiff.structuredContent?.rows?.length < 1 ||
    exported.isError === true ||
    JSON.parse(exported.structuredContent?.text ?? 'null')?.components?.length !== 2 ||
    JSON.parse(exported.structuredContent?.text ?? 'null')?.canvas?.height !== 900 ||
    after.structuredContent?.data?.canvas?.width !== 1920 ||
    after.structuredContent?.data?.counts?.components !== 1 ||
    validated.structuredContent?.valid !== true ||
    materialAudit.isError === true ||
    materialAudit.structuredContent?.kind !== 'L2' ||
    materialAudit.structuredContent?.blockingFindings?.length !== 0 ||
    materialAudit.structuredContent?.compiledManifest?.type !== 'host.online.audit-box' ||
    materialAudit.structuredContent?.compiledManifest?.tagName !== 'base-screen-audit-box' ||
    materialAudit.structuredContent?.tagNameIsPlaceholder !== false ||
    materialAudit.structuredContent?.hostValidationRequired !== true ||
    invalidMaterialAudit.isError === true ||
    invalidMaterialAudit.structuredContent?.specParsed !== false ||
    invalidMaterialAudit.structuredContent?.blockingFindings?.length === 0 ||
    isolatedMaterialAudit.isError === true ||
    isolatedMaterialAudit.structuredContent?.kind !== 'L3' ||
    isolatedMaterialAudit.structuredContent?.blockingFindings?.length !== 0 ||
    isolatedMaterialAudit.structuredContent?.runtimeSandboxRequired !== true ||
    blockedMaterialAudit.isError === true ||
    blockedMaterialAudit.structuredContent?.blockingFindings?.length === 0 ||
    blockedMaterialAudit.structuredContent?.compiledManifest?.type !==
      'host.online.audit-blocked' ||
    warningMaterialAudit.isError === true ||
    warningMaterialAudit.structuredContent?.blockingFindings?.length !== 0 ||
    warningMaterialAudit.structuredContent?.warnings?.some((finding) => finding.rule === 'R4') !==
      true ||
    warningMaterialAudit.structuredContent?.tagNameIsPlaceholder !== true ||
    warningMaterialAudit.structuredContent?.compiledManifest?.tagName !== 'base-screen-mcp-audit'
  )
    throw new Error(
      'Screen MCP document, resource, material audit, and export smoke check failed.',
    );
  // 意图层：无状态的编译与布局求解，不依赖已加载的快照。
  const material = (type, name, extra) => ({
    type,
    name,
    category: '基础',
    data: 'none',
    asset: false,
    size: { width: 240, height: 120 },
    props: {},
    roles: [],
    defaults: { props: {}, style: {} },
    ...extra,
  });
  const catalog = {
    materials: [
      material('base.text', '文本', {
        data: 'scalar',
        defaults: { props: {}, style: { color: '#e9eef5', fontSize: 20, fontWeight: '400' } },
      }),
      material('base.rectangle', '矩形', {
        defaults: { props: {}, style: { fill: '#141b24', borderRadius: 12 } },
      }),
      material('base.container', '容器', {
        children: true,
        defaults: { props: {}, style: { fill: 'transparent', borderColor: 'transparent' } },
      }),
    ],
  };
  const compiled = await client.callTool({
    name: 'compile_screen_intent',
    arguments: {
      catalog,
      intent: {
        title: '作战室',
        subtitle: '按日汇总的口径',
        regions: [
          { kind: 'band', items: [{ label: '总量', value: 286000, unit: '件' }] },
          {
            kind: 'split',
            main: [{ type: 'base.text', title: '要点', text: '甲\n乙' }],
            rail: [{ type: 'base.text', title: '提醒', text: '丙' }],
          },
        ],
      },
    },
  });
  const broken = await client.callTool({
    name: 'compile_screen_intent',
    arguments: { catalog, intent: '这不是 JSON' },
  });
  const solved = await client.callTool({
    name: 'solve_layout',
    arguments: {
      regions: [
        { kind: 'band', count: 3 },
        { kind: 'grid', slots: [{ span: 4, data: true }] },
      ],
    },
  });
  const overflow = await client.callTool({
    name: 'solve_layout',
    arguments: {
      regions: [
        { kind: 'band', count: 3 },
        ...Array.from({ length: 5 }, () => ({
          kind: 'grid',
          slots: [{ span: 4, data: false }],
        })),
      ],
    },
  });
  const profiled = await client.callTool({
    name: 'profile_dataset',
    arguments: {
      definition: {
        datasetId: 'crew',
        name: '班组绩效',
        fields: [
          { id: 'crew', label: '班组', valueType: 'string' },
          { id: 'oee', label: 'OEE', valueType: 'number', unit: '%' },
        ],
      },
      sample: {
        rows: [
          { crew: '甲班', oee: 86.5 },
          { crew: '乙班', oee: 82.1 },
        ],
      },
    },
  });
  const enumerated = await client.callTool({
    name: 'enumerate_data_candidates',
    arguments: {
      profiles: [profiled.structuredContent?.profile],
      materials: [
        {
          type: 'base.chart',
          name: '图表',
          roles: [
            {
              id: 'dimension',
              minFields: 1,
              maxFields: 1,
              valueTypes: ['string', 'number', 'boolean', 'date'],
            },
            { id: 'measures', minFields: 1, maxFields: 8, valueTypes: ['number'] },
          ],
        },
      ],
    },
  });
  // 行为：点表格一行 → 变量 → 告警实例的 line 参数变了。
  const simulated = await client.callTool({
    name: 'simulate_blueprint',
    arguments: {
      document: {
        canvas: { width: 1920, height: 1080, backgroundColor: '#000000' },
        components: [
          {
            id: 'lines',
            type: 'base.table',
            name: '产线',
            parentId: null,
            position: { x: 0, y: 0 },
            size: { width: 320, height: 160 },
            rotation: 0,
            zIndex: 0,
            status: { locked: false, hidden: false },
            props: {},
            style: {},
            dataSource: null,
          },
        ],
        variables: [{ id: 'line', name: 'line', type: 'static', initialValue: 'LINE-A' }],
        dataSources: [
          {
            id: 'alarms',
            name: 'alarms',
            source: { kind: 'dataset', datasetId: 'monitor.alarms' },
            params: { line: { kind: 'variable', variableId: 'line' } },
          },
        ],
        blueprint: {
          nodes: [
            { kind: 'component', id: 'n-lines', componentId: 'lines' },
            { kind: 'variable', id: 'n-line', variableId: 'line' },
          ],
          edges: [
            {
              kind: 'flow',
              id: 'e-1',
              from: { node: 'n-lines', port: 'event:rowClick' },
              to: { node: 'n-line', port: 'set' },
              value: { kind: 'event-payload', path: ['row', 'line'] },
            },
          ],
        },
      },
      event: { componentId: 'lines', name: 'rowClick', payload: { row: { line: 'LINE-B' } } },
    },
  });
  if (
    simulated.isError === true ||
    simulated.structuredContent?.dataSourceChanges?.alarms?.line?.after !== 'LINE-B'
  )
    throw new Error('Screen MCP blueprint simulation smoke check failed.');
  if (
    profiled.isError === true ||
    profiled.structuredContent?.profile?.grain?.unique !== true ||
    enumerated.structuredContent?.candidates?.[0]?.fact !== 'categorization'
  )
    throw new Error('Screen MCP data profile / candidates smoke check failed.');
  if (
    compiled.isError === true ||
    compiled.structuredContent?.compiled !== true ||
    compiled.structuredContent?.issues?.length !== 0 ||
    !compiled.structuredContent?.document?.components?.some(
      (component) => component.type === 'base.container' && component.parentId === null,
    ) ||
    broken.isError !== true ||
    broken.structuredContent?.issues?.[0]?.code !== 'AGENT_SPEC_INVALID' ||
    solved.structuredContent?.solved !== true ||
    solved.structuredContent?.regions?.[1]?.boxes?.[0]?.height !== 666 ||
    overflow.isError !== true ||
    overflow.structuredContent?.issues?.[0]?.reason !== 'height'
  )
    throw new Error('Screen MCP intent compile / layout smoke check failed.');
  console.log('Screen MCP smoke check passed: 3 resources, 18 tools.');
} finally {
  await client.close();
}
