import { useCallback, useState } from 'react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { isBetaVideoUrl, isInstagramShareUrl, isInstagramUrl, isTikTokUrl } from '@boardsesh/shared-schema';
import { useScopedSheetError } from '../../hooks/use-scoped-sheet-error';
import { track } from '../../lib/analytics';
import { useAttachBetaLink } from '../../lib/graphql/hooks';
import { useAttachTrouble } from './use-attach-trouble';

export type BetaLinkTarget = {
  boardName: string;
  climbUuid: string;
  angle: number;
  /** Their own log that the link was added from. */
  tickUuid?: string;
  /**
   * Only from a place that asks for their own reel. Without a log it then goes on their send, where they have just
   * one. Never for a link that can be of somebody else.
   */
  isOwnVideo?: boolean;
};

function platformOf(link: string): 'TikTok' | 'Instagram' | 'Unknown' {
  if (isTikTokUrl(link)) {
    return 'TikTok';
  }
  return isInstagramUrl(link) || isInstagramShareUrl(link) ? 'Instagram' : 'Unknown';
}

type BetaLinkFormOptions = {
  /** Null while there is no climb to put it on. */
  target: BetaLinkTarget | null;
  visible: boolean;
  onAttached: () => void;
};

/** An Instagram or TikTok link on its way to a climb: what is typed, whether it can go, and sending it. */
export function useBetaLinkForm({ target, visible, onAttached }: BetaLinkFormOptions) {
  const attach = useAttachBetaLink({ isLogOptional: true });
  const troubleOf = useAttachTrouble();
  const [url, setUrl] = useState('');
  const { submitError, setSubmitError, clearError } = useScopedSheetError(
    target?.climbUuid ?? 'beta',
    visible && target !== null,
  );
  const link = url.trim();
  const isValid = link.length > 0 && isBetaVideoUrl(link);
  const canSubmit = isValid && !attach.isPending;

  const change = useCallback(
    (next: string) => {
      setUrl(next);
      setSubmitError(null);
    },
    [setSubmitError],
  );
  const reset = useCallback(() => {
    setUrl('');
    clearError();
  }, [clearError]);
  const submit = useCallback(() => {
    if (!target || !canSubmit) {
      return;
    }
    const { boardName: boardType, climbUuid, angle, tickUuid, isOwnVideo } = target;
    setSubmitError(null);
    attach.mutate(
      { boardType, climbUuid, link, angle, ...(tickUuid && { tickUuid }), ...(isOwnVideo && { isOwnVideo }) },
      {
        onSuccess: () => {
          track(SHARED_EVENTS.BetaVideoAdded, { boardType, climbUuid, platform: platformOf(link) });
          setUrl('');
          onAttached();
        },
        onError: (error: unknown) => {
          setSubmitError(troubleOf(error));
        },
      },
    );
  }, [target, canSubmit, attach, link, setSubmitError, onAttached, troubleOf]);

  return {
    url,
    change,
    reset,
    // Only nag once they've typed something that fails the pattern.
    invalid: link.length > 0 && !isValid,
    canSubmit,
    isPending: attach.isPending,
    submit,
    submitError,
    setSubmitError,
  };
}

export type BetaLinkForm = ReturnType<typeof useBetaLinkForm>;
