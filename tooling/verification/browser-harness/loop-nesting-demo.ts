import type {
  ScreenBlueprint,
  ScreenComponentNode,
  ScreenDataBinding,
  ScreenDataSource,
  ScreenJsonObject,
  ScreenJsonValue,
  ScreenSubCanvas,
  ScreenValueRef,
  ScreenVariableEntry,
} from '../../../packages/contracts/src/index.ts';

export type LoopNestingSlot = readonly [
  id: string,
  type: string,
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
];

export interface LoopNestingComponentOptions {
  readonly value?: ScreenJsonValue;
  readonly style?: ScreenJsonObject;
  /** 新形态取值引用；设置后由文档级数据源给组件供数。 */
  readonly dataValue?: ScreenValueRef | null;
  readonly dataBinding?: ScreenDataBinding | null;
  readonly staticBinding?: ScreenDataBinding;
  readonly canvasId?: string;
  readonly belowSubCanvas?: true;
}

export type LoopNestingComponentFactory = (
  slot: LoopNestingSlot,
  zIndex: number,
  options?: LoopNestingComponentOptions,
) => ScreenComponentNode;

interface CanvasAction {
  readonly componentId: string;
  readonly canvasId: string;
  readonly operation: 'open' | 'close';
}

function createCanvasBlueprint(actions: readonly CanvasAction[]): ScreenBlueprint {
  const nodes: ScreenBlueprint['nodes'][number][] = [];
  const edges: ScreenBlueprint['edges'][number][] = [];

  actions.forEach((action, index) => {
    const componentNodeId = `loop-trigger-${index + 1}`;
    const canvasNodeId = `loop-target-${index + 1}`;
    nodes.push(
      { kind: 'component', id: componentNodeId, componentId: action.componentId },
      { kind: 'sub-canvas', id: canvasNodeId, canvasId: action.canvasId },
    );
    edges.push({
      kind: 'flow',
      id: `loop-flow-${index + 1}`,
      from: { node: componentNodeId, port: 'event:valueClick' },
      to: { node: canvasNodeId, port: action.operation },
    });
  });

  return { nodes, edges };
}

/**
 * 主画布两侧是常驻内容；透明页面只绘制中间模块，因此切页不会替换左右区域。
 * 设备页与告警页各有自己的蓝图和弹窗入口，两种弹窗还能交替打开形成循环嵌套。
 */
export function createLoopNestingDemo(createComponent: LoopNestingComponentFactory): {
  readonly components: readonly ScreenComponentNode[];
  readonly subCanvases: readonly ScreenSubCanvas[];
  readonly dataSources: readonly ScreenDataSource[];
  readonly variables: readonly ScreenVariableEntry[];
  readonly blueprint: ScreenBlueprint;
} {
  let zIndex = 200;
  const components: ScreenComponentNode[] = [];
  const devicePage = 'loop-center-device';
  const alertPage = 'loop-center-alerts';
  const devicePopup = 'loop-popup-device';
  const alertPopup = 'loop-popup-alerts';
  const alertDetailVariableId = 'loop-alert-detail-result';
  const alertErrorVariableId = 'loop-alert-error-message';
  const alertDetailDataSourceId = 'loop-alert-detail-api';
  const emptyAlertDetail: ScreenJsonValue = {
    fields: [
      { id: 'title', label: '标题', valueType: 'string' },
      { id: 'summary', label: '摘要', valueType: 'string' },
      { id: 'meta', label: '状态', valueType: 'string' },
      { id: 'updatedAt', label: '更新时间', valueType: 'string' },
    ],
    rows: [],
  };

  type Placement = Pick<LoopNestingComponentOptions, 'canvasId' | 'belowSubCanvas'>;
  const root: Placement = { belowSubCanvas: true };
  const onCanvas = (canvasId: string): Placement => ({ canvasId });
  const nextOptions = (
    placement: Placement,
    options: Omit<LoopNestingComponentOptions, 'canvasId' | 'belowSubCanvas'> = {},
  ): LoopNestingComponentOptions => ({ ...placement, ...options });

  const text = (
    id: string,
    name: string,
    value: string,
    x: number,
    y: number,
    width: number,
    height: number,
    fontSize: number,
    color: string,
    placement: Placement = root,
    options: { readonly weight?: '400' | '700'; readonly align?: 'left' | 'center' } = {},
  ): string => {
    components.push(
      createComponent(
        [id, 'base.text', name, x, y, width, height],
        zIndex++,
        nextOptions(placement, {
          value,
          style: {
            color,
            fontSize,
            fontWeight: options.weight ?? '400',
            textAlign: options.align ?? 'left',
            verticalAlign: 'middle',
          },
        }),
      ),
    );
    return id;
  };

  const detailText = (
    id: string,
    name: string,
    field: string,
    x: number,
    y: number,
    width: number,
    height: number,
    fontSize: number,
    color: string,
    options: { readonly weight?: '400' | '700'; readonly align?: 'left' | 'center' } = {},
  ): string => {
    components.push(
      createComponent(
        [id, 'base.text', name, x, y, width, height],
        zIndex++,
        nextOptions(onCanvas(alertPopup), {
          dataValue: { kind: 'variable', variableId: alertDetailVariableId },
          dataBinding: { fields: { value: [field] } },
          style: {
            color,
            fontSize,
            fontWeight: options.weight ?? '400',
            textAlign: options.align ?? 'left',
            verticalAlign: 'middle',
          },
        }),
      ),
    );
    return id;
  };

  components.push(
    createComponent(
      ['loop-popup-alert-error', 'base.text', '告警请求状态', 32, 216, 456, 22],
      zIndex++,
      nextOptions(onCanvas(alertPopup), {
        value: '',
        dataValue: { kind: 'variable', variableId: alertErrorVariableId },
        style: { color: '#ff9a9a', fontSize: 12, verticalAlign: 'middle' },
      }),
    ),
  );

  const rectangle = (
    id: string,
    name: string,
    x: number,
    y: number,
    width: number,
    height: number,
    fill: string,
    placement: Placement = root,
    options: {
      readonly borderColor?: string;
      readonly borderWidth?: number;
      readonly borderRadius?: number;
    } = {},
  ): void => {
    components.push(
      createComponent(
        [id, 'base.rectangle', name, x, y, width, height],
        zIndex++,
        nextOptions(placement, {
          style: {
            fill,
            borderColor: options.borderColor ?? fill,
            borderWidth: options.borderWidth ?? 0,
            borderRadius: options.borderRadius ?? 18,
          },
        }),
      ),
    );
  };

  const button = (
    id: string,
    label: string,
    canvasId: string,
    x: number,
    y: number,
    width: number,
    fill: string,
    textColor = '#f5f8ff',
    height = 64,
  ): string => {
    const placement = onCanvas(canvasId);
    rectangle(`${id}-surface`, `${label} 按钮底色`, x, y, width, height, fill, placement, {
      borderColor: fill,
      borderRadius: 14,
    });
    return text(
      id,
      `${label} 按钮`,
      label,
      x + 14,
      y + 4,
      width - 28,
      height - 8,
      19,
      textColor,
      placement,
      { weight: '700', align: 'center' },
    );
  };

  const material = (slot: LoopNestingSlot, options: LoopNestingComponentOptions = {}): void => {
    components.push(createComponent(slot, zIndex++, options));
  };

  // 主画布常驻层：左右信息与页眉标记为 belowSubCanvas，页面切换时保持原位显示。
  text(
    'loop-main-eyebrow',
    '主画布英文眉题',
    'CITY OPERATIONS  /  LIVE MONITORING',
    68,
    28,
    960,
    28,
    16,
    '#58d6bd',
    root,
    {
      weight: '700',
    },
  );
  text('loop-main-title', '主画布标题', '城市运行监控中心', 68, 58, 900, 62, 42, '#f3f7ff', root, {
    weight: '700',
  });
  text(
    'loop-main-description',
    '主画布说明',
    '两侧信息保持常驻；中间模块通过蓝图切换，不替换主画布。',
    70,
    116,
    1040,
    30,
    17,
    '#8ea4bd',
    root,
  );
  rectangle('loop-main-live-pill', '实时状态底板', 1624, 48, 226, 54, '#102b32', root, {
    borderColor: '#1e675d',
    borderWidth: 1,
    borderRadius: 27,
  });
  text(
    'loop-main-live',
    '实时状态',
    '●  实时更新 · 09:42',
    1644,
    57,
    188,
    36,
    17,
    '#72e0c2',
    root,
    {
      weight: '700',
      align: 'center',
    },
  );

  rectangle('loop-main-left-panel', '左侧主画布面板', 64, 154, 424, 856, '#0d1b2a', root, {
    borderColor: '#1c3046',
    borderWidth: 2,
    borderRadius: 22,
  });
  rectangle('loop-main-right-panel', '右侧主画布面板', 1432, 154, 424, 856, '#0d1b2a', root, {
    borderColor: '#1c3046',
    borderWidth: 2,
    borderRadius: 22,
  });
  text(
    'loop-left-overline',
    '左侧面板眉题',
    'ASSET HEALTH',
    92,
    180,
    340,
    28,
    14,
    '#58d6bd',
    root,
    {
      weight: '700',
    },
  );
  text('loop-left-heading', '左侧面板标题', '设备运行', 92, 212, 340, 42, 28, '#ecf3ff', root, {
    weight: '700',
  });
  text('loop-left-copy', '左侧面板说明', '覆盖率与在线状态', 92, 256, 340, 28, 16, '#8ea4bd', root);
  material(
    ['loop-main-device-kpi', 'board.digital-flop', '在线设备', 92, 302, 368, 112],
    nextOptions(root),
  );
  material(
    ['loop-main-status-grid', 'board.status-grid', '设备状态分布', 92, 438, 368, 104],
    nextOptions(root),
  );
  material(
    ['loop-main-status-legend', 'board.status-legend', '设备状态图例', 92, 550, 368, 54],
    nextOptions(root),
  );
  material(
    ['loop-main-water-level', 'board.water-level', '能源储备', 92, 626, 368, 252],
    nextOptions(root),
  );
  text(
    'loop-left-footnote',
    '左侧面板脚注',
    '稳定在线  98.6%     需关注  04 台',
    92,
    916,
    368,
    42,
    15,
    '#a8bbd0',
    root,
  );

  text(
    'loop-right-overline',
    '右侧面板眉题',
    'LIVE ALERTS',
    1460,
    180,
    340,
    28,
    14,
    '#f1b76a',
    root,
    {
      weight: '700',
    },
  );
  text('loop-right-heading', '右侧面板标题', '实时告警', 1460, 212, 340, 42, 28, '#ecf3ff', root, {
    weight: '700',
  });
  text(
    'loop-right-copy',
    '右侧面板说明',
    '异常事件持续汇总 · 点击中间模块查看详情',
    1460,
    256,
    368,
    28,
    15,
    '#8ea4bd',
    root,
  );
  rectangle('loop-alert-critical-card', '高优告警卡片', 1460, 302, 174, 88, '#30202a', root, {
    borderColor: '#74414b',
    borderWidth: 1,
    borderRadius: 16,
  });
  rectangle('loop-alert-normal-card', '一般告警卡片', 1648, 302, 180, 88, '#1b2938', root, {
    borderColor: '#34495f',
    borderWidth: 1,
    borderRadius: 16,
  });
  text('loop-alert-critical', '高优告警数', '02  高优', 1480, 320, 134, 48, 21, '#ff9b9b', root, {
    weight: '700',
    align: 'center',
  });
  text('loop-alert-normal', '一般告警数', '10  一般', 1665, 320, 146, 48, 21, '#a9c6e6', root, {
    weight: '700',
    align: 'center',
  });
  material(
    ['loop-main-alert-table', 'base.table', '告警事件列表', 1460, 416, 368, 238],
    nextOptions(root, {
      value: {
        fields: [
          { id: 'alertId', label: '编号', valueType: 'string', nullable: false },
          { id: 'severity', label: '级别', valueType: 'string', nullable: false },
          { id: 'status', label: '状态', valueType: 'string', nullable: false },
          { id: 'area', label: '区域', valueType: 'string', nullable: false },
        ],
        rows: [
          { alertId: 'ALT-001', severity: '高', status: '处理中', area: '东区' },
          { alertId: 'ALT-002', severity: '中', status: '已确认', area: '北区' },
          { alertId: 'ALT-003', severity: '高', status: '待派单', area: '西区' },
          { alertId: 'ALT-004', severity: '低', status: '观察中', area: '南区' },
        ],
      },
      style: { fontSize: 12, rowHeight: 42 },
      staticBinding: { fields: { columns: ['alertId', 'severity', 'status', 'area'] } },
    }),
  );
  text(
    'loop-right-trend-title',
    '右侧趋势标题',
    '告警趋势',
    1460,
    676,
    368,
    34,
    19,
    '#dce8f8',
    root,
    {
      weight: '700',
    },
  );
  material(
    ['loop-main-alert-trend', 'plugin.chart.area', '告警趋势', 1460, 716, 368, 230],
    nextOptions(root),
  );
  text(
    'loop-right-footnote',
    '右侧面板脚注',
    '事件响应中  ·  近 24 小时趋势',
    1460,
    960,
    368,
    30,
    15,
    '#8ea4bd',
    root,
  );

  const addCenterHeader = (canvasId: string, selected: 'device' | 'alerts'): void => {
    const placement = onCanvas(canvasId);
    rectangle(
      `loop-center-panel-${canvasId}`,
      '中间切换容器',
      520,
      154,
      880,
      856,
      '#0c1828',
      placement,
      { borderColor: '#233a55', borderWidth: 2, borderRadius: 22 },
    );
    text(
      `loop-center-overline-${canvasId}`,
      '中间区域眉题',
      'LOCAL MODULE  /  BLUEPRINT SWITCH',
      560,
      184,
      420,
      24,
      14,
      '#58d6bd',
      placement,
      {
        weight: '700',
      },
    );
    text(
      `loop-center-heading-${canvasId}`,
      '中间区域标题',
      '运行详情',
      560,
      216,
      370,
      54,
      34,
      '#f1f6ff',
      placement,
      {
        weight: '700',
      },
    );
    text(
      `loop-center-hint-${canvasId}`,
      '中间区域提示',
      '左右主画布常驻 · 中间视图独立切换',
      560,
      270,
      440,
      24,
      15,
      '#8299b3',
      placement,
    );
    const deviceFill = selected === 'device' ? '#1b4d71' : '#13263a';
    const alertsFill = selected === 'alerts' ? '#714236' : '#13263a';
    button(
      `loop-tab-device-${canvasId}`,
      '设备视图',
      canvasId,
      1030,
      200,
      150,
      deviceFill,
      selected === 'device' ? '#e5f8ff' : '#a9bbd0',
      56,
    );
    button(
      `loop-tab-alerts-${canvasId}`,
      '告警视图',
      canvasId,
      1192,
      200,
      172,
      alertsFill,
      selected === 'alerts' ? '#fff0e9' : '#a9bbd0',
      56,
    );
    rectangle(
      `loop-center-content-${canvasId}`,
      '中间内容底板',
      552,
      320,
      816,
      654,
      '#0e1c2d',
      placement,
      {
        borderColor: '#1e344d',
        borderWidth: 1,
        borderRadius: 20,
      },
    );
  };

  addCenterHeader(devicePage, 'device');
  text(
    'loop-device-overline',
    '设备视图眉题',
    'DEVICE STATUS',
    580,
    350,
    420,
    26,
    14,
    '#65d9c2',
    onCanvas(devicePage),
    {
      weight: '700',
    },
  );
  text(
    'loop-device-title',
    '设备视图标题',
    '设备健康趋势',
    580,
    384,
    440,
    46,
    28,
    '#eaf2ff',
    onCanvas(devicePage),
    {
      weight: '700',
    },
  );
  text(
    'loop-device-copy',
    '设备视图说明',
    '中间区域展示当前选择的内容；两侧主画布不随切换重载。',
    580,
    433,
    720,
    36,
    16,
    '#91a7c0',
    onCanvas(devicePage),
  );
  material(
    ['loop-device-chart', 'plugin.chart.line', '设备健康趋势图', 580, 486, 450, 322],
    nextOptions(onCanvas(devicePage)),
  );
  rectangle(
    'loop-device-kpi-card',
    '设备状态信息卡',
    1060,
    486,
    278,
    150,
    '#14283a',
    onCanvas(devicePage),
    {
      borderColor: '#29435c',
      borderWidth: 1,
      borderRadius: 18,
    },
  );
  text(
    'loop-device-kpi-label',
    '设备在线率标签',
    '在线率',
    1086,
    506,
    226,
    30,
    16,
    '#91a7c0',
    onCanvas(devicePage),
  );
  text(
    'loop-device-kpi-value',
    '设备在线率数值',
    '98.6%',
    1086,
    540,
    226,
    58,
    40,
    '#6fe0c7',
    onCanvas(devicePage),
    {
      weight: '700',
    },
  );
  text(
    'loop-device-alert-label',
    '待处理设备异常标签',
    '需关注设备',
    1072,
    668,
    240,
    28,
    16,
    '#91a7c0',
    onCanvas(devicePage),
  );
  text(
    'loop-device-alert-value',
    '待处理设备异常数值',
    '04 台',
    1072,
    704,
    240,
    44,
    28,
    '#ffd18a',
    onCanvas(devicePage),
    {
      weight: '700',
    },
  );
  text(
    'loop-device-location',
    '设备视图地点',
    '覆盖 7 个监控区域 · 更新于 09:42',
    1072,
    752,
    266,
    48,
    14,
    '#8095ac',
    onCanvas(devicePage),
  );
  const deviceOpenPopup = button(
    'loop-device-open-popup',
    '查看设备详情  →',
    devicePage,
    1060,
    850,
    278,
    '#2363d1',
    '#f5f8ff',
    68,
  );
  text(
    'loop-device-footer',
    '设备视图页脚',
    '设备按钮打开独立弹窗，弹窗可以继续嵌套告警详情。',
    580,
    914,
    740,
    30,
    14,
    '#8299b3',
    onCanvas(devicePage),
  );

  addCenterHeader(alertPage, 'alerts');
  text(
    'loop-alert-page-overline',
    '告警视图眉题',
    'ALERT ANALYSIS',
    580,
    350,
    420,
    26,
    14,
    '#f2ad7c',
    onCanvas(alertPage),
    {
      weight: '700',
    },
  );
  text(
    'loop-alert-page-title',
    '告警视图标题',
    '告警处置概览',
    580,
    384,
    440,
    46,
    28,
    '#eaf2ff',
    onCanvas(alertPage),
    {
      weight: '700',
    },
  );
  text(
    'loop-alert-page-copy',
    '告警视图说明',
    '另一份中间视图，由告警页自己的蓝图管理。',
    580,
    433,
    720,
    36,
    16,
    '#91a7c0',
    onCanvas(alertPage),
  );
  material(
    ['loop-alert-chart', 'plugin.chart.bar', '告警分布图', 580, 486, 450, 322],
    nextOptions(onCanvas(alertPage)),
  );
  rectangle(
    'loop-alert-kpi-card',
    '告警统计信息卡',
    1060,
    486,
    278,
    150,
    '#2b2024',
    onCanvas(alertPage),
    {
      borderColor: '#5c3839',
      borderWidth: 1,
      borderRadius: 18,
    },
  );
  text(
    'loop-alert-kpi-label',
    '未处理告警标签',
    '未处理告警',
    1086,
    506,
    226,
    30,
    16,
    '#b9a5a8',
    onCanvas(alertPage),
  );
  text(
    'loop-alert-kpi-value',
    '未处理告警数值',
    '12 条',
    1086,
    540,
    226,
    58,
    40,
    '#ffb39a',
    onCanvas(alertPage),
    {
      weight: '700',
    },
  );
  text(
    'loop-alert-priority-label',
    '高优告警标签',
    '高优先级',
    1072,
    668,
    240,
    28,
    16,
    '#b9a5a8',
    onCanvas(alertPage),
  );
  text(
    'loop-alert-priority-value',
    '高优告警数值',
    '02 条',
    1072,
    704,
    240,
    44,
    28,
    '#ffcf87',
    onCanvas(alertPage),
    {
      weight: '700',
    },
  );
  text(
    'loop-alert-response',
    '告警响应说明',
    '响应中 08 条 · 已恢复 14 条',
    1072,
    752,
    266,
    48,
    14,
    '#9e8b90',
    onCanvas(alertPage),
  );
  const alertOpenPopup = button(
    'loop-alert-open-popup',
    '查看告警详情  →',
    alertPage,
    1060,
    850,
    278,
    '#a54c3b',
    '#fff8f3',
    68,
  );
  text(
    'loop-alert-footer',
    '告警视图页脚',
    '告警按钮打开独立弹窗，并可从弹窗继续查看设备。',
    580,
    914,
    740,
    30,
    14,
    '#9f8b8d',
    onCanvas(alertPage),
  );

  text(
    'loop-popup-device-overline',
    '设备弹窗眉题',
    'DEVICE  /  DETAIL 01',
    40,
    34,
    560,
    28,
    15,
    '#83b4ff',
    onCanvas(devicePopup),
    {
      weight: '700',
    },
  );
  text(
    'loop-popup-device-title',
    '设备弹窗标题',
    '设备详情',
    40,
    72,
    560,
    58,
    34,
    '#f1f6ff',
    onCanvas(devicePopup),
    {
      weight: '700',
    },
  );
  text(
    'loop-popup-device-copy',
    '设备弹窗说明',
    '设备组 A-07 · 在线运行 · 最近巡检 09:38',
    40,
    142,
    560,
    42,
    18,
    '#9eb1c8',
    onCanvas(devicePopup),
  );
  rectangle(
    'loop-popup-device-detail-card',
    '设备弹窗详情卡片',
    40,
    196,
    560,
    56,
    '#152a40',
    onCanvas(devicePopup),
    {
      borderColor: '#274460',
      borderWidth: 1,
      borderRadius: 14,
    },
  );
  text(
    'loop-popup-device-detail',
    '设备弹窗详细状态',
    '温度  38.2°C       负载  72%       状态  稳定',
    58,
    207,
    524,
    34,
    17,
    '#c8d6e8',
    onCanvas(devicePopup),
  );
  const deviceOpenNestedAlert = button(
    'loop-popup-device-open-alert',
    '继续打开告警详情  →',
    devicePopup,
    40,
    274,
    560,
    '#4b65b5',
    '#f5f8ff',
    62,
  );
  const devicePopupClose = button(
    'loop-popup-device-close',
    '关闭当前弹窗',
    devicePopup,
    40,
    352,
    560,
    '#24374c',
    '#d6e2f0',
    54,
  );

  text(
    'loop-popup-alert-overline',
    '告警弹窗眉题',
    'ALERT  /  DETAIL 02',
    32,
    24,
    456,
    24,
    14,
    '#f3ad89',
    onCanvas(alertPopup),
    {
      weight: '700',
    },
  );
  detailText(
    'loop-popup-alert-title',
    '告警弹窗标题（接口返回）',
    'title',
    32,
    54,
    456,
    50,
    30,
    '#fff4ee',
    { weight: '700' },
  );
  detailText(
    'loop-popup-alert-copy',
    '告警弹窗说明（接口返回）',
    'summary',
    32,
    112,
    456,
    52,
    16,
    '#c2adaf',
  );
  detailText('loop-popup-alert-meta', '告警弹窗接口状态', 'meta', 32, 166, 456, 24, 14, '#f0b08f', {
    weight: '700',
  });
  detailText(
    'loop-popup-alert-updated',
    '告警弹窗更新时间',
    'updatedAt',
    32,
    190,
    456,
    22,
    13,
    '#a99094',
  );
  const alertOpenNestedDevice = button(
    'loop-popup-alert-open-device',
    '从告警查看设备  →',
    alertPopup,
    32,
    250,
    456,
    '#9a4d3f',
    '#fff7f2',
    52,
  );
  const alertPopupClose = button(
    'loop-popup-alert-close',
    '关闭当前弹窗',
    alertPopup,
    32,
    314,
    456,
    '#352b32',
    '#e4d6d8',
    50,
  );

  const subCanvases: ScreenSubCanvas[] = [
    {
      id: devicePage,
      name: '中间区域 · 设备视图',
      display: 'page',
      blueprint: createCanvasBlueprint([
        { componentId: `loop-tab-device-${devicePage}`, canvasId: devicePage, operation: 'open' },
        { componentId: `loop-tab-alerts-${devicePage}`, canvasId: alertPage, operation: 'open' },
        { componentId: deviceOpenPopup, canvasId: devicePopup, operation: 'open' },
      ]),
    },
    {
      id: alertPage,
      name: '中间区域 · 告警视图',
      display: 'page',
      blueprint: createCanvasBlueprint([
        { componentId: `loop-tab-device-${alertPage}`, canvasId: devicePage, operation: 'open' },
        { componentId: `loop-tab-alerts-${alertPage}`, canvasId: alertPage, operation: 'open' },
        { componentId: alertOpenPopup, canvasId: alertPopup, operation: 'open' },
      ]),
    },
    {
      id: devicePopup,
      name: '设备详情弹窗',
      display: 'popup',
      width: 640,
      height: 440,
      backgroundColor: '#101d2e',
      borderRadius: 22,
      maskColor: 'rgba(3, 8, 18, 0.68)',
      closeOnMaskClick: true,
      closeOnEscape: true,
      placement: { anchor: 'center', offsetX: 0, offsetY: 0 },
      blueprint: createCanvasBlueprint([
        { componentId: deviceOpenNestedAlert, canvasId: alertPopup, operation: 'open' },
        { componentId: devicePopupClose, canvasId: devicePopup, operation: 'close' },
      ]),
    },
    {
      id: alertPopup,
      name: '告警详情弹窗',
      display: 'popup',
      width: 520,
      height: 390,
      backgroundColor: '#221b23',
      borderRadius: 20,
      maskColor: 'rgba(3, 8, 18, 0.72)',
      closeOnMaskClick: true,
      closeOnEscape: true,
      placement: { anchor: 'bottom-right', offsetX: -44, offsetY: -48 },
      blueprint: createCanvasBlueprint([
        { componentId: alertOpenNestedDevice, canvasId: devicePopup, operation: 'open' },
        { componentId: alertPopupClose, canvasId: alertPopup, operation: 'close' },
      ]),
    },
  ];

  const rootBlueprint: ScreenBlueprint = {
    nodes: [
      { kind: 'component', id: 'loop-root-alert-table', componentId: 'loop-main-alert-table' },
      {
        kind: 'request-data',
        id: 'loop-request-alert-detail',
        dataSourceId: alertDetailDataSourceId,
        parameters: { alertId: { kind: 'event-payload', path: ['row', 'alertId'] } },
      },
      {
        kind: 'variable',
        id: 'loop-alert-detail-result-variable',
        variableId: alertDetailVariableId,
      },
      { kind: 'variable', id: 'loop-alert-error-variable', variableId: alertErrorVariableId },
      { kind: 'sub-canvas', id: 'loop-root-alert-popup', canvasId: alertPopup },
    ],
    edges: [
      {
        kind: 'flow',
        id: 'loop-alert-row-request-detail',
        from: { node: 'loop-root-alert-table', port: 'event:rowClick' },
        to: { node: 'loop-request-alert-detail', port: 'execute' },
      },
      {
        kind: 'flow',
        id: 'loop-alert-request-success-store-detail',
        from: { node: 'loop-request-alert-detail', port: 'success' },
        to: { node: 'loop-alert-detail-result-variable', port: 'set' },
        value: { kind: 'event-payload', path: [] },
      },
      {
        kind: 'flow',
        id: 'loop-alert-request-success-clear-error',
        from: { node: 'loop-request-alert-detail', port: 'success' },
        to: { node: 'loop-alert-error-variable', port: 'set' },
        value: { kind: 'literal', value: '' },
      },
      {
        kind: 'flow',
        id: 'loop-alert-request-success-open-popup',
        from: { node: 'loop-request-alert-detail', port: 'success' },
        to: { node: 'loop-root-alert-popup', port: 'open' },
      },
      {
        kind: 'flow',
        id: 'loop-alert-request-failure-clear-detail',
        from: { node: 'loop-request-alert-detail', port: 'failure' },
        to: { node: 'loop-alert-detail-result-variable', port: 'set' },
        value: { kind: 'literal', value: emptyAlertDetail },
      },
      {
        kind: 'flow',
        id: 'loop-alert-request-failure-store-error',
        from: { node: 'loop-request-alert-detail', port: 'failure' },
        to: { node: 'loop-alert-error-variable', port: 'set' },
        value: { kind: 'event-payload', path: ['message'] },
      },
      {
        kind: 'flow',
        id: 'loop-alert-request-failure-open-popup',
        from: { node: 'loop-request-alert-detail', port: 'failure' },
        to: { node: 'loop-root-alert-popup', port: 'open' },
      },
    ],
  };
  const dataSources: readonly ScreenDataSource[] = [
    {
      id: alertDetailDataSourceId,
      name: '模拟 · 告警详情',
      source: { kind: 'dataset', datasetId: 'loop-alert-detail-api' },
      params: { alertId: { kind: 'inline', value: 'ALT-001' } },
      updatePolicy: { mode: 'manual' },
    },
    {
      id: 'loop-device-context-api',
      name: '模拟 · 设备上下文',
      source: { kind: 'dataset', datasetId: 'loop-device-context-api' },
      params: { alertId: { kind: 'inline', value: 'ALT-001' } },
      updatePolicy: { mode: 'manual' },
    },
    {
      id: 'loop-alert-action-api',
      name: '模拟 · 处置记录',
      source: { kind: 'dataset', datasetId: 'loop-alert-action-api' },
      params: { alertId: { kind: 'inline', value: 'ALT-001' } },
      updatePolicy: { mode: 'manual' },
    },
    {
      id: 'loop-alert-history-api',
      name: '模拟 · 历史快照',
      source: { kind: 'dataset', datasetId: 'loop-alert-history-api' },
      params: { alertId: { kind: 'inline', value: 'ALT-001' } },
      updatePolicy: { mode: 'manual' },
    },
    {
      id: 'loop-alert-site-api',
      name: '模拟 · 现场信息',
      source: { kind: 'dataset', datasetId: 'loop-alert-site-api' },
      params: { alertId: { kind: 'inline', value: 'ALT-001' } },
      updatePolicy: { mode: 'manual' },
    },
  ];
  const variables: readonly ScreenVariableEntry[] = [
    {
      type: 'static',
      id: alertDetailVariableId,
      name: 'alertDetailResponse',
      description: '请求数据成功后保存接口响应，作为弹窗的详情数据。',
      initialValue: emptyAlertDetail,
    },
    {
      type: 'static',
      id: alertErrorVariableId,
      name: 'alertRequestMessage',
      description: '请求失败时展示安全摘要，不暴露宿主原始诊断。',
      initialValue: '',
    },
  ];

  return { components, subCanvases, dataSources, variables, blueprint: rootBlueprint };
}
