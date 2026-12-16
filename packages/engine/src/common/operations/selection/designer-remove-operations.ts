import type { ScreenDocument } from '@base-screen/contracts';
import { buildComponentIndex, type ScreenDocumentCommand } from '@base-screen/core';
import { pruneDesignerBlueprintEntities } from '../blueprint/designer-blueprint-graph.js';

// 删除组件时的级联清理：目标及其全部 descendants 一并纳入移除集合；
// 蓝图里引用被移除组件的节点（连同其连线与布局位置）同步剪除，保证文档在
// fail-closed 校验下依然合法（否则删除会因悬空引用而整体失败）。
// 剪除命令必须排在 remove-components 之前：该命令自身会对候选文档做
// fail-closed 校验，先删组件会先产生悬空引用。
export function removeComponentCommands(
  document: ScreenDocument,
  componentIds: readonly string[],
): readonly ScreenDocumentCommand[] {
  const removed = new Set(removedComponentIds(document, componentIds));
  const removedScopeIds = new Set<string>();
  const removedSubCanvasIds = new Set<string>();
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const scope of document.canvasScopes ?? []) {
      if (removedScopeIds.has(scope.id) || !removed.has(scope.ownerComponentId)) continue;
      removedScopeIds.add(scope.id);
      expanded = true;
      for (const component of document.components) {
        if (rootScopeId(document, component.id) !== scope.id) continue;
        for (const id of removedComponentIds(document, [component.id])) removed.add(id);
      }
      for (const canvas of document.subCanvases ?? []) {
        if (canvas.scopeId === scope.id) removedSubCanvasIds.add(canvas.id);
      }
    }
  }

  const commands: ScreenDocumentCommand[] = [];
  const screenBlueprint = pruneDesignerBlueprintEntities(document.blueprint, {
    componentIds: removed,
    subCanvasIds: removedSubCanvasIds,
  });
  if (screenBlueprint !== document.blueprint) {
    commands.push({ type: 'replace-blueprint', blueprint: screenBlueprint });
  }
  let scopeSetChanged = false;
  const updatedScopes = (document.canvasScopes ?? []).map((scope) => {
    const blueprint = pruneDesignerBlueprintEntities(scope.blueprint ?? { nodes: [], edges: [] }, {
      componentIds: removed,
      subCanvasIds: removedSubCanvasIds,
    });
    const startCanvasId = removedSubCanvasIds.has(scope.startCanvasId ?? '')
      ? (document.subCanvases ?? []).find(
          (canvas) =>
            canvas.scopeId === scope.id &&
            canvas.display === 'page' &&
            !removedSubCanvasIds.has(canvas.id),
        )?.id
      : scope.startCanvasId;
    const blueprintChanged =
      scope.blueprint === undefined
        ? blueprint.nodes.length > 0 || blueprint.edges.length > 0
        : blueprint !== scope.blueprint;
    const startChanged = startCanvasId !== scope.startCanvasId;
    if (!blueprintChanged && !startChanged) return scope;
    scopeSetChanged = true;
    const { blueprint: _previousBlueprint, startCanvasId: _previousStart, ...rest } = scope;
    return {
      ...rest,
      ...(blueprint.nodes.length === 0 && blueprint.edges.length === 0 ? {} : { blueprint }),
      ...(startCanvasId === undefined ? {} : { startCanvasId }),
    };
  });
  if (scopeSetChanged) {
    commands.push({ type: 'replace-canvas-scopes', canvasScopes: updatedScopes });
  }

  const scopeDepth = (scopeId: string, visiting = new Set<string>()): number => {
    if (visiting.has(scopeId)) return 0;
    visiting.add(scopeId);
    const scope = (document.canvasScopes ?? []).find((candidate) => candidate.id === scopeId);
    const owner =
      scope === undefined
        ? undefined
        : document.components.find((item) => item.id === scope.ownerComponentId);
    const parent = owner === undefined ? undefined : rootScopeId(document, owner.id);
    return parent === undefined ? 0 : 1 + scopeDepth(parent, visiting);
  };
  const scopesToRemove = [...(document.canvasScopes ?? [])]
    .filter((scope) => removedScopeIds.has(scope.id))
    .sort((left, right) => scopeDepth(right.id) - scopeDepth(left.id));
  let remainingSubCanvases = [...(document.subCanvases ?? [])];
  // The first scope replacement above may already prune blueprint references.
  // Subsequent removals must build on that preimage rather than reintroducing
  // the original scopes (which can point at components removed in a later step).
  let remainingScopes = [...updatedScopes];
  const alreadyRemovedComponents = new Set<string>();
  for (const scope of scopesToRemove) {
    const roots = document.components.filter(
      (component) =>
        component.parentId === null &&
        component.scopeId === scope.id &&
        !alreadyRemovedComponents.has(component.id),
    );
    if (roots.length > 0) {
      const ids = roots.flatMap((root) => [...removedComponentIds(document, [root.id])]);
      commands.push({ type: 'remove-components', componentIds: roots.map((root) => root.id) });
      for (const id of ids) alreadyRemovedComponents.add(id);
    }
    const nextCanvases = remainingSubCanvases.filter((canvas) => canvas.scopeId !== scope.id);
    if (nextCanvases.length !== remainingSubCanvases.length) {
      commands.push({ type: 'replace-sub-canvases', subCanvases: nextCanvases });
      remainingSubCanvases = nextCanvases;
    }
    const nextScopes = remainingScopes.filter((candidate) => candidate.id !== scope.id);
    if (nextScopes.length !== remainingScopes.length) {
      commands.push({ type: 'replace-canvas-scopes', canvasScopes: nextScopes });
      remainingScopes = nextScopes;
    }
  }
  const remainingTargets = componentIds.filter((id) => !alreadyRemovedComponents.has(id));
  if (remainingTargets.length > 0) {
    commands.push({ type: 'remove-components', componentIds: remainingTargets });
  }
  return commands;
}

function rootScopeId(document: ScreenDocument, componentId: string): string | undefined {
  const component = document.components.find((item) => item.id === componentId);
  if (component === undefined) return undefined;
  let root = component;
  let steps = 0;
  while (root.parentId !== null && steps++ < 256) {
    const parent = document.components.find((item) => item.id === root.parentId);
    if (parent === undefined) return undefined;
    root = parent;
  }
  return root.scopeId;
}

function removedComponentIds(
  document: ScreenDocument,
  componentIds: readonly string[],
): ReadonlySet<string> {
  const removed = new Set<string>();
  const index = buildComponentIndex(document);
  const pending = [...componentIds];
  while (pending.length > 0) {
    const componentId = pending.pop()!;
    if (removed.has(componentId)) {
      continue;
    }
    removed.add(componentId);
    pending.push(...(index.childrenByParent.get(componentId) ?? []));
  }
  return removed;
}
