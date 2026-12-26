import { useState } from 'react';
import type { SavedPile } from '../../lib/attempts/saved-piles';
import { LogAscentSheet } from '../LogAscentSheet';
import { useProjectClimb } from './use-project-climb';

type Props = {
  pile: SavedPile;
  /** The session the videos came from, so the log lands there too. */
  sessionId: string | null;
  onLogged: (tickUuid: string | null) => void;
  onClosed: () => void;
};

/** The normal log sheet, open on the day and the try that were filmed. Only the climber's Save creates the log. */
export function LogSend({ pile, sessionId, onLogged, onClosed }: Props) {
  const { project, unlogged } = pile;
  const [filmed] = useState(() => (unlogged ? { climbedOn: new Date(unlogged.at), tries: unlogged.tries } : {}));
  const [visible, setVisible] = useState(true);
  // The row this was opened from has it already.
  const { climb, config } = useProjectClimb(project);
  return (
    <LogAscentSheet
      {...filmed}
      climb={climb ?? undefined}
      visible={visible}
      onLogged={onLogged}
      onClose={() => setVisible(false)}
      onFullyDismissed={onClosed}
      climbUuid={project.climbUuid}
      climbName={project.climbName || climb?.name}
      boardName={project.boardName}
      angle={project.angle}
      isMirror={project.isMirror}
      isBenchmark={!!climb?.benchmark_difficulty}
      baseAscensionistCount={climb?.ascensionist_count ?? 0}
      layoutId={config?.layoutId ?? project.layoutId ?? undefined}
      sizeId={config?.sizeId}
      setIds={config?.setIds.join(',')}
      sessionId={sessionId}
      consensusGradeName={climb?.difficulty}
    />
  );
}
