import type { TaskKind } from '@boardsesh/long-tasks';

/**
 * Which kinds are on the system's card now, or ask for it. Such a kind tells how its work ended itself (`notices` of its
 * `BackgroundKind`), so the general notice leaves it alone. Only the background policy says it (`policy.ts`), so there
 * are none with the `long-tasks` flag off.
 */
export function createCardKinds() {
  let read: ((kind: TaskKind) => boolean) | null = null;
  return {
    has: (kind: TaskKind): boolean => read?.(kind) ?? false,
    readWith(next: ((kind: TaskKind) => boolean) | null): void {
      read = next;
    },
  };
}
export type CardKinds = ReturnType<typeof createCardKinds>;

export const cardKinds = createCardKinds();
