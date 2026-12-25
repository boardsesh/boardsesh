import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { GroupedNotification } from '@boardsesh/shared-schema';
import { betaLinkTakenOffReason } from '../../lib/link-reports/beta-link-report-requests';
import { useLinkReasonWords } from '../link-reports/use-link-reason-words';
import { useAskOnTap } from './use-ask-on-tap';

/**
 * Says why a link came off a climb, to whoever added it. The notice does not have the reason in it.
 * `isSuperseded` is true once they tapped another row.
 */
export function useExplainLinkOff(): (notification: GroupedNotification, isSuperseded: () => boolean) => void {
  const { t } = useTranslation('notifications');
  const words = useLinkReasonWords();
  const { askOnTap, say } = useAskOnTap();

  const explain = ({ uuid }: GroupedNotification, isSuperseded: () => boolean) => {
    const ask = async () => {
      const reason = await betaLinkTakenOffReason(uuid);
      return () =>
        // Without a reason nothing keeps it off any more: we put it back.
        reason === null
          ? say(t('explain.linkBack'))
          : say(t('explain.linkOffTitle'), `${words.told(reason)}\n\n${t('explain.linkOffContact')}`);
    };
    void askOnTap({ ask, isSuperseded, source: 'beta-link-report', op: 'why-off' });
  };
  const latest = useRef(explain);
  latest.current = explain;
  return useCallback((notification, isSuperseded) => latest.current(notification, isSuperseded), []);
}
