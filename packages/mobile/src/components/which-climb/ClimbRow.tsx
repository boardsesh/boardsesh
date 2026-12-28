import { toBoardName } from '@boardsesh/board-config';
import type { TickStatus } from '@boardsesh/shared-schema';
import { memo, useMemo } from 'react';
import { useDisplayGrade } from '../../hooks/use-display-grade';
import { renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import { tickToClimb } from '../../lib/tick-to-climb';
import { projectOf, type ClimbItem } from '../../lib/which-climb/which-climb-list';
import { ClimbPicture } from '../attempts/ClimbHeading';
import { useProjectClimb } from '../attempts/use-project-climb';
import { ClimbRowView } from './ClimbRowView';
import type { FoundClimb } from './climb-pick';
import { useClimbRowText } from './use-climb-row-text';

type ClimbRowProps = {
  item: ClimbItem;
  /** How the log of an offer went. */
  status?: TickStatus;
  localOnly?: boolean;
  disabled: boolean;
  onChoose: (item: ClimbItem, found: FoundClimb | undefined) => void;
};

/** The climb as the row itself has it. Null for an offer that is only a name so far. */
function carriedClimb(item: ClimbItem): FoundClimb | null {
  const { angle } = projectOf(item);
  if (item.kind === 'climb') {
    return { climb: item.climb, board: { ...item.board.config, angle } };
  }
  const { log } = item;
  if (!log) {
    return null;
  }
  // A log may have no grade of its own. It shows the crowd's then.
  const climb = tickToClimb({ ...log, difficultyName: log.difficultyName ?? log.consensusDifficultyName });
  const config = renderBoardToPlaylistConfig(log.boardType, log.layoutId, log.renderBoard);
  if (!climb || !config) {
    return null;
  }
  const { boardseshDifficulty, boardseshConfidence } = log;
  return {
    climb: log.difficultyName ? climb : { ...climb, boardseshDifficulty, boardseshConfidence },
    board: { ...config, setIds: config.setIds.join(','), angle },
  };
}

/** A climb the video can go on, with its holds and its grade. */
export const ClimbRow = memo(function ClimbRow({ item, status, disabled, onChoose, localOnly }: ClimbRowProps) {
  const text = useClimbRowText(item, status);
  const project = useMemo(() => projectOf(item), [item]);
  const carried = useMemo(() => carriedClimb(item), [item]);
  const { climb, config } = useProjectClimb(project, item.kind === 'offer' && !item.log);
  const looked = climb &&
    config && { climb, board: { ...config, setIds: config.setIds.join(','), angle: project.angle } };
  const found = carried ?? looked ?? undefined;
  const { resolveGrade } = useDisplayGrade();
  const boardName = toBoardName(project.boardName);
  const grade = found && boardName ? resolveGrade(found.climb, boardName) : null;
  return (
    <ClimbRowView
      item={item}
      text={project.climbName ? text : { ...text, name: found?.climb.name || text.name }}
      climb={found?.climb ?? null}
      grade={grade?.label ? grade : null}
      picture={
        found ? (
          <ClimbPicture {...found} isMirror={project.isMirror} loadSprayWall={localOnly ? false : undefined} />
        ) : null
      }
      disabled={disabled}
      onPress={() => onChoose(item, found)}
    />
  );
});
