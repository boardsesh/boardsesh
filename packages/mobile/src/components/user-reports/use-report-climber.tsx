import { lazy, Suspense, useCallback, useState, type ReactNode } from 'react';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { reportClimber, type ClimberReportReason } from '../../lib/user-reports/climber-report-requests';
import { climberReportTrouble } from '../../lib/user-reports/report-climber';
import { useReport } from '../report-problem/use-report';
import type { ClimberToBlock } from '../user-blocks/use-block-climber';

const ReportClimberSheet = lazy(() => import('./ReportClimberSheet'));

/** As it was when they opened it. The page can lose its climber while the sheet still has something to say. */
type Opened = { climber: ClimberToBlock; isBlocked: boolean; generation: number };

/**
 * Reports a climber, from their profile or from a video. It hides nothing, so the page stays as it is, unless
 * they block the climber with it. Render `sheet` in the page itself: not in its bar, which a native sheet can't
 * open from, and not in a part that goes with the block, because the sheet still has to say that it worked.
 */
export function useReportClimber(onBlocked?: () => void) {
  const { effectiveOffline } = useConnectivity();
  const generation = useAuthGeneration();
  const [opened, setOpened] = useState<Opened | null>(null);
  const report = useReport<ClimberReportReason>({
    generation: opened?.generation ?? generation,
    source: 'climber-report',
    send: async (reason, note) => opened !== null && reportClimber(opened.climber.id, reason, note),
    troubleOf: climberReportTrouble,
    climber: opened?.climber ?? null,
    onSent: ({ block }) => {
      if (block === 'blocked') {
        onBlocked?.();
      }
    },
  });
  const { state, open: openReport } = report;
  const open = useCallback(
    (climber: ClimberToBlock, isBlocked = false) => {
      setOpened({ climber, isBlocked, generation: captureAuthCredentialGeneration() });
      openReport();
    },
    [openReport],
  );
  // It goes with the account that opened it.
  const shown = report.isOpen && opened?.generation === generation ? opened : null;
  const sheet: ReactNode = shown ? (
    <Suspense fallback={null}>
      <ReportClimberSheet
        climberName={shown.climber.displayName?.trim() || null}
        isBlocked={shown.isBlocked}
        state={state}
        isOffline={effectiveOffline}
        onSend={report.send}
        onBlockAgain={report.blockAgain}
        onClose={report.close}
      />
    </Suspense>
  ) : null;
  return {
    open,
    isOpen: shown !== null,
    /** They blocked them with the report, and the sheet can still be there to say so. */
    hasBlocked: state.kind === 'sent' && state.block === 'blocked',
    sheet,
  };
}
