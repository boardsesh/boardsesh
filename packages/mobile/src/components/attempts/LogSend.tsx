import { toBoardName } from '@boardsesh/board-config';
import { useLogbook } from '@boardsesh/board-react';
import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { goesBefore } from '../../lib/attempts/saved-piles';
import type { AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { LogAscentSheet } from '../LogAscentSheet';
import { useProjectClimb } from './use-project-climb';

type Props = {
  archive: Archive;
  project: AttemptProject;
  /** When the send was filmed. */
  at: number;
  /** The session the videos came from, so the log lands there too. */
  sessionId: string | null;
  /** It is up. Until then there is nothing to see of it. */
  onShown?: () => void;
  onSaving: (isSaving: boolean) => void;
  onLogged: (tickUuid: string | null) => void;
  onClosed: () => void;
};

/** The sheet keeps what it opened with, so give a slow connection this long to bring the climb. */
const patienceMs = 2_000;

function useGoesBefore(archive: Archive, project: AttemptProject, at: number) {
  const [goes, setGoes] = useState<{ tries: number; isTried: boolean }>();
  useEffect(() => {
    let here = true;
    const show = (found: { tries: number; isTried: boolean }) => here && setGoes(found);
    const { boardName, climbUuid } = project;
    void archive
      .run(() => archive.catalog.list({ boardName, climbUuid, until: at, limit: 250 }))
      .then((filmed) => show(goesBefore(filmed, project, at)))
      // Unknown, so the button must not say Flash.
      .catch(() => show({ tries: 1, isTried: true }));
    return () => {
      here = false;
    };
  }, [archive, project, at]);
  return goes;
}

/** The climb's own board answers, because the active board can be another one by the time videos are imported. */
function useIsInLogbook({ boardName, climbUuid }: AttemptProject) {
  const uuids = useMemo(() => [climbUuid], [climbUuid]);
  const { logbook, fetchedUuids } = useLogbook(toBoardName(boardName), uuids);
  return !fetchedUuids.has(climbUuid) || logbook.some((entry) => entry.climb_uuid === climbUuid);
}

/** The normal log sheet, open on the day and the try that were filmed. Only the climber's Save creates the log. */
export function LogSend({ archive, project, at, sessionId, onShown, onSaving, onLogged, onClosed }: Props) {
  const [climbedOn] = useState(() => new Date(at));
  const [isClosed, setIsClosed] = useState(false);
  const [isLate, setIsLate] = useState(false);
  const { climb, config, isLoading } = useProjectClimb(project);
  const goes = useGoesBefore(archive, project, at);
  const isInLogbook = useIsInLogbook(project);
  useEffect(() => {
    const timer = setTimeout(() => setIsLate(true), patienceMs);
    return () => clearTimeout(timer);
  }, []);
  const isShown = !isClosed && !!goes && (!isLoading || isLate);
  const tellShown = useEffectEvent(() => onShown?.());
  useEffect(() => {
    if (isShown) {
      tellShown();
    }
  }, [isShown]);
  return (
    <LogAscentSheet
      climbedOn={climbedOn}
      tries={goes?.tries}
      isTried={isInLogbook || !goes || goes.isTried}
      climb={climb ?? undefined}
      visible={isShown}
      onSaving={onSaving}
      onLogged={onLogged}
      onClose={() => setIsClosed(true)}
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
