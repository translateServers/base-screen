import type { ScreenComponentNode, ScreenDocument } from '../../../packages/contracts/src/index.ts';
import {
  BASE_SCREEN_RECTANGLE_MATERIAL_MANIFEST,
  BASE_SCREEN_TEXT_MATERIAL_MANIFEST,
  defineBaseScreenRectangleMaterial,
  defineBaseScreenTextMaterial,
} from '../../../packages/material/src/index.ts';
import { createBaseScreenMaterialCatalog } from '../../../packages/plugin-core/src/index.ts';
import {
  type BaseScreenViewerElement,
  defineBaseScreenElements,
} from '../../../packages/sdk/src/index.ts';

const elements = defineBaseScreenElements();
if (!elements.ok) throw new Error('Base Screen 元素注册失败。');

const textMaterial = defineBaseScreenTextMaterial();
if (!textMaterial.ok) throw new Error('文本物料注册失败。');
const rectangleMaterial = defineBaseScreenRectangleMaterial();
if (!rectangleMaterial.ok) throw new Error('矩形物料注册失败。');

const catalog = createBaseScreenMaterialCatalog([textMaterial.value, rectangleMaterial.value]);

const CANVAS = { width: 960, height: 540, backgroundColor: '#07111d' } as const;
const TEXT_TYPE = BASE_SCREEN_TEXT_MATERIAL_MANIFEST.type;
const RECT_TYPE = BASE_SCREEN_RECTANGLE_MATERIAL_MANIFEST.type;

type SceneItem =
  | {
      kind: 'rect';
      id: string;
      x: number;
      y: number;
      w: number;
      h: number;
      fill: string;
      radius?: number;
      border?: string;
    }
  | {
      kind: 'text';
      id: string;
      x: number;
      y: number;
      w: number;
      h: number;
      text: string;
      size: number;
      color: string;
      weight?: '400' | '700';
      align?: 'left' | 'center' | 'right';
    };

function rect(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  radius = 10,
  border?: string,
): SceneItem {
  return { kind: 'rect', id, x, y, w, h, fill, radius, border };
}
function text(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  value: string,
  size: number,
  color: string,
  weight: '400' | '700' = '400',
  align: 'left' | 'center' | 'right' = 'left',
): SceneItem {
  return { kind: 'text', id, x, y, w, h, text: value, size, color, weight, align };
}

function toComponent(item: SceneItem): ScreenComponentNode {
  const base = {
    id: item.id,
    name: item.id,
    parentId: null,
    position: { x: item.x, y: item.y },
    size: { width: item.w, height: item.h },
    rotation: 0,
    zIndex: 1,
    status: { locked: false, hidden: false },
  };
  if (item.kind === 'rect') {
    return {
      ...base,
      type: RECT_TYPE,
      props: {},
      style: {
        fill: item.fill,
        borderColor: item.border ?? item.fill,
        borderWidth: item.border === undefined ? 0 : 1,
        opacity: 1,
        borderRadius: item.radius ?? 10,
      },
      dataSource: null,
    };
  }
  return {
    ...base,
    type: TEXT_TYPE,
    props: { autoWidth: false },
    style: {
      color: item.color,
      fontSize: item.size,
      fontWeight: item.weight ?? '400',
      textAlign: item.align ?? 'left',
      verticalAlign: 'middle',
      opacity: 1,
    },
    dataSource: { type: 'static', value: item.text },
  };
}

function frame(items: readonly SceneItem[]): ScreenDocument {
  return {
    canvas: CANVAS,
    components: items.map(toComponent),
    blueprint: { nodes: [], edges: [] },
    variables: [],
  };
}

const header: SceneItem[] = [
  rect('top-line', 0, 0, 960, 6, '#38bdf8', 0),
  text('title', 40, 24, 600, 44, '华东区域运营监控', 28, '#e6f2ff', '700'),
  text('subtitle', 40, 68, 600, 24, '外部智能体逐帧生成 · 宿主编译为完整文档', 13, '#7dd3fc'),
];

const kpiCards = (alertValue: string, alertColor: string): SceneItem[] => [
  rect('kpi-1', 40, 110, 280, 104, '#122033', 12, '#1f3a57'),
  text('kpi-1-label', 60, 122, 200, 24, '在线设备', 13, '#94a3b8'),
  text('kpi-1-value', 60, 148, 220, 48, '1,284', 34, '#38bdf8', '700'),
  rect('kpi-2', 340, 110, 280, 104, '#122033', 12, '#1f3a57'),
  text('kpi-2-label', 360, 122, 200, 24, '今日告警', 13, '#94a3b8'),
  text('kpi-2-value', 360, 148, 220, 48, alertValue, 34, alertColor, '700'),
  rect('kpi-3', 640, 110, 280, 104, '#122033', 12, '#1f3a57'),
  text('kpi-3-label', 660, 122, 200, 24, '处理率', 13, '#94a3b8'),
  text('kpi-3-value', 660, 148, 220, 48, '96%', 34, '#34d399', '700'),
];

const frames: readonly ScreenDocument[] = [
  frame([...header]),
  frame([...header, ...kpiCards('12', '#f59e0b')]),
  frame([
    ...header,
    ...kpiCards('12', '#f59e0b'),
    rect('chart-card', 40, 234, 560, 230, '#0f1b2b', 12, '#1f3a57'),
    text('chart-title', 60, 248, 300, 26, '区域负载趋势', 16, '#cbd5e1', '700'),
    rect('bar-1', 80, 360, 56, 80, '#2563eb', 6),
    rect('bar-2', 164, 330, 56, 110, '#38bdf8', 6),
    rect('bar-3', 248, 298, 56, 142, '#22c55e', 6),
    rect('bar-4', 332, 346, 56, 94, '#a855f7', 6),
    rect('bar-5', 416, 316, 56, 124, '#f59e0b', 6),
    rect('side-card', 620, 234, 300, 230, '#0f1b2b', 12, '#1f3a57'),
    text('side-title', 640, 248, 240, 26, '设备状态', 16, '#cbd5e1', '700'),
    text('side-row-1', 640, 288, 260, 24, '正常   1,241', 14, '#34d399'),
    text('side-row-2', 640, 324, 260, 24, '预警   31', 14, '#f59e0b'),
    text('side-row-3', 640, 360, 260, 24, '离线   12', 14, '#f87171'),
  ]),
  frame([
    ...header,
    ...kpiCards('9', '#34d399'),
    rect('chart-card', 40, 234, 560, 230, '#0f1b2b', 12, '#1f3a57'),
    text('chart-title', 60, 248, 300, 26, '区域负载趋势', 16, '#cbd5e1', '700'),
    rect('bar-1', 80, 352, 56, 88, '#2563eb', 6),
    rect('bar-2', 164, 322, 56, 118, '#38bdf8', 6),
    rect('bar-3', 248, 286, 56, 154, '#22c55e', 6),
    rect('bar-4', 332, 338, 56, 102, '#a855f7', 6),
    rect('bar-5', 416, 302, 56, 138, '#f59e0b', 6),
    text('footer', 40, 486, 600, 24, '第 4 帧落定 · 已复用前面帧中同 id 的组件挂载', 13, '#7dd3fc'),
    rect('side-card', 620, 234, 300, 230, '#0f1b2b', 12, '#1f3a57'),
    text('side-title', 640, 248, 240, 26, '设备状态', 16, '#cbd5e1', '700'),
    text('side-row-1', 640, 288, 260, 24, '正常   1,244', 14, '#34d399'),
    text('side-row-2', 640, 324, 260, 24, '预警   28', 14, '#f59e0b'),
    text('side-row-3', 640, 360, 260, 24, '离线   12', 14, '#f87171'),
  ]),
];

const stage = document.querySelector<HTMLElement>('[data-stage]');
if (stage === null) throw new Error('缺少预览舞台。');
const viewer = document.createElement('base-screen-viewer') as BaseScreenViewerElement;
stage.append(viewer);
const configured = viewer.configure({ catalog });
if (!configured.ok) throw new Error('Viewer 配置失败。');

const frameStatus = document.querySelector<HTMLElement>('[data-status="frame"]');
const resultStatus = document.querySelector<HTMLElement>('[data-status="result"]');
const diagnosticsStatus = document.querySelector<HTMLElement>('[data-status="diagnostics"]');
const componentsStatus = document.querySelector<HTMLElement>('[data-status="components"]');
const progress = document.querySelector<HTMLElement>('[data-progress]');
const diagnosticsBox = document.querySelector<HTMLElement>('[data-diagnostics]');

let activeRun = 0;
let currentFrame = 0;
let timers: number[] = [];

function clearTimers(): void {
  for (const timer of timers) window.clearTimeout(timer);
  timers = [];
}

function renderDiagnostics(result: {
  diagnostics: readonly {
    severity: string;
    code: string;
    path: readonly (string | number)[];
    message: string;
  }[];
}): void {
  if (diagnosticsStatus !== null) diagnosticsStatus.textContent = String(result.diagnostics.length);
  if (diagnosticsBox === null) return;
  diagnosticsBox.textContent = result.diagnostics
    .map((item) => {
      const path = item.path.length > 0 ? item.path.join('.') : '(root)';
      return '[' + item.severity + '] ' + item.code + ' @ ' + path + '\n' + item.message;
    })
    .join('\n\n');
}

function applyFrame(label: string, document: ScreenDocument): void {
  const result = viewer.updateDocumentFrame(document);
  if (resultStatus !== null) {
    resultStatus.textContent = result.ok ? '已应用' : '已拒绝，保留上一帧';
    resultStatus.className = result.ok ? 'ok' : 'error';
  }
  if (componentsStatus !== null)
    componentsStatus.textContent = String(viewer.document?.components.length ?? 0);
  renderDiagnostics(result);
  if (result.ok && frameStatus !== null) frameStatus.textContent = label;
  return;
}

function playFrame(index: number): void {
  const document = frames[index];
  if (document === undefined) return;
  currentFrame = index;
  applyFrame('第 ' + (index + 1) + ' / ' + frames.length + ' 帧', document);
  if (progress !== null) progress.style.width = String(((index + 1) / frames.length) * 100) + '%';
}

function replay(): void {
  activeRun += 1;
  const runId = activeRun;
  clearTimers();
  currentFrame = 0;
  if (progress !== null) progress.style.width = '0%';
  if (resultStatus !== null) {
    resultStatus.textContent = '—';
    resultStatus.className = '';
  }
  if (frameStatus !== null) frameStatus.textContent = '等待第 1 帧';
  if (diagnosticsBox !== null) diagnosticsBox.textContent = '';
  if (diagnosticsStatus !== null) diagnosticsStatus.textContent = '0';
  frames.forEach((_, index) => {
    const timer = window.setTimeout(
      () => {
        if (runId !== activeRun) return;
        playFrame(index);
      },
      500 + index * 900,
    );
    timers.push(timer);
  });
}

document
  .querySelector<HTMLButtonElement>('[data-action="replay"]')
  ?.addEventListener('click', replay);

document
  .querySelector<HTMLButtonElement>('[data-action="invalid"]')
  ?.addEventListener('click', () => {
    clearTimers();
    activeRun += 1;
    const duplicate = frames[currentFrame] ?? frames[0]!;
    const broken: ScreenDocument = {
      ...duplicate,
      components: [...duplicate.components, duplicate.components[0]!],
    };
    if (frameStatus !== null) frameStatus.textContent = '已发送无效帧（重复组件 id）';
    applyFrame('第 ' + (currentFrame + 1) + ' / ' + frames.length + ' 帧（未改变）', duplicate);
    const result = viewer.updateDocumentFrame(broken);
    if (resultStatus !== null) {
      resultStatus.textContent = result.ok ? '已应用' : '无效帧被拒绝，保留上一帧';
      resultStatus.className = result.ok ? 'ok' : 'error';
    }
    renderDiagnostics(result);
  });

document
  .querySelector<HTMLButtonElement>('[data-action="unsupported"]')
  ?.addEventListener('click', () => {
    clearTimers();
    activeRun += 1;
    const base = frames[currentFrame] ?? frames[0]!;
    const unsupported = {
      ...base.components[0]!,
      id: 'unsupported-panel',
      type: 'base.unsupported',
    };
    const withUnsupported: ScreenDocument = {
      ...base,
      components: [...base.components, unsupported as ScreenComponentNode],
    };
    if (frameStatus !== null) frameStatus.textContent = '已插入不支持组件，其余组件继续显示';
    const result = viewer.updateDocumentFrame(withUnsupported);
    if (resultStatus !== null) {
      resultStatus.textContent = result.ok ? '已应用（跳过不支持组件）' : '已拒绝';
      resultStatus.className = result.ok ? 'warn' : 'error';
    }
    if (result.ok && componentsStatus !== null)
      componentsStatus.textContent = String(viewer.document?.components.length ?? 0);
    renderDiagnostics(result);
  });

replay();
