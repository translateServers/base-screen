import type {
  ScreenCanvasBackground,
  ScreenCanvasBackgroundType,
  ScreenIntentReference,
  ScreenJsonValue,
} from 'base-screen/contracts';
import type {
  AgentGenerateShape,
  ComponentDraftShape,
  ComponentFragmentShape,
  ComponentScreenReferenceShape,
  DatasetCatalog,
  DatasetDefinition,
  HostAssetShape,
  MetricRanking,
  MetricSeries,
  OnlineMaterialPackageShape,
  ScreenBundleImportResultShape,
  ScreenShape,
  ScreenSummaryShape,
  TabularDataset,
} from '../types';
import { resolveApiBase } from './api-base';
import type {
  DatabaseFileShape,
  DatabaseSchemaShape,
  DatasourceDetail,
  DatasourceListResponse,
  DatasourcePreviewResponse,
  DatasourceTestResponse,
  DatasourceType,
  StoredDatasourceType,
} from './datasource-model';

export interface ApiError {
  readonly code: string;
  readonly message: string;
  readonly status: number;
  /**
   * 错误体的原始附加字段（`suggestedId` / `refScreens` / `fields` …）。
   *
   * `AllExceptionsFilter` 会把业务异常里的额外顶层字段平铺进响应，UI 需要它们：
   * 409 冲突要显示建议名、删除保护要列出引用它的大屏。丢掉就只能猜。
   */
  readonly payload?: Readonly<Record<string, unknown>>;
}

export type ApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: ApiError };

/** 降级告警：message 由后端给，宿主直接拼进提案理由。 */
export interface AgentWarningShape {
  readonly code: string;
  readonly message: string;
}

/**
 * 整屏生成的结果：后端只回模型原文与编译需要的上下文，解析、编译、审计与
 * 修复回环都在宿主前端用 host-kit 做。
 */
export interface AgentIntentShape {
  /** 模型原文（JSON 文本）；未配置模型时是同形的确定性兜底。 */
  readonly output: string;
  readonly mode: 'llm' | 'deterministic';
  /** 目录来源：client = 本次随请求带来的设计器目录；fallback = 后端内置最小目录。 */
  readonly catalogSource?: 'client' | 'fallback';
  /** 本轮授权的素材：解析与编译核验 assetId 要用。 */
  readonly assets: readonly { readonly id: string; readonly name: string }[];
  /** 本轮引用并解析出的数据集（含列类型）。 */
  readonly datasets: readonly {
    readonly datasetId: string;
    readonly name: string;
    readonly columns: readonly { readonly id: string; readonly type: string }[];
    /** 查询参数定义（数据集 describe 的 `parameters`）：编译器据此写默认值、跳过缺必填参数的块。 */
    readonly parameters?: readonly {
      readonly name: string;
      readonly required: boolean;
      readonly defaultValue?: string | number | boolean;
      readonly allowedValues?: readonly (string | number | boolean)[];
    }[];
  }[];
  /** 后端侧的非阻断说明（例如素材库暂不可用）；解析与编译期的降级由宿主自己汇总。 */
  readonly warnings?: readonly AgentWarningShape[];
  readonly failure?: string;
}

/**
 * 局部修改的结果：对宿主持有的 IR 的操作列表，不是新 IR。
 * 操作交给 host-kit 应用、重编译、做差；形状在后端把过关，语义由 host-kit 判。
 */
export interface AgentScreenEditShape {
  readonly summary: string;
  readonly ops: readonly unknown[];
  readonly mode: 'llm' | 'deterministic';
  readonly unsupported?: string;
  readonly failure?: string;
}

/** 宿主回传的修复请求：只给诊断码与 IR 路径，修改建议由后端按码生成。 */
export interface AgentRepairRequestShape {
  readonly output: string;
  readonly issues: readonly { readonly code: string; readonly path: string }[];
}

/**
 * 组件工坊「让智能体起草」：后端只回模型原文（一份 L2 模板物料规格），
 * 解析、体检与修复回环在宿主前端（`component-workshop.ts` 的 `draftTemplateMaterialWithAgent`）。
 */
export interface AgentMaterialDraftShape {
  readonly output: string;
  readonly mode: 'llm';
}

/** 起草的修复轮：上一轮模型原文 + 按规格路径整理的体检结论。 */
export interface AgentMaterialRepairShape {
  readonly output: string;
  readonly issues: readonly {
    readonly rule: string;
    readonly path: string;
    readonly message: string;
  }[];
}

/**
 * 智能体目录摘要：设计器当前可用的物料 + 素材库里的静态资源。
 *
 * 由宿主从 `runtime.catalog`（官方物料 + 宿主物料 + 在线物料包 + 插件贡献合并后的结果）
 * 与 `/api/assets` 现算出，随每次请求带上——宿主新发布一个在线物料或上传一张图，
 * 下一句话就能用上，不需要重启、不需要快照文件。
 */
export interface AgentCatalogPropShape {
  readonly kind: 'string' | 'number' | 'boolean' | 'enum';
  readonly values?: readonly string[];
  /** 数值参数的声明范围：编译器按它夹取值，模型写超范围不会把整份渲染打回。 */
  readonly min?: number;
  readonly max?: number;
}

export interface AgentCatalogMaterialShape {
  readonly type: string;
  readonly name: string;
  readonly category: string;
  readonly data: 'scalar' | 'tabular' | 'none';
  readonly asset: boolean;
  /** 能当外壳容纳子组件（`designCapabilities.children`）：编译器用它把卡片与块编成可整体移动的组合。 */
  readonly children?: boolean;
  readonly size: { readonly width: number; readonly height: number };
  readonly props: Readonly<Record<string, AgentCatalogPropShape>>;
  readonly roles: readonly {
    readonly id: string;
    readonly min: number;
    readonly max: number;
    readonly valueTypes?: readonly ('string' | 'number' | 'boolean' | 'date')[];
  }[];
  /** 状态外观预置的键表：阈值状态与设计器「按分级生成状态」同一套规则。 */
  readonly statePreset?: {
    readonly declared?: readonly { readonly key: string; readonly kind: string }[];
    readonly fields: readonly {
      readonly key: string;
      readonly kind: string;
      readonly color?: boolean;
    }[];
  };
  /** 物料事件与负载顶层字段：联动按它选事件、取值。 */
  readonly events?: readonly {
    readonly name: string;
    readonly label?: string;
    readonly payload: Readonly<
      Record<string, 'string' | 'number' | 'boolean' | 'object' | 'array'>
    >;
  }[];
  readonly defaults: {
    readonly props: Readonly<Record<string, string | number | boolean | null>>;
    readonly style: Readonly<Record<string, string | number | boolean | null>>;
  };
  readonly stylePrompt: string;
}

export interface AgentCatalogShape {
  readonly materials: readonly AgentCatalogMaterialShape[];
}

export interface AgentEditableComponentShape {
  readonly id: string;
  readonly type: string;
  readonly name: string;
  readonly props: Readonly<Record<string, ScreenJsonValue>>;
  readonly style: Readonly<Record<string, ScreenJsonValue>>;
  readonly text?: string;
  readonly position: { readonly x: number; readonly y: number };
  readonly size: { readonly width: number; readonly height: number };
}

export interface AgentComponentPatchShape {
  readonly componentId: string;
  readonly name?: string;
  readonly text?: string;
  readonly props?: Readonly<Record<string, ScreenJsonValue>>;
  readonly style?: Readonly<Record<string, ScreenJsonValue>>;
  readonly position?: { readonly x: number; readonly y: number };
  readonly size?: { readonly width: number; readonly height: number };
}

export interface AgentComponentEditShape {
  readonly summary: string;
  readonly patches: readonly AgentComponentPatchShape[];
  readonly mode: 'llm' | 'deterministic';
  readonly failure?: string;
}

/** 画布 patch：字段与 `update-canvas` 一致，`null` 表示清除。形态由契约判定。 */
export interface AgentCanvasPatchShape {
  readonly backgroundColor?: string;
  readonly background?: ScreenCanvasBackground | null;
  readonly backgroundImage?: string | null;
  readonly backgroundImageFit?: 'cover' | 'contain' | null;
}

/**
 * 当前屏摘要：只带结构骨架，不带几何与正文。
 *
 * 后端用它判断"这句话是在改已有屏还是新建"，所以字段刻意少：组件数量、类型分布、
 * 选中项名称、画布配置。传整份文档既贵也把用户内容送进了提示词。
 */
export interface AgentScreenDigestShape {
  readonly canvas: {
    readonly width: number;
    readonly height: number;
    readonly backgroundColor: string;
    readonly backgroundType?: ScreenCanvasBackgroundType;
    readonly hasBackgroundImage: boolean;
  };
  readonly componentCount: number;
  readonly types: readonly { readonly type: string; readonly count: number }[];
  readonly selection: readonly {
    readonly id: string;
    readonly name: string;
    readonly type: string;
  }[];
  readonly lockedCount: number;
}

export interface AgentActInputShape {
  readonly text: string;
  readonly scope: 'screen' | 'canvas' | 'components';
  readonly componentIds?: readonly string[];
  readonly components?: readonly AgentEditableComponentShape[];
  readonly screenId?: string;
  readonly catalog?: AgentCatalogShape;
  readonly references?: readonly ScreenIntentReference[];
  /** 参考图素材 id：后端读取图片内容，作为多模态输入交给模型。 */
  readonly referenceImages?: readonly string[];
  readonly canvas?: {
    readonly backgroundColor?: string;
    readonly background?: ScreenCanvasBackground;
    readonly hasBackgroundImage?: boolean;
  };
  readonly context?: AgentScreenDigestShape;
  /** 宿主持有的整屏 IR 摘要（可操作的目标清单）；有它时非「重做」口吻的整屏指令走局部修改。 */
  readonly session?: unknown;
}

/** 统一动作结果：按 `kind` 判别，宿主据此选择编译路径。 */
export type AgentActShape =
  | ({
      readonly kind: 'generate_screen';
      readonly routedBy: 'rule' | 'model';
    } & AgentIntentShape)
  | ({
      readonly kind: 'edit_screen';
      readonly routedBy: 'rule' | 'model';
    } & AgentScreenEditShape)
  | ({
      readonly kind: 'edit_components';
      readonly routedBy: 'rule' | 'model';
    } & AgentComponentEditShape)
  | {
      readonly kind: 'set_canvas';
      readonly routedBy: 'rule' | 'model';
      readonly patch: AgentCanvasPatchShape;
    }
  | {
      readonly kind: 'unsupported';
      readonly routedBy: 'rule' | 'model';
      readonly reason: string;
      readonly suggestion?: string;
    };

interface RequestOptions {
  readonly method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly body?: unknown;
  /** 幂等 GET 的网络层重试次数（默认 1 次）。 */
  readonly retries?: number;
  readonly signal?: AbortSignal;
}

const NETWORK_ERROR: ApiError = {
  code: 'NETWORK',
  message: '网络请求失败，请确认后端服务已启动。',
  status: 0,
};

async function request<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
  const { method = 'GET', body, retries = 1, signal } = options;
  const attempts = method === 'GET' ? Math.max(1, retries) : 1;
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(`${resolveApiBase()}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        // exactOptionalPropertyTypes 下不能显式传 undefined：按需展开。
        ...(signal === undefined ? {} : { signal }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) return { ok: false, error: toApiError(payload, response.status) };
      return { ok: true, data: payload as T };
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return { ok: false, error: { code: 'ABORTED', message: '请求已取消。', status: 0 } };
      }
      if (attempt >= attempts) return { ok: false, error: NETWORK_ERROR };
    }
  }
}

/** 流式落稿的事件回调：内容未校验，由调用方交给 host-kit 解析。 */
export interface AgentStreamHandlers {
  /** 模型进度态：`thinking` 推理中（不展示推理内容）、`writing` 开始写正文。 */
  readonly onStatus?: (phase: 'thinking' | 'writing') => void;
  /**
   * 骨架写齐：标题、副标题、风格与版面骨架。
   * 参考图还原没有 `layout`，用 `freeform: true` + 画布底色代替，宿主按 items 逐项落稿。
   */
  readonly onSkeleton?: (head: {
    readonly title: string;
    readonly subtitle: string;
    readonly style?: string;
    readonly layout?: unknown;
    readonly freeform?: true;
    readonly canvas?: unknown;
  }) => void;
  /** 又写完一个指标或块：位置路径 + 值。 */
  readonly onItem?: (path: string, value: unknown) => void;
}

const STREAM_INCOMPLETE: ApiError = {
  code: 'AGENT_STREAM_INCOMPLETE',
  message: '与智能体的连接中断，未收到完整结果。',
  status: 0,
};

/**
 * POST + 读 SSE。`EventSource` 只能 GET，带不了请求体，所以用 fetch 读流。
 * 事件：`status` / `skeleton` / `item`、`result`（结果体）、`error`（错误体 + `status`）。
 */
async function requestStream<T>(
  path: string,
  body: unknown,
  handlers: AgentStreamHandlers,
  signal: AbortSignal | undefined,
): Promise<ApiResult<T>> {
  try {
    const response = await fetch(`${resolveApiBase()}${path}`, {
      method: 'POST',
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });
    const type = response.headers.get('content-type') ?? '';
    if (!type.includes('text/event-stream') || response.body === null) {
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) return { ok: false, error: toApiError(payload, response.status) };
      return { ok: true, data: payload as T };
    }
    let outcome: ApiResult<T> | undefined;
    await readServerEvents(response.body, (event, data) => {
      if (event === 'status') {
        const phase = (data as { phase?: unknown } | null)?.phase;
        if (phase === 'thinking' || phase === 'writing') handlers.onStatus?.(phase);
      } else if (event === 'skeleton') {
        const head = data as {
          title?: unknown;
          subtitle?: unknown;
          style?: unknown;
          layout?: unknown;
          freeform?: unknown;
          canvas?: unknown;
        } | null;
        if (typeof head?.title !== 'string' || typeof head.subtitle !== 'string') return;
        if (head.layout === undefined && head.freeform !== true) return;
        handlers.onSkeleton?.({
          title: head.title,
          subtitle: head.subtitle,
          ...(typeof head.style === 'string' ? { style: head.style } : {}),
          ...(head.layout === undefined ? {} : { layout: head.layout }),
          ...(head.freeform === true ? { freeform: true as const } : {}),
          ...(head.canvas === undefined ? {} : { canvas: head.canvas }),
        });
      } else if (event === 'item') {
        const item = data as { path?: unknown; value?: unknown } | null;
        if (typeof item?.path === 'string' && item.value !== undefined) {
          handlers.onItem?.(item.path, item.value);
        }
      } else if (event === 'result') {
        outcome = { ok: true, data: data as T };
      } else if (event === 'error') {
        const status = (data as { status?: unknown } | null)?.status;
        outcome = { ok: false, error: toApiError(data, typeof status === 'number' ? status : 0) };
      }
    });
    return outcome ?? { ok: false, error: STREAM_INCOMPLETE };
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { ok: false, error: { code: 'ABORTED', message: '请求已取消。', status: 0 } };
    }
    return { ok: false, error: NETWORK_ERROR };
  }
}

const EVENT_SEPARATOR = /\r?\n\r?\n/;

/** 按 SSE 规则切事件：空行分隔，`event:` 给类型，`data:` 可多行。data 不是 JSON 的事件丢弃。 */
async function readServerEvents(
  stream: ReadableStream<Uint8Array>,
  onEvent: (event: string, data: unknown) => void,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const dispatch = (block: string) => {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    if (data.length === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data.join('\n'));
    } catch {
      return;
    }
    onEvent(event, parsed);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let separator = EVENT_SEPARATOR.exec(buffer);
    while (separator !== null) {
      dispatch(buffer.slice(0, separator.index));
      buffer = buffer.slice(separator.index + separator[0].length);
      separator = EVENT_SEPARATOR.exec(buffer);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim() !== '') dispatch(buffer);
}

/** multipart 上传单独走一条路径：不能设置 Content-Type，交给浏览器生成 boundary。 */
async function requestForm<T>(path: string, body: FormData): Promise<ApiResult<T>> {
  try {
    const response = await fetch(`${resolveApiBase()}${path}`, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body,
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, error: toApiError(payload, response.status) };
    return { ok: true, data: payload as T };
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
}

/** 二进制下载单独走一条路径：失败时仍读 JSON 错误体，成功时返回 Blob。 */
async function requestBlob(path: string, signal?: AbortSignal): Promise<ApiResult<Blob>> {
  try {
    const response = await fetch(`${resolveApiBase()}${path}`, {
      headers: { Accept: 'application/zip' },
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => null);
      return { ok: false, error: toApiError(payload, response.status) };
    }
    return { ok: true, data: await response.blob() };
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { ok: false, error: { code: 'ABORTED', message: '请求已取消。', status: 0 } };
    }
    return { ok: false, error: NETWORK_ERROR };
  }
}

function toApiError(payload: unknown, status: number): ApiError {
  if (payload !== null && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (typeof record.error === 'string' && typeof record.message === 'string') {
      return { code: record.error, message: record.message, status, payload: record };
    }
  }
  return { code: `HTTP_${status}`, message: `请求失败（${status}）。`, status };
}

/** query string 构造：`undefined` 与空串不落进 URL（后端 `forbidNonWhitelisted` 对空值也会校验）。 */
function toSearch(params: Readonly<Record<string, string | number | undefined>>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text === '' ? '' : `?${text}`;
}

export interface AssetListQuery {
  /** 后台：public（默认）或 temporary；省略时由后端返回公共素材。 */
  readonly scope?: 'public' | 'temporary';
  /** 设计器：返回公共 + 当前大屏临时素材。 */
  readonly screenId?: string;
  /** 名称关键字；素材库面板不传，意图引用选择器按页搜。 */
  readonly q?: string;
  /** 分页：不传 limit 时后端返回全量（素材库面板依赖这个行为）。 */
  readonly limit?: number;
  readonly offset?: number;
}

export interface AssetUploadQuery {
  /** 设计器临时上传必须同时提供 scope=temporary 与 screenId。 */
  readonly scope?: 'temporary';
  readonly screenId?: string;
}

export interface DatasetListQuery {
  readonly query?: string;
  readonly groupId?: string;
  readonly limit?: number;
  readonly cursor?: string;
}

/** 数据集 query 参数：键是基座求值后的纯值（字符串/数字），由调用方拼。 */
export type DatasetQueryParams = Readonly<Record<string, string | number | undefined>>;

/** 列表筛选（`type` 缺省=all）。 */
export interface DatasourceListQuery {
  readonly type?: DatasourceType | 'all';
  readonly query?: string;
  readonly limit?: number;
  readonly offset?: number;
}

/** 新建/编辑的请求体（`description` 空必须传 null：契约 `text.min(1)` 不接受空串）。 */
export interface DatasourceSaveBody {
  readonly name: string;
  readonly description: string | null;
  readonly type: StoredDatasourceType;
  readonly config: Record<string, unknown>;
}

/** 测试/预览的草稿请求体（不落库）。 */
export interface DatasourceDraftBody {
  readonly type: StoredDatasourceType;
  readonly config: Record<string, unknown>;
  readonly values?: Readonly<Record<string, string | number>>;
}

export interface OnlineMaterialPackageSaveBody {
  readonly type: string;
  readonly name: string;
  readonly manifest: Record<string, unknown>;
  readonly code: string;
  /** L3 起草元信息：只在「让智能体起草」后发布时带上，供签名留痕。 */
  readonly attestationMeta?: {
    readonly model?: string;
    readonly promptHash?: string;
  };
}

export interface OnlineMaterialPackageUpdateBody extends OnlineMaterialPackageSaveBody {
  readonly revision: number;
}

/** L3 沙箱路由的文档体：`hash` 走 URL，不重复放进请求体。 */
export interface OnlineMaterialSandboxDocumentBody {
  readonly html: string;
  readonly scriptHashes: readonly string[];
}

/** 三个案例宿主各自的线上组件视图（跨案例隔离）。 */
export type MaterialPackageCase = 'vanilla' | 'vue' | 'react';

let materialPackageCase: MaterialPackageCase = 'vanilla';

/** 由各案例在启动时声明自己的视图；三份 api.ts 因此保持逐字一致。 */
export function configureMaterialPackageCase(value: MaterialPackageCase): void {
  materialPackageCase = value;
}

export const api = {
  health: (): Promise<ApiResult<{ status: string }>> => request('/health'),
  // 大屏按案例归属隔离：列表与创建都带 `?case=`，三端各读写自己这一份。
  listScreens: (): Promise<ApiResult<{ screens: ScreenSummaryShape[] }>> =>
    request(`/screens${toSearch({ case: materialPackageCase })}`),
  createScreen: (name: string): Promise<ApiResult<{ screen: ScreenShape }>> =>
    request(`/screens${toSearch({ case: materialPackageCase })}`, {
      method: 'POST',
      body: { name },
    }),
  getScreen: (id: string, signal?: AbortSignal): Promise<ApiResult<{ screen: ScreenShape }>> =>
    request(`/screens/${encodeURIComponent(id)}`, signal === undefined ? {} : { signal }),
  updateScreen: (
    id: string,
    document: unknown,
    revision: number,
    signal?: AbortSignal,
  ): Promise<ApiResult<{ screen: ScreenShape }>> =>
    request(`/screens/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: { document, revision },
      ...(signal === undefined ? {} : { signal }),
    }),
  deleteScreen: (id: string): Promise<ApiResult<{ ok: true }>> =>
    request(`/screens/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** 资产包下载：zip 二进制，失败体仍是 JSON。 */
  getScreenBundle: (id: string, signal?: AbortSignal): Promise<ApiResult<Blob>> =>
    requestBlob(
      `/screens/${encodeURIComponent(id)}/bundle${toSearch({ case: materialPackageCase })}`,
      signal,
    ),
  /** 资产包导入：创建新屏；素材 URL 重写按当前 API Base 落地。 */
  importScreenBundle: (file: File): Promise<ApiResult<ScreenBundleImportResultShape>> => {
    const form = new FormData();
    form.append('file', file);
    return requestForm(
      `/screens/import-bundle${toSearch({
        case: materialPackageCase,
        assetBaseUrl: resolveApiBase(),
      })}`,
      form,
    );
  },
  /**
   * 示例智能体生成并创建一屏，保留列表页的创建行为。
   *
   * 后端会**新建一张屏**并返回它的 document；没配模型或模型输出不可用时退回确定性
   * 结构，响应里的 `mode` 如实标注实际通道。取消请求不保证撤销后端创建。
   */
  generateScreen: (topic: string, signal?: AbortSignal): Promise<ApiResult<AgentGenerateShape>> =>
    request(`/agent/generate${toSearch({ case: materialPackageCase })}`, {
      method: 'POST',
      body: { topic },
      ...(signal === undefined ? {} : { signal }),
    }),
  /** 编辑器只生成候选，不创建或更新后端大屏。 */
  generateScreenCandidate: (
    topic: string,
    screenId: string,
    catalog: AgentCatalogShape | undefined,
    references?: readonly ScreenIntentReference[],
    signal?: AbortSignal,
    repair?: AgentRepairRequestShape,
    referenceImages?: readonly string[],
  ): Promise<ApiResult<AgentIntentShape>> =>
    request('/agent/candidate', {
      method: 'POST',
      body: {
        topic,
        screenId,
        ...(catalog === undefined ? {} : { catalog }),
        ...(references === undefined || references.length === 0 ? {} : { references }),
        ...(repair === undefined ? {} : { repair }),
        ...(referenceImages === undefined || referenceImages.length === 0
          ? {}
          : { referenceImages }),
      },
      ...(signal === undefined ? {} : { signal }),
    }),
  /** 起草一个 L2 模板物料（不保存）；带 `repair` 时返回修复后的整份原文。 */
  draftMaterial: (
    instruction: string,
    repair?: AgentMaterialRepairShape,
    signal?: AbortSignal,
  ): Promise<ApiResult<AgentMaterialDraftShape>> =>
    request('/agent/material', {
      method: 'POST',
      body: { instruction, ...(repair === undefined ? {} : { repair }) },
      ...(signal === undefined ? {} : { signal }),
    }),
  /** 起草一个 L3 隔离代码物料（规格 + 代码），不保存；带 `repair` 时返回修复后的整份原文。 */
  draftMaterialIsolated: (
    instruction: string,
    repair?: AgentMaterialRepairShape,
    signal?: AbortSignal,
  ): Promise<ApiResult<AgentMaterialDraftShape>> =>
    request('/agent/material-isolated', {
      method: 'POST',
      body: { instruction, ...(repair === undefined ? {} : { repair }) },
      ...(signal === undefined ? {} : { signal }),
    }),
  generateComponentCandidate: (
    instruction: string,
    components: readonly AgentEditableComponentShape[],
    signal?: AbortSignal,
  ): Promise<ApiResult<AgentComponentEditShape>> =>
    request('/agent/edit', {
      method: 'POST',
      body: { instruction, components },
      ...(signal === undefined ? {} : { signal }),
    }),
  /**
   * 统一动作入口：后端先判"要做什么"，再执行。
   *
   * 与 `/agent/candidate` 的区别是**不会默认重生成**：拿不准就回 `unsupported`，
   * 由宿主把原因交给用户，而不是悄悄替换整屏。
   */
  actAgent: (input: AgentActInputShape, signal?: AbortSignal): Promise<ApiResult<AgentActShape>> =>
    request('/agent/act', {
      method: 'POST',
      body: input,
      ...(signal === undefined ? {} : { signal }),
    }),
  /**
   * 同 `actAgent`，按 SSE 接收：整屏生成时先收进度态与骨架、
   * 再逐项收指标与块，最后返回与 `actAgent` 相同的结果。后端回的不是事件流（入参被拒、旧后端）时按普通响应读。
   */
  actAgentStream: (
    input: AgentActInputShape,
    handlers: AgentStreamHandlers,
    signal?: AbortSignal,
  ): Promise<ApiResult<AgentActShape>> =>
    requestStream('/agent/act/stream', input, handlers, signal),
  metricSeries: (metric: string, points: number): Promise<ApiResult<MetricSeries>> =>
    request(`/metrics/series?metric=${encodeURIComponent(metric)}&points=${points}`),
  metricRanking: (dimension: string, limit: number): Promise<ApiResult<MetricRanking>> =>
    request(`/metrics/ranking?dimension=${encodeURIComponent(dimension)}&limit=${limit}`),

  // ---- 宿主素材库 ----
  listAssets: (
    query: AssetListQuery = {},
    signal?: AbortSignal,
  ): Promise<ApiResult<{ assets: HostAssetShape[]; total: number }>> =>
    request(
      `/assets${toSearch({
        scope: query.scope,
        screenId: query.screenId,
        q: query.q,
        limit: query.limit,
        offset: query.offset,
      })}`,
      signal === undefined ? {} : { signal },
    ),
  uploadAsset: (
    file: File,
    query: AssetUploadQuery = {},
  ): Promise<ApiResult<{ asset: HostAssetShape }>> => {
    const form = new FormData();
    form.append('file', file);
    return requestForm(
      `/assets${toSearch({ scope: query.scope, screenId: query.screenId })}`,
      form,
    );
  },
  deleteAsset: (id: string): Promise<ApiResult<{ deleted: true; id: string }>> =>
    request(`/assets/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // ---- 在线物料包 ----
  listMaterialPackages: (
    signal?: AbortSignal,
  ): Promise<ApiResult<{ packages: OnlineMaterialPackageShape[] }>> =>
    request(
      `/material-packages/case/${materialPackageCase}`,
      signal === undefined ? {} : { signal },
    ),
  createMaterialPackage: (
    body: OnlineMaterialPackageSaveBody,
  ): Promise<ApiResult<{ package: OnlineMaterialPackageShape }>> =>
    request('/material-packages', { method: 'POST', body }),
  updateMaterialPackage: (
    id: string,
    body: OnlineMaterialPackageUpdateBody,
  ): Promise<ApiResult<{ package: OnlineMaterialPackageShape }>> =>
    request(`/material-packages/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  /** L3 隔离代码物料发布签名的公钥，用于浏览器端 `SubtleCrypto.verify`。 */
  getMaterialPackagePublicKey: (): Promise<ApiResult<{ jwk: Record<string, unknown> }>> =>
    request('/material-packages/public-key'),
  setMaterialPackageVisibility: (
    id: string,
    visible: boolean,
  ): Promise<ApiResult<{ package: OnlineMaterialPackageShape }>> =>
    request(`/material-packages/${encodeURIComponent(id)}/visibility`, {
      method: 'PATCH',
      body: { visible },
    }),
  deleteMaterialPackage: (id: string): Promise<ApiResult<{ deleted: true; id: string }>> =>
    request(`/material-packages/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // ---- L3 沙箱路由：按内容哈希寻址，PUT 幂等；HEAD 探是否已存过 ----
  /** 204/200 视为已存在；404（及其他非 2xx）视为还没存过，调用方据此决定要不要 PUT。 */
  headMaterialSandboxDocument: (hash: string): Promise<ApiResult<null>> =>
    request(`/material-sandbox/${encodeURIComponent(hash)}`, { method: 'HEAD' }),
  putMaterialSandboxDocument: (
    hash: string,
    body: OnlineMaterialSandboxDocumentBody,
  ): Promise<ApiResult<null>> =>
    request(`/material-sandbox/${encodeURIComponent(hash)}`, { method: 'PUT', body }),
  // ---- 组件库：原子组件草稿、组合与引用 ----
  // 组件库数据按案例归属隔离：与组件包同一套 `?case=`，三端各读写自己的一份草稿与组合。
  listComponentDrafts: (
    signal?: AbortSignal,
  ): Promise<ApiResult<{ drafts: ComponentDraftShape[] }>> =>
    request(
      `/component-drafts${toSearch({ case: materialPackageCase })}`,
      signal === undefined ? {} : { signal },
    ),
  saveComponentDraft: (
    type: string,
    body: { readonly name: string; readonly source: string; readonly revision: number },
  ): Promise<ApiResult<{ draft: ComponentDraftShape }>> =>
    request(
      `/component-drafts/${encodeURIComponent(type)}${toSearch({ case: materialPackageCase })}`,
      {
        method: 'PUT',
        body,
      },
    ),
  deleteComponentDraft: (type: string): Promise<ApiResult<{ deleted: true; type: string }>> =>
    request(
      `/component-drafts/${encodeURIComponent(type)}${toSearch({ case: materialPackageCase })}`,
      { method: 'DELETE' },
    ),
  listComponentFragments: (
    signal?: AbortSignal,
  ): Promise<ApiResult<{ fragments: ComponentFragmentShape[] }>> =>
    request(
      `/component-fragments${toSearch({ case: materialPackageCase })}`,
      signal === undefined ? {} : { signal },
    ),
  createComponentFragment: (
    definition: Record<string, unknown>,
  ): Promise<ApiResult<{ fragment: ComponentFragmentShape }>> =>
    request(`/component-fragments${toSearch({ case: materialPackageCase })}`, {
      method: 'POST',
      body: { definition },
    }),
  updateComponentFragment: (
    id: string,
    definition: Record<string, unknown>,
    revision: number,
  ): Promise<ApiResult<{ fragment: ComponentFragmentShape }>> =>
    request(
      `/component-fragments/${encodeURIComponent(id)}${toSearch({ case: materialPackageCase })}`,
      {
        method: 'PUT',
        body: { definition, revision },
      },
    ),
  deleteComponentFragment: (id: string): Promise<ApiResult<{ deleted: true; id: string }>> =>
    request(
      `/component-fragments/${encodeURIComponent(id)}${toSearch({ case: materialPackageCase })}`,
      { method: 'DELETE' },
    ),
  listComponentReferences: (
    signal?: AbortSignal,
  ): Promise<ApiResult<{ references: Record<string, ComponentScreenReferenceShape[]> }>> =>
    request(
      `/component-library/references${toSearch({ case: materialPackageCase })}`,
      signal === undefined ? {} : { signal },
    ),
  /** 数据集目录：分组与条目一次返回（宿主不复用这份分组做第二次请求）。 */
  listDatasets: (
    query: DatasetListQuery,
    signal?: AbortSignal,
  ): Promise<ApiResult<DatasetCatalog>> =>
    request(
      `/datasets${toSearch({ query: query.query, groupId: query.groupId, limit: query.limit, cursor: query.cursor })}`,
      signal === undefined ? {} : { signal },
    ),
  describeDataset: (
    datasetId: string,
    signal?: AbortSignal,
  ): Promise<ApiResult<DatasetDefinition>> =>
    request(`/datasets/${encodeURIComponent(datasetId)}`, signal === undefined ? {} : { signal }),
  queryDataset: (
    datasetId: string,
    params: DatasetQueryParams,
    signal?: AbortSignal,
  ): Promise<ApiResult<TabularDataset>> =>
    request(
      `/datasets/${encodeURIComponent(datasetId)}/query${toSearch(params)}`,
      signal === undefined ? {} : { signal },
    ),

  // ---- 数据源管理 ----
  //
  // 注意：`testDatasourceDraft` / `testDatasourceStored` / `previewDatasource` 的成功响应是
  // **200 + body.ok**，`ok:false` 表示"测试没通过"而不是"接口挂了"——调用方必须看 body.ok，
  // 不能用 `ApiResult.ok` 判业务成败（后者只表示 HTTP/网络层成功）。
  listDatasources: (
    query: DatasourceListQuery,
    signal?: AbortSignal,
  ): Promise<ApiResult<DatasourceListResponse>> =>
    request(
      `/datasources${toSearch({
        type: query.type,
        query: query.query,
        limit: query.limit,
        offset: query.offset,
      })}`,
      signal === undefined ? {} : { signal },
    ),
  getDatasource: (datasetId: string, signal?: AbortSignal): Promise<ApiResult<DatasourceDetail>> =>
    request(
      `/datasources/${encodeURIComponent(datasetId)}`,
      signal === undefined ? {} : { signal },
    ),
  createDatasource: (body: DatasourceSaveBody): Promise<ApiResult<DatasourceDetail>> =>
    request('/datasources', { method: 'POST', body }),
  updateDatasource: (
    datasetId: string,
    body: DatasourceSaveBody,
  ): Promise<ApiResult<DatasourceDetail>> =>
    request(`/datasources/${encodeURIComponent(datasetId)}`, { method: 'PUT', body }),
  deleteDatasource: (datasetId: string): Promise<ApiResult<{ deleted: true; datasetId: string }>> =>
    request(`/datasources/${encodeURIComponent(datasetId)}`, { method: 'DELETE' }),
  testDatasourceDraft: (body: DatasourceDraftBody): Promise<ApiResult<DatasourceTestResponse>> =>
    request('/datasources/test', { method: 'POST', body }),
  /** 用**库里已存的配置**（含真实 header 原值）测试：掩码不影响连通性验证。 */
  testDatasourceStored: (datasetId: string): Promise<ApiResult<DatasourceTestResponse>> =>
    request(`/datasources/${encodeURIComponent(datasetId)}/test`, { method: 'POST' }),
  previewDatasource: (body: DatasourceDraftBody): Promise<ApiResult<DatasourcePreviewResponse>> =>
    request('/datasources/preview', { method: 'POST', body }),
  listDatabaseFiles: (signal?: AbortSignal): Promise<ApiResult<{ files: DatabaseFileShape[] }>> =>
    request('/datasources/database-files', signal === undefined ? {} : { signal }),
  describeDatabaseFile: (
    name: string,
    signal?: AbortSignal,
  ): Promise<ApiResult<DatabaseSchemaShape>> =>
    request(
      `/datasources/database-files/${encodeURIComponent(name)}/tables`,
      signal === undefined ? {} : { signal },
    ),
};
