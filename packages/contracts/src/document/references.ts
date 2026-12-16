import {
  DiagnosticCollector,
  type DiagnosticPhase,
  type DiagnosticSegment,
} from '../diagnostics/collector.js';
import type {
  ScreenBlueprintValueExpression,
  ScreenDocument,
  ScreenValueRef,
} from '../types/document.js';
import { diagnoseDataSourceCycles } from './data-source-order.js';
import { readScreenDocumentDataSources } from './read-data-value.js';

export function validateReferences(
  document: ScreenDocument,
  at: (path: DiagnosticSegment[]) => DiagnosticSegment[],
  collector: DiagnosticCollector,
  phase: DiagnosticPhase,
): boolean {
  let clean = true;
  const idToIndex = new Map<string, number>();
  document.components.forEach((component, index) => {
    if (idToIndex.has(component.id)) {
      collector.add(
        'COMPONENT_ID_DUPLICATE',
        at(['components', index, 'id']),
        phase,
        `Duplicate component id "${truncateKey(component.id)}".`,
      );
      clean = false;
    } else {
      idToIndex.set(component.id, index);
    }
  });
  for (let index = 0; index < document.components.length; index++) {
    const component = document.components[index]!;
    const parentId = component.parentId;
    if (parentId === null) {
      continue;
    }
    if (parentId === component.id) {
      collector.add(
        'COMPONENT_PARENT_SELF',
        at(['components', index, 'parentId']),
        phase,
        'Component parentId must not reference itself.',
      );
      clean = false;
    } else if (!idToIndex.has(parentId)) {
      collector.add(
        'COMPONENT_PARENT_MISSING',
        at(['components', index, 'parentId']),
        phase,
        `Component parentId references unknown id "${truncateKey(parentId)}".`,
      );
      clean = false;
    }
  }
  if (!findParentCycles(document, at, collector, phase)) {
    clean = false;
  }
  // 从画布：id 唯一；`canvasId` 只能写在根组件上，且必须指向已声明的从画布；
  // `belowSubCanvas` 只属于主画布根组件；`startCanvasId` 必须是页面从画布。
  const subCanvasIds = new Set<string>();
  const pageIds = new Set<string>();
  (document.subCanvases ?? []).forEach((subCanvas, index) => {
    if (subCanvasIds.has(subCanvas.id)) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at(['subCanvases', index, 'id']),
        phase,
        `Duplicate sub canvas id "${truncateKey(subCanvas.id)}".`,
      );
      clean = false;
    } else {
      subCanvasIds.add(subCanvas.id);
      if (subCanvas.display === 'page') pageIds.add(subCanvas.id);
    }
  });
  if (document.startCanvasId !== undefined && !pageIds.has(document.startCanvasId)) {
    collector.add(
      'DOCUMENT_FIELD_INVALID',
      at(['startCanvasId']),
      phase,
      'startCanvasId must reference a page sub canvas.',
    );
    clean = false;
  }
  document.components.forEach((component, index) => {
    if (component.belowSubCanvas !== undefined) {
      if (
        component.parentId !== null ||
        component.canvasId !== undefined ||
        component.scopeId !== undefined
      ) {
        collector.add(
          'DOCUMENT_FIELD_INVALID',
          at(['components', index, 'belowSubCanvas']),
          phase,
          'Only root components of the main canvas may declare belowSubCanvas.',
        );
        clean = false;
      }
    }
    if (component.canvasId === undefined) return;
    if (component.parentId !== null) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at(['components', index, 'canvasId']),
        phase,
        'Only root components may declare canvasId; children follow their root.',
      );
      clean = false;
    } else if (!subCanvasIds.has(component.canvasId)) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at(['components', index, 'canvasId']),
        phase,
        `Component references unknown sub canvas id "${truncateKey(component.canvasId)}".`,
      );
      clean = false;
    }
  });
  const names = new Set<string>();
  const variableIds = new Set<string>();
  document.variables.forEach((variable, index) => {
    if (variableIds.has(variable.id)) {
      collector.add(
        'VARIABLE_NAME_DUPLICATE',
        at(['variables', index, 'id']),
        phase,
        `Duplicate variable id "${truncateKey(variable.id)}".`,
      );
      clean = false;
    } else {
      variableIds.add(variable.id);
    }
    if (names.has(variable.name)) {
      collector.add(
        'VARIABLE_NAME_DUPLICATE',
        at(['variables', index, 'name']),
        phase,
        `Duplicate variable name "${truncateKey(variable.name)}".`,
      );
      clean = false;
    } else {
      names.add(variable.name);
    }
  });
  const dataSourceIds = new Set<string>();
  (document.dataSources ?? []).forEach((instance, index) => {
    if (dataSourceIds.has(instance.id)) {
      collector.add(
        'DATA_SOURCE_ID_DUPLICATE',
        at(['dataSources', index, 'id']),
        phase,
        `Duplicate data source id "${truncateKey(instance.id)}".`,
      );
      clean = false;
    } else {
      dataSourceIds.add(instance.id);
    }
  });
  if (
    !validateDataSourceParamReferences(document, variableIds, dataSourceIds, at, collector, phase)
  ) {
    clean = false;
  }
  document.components.forEach((component, componentIndex) => {
    const source = component.dataSource;
    if (source?.type === 'variable' && !variableIds.has(source.variableId)) {
      collector.add(
        'VARIABLE_NAME_INVALID',
        at(['components', componentIndex, 'dataSource', 'variableId']),
        phase,
        `Component data source references unknown variable id "${truncateKey(source.variableId)}".`,
      );
      clean = false;
    }
    if (source?.type !== 'host-resource' && source?.type !== 'dataset') return;
    for (const [parameterName, parameter] of Object.entries(source.params)) {
      if (parameter.kind === 'variable' && !variableIds.has(parameter.variableId)) {
        collector.add(
          'VARIABLE_NAME_INVALID',
          at(['components', componentIndex, 'dataSource', 'params', parameterName, 'variableId']),
          phase,
          `Host resource parameter references unknown variable id "${truncateKey(parameter.variableId)}".`,
        );
        clean = false;
      }
    }
  });
  for (const diagnostic of diagnoseDataSourceCycles(document)) {
    collector.add(diagnostic.code, at([...diagnostic.path]), phase, diagnostic.message);
    clean = false;
  }
  document.components.forEach((component, componentIndex) => {
    if (component.dataValue === undefined || component.dataValue === null) return;
    const valueBase: DiagnosticSegment[] = ['components', componentIndex, 'dataValue'];
    if (
      !validateValueRefTarget(
        component.dataValue,
        valueBase,
        variableIds,
        dataSourceIds,
        at,
        collector,
        phase,
      )
    ) {
      clean = false;
    }
  });
  document.variables.forEach((entry, index) => {
    if ('type' in entry) return;
    const valueBase: DiagnosticSegment[] = ['variables', index, 'value'];
    if (
      !validateValueRefTarget(
        entry.value,
        valueBase,
        variableIds,
        dataSourceIds,
        at,
        collector,
        phase,
      )
    ) {
      clean = false;
    }
  });
  // 组件状态的判定取值：变量 / 数据源 / 按行查找的变量必须已声明。
  document.components.forEach((component, componentIndex) => {
    const input = component.states?.judge?.input;
    if (input === undefined) return;
    const base: DiagnosticSegment[] = ['components', componentIndex, 'states', 'judge', 'input'];
    if (input.kind === 'variable' && !variableIds.has(input.variableId)) {
      collector.add(
        'VARIABLE_NAME_INVALID',
        at([...base, 'variableId']),
        phase,
        `State judge references unknown variable id "${truncateKey(input.variableId)}".`,
      );
      clean = false;
    }
    if (input.kind !== 'data-source-field') return;
    if (!dataSourceIds.has(input.dataSourceId)) {
      collector.add(
        'VALUE_REF_TARGET_MISSING',
        at([...base, 'dataSourceId']),
        phase,
        `State judge references unknown data source id "${truncateKey(input.dataSourceId)}".`,
      );
      clean = false;
    }
    const equals = input.where?.equals;
    if (equals?.kind === 'variable' && !variableIds.has(equals.variableId)) {
      collector.add(
        'VARIABLE_NAME_INVALID',
        at([...base, 'where', 'equals', 'variableId']),
        phase,
        `State row match references unknown variable id "${truncateKey(equals.variableId)}".`,
      );
      clean = false;
    }
  });
  document.blueprint.nodes.forEach((node, index) => {
    const base: DiagnosticSegment[] = ['blueprint', 'nodes', index];
    if (node.kind === 'component' && !idToIndex.has(node.componentId)) {
      collector.add(
        'COMPONENT_PARENT_MISSING',
        at([...base, 'componentId']),
        phase,
        `Blueprint node references unknown component id "${truncateKey(node.componentId)}".`,
      );
      clean = false;
    } else if (node.kind === 'sub-canvas' && !subCanvasIds.has(node.canvasId)) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at([...base, 'canvasId']),
        phase,
        `Blueprint node references unknown sub canvas id "${truncateKey(node.canvasId)}".`,
      );
      clean = false;
    } else if (node.kind === 'variable' && !variableIds.has(node.variableId)) {
      collector.add(
        'VARIABLE_NAME_INVALID',
        at([...base, 'variableId']),
        phase,
        `Blueprint node references unknown variable id "${truncateKey(node.variableId)}".`,
      );
      clean = false;
    } else if (node.kind === 'request-data') {
      clean = validateRequestDataNode(
        document,
        node,
        base,
        variableIds,
        at,
        collector,
        phase,
      ) && clean;
    } else if (node.kind === 'condition') {
      clean =
        validateExpressionVariables(
          node.condition.left,
          variableIds,
          [...base, 'condition', 'left'],
          at,
          collector,
          phase,
        ) && clean;
      if (node.condition.right !== undefined) {
        clean =
          validateExpressionVariables(
            node.condition.right,
            variableIds,
            [...base, 'condition', 'right'],
            at,
            collector,
            phase,
          ) && clean;
      }
    }
  });
  // 组件状态锚点：只在组件声明了状态时可用；`set-state` 的目标状态必须存在。
  const blueprintNodes = new Map(document.blueprint.nodes.map((node) => [node.id, node]));
  document.blueprint.edges.forEach((edge, index) => {
    if (edge.kind !== 'flow') return;
    const ends = [
      { end: 'from' as const, ref: edge.from, statePort: edge.from.port === 'state-changed' },
      {
        end: 'to' as const,
        ref: edge.to,
        statePort: edge.to.port === 'set-state' || edge.to.port === 'reset-state',
      },
    ];
    for (const { end, ref, statePort } of ends) {
      if (!statePort) continue;
      const node = blueprintNodes.get(ref.node);
      if (node?.kind !== 'component') continue;
      const componentIndex = idToIndex.get(node.componentId);
      const states =
        componentIndex === undefined ? undefined : document.components[componentIndex]!.states;
      if (states === undefined) {
        collector.add(
          'DOCUMENT_FIELD_INVALID',
          at(['blueprint', 'edges', index, end, 'port']),
          phase,
          `Component "${truncateKey(node.componentId)}" has no states for port "${ref.port}".`,
        );
        clean = false;
      } else if (
        end === 'to' &&
        edge.stateId !== undefined &&
        !states.items.some((state) => state.id === edge.stateId)
      ) {
        collector.add(
          'DOCUMENT_FIELD_INVALID',
          at(['blueprint', 'edges', index, 'stateId']),
          phase,
          `Component "${truncateKey(node.componentId)}" has no state "${truncateKey(edge.stateId)}".`,
        );
        clean = false;
      }
    }
  });
  document.blueprint.edges.forEach((edge, index) => {
    if (edge.kind !== 'flow') return;
    for (const field of ['value', 'payload'] as const) {
      const expression = edge[field];
      if (expression === undefined) continue;
      clean =
        validateExpressionVariables(
          expression,
          variableIds,
          ['blueprint', 'edges', index, field],
          at,
          collector,
          phase,
        ) && clean;
    }
  });
  clean = validateCanvasScopeReferences(document, at, collector, phase) && clean;
  clean = validateSubCanvasBlueprintReferences(document, at, collector, phase) && clean;
  return clean;
}

function validateSubCanvasBlueprintReferences(
  document: ScreenDocument,
  at: (path: DiagnosticSegment[]) => DiagnosticSegment[],
  collector: DiagnosticCollector,
  phase: DiagnosticPhase,
): boolean {
  let clean = true;
  const components = new Map(
    document.components.map((component, index) => [component.id, { component, index }]),
  );
  const canvases = new Map(
    (document.subCanvases ?? []).map((canvas, index) => [canvas.id, { canvas, index }]),
  );
  const variables = new Set(document.variables.map((variable) => variable.id));
  const componentCanvasCache = new Map<string, string | undefined>();
  const componentCanvasOf = (componentId: string): string | undefined => {
    if (componentCanvasCache.has(componentId)) return componentCanvasCache.get(componentId);
    const chain: string[] = [];
    const visited = new Set<string>();
    let current = components.get(componentId)?.component;
    while (current !== undefined && !visited.has(current.id)) {
      visited.add(current.id);
      chain.push(current.id);
      if (current.parentId === null) break;
      current = components.get(current.parentId)?.component;
    }
    const rootId = current?.id;
    const canvasId = current?.canvasId;
    for (const id of chain) componentCanvasCache.set(id, canvasId);
    if (rootId === undefined) return undefined;
    return canvasId;
  };
  for (const [canvasIndex, canvas] of (document.subCanvases ?? []).entries()) {
    const blueprint = canvas.blueprint;
    if (blueprint === undefined) continue;
    const nodeById = new Map(blueprint.nodes.map((node) => [node.id, node]));
    for (const [nodeIndex, node] of blueprint.nodes.entries()) {
      const base = ['subCanvases', canvasIndex, 'blueprint', 'nodes', nodeIndex] as const;
      if (node.kind === 'component') {
        const target = components.get(node.componentId);
        if (target === undefined) {
          collector.add(
            'COMPONENT_PARENT_MISSING',
            at([...base, 'componentId']),
            phase,
            `Blueprint node references unknown component id "${truncateKey(node.componentId)}".`,
          );
          clean = false;
        } else if (componentCanvasOf(node.componentId) !== canvas.id) {
          collector.add(
            'DOCUMENT_FIELD_INVALID',
            at([...base, 'componentId']),
            phase,
            'A canvas-target blueprint may only reference components placed on its own target.',
          );
          clean = false;
        }
      } else if (node.kind === 'sub-canvas') {
        const target = canvases.get(node.canvasId)?.canvas;
        if (target === undefined) {
          collector.add(
            'DOCUMENT_FIELD_INVALID',
            at([...base, 'canvasId']),
            phase,
            `Blueprint node references unknown sub canvas id "${truncateKey(node.canvasId)}".`,
          );
          clean = false;
        } else if (target.scopeId !== canvas.scopeId) {
          collector.add(
            'DOCUMENT_FIELD_INVALID',
            at([...base, 'canvasId']),
            phase,
            'A canvas-target blueprint may only navigate targets in the same legacy scope.',
          );
          clean = false;
        }
      } else if (node.kind === 'variable' && !variables.has(node.variableId)) {
        collector.add(
          'VARIABLE_NAME_INVALID',
          at([...base, 'variableId']),
          phase,
          `Blueprint node references unknown variable id "${truncateKey(node.variableId)}".`,
        );
        clean = false;
      } else if (node.kind === 'request-data') {
        clean = validateRequestDataNode(
          document,
          node,
          base,
          variables,
          at,
          collector,
          phase,
        ) && clean;
      } else if (node.kind === 'condition') {
        clean =
          validateExpressionVariables(
            node.condition.left,
            variables,
            [...base, 'condition', 'left'],
            at,
            collector,
            phase,
          ) && clean;
        if (node.condition.right !== undefined) {
          clean =
            validateExpressionVariables(
              node.condition.right,
              variables,
              [...base, 'condition', 'right'],
              at,
              collector,
              phase,
            ) && clean;
        }
      }
    }
    for (const [edgeIndex, edge] of blueprint.edges.entries()) {
      if (edge.kind !== 'flow') continue;
      const expressions = ['value', 'payload'] as const;
      for (const field of expressions) {
        const expression = edge[field];
        if (expression === undefined) continue;
        clean =
          validateExpressionVariables(
            expression,
            variables,
            ['subCanvases', canvasIndex, 'blueprint', 'edges', edgeIndex, field],
            at,
            collector,
            phase,
          ) && clean;
      }
      for (const endpoint of ['from', 'to'] as const) {
        const ref = edge[endpoint];
        const statePort =
          endpoint === 'from'
            ? ref.port === 'state-changed'
            : ref.port === 'set-state' || ref.port === 'reset-state';
        if (!statePort) continue;
        const node = nodeById.get(ref.node);
        if (node?.kind !== 'component') continue;
        const states = components.get(node.componentId)?.component.states;
        if (states === undefined) {
          collector.add(
            'DOCUMENT_FIELD_INVALID',
            at(['subCanvases', canvasIndex, 'blueprint', 'edges', edgeIndex, endpoint, 'port']),
            phase,
            `Component "${truncateKey(node.componentId)}" has no states for port "${ref.port}".`,
          );
          clean = false;
        } else if (
          endpoint === 'to' &&
          edge.stateId !== undefined &&
          !states.items.some((state) => state.id === edge.stateId)
        ) {
          collector.add(
            'DOCUMENT_FIELD_INVALID',
            at(['subCanvases', canvasIndex, 'blueprint', 'edges', edgeIndex, 'stateId']),
            phase,
            `Component "${truncateKey(node.componentId)}" has no state "${truncateKey(edge.stateId)}".`,
          );
          clean = false;
        }
      }
    }
  }
  return clean;
}

function validateCanvasScopeReferences(
  document: ScreenDocument,
  at: (path: DiagnosticSegment[]) => DiagnosticSegment[],
  collector: DiagnosticCollector,
  phase: DiagnosticPhase,
): boolean {
  let clean = true;
  const scopes = document.canvasScopes ?? [];
  const variableIds = new Set(document.variables.map((variable) => variable.id));
  const scopeById = new Map(scopes.map((scope, index) => [scope.id, { scope, index }]));
  const componentById = new Map(
    document.components.map((component, index) => [component.id, { component, index }]),
  );
  const subCanvasById = new Map(
    (document.subCanvases ?? []).map((canvas, index) => [canvas.id, { canvas, index }]),
  );
  const componentScope = new Map<string, string | undefined>();
  const rootComponentCache = new Map<string, ScreenDocument['components'][number]>();
  const rootComponentOf = (
    component: ScreenDocument['components'][number],
  ): ScreenDocument['components'][number] => {
    const chain: ScreenDocument['components'][number][] = [];
    const visited = new Set<string>();
    let current = component;
    while (!rootComponentCache.has(current.id) && !visited.has(current.id)) {
      visited.add(current.id);
      chain.push(current);
      if (current.parentId === null) break;
      const parent = componentById.get(current.parentId)?.component;
      if (parent === undefined) break;
      current = parent;
    }
    const root = rootComponentCache.get(current.id) ?? current;
    rootComponentCache.set(root.id, root);
    for (const item of chain) rootComponentCache.set(item.id, root);
    return root;
  };
  for (const component of document.components) {
    const root = rootComponentOf(component);
    componentScope.set(component.id, root.scopeId);
    if (component.parentId !== null && component.scopeId !== undefined) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at(['components', componentById.get(component.id)!.index, 'scopeId']),
        phase,
        'Only root components may declare scopeId; children inherit their root scope.',
      );
      clean = false;
    }
    if (root.id === component.id && root.scopeId !== undefined && !scopeById.has(root.scopeId)) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at(['components', componentById.get(component.id)!.index, 'scopeId']),
        phase,
        `Component references unknown canvas scope id "${truncateKey(root.scopeId)}".`,
      );
      clean = false;
    }
  }

  const parentScope = new Map<string, string | undefined>();
  const scopeByOwner = new Map<string, string>();
  scopes.forEach((scope, index) => {
    const base = ['canvasScopes', index] as const;
    if (scopeById.get(scope.id)?.index !== index) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at([...base, 'id']),
        phase,
        `Duplicate canvas scope id "${truncateKey(scope.id)}".`,
      );
      clean = false;
    }
    const previousScopeId = scopeByOwner.get(scope.ownerComponentId);
    if (previousScopeId !== undefined && previousScopeId !== scope.id) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at([...base, 'ownerComponentId']),
        phase,
        'A component may own only one canvas scope.',
      );
      clean = false;
    } else {
      scopeByOwner.set(scope.ownerComponentId, scope.id);
    }
    const owner = componentById.get(scope.ownerComponentId)?.component;
    if (owner === undefined) {
      collector.add(
        'COMPONENT_PARENT_MISSING',
        at([...base, 'ownerComponentId']),
        phase,
        `Canvas scope owner references unknown component id "${truncateKey(scope.ownerComponentId)}".`,
      );
      clean = false;
      return;
    }
    if (owner.parentId !== null) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at([...base, 'ownerComponentId']),
        phase,
        'A canvas scope must be anchored to a root component.',
      );
      clean = false;
    }
    const containingScope = componentScope.get(scope.ownerComponentId);
    if (containingScope !== undefined && !scopeById.has(containingScope)) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at([...base, 'ownerComponentId']),
        phase,
        'Canvas scope owner belongs to an unknown parent scope.',
      );
      clean = false;
    }
    if (containingScope === scope.id) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at([...base, 'ownerComponentId']),
        phase,
        'A canvas scope cannot be anchored inside itself.',
      );
      clean = false;
    }
    parentScope.set(scope.id, containingScope);
  });
  const complete = new Set<string>();
  for (const id of scopeById.keys()) {
    const visiting = new Set<string>();
    let current: string | undefined = id;
    while (current !== undefined && scopeById.has(current) && !complete.has(current)) {
      if (visiting.has(current)) {
        const index = scopeById.get(current)!.index;
        collector.add(
          'DOCUMENT_FIELD_INVALID',
          at(['canvasScopes', index, 'ownerComponentId']),
          phase,
          'Canvas scope ownership contains a cycle.',
        );
        clean = false;
        break;
      }
      visiting.add(current);
      current = parentScope.get(current);
    }
    for (const visited of visiting) complete.add(visited);
  }

  const canvasScopeById = new Map<string, string | undefined>();
  (document.subCanvases ?? []).forEach((canvas, index) => {
    canvasScopeById.set(canvas.id, canvas.scopeId);
    if (canvas.scopeId !== undefined && !scopeById.has(canvas.scopeId)) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at(['subCanvases', index, 'scopeId']),
        phase,
        `Sub canvas references unknown canvas scope id "${truncateKey(canvas.scopeId)}".`,
      );
      clean = false;
    }
  });
  for (const { component, index } of componentById.values()) {
    if (component.parentId !== null || component.canvasId === undefined) continue;
    const target = subCanvasById.get(component.canvasId);
    if (target === undefined) continue;
    if (target.canvas.scopeId !== component.scopeId) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at(['components', index, 'canvasId']),
        phase,
        'Component canvasId must reference a sub canvas in the same scope.',
      );
      clean = false;
    }
  }
  for (const [scopeId, { scope, index }] of scopeById) {
    if (scope.startCanvasId !== undefined) {
      const start = subCanvasById.get(scope.startCanvasId)?.canvas;
      if (start?.display !== 'page' || start.scopeId !== scopeId) {
        collector.add(
          'DOCUMENT_FIELD_INVALID',
          at(['canvasScopes', index, 'startCanvasId']),
          phase,
          'startCanvasId must reference a page in the same canvas scope.',
        );
        clean = false;
      }
    }
    for (const [nodeIndex, node] of (scope.blueprint?.nodes ?? []).entries()) {
      const base = ['canvasScopes', index, 'blueprint', 'nodes', nodeIndex] as const;
      if (node.kind === 'component' && componentScope.get(node.componentId) !== scopeId) {
        collector.add(
          'DOCUMENT_FIELD_INVALID',
          at([...base, 'componentId']),
          phase,
          'A scoped blueprint may only reference components in its own scope.',
        );
        clean = false;
      }
      if (node.kind === 'sub-canvas' && canvasScopeById.get(node.canvasId) !== scopeId) {
        collector.add(
          'DOCUMENT_FIELD_INVALID',
          at([...base, 'canvasId']),
          phase,
          'A scoped blueprint may only reference sub canvases in its own scope.',
        );
        clean = false;
      }
      if (node.kind === 'request-data') {
        clean = validateRequestDataNode(
          document,
          node,
          base,
          variableIds,
          at,
          collector,
          phase,
        ) && clean;
      }
    }
  }
  for (const [nodeIndex, node] of document.blueprint.nodes.entries()) {
    if (node.kind === 'component' && componentScope.get(node.componentId) !== undefined) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at(['blueprint', 'nodes', nodeIndex, 'componentId']),
        phase,
        'The screen blueprint may only reference components in the screen scope.',
      );
      clean = false;
    }
    if (node.kind === 'sub-canvas' && canvasScopeById.get(node.canvasId) !== undefined) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at(['blueprint', 'nodes', nodeIndex, 'canvasId']),
        phase,
        'The screen blueprint may only reference sub canvases in the screen scope.',
      );
      clean = false;
    }
  }
  return clean;
}

function validateRequestDataNode(
  document: ScreenDocument,
  node: Extract<ScreenDocument['blueprint']['nodes'][number], { readonly kind: 'request-data' }>,
  base: readonly DiagnosticSegment[],
  variableIds: ReadonlySet<string>,
  at: (path: DiagnosticSegment[]) => DiagnosticSegment[],
  collector: DiagnosticCollector,
  phase: DiagnosticPhase,
): boolean {
  let clean = true;
  const source =
    node.dataSourceId === undefined
      ? undefined
      : readScreenDocumentDataSources(document).find((candidate) => candidate.id === node.dataSourceId);
  if (node.dataSourceId !== undefined && source === undefined) {
    collector.add(
      'DOCUMENT_FIELD_INVALID',
      at([...base, 'dataSourceId']),
      phase,
      `Blueprint request node references unknown data source id "${truncateKey(node.dataSourceId)}".`,
    );
    clean = false;
  } else if (
    source !== undefined &&
    source.source.kind !== 'dataset' &&
    source.source.kind !== 'host-resource'
  ) {
    collector.add(
      'DOCUMENT_FIELD_INVALID',
      at([...base, 'dataSourceId']),
      phase,
      'Blueprint request nodes require a dataset or host-resource data source.',
    );
    clean = false;
  }
  for (const [name, expression] of Object.entries(node.parameters ?? {})) {
    if (source !== undefined && !Object.hasOwn(source.params, name)) {
      collector.add(
        'DOCUMENT_FIELD_INVALID',
        at([...base, 'parameters', name]),
        phase,
        `Blueprint request parameter "${truncateKey(name)}" is not declared by the data source.`,
      );
      clean = false;
    }
    clean = validateExpressionVariables(
      expression,
      variableIds,
      [...base, 'parameters', name],
      at,
      collector,
      phase,
    ) && clean;
  }
  return clean;
}
/**
 * 数据源实例参数的目标判定：缺失目标、自引用。
 *
 * 自引用先判，避免它同时被当成「长度为 1 的环」重复报告；跨实例成环由
 * `diagnoseDataSourceCycles` 单独产出，路径口径见该函数的注释。
 */
function validateDataSourceParamReferences(
  document: ScreenDocument,
  variableIds: ReadonlySet<string>,
  dataSourceIds: ReadonlySet<string>,
  at: (path: DiagnosticSegment[]) => DiagnosticSegment[],
  collector: DiagnosticCollector,
  phase: DiagnosticPhase,
): boolean {
  let clean = true;
  (document.dataSources ?? []).forEach((instance, index) => {
    for (const [parameterName, parameter] of Object.entries(instance.params)) {
      if (parameter.kind === 'variable') {
        if (!variableIds.has(parameter.variableId)) {
          collector.add(
            'VALUE_REF_TARGET_MISSING',
            at(['dataSources', index, 'params', parameterName, 'variableId']),
            phase,
            `Data source parameter references unknown variable id "${truncateKey(parameter.variableId)}".`,
          );
          clean = false;
        }
        continue;
      }
      if (parameter.kind !== 'data-source-field') continue;
      if (parameter.dataSourceId === instance.id) {
        collector.add(
          'DATA_SOURCE_PARAM_SELF_REFERENCE',
          at(['dataSources', index, 'params', parameterName, 'dataSourceId']),
          phase,
          'Data source parameter must not reference its own data source.',
        );
        clean = false;
        continue;
      }
      if (!dataSourceIds.has(parameter.dataSourceId)) {
        collector.add(
          'VALUE_REF_TARGET_MISSING',
          at(['dataSources', index, 'params', parameterName, 'dataSourceId']),
          phase,
          `Data source parameter references unknown data source id "${truncateKey(parameter.dataSourceId)}".`,
        );
        clean = false;
      }
    }
  });
  return clean;
}

/** 取值引用的目标存在性判定（形状已由 `validateValueRef` 保证）。 */
function validateValueRefTarget(
  ref: ScreenValueRef,
  base: DiagnosticSegment[],
  variableIds: ReadonlySet<string>,
  dataSourceIds: ReadonlySet<string>,
  at: (path: DiagnosticSegment[]) => DiagnosticSegment[],
  collector: DiagnosticCollector,
  phase: DiagnosticPhase,
): boolean {
  switch (ref.kind) {
    case 'inline':
      return true;
    case 'variable':
      if (variableIds.has(ref.variableId)) return true;
      collector.add(
        'VALUE_REF_TARGET_MISSING',
        at([...base, 'variableId']),
        phase,
        `Value reference points at unknown variable id "${truncateKey(ref.variableId)}".`,
      );
      return false;
    default:
      if (dataSourceIds.has(ref.dataSourceId)) return true;
      collector.add(
        'VALUE_REF_TARGET_MISSING',
        at([...base, 'dataSourceId']),
        phase,
        `Value reference points at unknown data source id "${truncateKey(ref.dataSourceId)}".`,
      );
      return false;
  }
}

function validateExpressionVariables(
  expression: ScreenBlueprintValueExpression,
  variableIds: ReadonlySet<string>,
  base: DiagnosticSegment[],
  at: (path: DiagnosticSegment[]) => DiagnosticSegment[],
  collector: DiagnosticCollector,
  phase: DiagnosticPhase,
): boolean {
  if (expression.kind === 'variable') {
    if (variableIds.has(expression.variableId)) return true;
    collector.add(
      'VARIABLE_NAME_INVALID',
      at([...base, 'variableId']),
      phase,
      `Blueprint expression references unknown variable id "${truncateKey(expression.variableId)}".`,
    );
    return false;
  }
  if (expression.kind === 'array') {
    return expression.items.every((item, index) =>
      validateExpressionVariables(
        item,
        variableIds,
        [...base, 'items', index],
        at,
        collector,
        phase,
      ),
    );
  }
  if (expression.kind === 'object') {
    return Object.entries(expression.properties).every(([key, value]) =>
      validateExpressionVariables(
        value,
        variableIds,
        [...base, 'properties', key],
        at,
        collector,
        phase,
      ),
    );
  }
  return true;
}

function findParentCycles(
  document: ScreenDocument,
  at: (path: DiagnosticSegment[]) => DiagnosticSegment[],
  collector: DiagnosticCollector,
  phase: DiagnosticPhase,
): boolean {
  const parentOf = new Map<string, string | null>();
  const idToIndex = new Map<string, number>();
  document.components.forEach((component, index) => {
    parentOf.set(component.id, component.parentId);
    idToIndex.set(component.id, index);
  });
  const processed = new Set<string>();
  let clean = true;
  for (const start of document.components) {
    if (processed.has(start.id)) {
      continue;
    }
    const position = new Map<string, number>();
    const walk: string[] = [];
    const walked = new Set<string>([start.id]);
    let current: string | null = start.id;
    let cycleFound = false;
    while (current !== null) {
      if (processed.has(current)) {
        break;
      }
      const atPosition = position.get(current);
      if (atPosition !== undefined) {
        const cycle = walk.slice(atPosition);
        let minIndex = Infinity;
        for (const id of cycle) {
          minIndex = Math.min(minIndex, idToIndex.get(id) ?? Infinity);
        }
        collector.add(
          'COMPONENT_PARENT_CYCLE',
          at(['components', minIndex, 'parentId']),
          phase,
          'Component parent graph contains a cycle.',
        );
        for (const id of walked) {
          processed.add(id);
        }
        clean = false;
        cycleFound = true;
        break;
      }
      if (!parentOf.has(current)) {
        break;
      }
      const parent = parentOf.get(current);
      if (parent === undefined || parent === null || parent === current) {
        break;
      }
      position.set(current, walk.length);
      walk.push(current);
      walked.add(current);
      current = parent;
    }
    if (!cycleFound) {
      for (const id of walked) {
        processed.add(id);
      }
    }
  }
  return clean;
}

function truncateKey(key: string): string {
  return key.length > 128 ? `${key.slice(0, 128)}…` : key;
}
