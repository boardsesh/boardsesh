import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { isBetaVideoUrl, isInstagramShareUrl, isInstagramUrl, isTikTokUrl } from '@boardsesh/shared-schema';
import { useScopedSheetError } from '../../hooks/use-scoped-sheet-error';
import { track } from '../../lib/analytics';
import { extractGraphqlMessage } from '../../lib/graphql/extract-error-message';
import { useAttachBetaLink } from '../../lib/graphql/hooks';

export type BetaLinkTarget = { boardName: string; climbUuid: string; angle: number };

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
  /** Something else on the sheet is busy, so the link has to wait. */
  held?: boolean;
  onAttached: () => void;
};

/** An Instagram or TikTok link on its way to a climb: what is typed, whether it can go, and sending it. */
export function useBetaLinkForm({ target, visible, held = false, onAttached }: BetaLinkFormOptions) {
  const { t } = useTranslation('session');
  const attach = useAttachBetaLink();
  const [url, setUrl] = useState('');
  const { submitError, setSubmitError, clearError } = useScopedSheetError(
    target?.climbUuid ?? 'beta',
    visible && target !== null,
  );
  const link = url.trim();
  const isValid = link.length > 0 && isBetaVideoUrl(link);
  const canSubmit = isValid && !attach.isPending && !held;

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
    const { boardName: boardType, climbUuid, angle } = target;
    setSubmitError(null);
    attach.mutate(
      { boardType, climbUuid, link, angle },
      {
        onSuccess: () => {
          track(SHARED_EVENTS.BetaVideoAdded, { boardType, climbUuid, platform: platformOf(link) });
          setUrl('');
          onAttached();
        },
        onError: (error: unknown) => {
          setSubmitError(extractGraphqlMessage(error) ?? t('mobile.betaVideos.attachError'));
        },
      },
    );
  }, [target, canSubmit, attach, link, setSubmitError, onAttached, t]);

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
