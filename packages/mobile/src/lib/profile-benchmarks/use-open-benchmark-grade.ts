import type { UserBoard } from '@boardsesh/shared-schema';
import { useRouter } from 'expo-router';
import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../../providers/toast-provider';
import { setStoredBoardAngle } from '../boards/board-angle-store';
import { useSetBoardAngle } from '../boards/use-set-board-angle';
import { setClimbSearchIntent } from '../climb-search-intent';
import { reportError } from '../error-reporting';
import { fetchAllMyBoards } from '../graphql/hooks/fetch-all-my-boards';
import { useActiveBoard } from '../graphql/use-active-board';
import { usePickActiveBoard } from '../boards/use-pick-active-board';
import { noteExplicitBoardPick } from '../gym-arrival/arrival-store';
import { benchmarkSetupLabel, type BenchmarkGradeItem, type BenchmarkModel } from './benchmark-model';
import { benchmarkGradeSearchIntent, boardForBenchmarkSetup } from './benchmark-grade-search';

/**
 * A tap on one of the climber's own benchmark grades: opens the Climbs tab on the setup's board and
 * angle, showing that grade's benchmarks they have not sent. The board they are on wins when it is
 * the setup's; otherwise the first of their boards (built or followed) that fits. With none, a
 * toast says which board it would need. Taps while one is under way are ignored.
 */
export function useOpenBenchmarkGrade(model: BenchmarkModel | null): (row: BenchmarkGradeItem) => void {
  const { t } = useTranslation('you');
  const router = useRouter();
  const { showToast } = useToast();
  const { data: activeBoard } = useActiveBoard();
  const setActiveBoard = usePickActiveBoard();
  const setBoardAngle = useSetBoardAngle();
  const busyRef = useRef(false);
  const latest = useRef({ model, activeBoard: activeBoard ?? null });
  latest.current = { model, activeBoard: activeBoard ?? null };

  return useCallback(
    (row: BenchmarkGradeItem) => {
      const { model: current, activeBoard: active } = latest.current;
      if (!current || busyRef.current) {
        return;
      }
      busyRef.current = true;
      const { setup, wall } = current;
      void (async () => {
        try {
          let board = boardForBenchmarkSetup([], active, setup, wall);
          if (!board) {
            let boards: UserBoard[] = [];
            try {
              boards = await fetchAllMyBoards();
            } catch (error: unknown) {
              // Offline or a failed read: no board to switch to, which the toast below says.
              reportError(error);
            }
            board = boardForBenchmarkSetup(boards, null, setup, wall);
          }
          if (!board) {
            showToast(t('mobile.profileSummary.benchmarks.noBoard', { setup: benchmarkSetupLabel(setup) }), 'info');
            return;
          }
          if (active && board.uuid === active.uuid) {
            // They chose to stay on this board, so Climbs must not open on another one.
            noteExplicitBoardPick(active);
            if (active.angle !== board.angle) {
              await setBoardAngle(active, board.angle);
            }
          } else {
            const activated = await setActiveBoard(board);
            if (!activated) {
              showToast(t('mobile.profileSummary.benchmarks.openFailed'), 'error');
              return;
            }
            void setStoredBoardAngle(board.uuid, board.angle).catch(reportError);
          }
          setClimbSearchIntent(benchmarkGradeSearchIntent(setup, row));
          router.navigate('/(tabs)/climbs');
        } catch (error: unknown) {
          reportError(error);
          showToast(t('mobile.profileSummary.benchmarks.openFailed'), 'error');
        } finally {
          busyRef.current = false;
        }
      })();
    },
    [t, router, showToast, setActiveBoard, setBoardAngle],
  );
}
