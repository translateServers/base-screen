import type {
  ScreenBlueprint,
  ScreenBlueprintEdge,
  ScreenBlueprintNode,
  ScreenCanvasBackground,
  ScreenCanvasBackgroundImageFit,
  ScreenCanvasScope,
  ScreenComponentDataSource,
  ScreenComponentNode,
  ScreenComponentStates,
  ScreenComponentStatus,
  ScreenDataBinding,
  ScreenDataSource,
  ScreenDiagnostic,
  ScreenDocument,
  ScreenJsonObject,
  ScreenPosition,
  ScreenSize,
  ScreenSubCanvas,
  ScreenThemeSlot,
  ScreenValueRef,
  ScreenVariableEntry,
} from '@base-screen/contracts';

/**
 * `update-canvas` patch：可选字段 `backgroundImage`/`backgroundImageFit` 允许 `null`，
 * 表示删除该字段（canvas 字段均不可空，null 无歧义）。
 */
export type ScreenCanvasPatch = {
  readonly width?: number;
  readonly height?: number;
  readonly backgroundColor?: string;
  readonly background?: ScreenCanvasBackground | null;
  readonly backgroundImage?: string | null;
  readonly backgroundImageFit?: ScreenCanvasBackgroundImageFit | null;
};

export type ScreenDocumentCommand =
  | { readonly type: 'update-canvas'; readonly patch: ScreenCanvasPatch }
  | { readonly type: 'add-component'; readonly component: ScreenComponentNode }
  | {
      readonly type: 'update-components';
      readonly componentIds: readonly string[];
      readonly patch: ScreenComponentPatch;
    }
  | { readonly type: 'remove-components'; readonly componentIds: readonly string[] }
  | {
      readonly type: 'reparent-components';
      readonly componentIds: readonly string[];
      readonly parentId: string | null;
    }
  | { readonly type: 'replace-blueprint'; readonly blueprint: ScreenBlueprint }
  | {
      readonly type: 'replace-canvas-scopes';
      readonly canvasScopes: readonly ScreenCanvasScope[];
    }
  | {
      readonly type: 'replace-canvas-scope-blueprint';
      readonly scopeId: string;
      readonly blueprint: ScreenBlueprint;
    }
  | {
      readonly type: 'replace-sub-canvas-blueprint';
      readonly canvasId: string;
      readonly blueprint: ScreenBlueprint;
    }
  | {
      readonly type: 'replace-data-sources';
      readonly dataSources: readonly ScreenDataSource[];
    }
  | { readonly type: 'replace-variables'; readonly variables: readonly ScreenVariableEntry[] }
  /**
   * 整体替换从画布集合；空数组删除字段。`startCanvasId`：缺省保持原值，`null` 删除。
   * 组件归属、起始页与蓝图引用由文档校验把关。
   */
  | {
      readonly type: 'replace-sub-canvases';
      readonly subCanvases: readonly ScreenSubCanvas[];
      readonly startCanvasId?: string | null;
    }
  /**
   * 把根组件移到另一块画布（`null` = 主画布）：写 / 删 `canvasId`、移出主画布时去掉
   * `belowSubCanvas`、移入弹框时把位置夹进面板范围。子组件随根组件移动，不能单独移动。
   */
  | {
      readonly type: 'move-components';
      readonly componentIds: readonly string[];
      readonly canvasId: string | null;
    }
  | {
      readonly type: 'rename-variable';
      readonly variableId: string;
      readonly nextName: string;
    }
  | { readonly type: 'update-theme'; readonly patch: ScreenThemePatch }
  /**
   * 按 id 的文档级集合局部命令：只动点名的项，其余原样保留，
   * 一份提案里的多组改动因此可以各自独立采纳。新增遇到已有 id、删除 / 更新遇到不存在的 id 都失败。
   */
  | { readonly type: 'add-data-sources'; readonly dataSources: readonly ScreenDataSource[] }
  | {
      /** 合并实例参数：给出的写入，`null` 删除该参数，没给的保持原样。 */
      readonly type: 'update-data-source-params';
      readonly dataSourceId: string;
      readonly params: Readonly<Record<string, ScreenValueRef | null>>;
    }
  | { readonly type: 'add-variables'; readonly variables: readonly ScreenVariableEntry[] }
  | { readonly type: 'remove-variables'; readonly variableIds: readonly string[] }
  | {
      readonly type: 'add-blueprint-elements';
      readonly nodes: readonly ScreenBlueprintNode[];
      readonly edges: readonly ScreenBlueprintEdge[];
    }
  | {
      /** 删节点时连带删掉接在它上面的连线与布局位置。 */
      readonly type: 'remove-blueprint-elements';
      readonly nodeIds: readonly string[];
      readonly edgeIds: readonly string[];
    };

/** 主题色板补丁：槽位 → 具体颜色；与现有色板合并后必须凑齐全部语义槽。 */
export type ScreenThemePatch = Readonly<Partial<Record<ScreenThemeSlot, string>>>;

export interface ScreenComponentPatch {
  readonly name?: string;
  readonly position?: ScreenPosition;
  readonly size?: ScreenSize;
  readonly rotation?: number;
  readonly zIndex?: number;
  readonly status?: ScreenComponentStatus;
  readonly props?: ScreenJsonObject;
  readonly style?: ScreenJsonObject;
  /** 组件状态整体替换；`null` = 去掉全部状态。 */
  readonly states?: ScreenComponentStates | null;
  readonly dataSource?: ScreenComponentDataSource | null;
  /** 取值引用；`null` = 不取值。 */
  readonly dataValue?: ScreenValueRef | null;
  /** 字段映射；`null` = 不做字段映射。 */
  readonly dataBinding?: ScreenDataBinding | null;
  /** 置于从画布下方（只对主画布根组件有效）；`null` = 去掉。 */
  readonly belowSubCanvas?: true | null;
}

export type ScreenCommandResult =
  | {
      readonly ok: true;
      readonly document: ScreenDocument;
      readonly changedComponentIds: readonly string[];
      readonly diagnostics: readonly ScreenDiagnostic[];
    }
  | {
      readonly ok: false;
      readonly document: ScreenDocument;
      readonly diagnostics: readonly ScreenDiagnostic[];
    };

export interface ScreenDocumentTransaction {
  readonly commands: readonly ScreenDocumentCommand[];
  /** 变更来源标注（可选）：只记录触发方与不透明标签，不建模身份、角色或权限。 */
  readonly provenance?: ScreenTransactionProvenance;
}

/**
 * 引擎侧的变更来源。`host` 覆盖宿主代用户发起的变更；`agent` 只表示「经宿主提交的
 * 自动提案已被人采纳」，引擎不关心提案由哪个模型产生。
 */
export type ScreenTransactionSource = 'manual' | 'host' | 'agent';

export interface ScreenTransactionProvenance {
  readonly source: ScreenTransactionSource;
  readonly label?: string;
}

export interface ScreenTransactionSuccess {
  readonly ok: true;
  readonly document: ScreenDocument;
  readonly changedComponentIds: readonly string[];
  readonly diagnostics: readonly ScreenDiagnostic[];
}

export interface ScreenTransactionFailure {
  readonly ok: false;
  readonly document: ScreenDocument;
  readonly failedCommandIndex: number;
  readonly diagnostics: readonly ScreenDiagnostic[];
}

export type ScreenTransactionResult = ScreenTransactionSuccess | ScreenTransactionFailure;
