import { useCallback, useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { useTranslation } from 'react-i18next';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportHandledError } from '../../lib/error-reporting';

type Question = {
  /**
   * Asks the server, for the account that tapped. Resolves what to do with the answer. What it does to the screen
   * before that is only for as long as `isLate` says no.
   */
  ask: (account: number, isLate: () => boolean) => Promise<() => void>;
  /** True once they tapped another row. */
  isSuperseded: () => boolean;
  /** What to open when there is no answer, in place of the dialog that says so. */
  openInstead?: () => void;
  /** For the error report. */
  source: string;
  op: string;
};

/**
 * For a notice whose tap has to ask the server first. The answer is dropped when it comes too late: they
 * left the page, tapped another row, or somebody else signed in. When there is none, a dialog says so, or
 * `openInstead` runs.
 */
export function useAskOnTap() {
  const { t } = useTranslation('notifications');
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);
  const say = useCallback((title: string, body?: string) => Alert.alert(title, body, [{ text: t('explain.ok') }]), [t]);
  const askOnTap = useCallback(
    async ({ ask, isSuperseded, openInstead, source, op }: Question) => {
      const account = captureAuthCredentialGeneration();
      const isLate = () => !isOpen.current || isSuperseded() || !isAuthCredentialGenerationCurrent(account);
      try {
        const show = await ask(account, isLate);
        if (!isLate()) {
          show();
        }
      } catch (error) {
        reportHandledError(error, { tags: { source, op } });
        if (isLate()) {
          return;
        }
        if (openInstead) {
          openInstead();
        } else {
          say(t('explain.videoFailedTitle'), t('explain.videoFailedBody'));
        }
      }
    },
    [say, t],
  );
  return { askOnTap, say };
}
