import type { ScreenComponentNode, ScreenDocument } from '@base-screen/contracts';
import type { ScreenDocumentCommand, ScreenDocumentTransaction } from '@base-screen/core';
import { nextMaterialComponentZIndex } from './material-component/material-component.js';
import { hasSelectedAncestor } from './selection/designer-selection.js';

export interface BaseScreenClipboard {
  readonly components: readonly ScreenComponentNode[];
}

export function createClipboard(
  document: ScreenDocument,
  componentIds: readonly string[],
): BaseScreenClipboard | null {
  const selected = new Set(componentIds);
  const copiedRoots = document.components.filter(
    (component) =>
      selected.has(component.id) && !hasSelectedAncestor(document, selected, component.id),
  );
  if (copiedRoots.length === 0) {
    return null;
  }
  const copiedIds = new Set<string>();
  const queue = copiedRoots.map((component) => component.id);
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (copiedIds.has(id)) {
      continue;
    }
    copiedIds.add(id);
    for (const child of document.components) {
      if (child.parentId === id) {
        queue.push(child.id);
      }
    }
  }
  return { components: document.components.filter((component) => copiedIds.has(component.id)) };
}

/**
 * 粘贴事务：复制整棵子树并重写 id / 内部 parentId；被复制的根节点按 offset 平移。
 * `renameRoot` 由调用方注入（用户可见文案归 UI 层），用于给副本根节点起可区分的名字。
 */
export function createPasteTransaction(
  document: ScreenDocument,
  clipboard: BaseScreenClipboard,
  offset: { readonly x: number; readonly y: number },
  renameRoot?: (name: string) => string,
): ScreenDocumentTransaction {
  const existingIds = new Set(document.components.map((component) => component.id));
  const copiedIds = new Set(clipboard.components.map((component) => component.id));
  // 粘贴出来的根节点是新图层，统一抬到所有现有图层之上，并保持副本之间的原有叠放顺序。
  const rootZIndexes = new Map<string, number>();
  const copiedRoots = clipboard.components
    .filter((component) => component.parentId === null || !copiedIds.has(component.parentId))
    .sort((left, right) => left.zIndex - right.zIndex);
  const topZIndex = nextMaterialComponentZIndex(document);
  copiedRoots.forEach((root, position) => rootZIndexes.set(root.id, topZIndex + position));
  const idMap = new Map<string, string>();
  for (const component of clipboard.components) {
    const id = nextCopiedId(existingIds, component.id);
    existingIds.add(id);
    idMap.set(component.id, id);
  }
  const pending = new Map(clipboard.components.map((component) => [component.id, component]));
  const commands: ScreenDocumentCommand[] = [];
  while (pending.size > 0) {
    let progressed = false;
    for (const [id, component] of pending) {
      if (
        component.parentId !== null &&
        copiedIds.has(component.parentId) &&
        pending.has(component.parentId)
      ) {
        continue;
      }
      const isRoot = component.parentId === null || !copiedIds.has(component.parentId);
      commands.push({
        type: 'add-component',
        component: {
          ...component,
          id: idMap.get(id)!,
          name: isRoot && renameRoot !== undefined ? renameRoot(component.name) : component.name,
          parentId:
            component.parentId === null || !copiedIds.has(component.parentId)
              ? null
              : idMap.get(component.parentId)!,
          position: offsetPosition(component, copiedIds, offset),
          ...(isRoot ? { zIndex: rootZIndexes.get(component.id)! } : {}),
        },
      });
      pending.delete(id);
      progressed = true;
    }
    if (!progressed) {
      return { commands: [] };
    }
  }
  return { commands };
}

function offsetPosition(
  component: ScreenComponentNode,
  copiedIds: ReadonlySet<string>,
  offset: { readonly x: number; readonly y: number },
): { readonly x: number; readonly y: number } {
  const isCopiedRoot = component.parentId === null || !copiedIds.has(component.parentId);
  return {
    x: clampCoordinate(component.position.x + (isCopiedRoot ? offset.x : 0)),
    y: clampCoordinate(component.position.y + (isCopiedRoot ? offset.y : 0)),
  };
}

function nextCopiedId(existingIds: ReadonlySet<string>, sourceId: string): string {
  const base = sourceId.replace(/[^A-Za-z0-9]+/g, '-');
  let index = 1;
  while (existingIds.has(`${base}-copy-${index}`)) {
    index++;
  }
  return `${base}-copy-${index}`;
}

function clampCoordinate(value: number): number {
  return Math.max(-1_000_000, Math.min(1_000_000, value));
}
