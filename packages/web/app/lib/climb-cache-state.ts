import { ServerResponse } from 'node:http';

// The route handler, RSC renderer and final response writer have separate
// module graphs. Use the shared Node constructor, like the load guard does.
const key = Symbol.for('boardsesh.climb-cache-state');
const REVALIDATION_GRACE_MS = 15_000;

type ClimbCacheState = {
  generation: number;
  activePurges: number;
  resumeAt: number;
};

function state(): ClimbCacheState {
  const shared = ServerResponse as typeof ServerResponse & { [key]?: ClimbCacheState };
  return (shared[key] ??= { generation: 0, activePurges: 0, resumeAt: 0 });
}

/** Reject a render that started before a real invalidation, even after the pause ends. */
export function getClimbCacheGeneration(): number {
  return state().generation;
}

export function climbCachePaused(): boolean {
  const current = state();
  return current.activePurges > 0 || Date.now() < current.resumeAt;
}

/** Next may finish applying pending tag invalidations after the route returns. */
export async function withClimbCacheInvalidation(purge: () => Promise<boolean>): Promise<boolean> {
  const current = state();
  current.generation++;
  current.activePurges++;
  try {
    return await purge();
  } finally {
    current.activePurges--;
    current.resumeAt = Date.now() + REVALIDATION_GRACE_MS;
  }
}
