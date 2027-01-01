import { CLIMB_VIDEO_RULES_VERSION } from '@boardsesh/shared-schema';
import { lazy, Suspense, useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { openExternalUrl } from '../../lib/open-url';
import { agreeToRules, videoRulesUrl, type RulesTrouble } from '../../lib/video-post/video-rules';
import type { NestedSheet } from '../report-problem/ReportProblemSheet';
import { useClimbVideoAccess } from './use-climb-video-access';

const BeforeYouPostSheet = lazy(() => import('./BeforeYouPostSheet'));

/** What the climber was about to do. */
type Asked = { onAgreed: () => void };

type VideoRulesOptions = {
  /** What they were about to do. One yes covers both, so only the words are different. */
  about?: 'post' | 'comment';
  /** For a caller that is on a sheet itself, and has `sheet` inside that. */
  nested?: NestedSheet;
};

/**
 * "Before you post", or comment, once per account and version of the rules. `sheet` has to be rendered by
 * whoever calls this.
 */
export function useVideoRules({ about = 'post', nested }: VideoRulesOptions = {}) {
  const { i18n } = useTranslation('video');
  const access = useClimbVideoAccess();
  const needsUpdate = access.rulesVersion > CLIMB_VIDEO_RULES_VERSION;
  const generation = useAuthGeneration();
  const client = useQueryClient();
  const { effectiveOffline } = useConnectivity();
  const { data: asked, visible, open: show, close, clearIfClosed } = useDeferredSheetData<Asked>();
  const [trouble, setTrouble] = useState<RulesTrouble | null>(null);
  const [isAgreeing, setAgreeing] = useState(false);
  const isBusy = useRef(false);
  const next = useRef<(() => void) | null>(null);

  const ask = useCallback(
    (onAgreed: () => void) => {
      next.current = null;
      setTrouble(null);
      show({ onAgreed });
    },
    [show],
  );
  const agree = async () => {
    if (isBusy.current || !asked || needsUpdate) {
      return;
    }
    isBusy.current = true;
    setTrouble(null);
    setAgreeing(true);
    const problem = await agreeToRules(client, generation, access);
    setAgreeing(false);
    isBusy.current = false;
    if (!isAuthCredentialGenerationCurrent(generation)) {
      return;
    }
    if (problem) {
      setTrouble(problem);
      return;
    }
    next.current = asked.onAgreed;
    close();
  };
  // Only once the sheet is gone: iOS drops the phone's picker when it opens over a sheet on its way out.
  const onFullyDismissed = useCallback(() => {
    clearIfClosed();
    const onAgreed = next.current;
    next.current = null;
    onAgreed?.();
  }, [clearIfClosed]);
  const sheet = asked ? (
    <Suspense fallback={null}>
      <BeforeYouPostSheet
        about={about}
        nested={nested}
        visible={visible}
        isAgreeing={isAgreeing}
        isOffline={effectiveOffline}
        trouble={needsUpdate ? 'update' : trouble}
        onAgree={() => void agree()}
        onReadRules={() => void openExternalUrl(videoRulesUrl(i18n.language), 'video-rules')}
        onClose={close}
        onFullyDismissed={onFullyDismissed}
      />
    </Suspense>
  ) : null;
  return { rulesAccepted: access.rulesAccepted, ask, close, sheet, isOpen: asked !== null };
}
