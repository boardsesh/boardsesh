// Asks to move the board when the climb on the wall belongs to a workout stage a
// Set angle block planned at another angle. Renders nothing.
//
// Two parts, like RestTimerPacingSync, so a session with no Set angle block
// pays for nothing but the run read. The inner part locates the current climb
// in the run and asks once per stage: "Not now" keeps the board where it is
// and the climber can still change it themselves.

import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { locateInRun, type WorkoutRun } from '@boardsesh/playlist-generator';
import { useQueueData, useQueueSessionId } from '../../providers/queue-provider';
import { useWorkoutRun, useWorkoutRunPendingStart } from '../../lib/workout-run-store';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { useSetBoardAngle } from '../../lib/boards/use-set-board-angle';
import { claimWorkoutAngleOffer, workoutAngleOffer } from '../../lib/workout-angle-offer';
import { askToSwitchWorkoutAngle } from '../../lib/workout-angle-prompt';
import { workoutStageName } from '../../lib/workout-run-readout';

export function WorkoutAngleSync() {
  const { sessionId } = useQueueSessionId();
  const run = useWorkoutRun(sessionId);
  const pendingStart = useWorkoutRunPendingStart(sessionId);
  const setsAngle = run?.stages.some((stage) => stage.angle !== undefined) === true;
  if (sessionId === null || run === null || pendingStart || !setsAngle) {
    return null;
  }
  return <WorkoutAnglePrompter sessionId={sessionId} run={run} />;
}

function WorkoutAnglePrompter({ sessionId, run }: { sessionId: string; run: WorkoutRun }) {
  const translation = useTranslation('session');
  const { queue, currentClimbQueueItem } = useQueueData();
  const { data: activeBoard } = useActiveBoard();
  const setBoardAngle = useSetBoardAngle();
  const currentQueueItemUuid = currentClimbQueueItem?.uuid ?? null;
  const queueUuids = useMemo(() => queue.map((queueItem) => queueItem.uuid), [queue]);
  const position = useMemo(
    () => (currentQueueItemUuid === null ? null : locateInRun(run, currentQueueItemUuid, queueUuids)),
    [run, currentQueueItemUuid, queueUuids],
  );
  const offer = workoutAngleOffer(position, activeBoard);
  const offerStageId = offer?.stageId ?? null;
  const offerAngle = offer?.angle ?? null;

  // Read when the prompt opens and when it is answered, never as effect deps,
  // so a board refetch neither asks again nor switches a board that changed.
  const latestRef = useRef({ activeBoard, setBoardAngle, position, t: translation.t });
  latestRef.current = { activeBoard, setBoardAngle, position, t: translation.t };

  useEffect(() => {
    if (offerStageId === null || offerAngle === null) {
      return;
    }
    if (!claimWorkoutAngleOffer(sessionId, { stageId: offerStageId, angle: offerAngle })) {
      return;
    }
    const { activeBoard: board, position: located, t } = latestRef.current;
    if (!board || !located) {
      return;
    }
    const stage = workoutStageName(located.kind, t, located.isCoolDown === true);
    askToSwitchWorkoutAngle(
      {
        title: t('mobile.session.workoutAngleTitle', { angle: offerAngle }),
        message: t('mobile.session.workoutAngleMessage', { stage, angle: offerAngle, current: board.angle }),
        switchLabel: t('mobile.session.workoutAngleSwitch', { angle: offerAngle }),
        keepLabel: t('mobile.session.workoutAngleKeep'),
      },
      () => {
        const { activeBoard: latestBoard, setBoardAngle: switchAngle } = latestRef.current;
        if (latestBoard) {
          void switchAngle(latestBoard, offerAngle);
        }
      },
    );
  }, [sessionId, offerStageId, offerAngle]);

  return null;
}
