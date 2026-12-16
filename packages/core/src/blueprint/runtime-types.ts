import type {
  ScreenBlueprintCanvasEventName,
  ScreenBlueprintCanvasOperation,
  ScreenBlueprintComponentVisibilityAction,
  ScreenBlueprintHostEvent,
  ScreenBlueprintPageNavigationOperation,
  ScreenBlueprintRule,
  ScreenJsonObject,
  ScreenJsonValue,
} from '@base-screen/contracts';

export interface ScreenBlueprintMaterialEvent {
  readonly type?: 'material-event';
  readonly componentId: string;
  readonly name: string;
  readonly payload: ScreenJsonValue;
}

export interface ScreenBlueprintVariableEvent {
  readonly type: 'variable-event';
  readonly variableId: string;
  readonly name: 'data-updated';
  readonly payload: ScreenJsonValue;
}

/** 实例就绪事件：文档装载/替换后发射一次，payload 恒为 null。 */
export interface ScreenBlueprintLifecycleEvent {
  readonly type: 'lifecycle';
  readonly name: 'ready';
  readonly payload: ScreenJsonValue;
}

/** 定时器事件：intervalSeconds 标识是哪一个间隔的 tick，不同间隔互不串扰。 */
export interface ScreenBlueprintTimerEvent {
  readonly type: 'timer';
  readonly name: 'tick';
  readonly intervalSeconds: number;
  readonly payload: ScreenJsonValue;
}

/**
 * 从画布事件：页面进入 / 离开、弹框打开 / 关闭后由运行时发射。
 * 「已打开」的负载是打开参数（未带参数为 null），「已关闭」恒为 null。
 */
export interface ScreenBlueprintCanvasEvent {
  readonly type: 'canvas-event';
  readonly canvasId: string;
  readonly name: ScreenBlueprintCanvasEventName;
  readonly payload: ScreenJsonValue;
}

/** 页面切换后发射一次，负载 `{ from, to }`（页面 id，无则为 null）。 */
export interface ScreenBlueprintPageChangedEvent {
  readonly type: 'page-changed';
  readonly name: 'page-changed';
  readonly payload: ScreenJsonValue;
}

/** 组件生效状态改变，负载 `{ from, to, cause: 'judge' | 'blueprint' }`。 */
export interface ScreenBlueprintComponentStateEvent {
  readonly type: 'component-state-changed';
  readonly componentId: string;
  readonly name: 'state-changed';
  readonly payload: ScreenJsonValue;
}

export interface ScreenBlueprintRequestDataResultEvent {
  readonly type: 'request-data-result';
  readonly nodeId: string;
  readonly outcome: 'success' | 'failure';
  readonly payload: ScreenJsonValue;
}

export interface ScreenBlueprintDataRequest {
  readonly nodeId: string;
  readonly dataSourceId: string;
  readonly parameters: ScreenJsonObject;
}

export type ScreenBlueprintEvent =
  | ScreenBlueprintComponentStateEvent
  | ScreenBlueprintMaterialEvent
  | ScreenBlueprintVariableEvent
  | ScreenBlueprintLifecycleEvent
  | ScreenBlueprintTimerEvent
  | ScreenBlueprintCanvasEvent
  | ScreenBlueprintPageChangedEvent
  | ScreenBlueprintRequestDataResultEvent;

export interface ScreenBlueprintCapabilityIndex {
  readonly hasBlueprintCapability: (id: string) => boolean;
}

export interface ScreenBlueprintPlan {
  readonly rules: readonly ScreenBlueprintRule[];
  readonly initialVariables: ScreenJsonObject;
}

export interface ScreenBlueprintDispatchResult {
  readonly variables: ScreenJsonObject;
  readonly hostEvents: readonly ScreenBlueprintHostEvent[];
  readonly hostActions: readonly ScreenBlueprintHostEvent[];
  readonly visibilityEffects: readonly ScreenBlueprintVisibilityEffect[];
  /** 从画布开合与页面导航，按执行顺序。 */
  readonly canvasEffects: readonly ScreenBlueprintCanvasEffect[];
  /** 组件状态设置 / 恢复，按执行顺序。 */
  readonly stateEffects: readonly ScreenBlueprintStateEffect[];
  readonly variableRequests: readonly string[];
  readonly componentDataRequests: readonly string[];
  readonly dataRequests: readonly ScreenBlueprintDataRequest[];
}

export interface ScreenBlueprintVisibilityEffect {
  readonly componentId: string;
  readonly operation: ScreenBlueprintComponentVisibilityAction['operation'];
  readonly transition?: ScreenBlueprintComponentVisibilityAction['transition'];
}

export interface ScreenBlueprintStateEffect {
  readonly componentId: string;
  readonly operation: 'set' | 'reset';
  /** 只在 `set` 上出现。 */
  readonly stateId?: string;
}

export type ScreenBlueprintCanvasEffect =
  | {
      readonly type: 'canvas-visibility';
      readonly canvasId: string;
      readonly operation: ScreenBlueprintCanvasOperation;
      /** 打开参数的求值结果；连线未写参数时缺省。 */
      readonly payload?: ScreenJsonValue;
    }
  | {
      readonly type: 'page-navigation';
      readonly operation: ScreenBlueprintPageNavigationOperation;
    };

/** 一次条件求值：`nodeId` 是条件节点，`edgeId` 是进入其 `judge` 的连线。 */
export interface ScreenBlueprintConditionTrace {
  readonly nodeId: string;
  readonly edgeId: string;
  readonly passed: boolean;
}

export interface ScreenBlueprintSetVariableActionTrace {
  readonly type: 'set-variable';
  readonly actionIndex: number;
  /** 执行该动作的连线。 */
  readonly edgeId: string;
  readonly variableId: string;
  readonly output: ScreenJsonValue;
  readonly detached: ScreenJsonObject;
}

export interface ScreenBlueprintRequestVariableActionTrace {
  readonly type: 'request-variable';
  readonly actionIndex: number;
  /** 执行该动作的连线。 */
  readonly edgeId: string;
  readonly variableId: string;
  readonly output: ScreenJsonValue;
  readonly detached: ScreenJsonObject;
}

export interface ScreenBlueprintRequestComponentDataActionTrace {
  readonly type: 'request-component-data';
  readonly actionIndex: number;
  /** 执行该动作的连线。 */
  readonly edgeId: string;
  readonly componentId: string;
  readonly output: ScreenJsonValue;
  readonly detached: ScreenJsonObject;
}

export interface ScreenBlueprintRequestDataActionTrace {
  readonly type: 'request-data';
  readonly actionIndex: number;
  readonly edgeId: string;
  readonly nodeId: string;
  readonly dataSourceId: string;
  readonly parameterNames: readonly string[];
  readonly output: ScreenJsonValue;
  readonly detached: ScreenJsonObject;
}

export interface ScreenBlueprintEmitHostEventActionTrace {
  readonly type: 'emit-host-event';
  readonly actionIndex: number;
  /** 执行该动作的连线。 */
  readonly edgeId: string;
  readonly eventName: string;
  readonly output: ScreenJsonValue;
  readonly detached: ScreenJsonObject;
}

export interface ScreenBlueprintHostActionTrace {
  readonly type: 'host-action';
  readonly actionIndex: number;
  /** 执行该动作的连线。 */
  readonly edgeId: string;
  readonly actionId: string;
  readonly output: ScreenJsonValue;
  readonly detached: ScreenJsonObject;
}

export interface ScreenBlueprintComponentVisibilityActionTrace {
  readonly type: 'component-visibility';
  readonly actionIndex: number;
  /** 执行该动作的连线。 */
  readonly edgeId: string;
  readonly componentId: string;
  readonly operation: ScreenBlueprintComponentVisibilityAction['operation'];
  readonly output: ScreenJsonValue;
  readonly detached: ScreenJsonObject;
}

export interface ScreenBlueprintCanvasVisibilityActionTrace {
  readonly type: 'canvas-visibility';
  readonly actionIndex: number;
  /** 执行该动作的连线。 */
  readonly edgeId: string;
  readonly canvasId: string;
  readonly operation: ScreenBlueprintCanvasOperation;
  readonly output: ScreenJsonValue;
  readonly detached: ScreenJsonObject;
}

export interface ScreenBlueprintComponentStateActionTrace {
  readonly type: 'component-state';
  readonly actionIndex: number;
  /** 执行该动作的连线。 */
  readonly edgeId: string;
  readonly componentId: string;
  readonly operation: 'set' | 'reset';
  readonly stateId?: string;
  readonly output: ScreenJsonValue;
  readonly detached: ScreenJsonObject;
}

export interface ScreenBlueprintPageNavigationActionTrace {
  readonly type: 'page-navigation';
  readonly actionIndex: number;
  /** 执行该动作的连线。 */
  readonly edgeId: string;
  readonly operation: ScreenBlueprintPageNavigationOperation;
  readonly output: ScreenJsonValue;
  readonly detached: ScreenJsonObject;
}

export type ScreenBlueprintActionTrace =
  | ScreenBlueprintSetVariableActionTrace
  | ScreenBlueprintRequestVariableActionTrace
  | ScreenBlueprintRequestComponentDataActionTrace
  | ScreenBlueprintRequestDataActionTrace
  | ScreenBlueprintEmitHostEventActionTrace
  | ScreenBlueprintHostActionTrace
  | ScreenBlueprintComponentVisibilityActionTrace
  | ScreenBlueprintCanvasVisibilityActionTrace
  | ScreenBlueprintPageNavigationActionTrace
  | ScreenBlueprintComponentStateActionTrace;

export interface ScreenBlueprintRuleTrace {
  readonly ruleId: string;
  /** 规则的触发节点。 */
  readonly nodeId: string;
  readonly triggerMatched: boolean;
  /** 按求值顺序排列；只含本次真正到达的条件。 */
  readonly conditions: readonly ScreenBlueprintConditionTrace[];
  readonly actions: readonly ScreenBlueprintActionTrace[];
}

export interface ScreenBlueprintTraceResult extends ScreenBlueprintDispatchResult {
  readonly ruleTraces: readonly ScreenBlueprintRuleTrace[];
}
