import { DependencyCycleError, ValidationError } from './errors.js';

/**
 * Validates that every declared dependency exists and that adding or updating
 * `nodeId -> dependencies` does not introduce a cycle in the dependency graph.
 */
export function validateDependencies(
  kind: string,
  nodeId: string,
  dependencies: readonly string[],
  graph: ReadonlyMap<string, readonly string[]>,
): string[] {
  const uniqueDeps = [...new Set(dependencies)];
  for (const depId of uniqueDeps) {
    if (depId === nodeId) {
      throw new DependencyCycleError(`${kind} ${nodeId} cannot depend on itself.`);
    }
    if (!graph.has(depId)) {
      throw new ValidationError(`Referenced ${kind.toLowerCase()} dependency does not exist: ${depId}`);
    }
  }

  const nextGraph = new Map<string, readonly string[]>(graph);
  nextGraph.set(nodeId, uniqueDeps);

  const visited = new Set<string>();
  const stack = new Set<string>();

  const visit = (currentId: string, trail: string[]): void => {
    if (stack.has(currentId)) {
      const cycleStart = trail.indexOf(currentId);
      const cyclePath = [...trail.slice(cycleStart), currentId].join(' -> ');
      throw new DependencyCycleError(`${kind} dependency cycle detected: ${cyclePath}`);
    }
    if (visited.has(currentId)) return;

    stack.add(currentId);
    const deps = nextGraph.get(currentId) ?? [];
    for (const depId of deps) {
      visit(depId, [...trail, depId]);
    }
    stack.delete(currentId);
    visited.add(currentId);
  };

  visit(nodeId, [nodeId]);
  return uniqueDeps;
}
