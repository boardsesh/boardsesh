import type { BoardName } from '@boardsesh/shared-schema';
import type { AscentStatusValue } from '../lib/ascent-status-utils';
import { useAscentStatus } from './use-ascent-status';

/** The climb a Mirror button speaks for. `null` draws no badge: the switch is off or the board cannot mirror. */
export type MirrorBadgeTarget = {
  boardName: BoardName;
  climbUuid: string;
  angle: number;
  holdsRevisionNumber: number | null;
};

const NO_CLIMB = '';

/**
 * The mirror direction's best result at the target's angle, for the badge on a
 * Mirror button: flash, send or attempt, or null while the mirror is untried.
 * Reads the same indexed climb/angle lookup and holds rule as the climb rows'
 * status glyphs (`useAscentStatus`), so the button and the row never disagree.
 */
export function useMirrorBadgeStatus(target: MirrorBadgeTarget | null): AscentStatusValue | null {
  const status = useAscentStatus(
    target?.climbUuid ?? NO_CLIMB,
    target?.angle ?? 0,
    true,
    target?.holdsRevisionNumber ?? null,
    target?.boardName,
  );
  return target ? status : null;
}
