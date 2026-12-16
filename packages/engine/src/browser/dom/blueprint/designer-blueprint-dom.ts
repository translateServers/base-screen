import type {
  ScreenBlueprintCondition,
  ScreenBlueprintFlowEdge,
  ScreenBlueprintNode,
  ScreenBlueprintValueExpression,
  ScreenDocument,
} from '@base-screen/contracts';
import {
  readScreenBlueprintEventPort,
  SCREEN_BLUEPRINT_CAPABILITIES,
  screenBlueprintEdgeAction,
} from '@base-screen/contracts';
import type { ScreenInteractionState } from '@base-screen/core';
import type {
  BaseScreenMaterialCatalog,
  BaseScreenMaterialEventDescriptor,
  BaseScreenRuntimeContributionIndex,
} from '@base-screen/plugin-core';
import { hasDesignerBlueprintCapability } from '../../../common/operations/blueprint/designer-blueprint-capabilities.js';
import { findComponentBlueprintNode } from '../../../common/operations/blueprint/designer-blueprint-graph.js';

/** 组件事件锚点连出的一条连线及其目标节点（组件检查器的「交互事件」摘要用）。 */
interface DesignerEventEdge {
  readonly edge: ScreenBlueprintFlowEdge;
  readonly eventName: string;
  readonly target: ScreenBlueprintNode | undefined;
  /** 目标是条件节点时，其 yes / no 锚点连出的动作连线（按执行顺序）；否则就是这条连线自身。 */
  readonly actions: readonly {
    readonly edge: ScreenBlueprintFlowEdge;
    readonly target: ScreenBlueprintNode | undefined;
  }[];
}

import { DESIGNER_UI_TEXT } from '../../../common/ui-text/designer-ui-text.js';
import { createDesignerButton } from '../designer-ui-primitives.js';

export function getDesignerFocusedMaterialEvents(
  document: ScreenDocument | undefined,
  interaction: ScreenInteractionState,
  catalog: BaseScreenMaterialCatalog | undefined,
): readonly string[] {
  const component = document?.components.find((item) => item.id === interaction.focusedComponentId);
  return component === undefined ? [] : (catalog?.get(component.type)?.manifest.events ?? []);
}

export function getDesignerFocusedEventDescriptors(
  document: ScreenDocument | undefined,
  interaction: ScreenInteractionState,
  catalog: BaseScreenMaterialCatalog | undefined,
): readonly BaseScreenMaterialEventDescriptor[] {
  const component = document?.components.find((item) => item.id === interaction.focusedComponentId);
  return component === undefined
    ? []
    : (catalog?.get(component.type)?.manifest.editorDescriptor?.events ?? []);
}

export function renderDesignerEventsPanel(
  panel: HTMLElement | undefined,
  document: ScreenDocument | undefined,
  interaction: ScreenInteractionState,
  catalog: BaseScreenMaterialCatalog | undefined,
  runtimeContributions: BaseScreenRuntimeContributionIndex | undefined,
): void {
  if (panel === undefined) return;
  panel.replaceChildren();
  const focused = interaction.focusedComponentId;
  const node =
    document === undefined || focused === null || focused === undefined
      ? undefined
      : findComponentBlueprintNode(document.blueprint, focused);
  const nodes = new Map(document?.blueprint.nodes.map((item) => [item.id, item]) ?? []);
  const relations: DesignerEventEdge[] = [];
  for (const edge of document?.blueprint.edges ?? []) {
    if (edge.kind !== 'flow' || node === undefined || edge.from.node !== node.id) continue;
    const eventName = readScreenBlueprintEventPort(edge.from.port);
    if (eventName === undefined) continue;
    const target = nodes.get(edge.to.node);
    const actions =
      target?.kind === 'condition'
        ? (document?.blueprint.edges ?? []).flatMap((next) =>
            next.kind === 'flow' && next.from.node === target.id
              ? [{ edge: next, target: nodes.get(next.to.node) }]
              : [],
          )
        : [{ edge, target }];
    relations.push({ edge, eventName, target, actions });
  }
  const preferenceContext = document?.components.find((item) => item.id === focused)?.type;
  const events = getDesignerFocusedMaterialEvents(document, interaction, catalog);
  const descriptors = getDesignerFocusedEventDescriptors(document, interaction, catalog);
  const capabilityAvailable = hasDesignerBlueprintCapability(
    runtimeContributions,
    SCREEN_BLUEPRINT_CAPABILITIES.materialEvent,
  );
  appendInteractionEventGroup(
    panel,
    relations,
    events,
    descriptors,
    runtimeContributions,
    preferenceContext,
  );

  const editorSection = appendSection(panel, DESIGNER_UI_TEXT.blueprint.editorTitle);
  const editorHint = panel.ownerDocument.createElement('p');
  editorHint.className = 'designer-descriptor-help designer-blueprint-editor-hint';
  editorHint.textContent = DESIGNER_UI_TEXT.blueprint.hostEditorHint;
  const open = createButton(panel.ownerDocument, DESIGNER_UI_TEXT.blueprint.editInHost);
  open.dataset.action = 'locate-blueprint';
  open.dataset.variant = 'primary';
  open.setAttribute('data-tip', DESIGNER_UI_TEXT.blueprint.hostEditorHint);
  editorSection.append(editorHint, open);
  if (!capabilityAvailable) {
    const unavailable = panel.ownerDocument.createElement('p');
    unavailable.className = 'designer-field-message';
    unavailable.setAttribute('role', 'status');
    unavailable.textContent = DESIGNER_UI_TEXT.blueprint.unavailable;
    editorSection.appendChild(unavailable);
  }
}

function appendInteractionEventGroup(
  panel: HTMLElement,
  relations: readonly DesignerEventEdge[],
  declaredEvents: readonly string[],
  descriptors: readonly BaseScreenMaterialEventDescriptor[],
  runtimeContributions: BaseScreenRuntimeContributionIndex | undefined,
  preferenceContext: string | undefined,
): void {
  const eventNames = [
    ...new Set([...declaredEvents, ...relations.map((relation) => relation.eventName)]),
  ];
  const { body } = appendBlueprintGroup(
    panel,
    DESIGNER_UI_TEXT.blueprint.interactionEventsTitle,
    relations.length,
    'blueprint-interaction-events',
    preferenceContext,
  );
  if (eventNames.length === 0) {
    body.appendChild(blueprintEmpty(panel.ownerDocument, DESIGNER_UI_TEXT.blueprint.noEvents));
    return;
  }
  for (const eventName of eventNames) {
    const descriptor = descriptors.find((candidate) => candidate.name === eventName);
    const eventRelations = relations.filter((relation) => relation.eventName === eventName);
    const event = panel.ownerDocument.createElement('section');
    event.className = 'designer-blueprint-event';
    const header = panel.ownerDocument.createElement('header');
    const identity = panel.ownerDocument.createElement('span');
    const title = panel.ownerDocument.createElement('strong');
    title.textContent = descriptor?.label ?? eventName;
    const hint = panel.ownerDocument.createElement('small');
    hint.textContent = descriptor?.hint ?? eventName;
    identity.append(title, hint);
    const state = panel.ownerDocument.createElement('span');
    state.className = 'designer-blueprint-state';
    state.dataset.state = eventRelations.length === 0 ? 'pending' : 'ready';
    state.textContent = DESIGNER_UI_TEXT.blueprint.eventConfigured(eventRelations.length);
    header.append(identity, state);
    event.appendChild(header);
    if (descriptor?.requiredCapability !== undefined) {
      const required = hasDesignerBlueprintCapability(
        runtimeContributions,
        descriptor.requiredCapability,
      );
      const status = panel.ownerDocument.createElement('p');
      status.className = required ? 'designer-capability-ok' : 'designer-capability-missing';
      status.textContent = required
        ? DESIGNER_UI_TEXT.blueprint.capabilityAvailable
        : DESIGNER_UI_TEXT.blueprint.capabilityUnavailable;
      event.appendChild(status);
    }
    eventRelations.forEach((relation, index) =>
      event.appendChild(renderRelationCard(panel, relation, index, runtimeContributions)),
    );
    body.appendChild(event);
  }
}

function readDeclaredAction(
  runtimeContributions: BaseScreenRuntimeContributionIndex | undefined,
  actionId: string,
): { readonly name: string } | undefined {
  try {
    return runtimeContributions?.getBlueprintAction?.(actionId);
  } catch {
    return undefined;
  }
}

function renderRelationCard(
  panel: HTMLElement,
  relation: DesignerEventEdge,
  index: number,
  runtimeContributions: BaseScreenRuntimeContributionIndex | undefined,
): HTMLElement {
  const card = panel.ownerDocument.createElement('article');
  card.className = 'designer-blueprint-rule-card';
  // 卡片以首个动作连线标识（经条件节点时就是 yes 分支的第一条），与工作台定位的连线一致。
  const anchorEdge = relation.actions[0]?.edge.id ?? relation.edge.id;
  card.dataset.blueprintSummaryRule = anchorEdge;
  card.dataset.blueprintSummaryRelation = anchorEdge;
  const header = panel.ownerDocument.createElement('header');
  const title = panel.ownerDocument.createElement('strong');
  title.textContent = DESIGNER_UI_TEXT.blueprint.relationSummary(index + 1);
  const status = panel.ownerDocument.createElement('span');
  status.className = 'designer-blueprint-state';
  const enabled = relation.target?.enabled !== false;
  status.dataset.state = enabled ? 'ready' : 'pending';
  status.textContent = enabled
    ? DESIGNER_UI_TEXT.blueprint.enabled
    : DESIGNER_UI_TEXT.blueprint.graph.disabled;
  header.append(title, status);
  const facts = panel.ownerDocument.createElement('dl');
  facts.className = 'designer-blueprint-rule-facts';
  appendDefinition(facts, DESIGNER_UI_TEXT.blueprint.eventType, relation.eventName);
  appendDefinition(
    facts,
    DESIGNER_UI_TEXT.blueprint.triggerCondition,
    relation.target?.kind === 'condition'
      ? conditionSummary(relation.target.condition)
      : DESIGNER_UI_TEXT.blueprint.noCondition,
  );
  appendDefinition(facts, DESIGNER_UI_TEXT.blueprint.relationNode.target, targetLabel(relation));
  const effects = panel.ownerDocument.createElement('div');
  effects.className = 'designer-blueprint-actions';
  const heading = panel.ownerDocument.createElement('strong');
  heading.textContent = DESIGNER_UI_TEXT.blueprint.interactionActions;
  effects.appendChild(heading);
  for (const action of relation.actions) {
    effects.appendChild(renderEffect(panel, action, runtimeContributions));
  }
  if (relation.actions.length === 0) {
    effects.appendChild(blueprintEmpty(panel.ownerDocument, DESIGNER_UI_TEXT.blueprint.noActions));
  }
  card.append(header, facts, effects);
  return card;
}

function targetLabel(relation: DesignerEventEdge): string {
  const target = relation.target;
  if (target === undefined) return relation.edge.to.node;
  if (target.kind === 'component') return target.componentId;
  if (target.kind === 'variable') return target.variableId;
  if (target.kind === 'host') return DESIGNER_UI_TEXT.blueprint.hostNode;
  return target.kind === 'timer' || target.kind === 'condition'
    ? (target.name ?? DESIGNER_UI_TEXT.blueprint.graph.nodeKinds[target.kind])
    : DESIGNER_UI_TEXT.blueprint.graph.nodeKinds[target.kind];
}

function renderEffect(
  panel: HTMLElement,
  relation: DesignerEventEdge['actions'][number],
  runtimeContributions: BaseScreenRuntimeContributionIndex | undefined,
): HTMLElement {
  const row = panel.ownerDocument.createElement('div');
  row.className = 'designer-blueprint-action-row';
  const title = panel.ownerDocument.createElement('strong');
  const value = panel.ownerDocument.createElement('small');
  const action =
    relation.target === undefined
      ? undefined
      : screenBlueprintEdgeAction(relation.edge, relation.target);
  if (action === undefined) {
    title.textContent = DESIGNER_UI_TEXT.blueprint.graph.nodeKinds.condition;
    value.textContent = DESIGNER_UI_TEXT.blueprint.graph.ports.judge ?? '';
  } else if (action.type === 'set-variable') {
    title.textContent = DESIGNER_UI_TEXT.blueprint.setVariableAction(action.variableId);
    value.textContent = expressionSummary(action.value);
  } else if (action.type === 'emit-host-event') {
    title.textContent = DESIGNER_UI_TEXT.blueprint.emitHostEventAction(action.eventName);
    value.textContent = expressionSummary(action.payload);
  } else if (action.type === 'component-visibility') {
    title.textContent = `${DESIGNER_UI_TEXT.blueprint.visibilityAction} · ${action.componentId} · ${action.operation}`;
    value.textContent = `${DESIGNER_UI_TEXT.blueprint.visibilityTransition} · ${action.transition?.effect ?? 'appear'}`;
  } else if (action.type === 'request-variable') {
    title.textContent = `request-variable · ${action.variableId}`;
    value.textContent = DESIGNER_UI_TEXT.blueprint.globalVariables;
  } else if (action.type === 'request-component-data') {
    title.textContent = `request-component-data · ${action.componentId}`;
    value.textContent = DESIGNER_UI_TEXT.blueprint.layers;
  } else if (action.type === 'canvas-visibility') {
    title.textContent = DESIGNER_UI_TEXT.blueprint.canvasAction(
      DESIGNER_UI_TEXT.blueprint.graph.subCanvasPorts.popup[action.operation] ?? action.operation,
      action.canvasId,
    );
    value.textContent = DESIGNER_UI_TEXT.blueprint.canvases;
  } else if (action.type === 'page-navigation') {
    title.textContent =
      DESIGNER_UI_TEXT.blueprint.graph.mainCanvasPorts[action.operation] ?? action.operation;
    value.textContent = DESIGNER_UI_TEXT.blueprint.canvases;
  } else if (action.type === 'request-data') {
    title.textContent = DESIGNER_UI_TEXT.blueprint.graph.nodeKinds['request-data'];
    value.textContent = action.dataSourceId;
  } else if (action.type === 'component-state') {
    title.textContent = `${
      DESIGNER_UI_TEXT.blueprint.graph.ports[
        action.operation === 'set' ? 'set-state' : 'reset-state'
      ] ?? action.operation
    } · ${action.componentId}`;
    value.textContent = action.stateId ?? '';
  } else {
    // 宿主动作由插件声明。已声明显示其清单名，未声明明确标出——
    // 执行侧同样会失败关闭，作者面提前把同一事实讲清楚。
    const declared = readDeclaredAction(runtimeContributions, action.actionId);
    title.textContent =
      declared === undefined
        ? DESIGNER_UI_TEXT.blueprint.hostActionUndeclared(action.actionId)
        : DESIGNER_UI_TEXT.blueprint.hostActionDeclared(declared.name, action.actionId);
    value.textContent = expressionSummary(action.payload);
  }
  row.append(title, value);
  return row;
}

function appendBlueprintGroup(
  panel: HTMLElement,
  titleText: string,
  count: number,
  searchKey: string,
  preferenceContext: string | undefined,
): { readonly body: HTMLElement } {
  const section = panel.ownerDocument.createElement('section');
  section.className = 'designer-blueprint-section';
  section.dataset.inspectorSearchSection = 'true';
  section.dataset.inspectorSearchKey = searchKey;
  section.dataset.inspectorSearchText = titleText;
  if (preferenceContext !== undefined) {
    section.dataset.inspectorPreferenceContext = preferenceContext;
  }
  const details = panel.ownerDocument.createElement('details');
  details.className = 'designer-blueprint-group';
  details.open = true;
  const summary = panel.ownerDocument.createElement('summary');
  summary.className = 'designer-descriptor-group-summary designer-blueprint-group-summary';
  const title = panel.ownerDocument.createElement('span');
  title.textContent = titleText;
  const badge = panel.ownerDocument.createElement('span');
  badge.className = 'designer-blueprint-count';
  badge.textContent = String(count);
  summary.append(title, badge);
  const body = panel.ownerDocument.createElement('div');
  body.className = 'designer-blueprint-group-content';
  details.append(summary, body);
  section.appendChild(details);
  panel.appendChild(section);
  return { body };
}

function appendDefinition(list: HTMLElement, termText: string, valueText: string): void {
  const row = list.ownerDocument.createElement('div');
  const term = list.ownerDocument.createElement('dt');
  term.textContent = termText;
  const value = list.ownerDocument.createElement('dd');
  value.textContent = valueText;
  row.append(term, value);
  list.appendChild(row);
}

function conditionSummary(condition: ScreenBlueprintCondition): string {
  const right = condition.right === undefined ? '' : ` ${expressionSummary(condition.right)}`;
  return `${expressionSummary(condition.left)} ${DESIGNER_UI_TEXT.blueprint.conditionOperator(condition.operator)}${right}`;
}

function expressionSummary(expression: ScreenBlueprintValueExpression): string {
  if (expression.kind === 'literal') {
    return DESIGNER_UI_TEXT.blueprint.literalValue(truncate(JSON.stringify(expression.value)));
  }
  if (expression.kind === 'event-payload') {
    return DESIGNER_UI_TEXT.blueprint.eventPayloadValue(expression.path.join('.'));
  }
  if (expression.kind === 'variable') {
    return DESIGNER_UI_TEXT.blueprint.variableValue(expression.variableId);
  }
  if (expression.kind === 'array') {
    return DESIGNER_UI_TEXT.blueprint.arrayValue(expression.items.length);
  }
  return DESIGNER_UI_TEXT.blueprint.objectValue(Object.keys(expression.properties).length);
}

function truncate(value: string, limit = 48): string {
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;
}

function blueprintEmpty(ownerDocument: Document, text: string): HTMLElement {
  const empty = ownerDocument.createElement('p');
  empty.className = 'designer-blueprint-empty';
  empty.textContent = text;
  return empty;
}

function appendSection(parent: HTMLElement, title: string): HTMLElement {
  const section = parent.ownerDocument.createElement('section');
  section.className = 'designer-inspector-section';
  const heading = parent.ownerDocument.createElement('h3');
  heading.className = 'designer-inspector-section-title';
  heading.textContent = title;
  section.appendChild(heading);
  parent.appendChild(section);
  return section;
}

function createButton(ownerDocument: Document, label: string): HTMLButtonElement {
  return createDesignerButton(ownerDocument, { text: label, tip: label });
}
