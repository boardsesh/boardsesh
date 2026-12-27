import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { goneVideos, linkId, linkVideoId } from '../../lib/climb-videos/gone-videos';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { reportBetaLink, type BetaLinkReportReason } from '../../lib/link-reports/beta-link-report-requests';
import { refreshBetaLinks } from '../../lib/link-reports/link-lists';
import { comesOffEverywhere, linkReportTrouble } from '../../lib/link-reports/report-link';
import { useAuth } from '../../providers/auth-provider';
import { useReportRoutePlayerBusy } from '../play-drawer/route-player-handoff';
import { useReport } from '../report-problem/use-report';
import { LinkReportContext, LinkReportOpenContext, type LinkToReport } from './link-report-context';

const ReportLinkSheet = lazy(() => import('./ReportLinkSheet'));

/** `visit` counts how often they opened it, because it can be the same link twice in a row. */
type Opened = LinkToReport & { generation: number; visit: number };

/**
 * Holds the sheet that reports a link for the beta shelf inside it. It sits where `CompareReelHost` does, and
 * for the same reasons: the shelf goes away while another climb settles, and a player that is a pane
 * (`isPane`) goes with a turn of the device.
 */
export function LinkReportHost({ isPane = false, children }: { isPane?: boolean; children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const generation = useAuthGeneration();
  const visits = useRef(0);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [isReporting, setIsReporting] = useState(false);
  const report = useMemo(
    () =>
      isAuthenticated
        ? (link: LinkToReport) => {
            visits.current += 1;
            setOpened({ ...link, generation: captureAuthCredentialGeneration(), visit: visits.current });
          }
        : null,
    [isAuthenticated],
  );
  // It goes with the account that opened it.
  const shown = opened?.generation === generation ? opened : null;
  return (
    <LinkReportContext value={report}>
      <LinkReportOpenContext value={isReporting}>{children}</LinkReportOpenContext>
      {shown ? (
        <LinkReport key={linkId(shown.link)} opened={shown} isPane={isPane} onOpenChange={setIsReporting} />
      ) : null}
    </LinkReportContext>
  );
}

type LinkReportProps = { opened: Opened; isPane: boolean; onOpenChange: (isOpen: boolean) => void };

/** One link's report. The next link gets one of its own, also while this one is on its way. */
function LinkReport({ opened, isPane, onOpenChange }: LinkReportProps) {
  const { link, boardName, climbName, generation, visit } = opened;
  const client = useQueryClient();
  const { effectiveOffline } = useConnectivity();
  // On this climb or on every one, as on the server.
  const hiddenFor = (reason: BetaLinkReportReason) =>
    comesOffEverywhere(reason) ? linkVideoId(link.link) : linkId(link);
  const { state, isOpen, open, send, blockAgain, close } = useReport<BetaLinkReportReason>({
    generation,
    source: 'beta-link-report',
    // The link's own climb. It can be another one than the climb on screen.
    send: (reason, note) =>
      reportBetaLink({ boardType: boardName, climbUuid: link.climb_uuid, link: link.link, reason, note }),
    troubleOf: linkReportTrouble,
    hide: (reason) => goneVideos.hide([hiddenFor(reason)]),
    show: (reason) => goneVideos.show(hiddenFor(reason)),
    refresh: () => refreshBetaLinks(client),
    // The name on the card is the one on Instagram, and often not of whoever added the link.
    climber: null,
    onSent: () => {},
  });
  useEffect(() => open(), [open, visit]);
  useEffect(() => {
    if (isOpen) {
      onOpenChange(true);
      return () => onOpenChange(false);
    }
  }, [isOpen, onOpenChange]);
  // Unfolding an iPhone Duo closes the player route, and what they wrote with it.
  useReportRoutePlayerBusy('report', isOpen, !isPane);
  return isOpen ? (
    <Suspense fallback={null}>
      <ReportLinkSheet
        link={link}
        climbName={climbName}
        state={state}
        isOffline={effectiveOffline}
        onSend={send}
        onBlockAgain={blockAgain}
        onClose={close}
      />
    </Suspense>
  ) : null;
}
