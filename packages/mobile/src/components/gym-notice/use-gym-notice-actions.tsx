import { lazy, Suspense, useCallback, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useIsOffline } from '../../hooks/use-is-offline';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportHandledError } from '../../lib/error-reporting';
import {
  removeGymNotice,
  reportGymNotice,
  type GymNotice,
  type GymNoticeReportReason,
} from '../../lib/gym-notices/gym-notice-requests';
import { refreshGymNotices, takeOutGymNotice } from '../../lib/gym-notices/use-gym-notice';
import { climberReportTrouble } from '../../lib/user-reports/report-climber';
import { useConfirm } from '../../providers/dialog-provider';
import { useToast } from '../../providers/toast-provider';
import { useReport } from '../report-problem/use-report';

const ReportGymNoticeSheet = lazy(() => import('./ReportGymNoticeSheet'));

/**
 * Report and Remove for a gym's notice. `sheets` has to be rendered by whoever calls this, also once the notice is
 * gone: a report takes it off the page while its sheet is still open.
 */
export function useGymNoticeActions(gymName: string) {
  const { t } = useTranslation('boards');
  const { t: common } = useTranslation('common');
  const client = useQueryClient();
  const confirm = useConfirm();
  const { showToast } = useToast();
  const isOffline = useIsOffline();
  const generation = useAuthGeneration();

  const [reported, setReported] = useState<{ notice: GymNotice; generation: number } | null>(null);
  const putBackReported = useRef<(() => void) | undefined>(undefined);
  const report = useReport<GymNoticeReportReason>({
    generation: reported?.generation ?? generation,
    source: 'gym-notice-report',
    send: async (reason, note) => reported !== null && reportGymNotice(reported.notice.uuid, reason, note),
    troubleOf: climberReportTrouble,
    hide: () => {
      if (reported) {
        putBackReported.current = takeOutGymNotice(client, reported.notice.uuid);
      }
    },
    show: () => putBackReported.current?.(),
    refresh: () => void refreshGymNotices(client),
    climber: null,
    onSent: () => {},
  });

  const isRemoving = useRef(false);
  const remove = async ({ uuid, gymUuid }: GymNotice) => {
    if (isRemoving.current) {
      return;
    }
    isRemoving.current = true;
    const account = captureAuthCredentialGeneration();
    const isSure = await confirm({
      title: t('mobile.gymNotice.remove.title'),
      message: t('mobile.gymNotice.remove.body', { gym: gymName }),
      confirmLabel: t('mobile.gymNotice.remove.confirm'),
      cancelLabel: common('actions.cancel'),
      destructive: true,
    });
    if (isSure && isAuthCredentialGenerationCurrent(account)) {
      const putBack = takeOutGymNotice(client, uuid);
      try {
        await removeGymNotice(gymUuid);
      } catch (error) {
        reportHandledError(error, { tags: { source: 'gym-notice', op: 'remove' } });
        if (isAuthCredentialGenerationCurrent(account)) {
          putBack();
          showToast(t('mobile.gymNotice.remove.failed'), 'error');
        }
      }
      // Also after a failure: it may have gone all the same, with only the answer lost.
      void refreshGymNotices(client);
    }
    isRemoving.current = false;
  };
  const openReport = (notice: GymNotice) => {
    setReported({ notice, generation: captureAuthCredentialGeneration() });
    report.open();
  };
  const latest = useRef({ remove, openReport });
  latest.current = { remove, openReport };

  // It goes with the account that opened it.
  const isShown = report.isOpen && reported?.generation === generation;
  const sheets: ReactNode = isShown ? (
    <Suspense fallback={null}>
      <ReportGymNoticeSheet
        gymName={gymName}
        state={report.state}
        isOffline={isOffline}
        onSend={report.send}
        onBlockAgain={report.blockAgain}
        onClose={report.close}
      />
    </Suspense>
  ) : null;
  return {
    onReport: useCallback((notice: GymNotice) => latest.current.openReport(notice), []),
    onRemove: useCallback((notice: GymNotice) => void latest.current.remove(notice), []),
    sheets,
  };
}
