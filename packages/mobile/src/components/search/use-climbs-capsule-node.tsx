import { useMemo, type ReactNode } from 'react';
import { useActiveBoardCompCapsule } from '../comp-climber/use-active-board-comp-capsule';
import { BoardHeldCapsule } from '../queue-control/BoardHeldCapsule';
import { WallStatusCapsule } from '../queue-control/WallStatusCapsule';
import type { ClimbsHeaderCapsule, TrustedWallClimb } from './climbs-header-capsule';

type WallPresentation = { kind: 'live' } | { kind: 'history'; ageLabel: string; ageByline: string };

/** The settled capsule ClimbTopChrome resolved, with the wall capsule's live/history skin. */
export type ResolvedClimbsCapsule =
  | { kind: 'held'; wall: TrustedWallClimb | null }
  | { kind: 'wall'; wall: TrustedWallClimb; presentation: WallPresentation }
  | Exclude<ClimbsHeaderCapsule, null>
  | null;

/**
 * The node in the Climbs header's centre slot: the held or "On the wall"
 * capsule when the wall has something to say, else the board's comp lead-up
 * (epic #8916, slice 7), else nothing, so the large title stays.
 */
export function useClimbsCapsuleNode({
  headerCapsule,
  boardName,
  ledless,
  onDismissWall,
}: {
  headerCapsule: ResolvedClimbsCapsule;
  boardName: string | null | undefined;
  ledless: boolean;
  onDismissWall: (occurrenceKey: string) => void;
}): ReactNode | undefined {
  const compCapsule = useActiveBoardCompCapsule();
  return useMemo(() => {
    if (headerCapsule === null) {
      return compCapsule;
    }
    if (headerCapsule.kind === 'held') {
      return (
        <BoardHeldCapsule
          ledless={ledless}
          dismiss={
            headerCapsule.wall
              ? { occurrenceKey: headerCapsule.wall.occurrenceKey, onDismiss: onDismissWall }
              : undefined
          }
        />
      );
    }
    return (
      <WallStatusCapsule
        boardId={headerCapsule.wall.boardId}
        climb={headerCapsule.wall.climb}
        boardName={boardName}
        presentation={'presentation' in headerCapsule ? headerCapsule.presentation : undefined}
        occurrenceKey={headerCapsule.wall.occurrenceKey}
        onDismiss={onDismissWall}
      />
    );
  }, [headerCapsule, compCapsule, boardName, onDismissWall, ledless]);
}
