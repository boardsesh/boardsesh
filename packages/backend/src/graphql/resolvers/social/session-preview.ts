import type { SessionDetail, SessionDetailTick } from '@boardsesh/shared-schema';

/** Use only the already-authorized session. Ties keep the order on the session screen. */
export function previewGrades({ ticks }: Pick<SessionDetail, 'ticks'>) {
  let best: SessionDetailTick | undefined;
  let bestSend: SessionDetailTick | undefined;
  for (const tick of ticks) {
    if (tick.difficulty == null) {
      continue;
    }
    if (!best || tick.difficulty > (best.difficulty ?? -1)) {
      best = tick;
    }
    if (
      (tick.status === 'send' || tick.status === 'flash') &&
      (!bestSend || tick.difficulty > (bestSend.difficulty ?? -1))
    ) {
      bestSend = tick;
    }
  }
  return [...new Set([bestSend, best])].flatMap((tick) =>
    tick && tick.difficulty != null
      ? [
          {
            boardType: tick.boardType,
            angle: tick.angle,
            status: tick.status,
            difficulty: tick.difficulty,
            difficultyName: tick.difficultyName,
          },
        ]
      : [],
  );
}

export const previewNames = ({ participants }: Pick<SessionDetail, 'participants'>) =>
  participants.map((person) => person.displayName ?? null);
