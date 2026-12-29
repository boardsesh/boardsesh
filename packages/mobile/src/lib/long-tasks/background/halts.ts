import type { HaltReason, TaskKind } from '@boardsesh/long-tasks';

/**
 * Why each kind is no longer kept running, from the stop until the climber is back in the app. Only the background
 * policy writes it (`policy.ts`), so it is empty with the `long-tasks` flag off. The adapters read it.
 */
export function createHalts() {
  const reasons = new Map<TaskKind, HaltReason>();
  const listeners = new Set<() => void>();
  return {
    of: (kind: TaskKind): HaltReason | null => reasons.get(kind) ?? null,
    set(kind: TaskKind, reason: HaltReason | null): void {
      if ((reasons.get(kind) ?? null) === reason) {
        return;
      }
      if (reason === null) {
        reasons.delete(kind);
      } else {
        reasons.set(kind, reason);
      }
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type Halts = ReturnType<typeof createHalts>;

export const halts = createHalts();
