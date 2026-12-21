import { useCallback, useMemo } from 'react';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { consoleRows, type CompControlMove, type ConsoleCategoryRow } from '../../lib/comps/comp-console-model';
import {
  requestFollowerRetake,
  setLightingCompUuid,
  useFollowerStatus,
  useLightingCompUuid,
} from '../../lib/comps/comp-lighting-device';
import { useCompControl } from '../../lib/comps/use-comp-control';
import { useCompLive } from '../../lib/comps/use-comp-snapshots';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { CompSetupScreenState } from '../comp-setup/CompSetupScreenState';
import { useCompSetupScreen } from '../comp-setup/use-comp-setup-screen';
import { CompConsoleView } from './CompConsoleView';
import { controlNotice } from './judge-pad-copy';
import { CompFollowerCard } from './CompFollowerCard';
import { confirmControlMove } from './comp-control-confirm';

/**
 * The comp console route (epic #8916, slice 6), opened from the comp's setup
 * with `compUuid`. Hosts run the comp from it; judges read it and open the pad.
 * The rows come from the staff stream; the setup view adds the spares and the
 * caller's role.
 */
export default function CompConsoleScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const screenOptions = useStackScreenOptions();
  const compUuid = screen.params.compUuid ?? null;
  const live = useCompLive(compUuid, { enabled: screen.enabled });
  const control = useCompControl(compUuid, live.applySnapshot);
  const { setup, isHost, open } = screen;

  const rows = useMemo(() => (live.snapshot ? consoleRows(live.snapshot, setup) : []), [live.snapshot, setup]);
  const onMove = useCallback(
    async (row: ConsoleCategoryRow, move: CompControlMove) => {
      if (await confirmControlMove(t, move, row.live, row.name)) {
        await control.run(move, row.live);
      }
    },
    [t, control],
  );
  const onMoveSync = useCallback((row: ConsoleCategoryRow, move: CompControlMove) => void onMove(row, move), [onMove]);
  const onOpenPad = useCallback(() => open('judge'), [open]);

  const notice = useMemo(() => controlNotice(t, control.notice), [control.notice, t]);
  const title = setup?.name ?? live.snapshot?.comp.name ?? t('console.title');
  return (
    <>
      <Stack.Screen options={{ ...screenOptions, title, headerShown: true }} />
      {live.snapshot ? (
        <CompConsoleView
          rows={rows}
          isHost={isHost}
          pendingMove={control.pending}
          notice={notice}
          onDismissNotice={control.clearNotice}
          onMove={onMoveSync}
          onOpenPad={onOpenPad}
          follower={
            isHost && compUuid ? (
              <ConsoleFollower
                compUuid={compUuid}
                boardUuid={live.snapshot.comp.boardUuid}
                boardName={live.snapshot.comp.boardName}
              />
            ) : null
          }
        />
      ) : (
        <CompSetupScreenState
          loading={screen.enabled && (live.isWaiting || screen.query.isLoading)}
          failed={screen.query.isError}
          onRetry={() => void screen.query.refetch()}
        />
      )}
    </>
  );
}

/** The lighting card's state: the mark, the follower's phase and the board on screen. */
function ConsoleFollower({
  compUuid,
  boardUuid,
  boardName,
}: {
  compUuid: string;
  boardUuid: string;
  boardName: string;
}) {
  const userId = useViewerUserId();
  const markedComp = useLightingCompUuid(userId);
  const status = useFollowerStatus();
  const { data: activeBoard } = useActiveBoard();
  const onToggle = useCallback(
    (next: boolean) => {
      if (userId) {
        setLightingCompUuid(userId, next ? compUuid : null);
      }
    },
    [userId, compUuid],
  );
  return (
    <CompFollowerCard
      marked={markedComp === compUuid}
      phase={status.compUuid === compUuid ? status.phase : 'off'}
      onCompBoard={activeBoard?.uuid === boardUuid}
      boardName={boardName}
      onToggle={onToggle}
      onRetake={requestFollowerRetake}
    />
  );
}
