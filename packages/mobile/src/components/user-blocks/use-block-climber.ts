import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTell } from '../../hooks/use-tell';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { block, unblock } from '../../lib/user-blocks/blocked-users';
import type { BlockTrouble } from '../../lib/user-blocks/block-trouble';
import { useConfirm } from '../../providers/dialog-provider';
import { useBlockWords } from './use-block-words';

export type ClimberToBlock = { id: string; displayName: string | null; avatarUrl: string | null };

/** Trying again can't help with these. */
const isFinal = (trouble: BlockTrouble) => trouble === 'limit' || trouble === 'gone';

/**
 * Block and unblock for one climber, from their profile or from a video. Everything it says is a dialog,
 * because the player covers the app's own messages on iOS.
 */
export function useBlockClimber(climber: ClimberToBlock | null) {
  const { t } = useTranslation('settings');
  const { t: common } = useTranslation('common');
  const words = useBlockWords(climber?.displayName);
  const confirm = useConfirm();
  const tell = useTell();
  const client = useQueryClient();
  const isBusy = useRef(false);
  const [isWorking, setWorking] = useState(false);

  const once = async (work: (climberNow: ClimberToBlock, account: number) => Promise<boolean>): Promise<boolean> => {
    if (isBusy.current || climber === null) {
      return false;
    }
    isBusy.current = true;
    try {
      return await work(climber, captureAuthCredentialGeneration());
    } finally {
      isBusy.current = false;
      setWorking(false);
    }
  };

  const ask = () =>
    once(async (climberNow, account) => {
      let title = words.ask;
      const isSure = () =>
        confirm({
          title,
          message: words.body,
          confirmLabel: t('block.confirm'),
          cancelLabel: common('actions.cancel'),
          destructive: true,
        });
      while ((await isSure()) && isAuthCredentialGenerationCurrent(account)) {
        setWorking(true);
        const trouble = await block(client, climberNow);
        setWorking(false);
        if (trouble === null) {
          return true;
        }
        if (isFinal(trouble)) {
          await tell(words.trouble(trouble));
          return false;
        }
        title = words.trouble(trouble);
      }
      return false;
    });
  const lift = () =>
    once(async ({ id }) => {
      setWorking(true);
      const trouble = await unblock(client, id);
      if (trouble !== null) {
        await tell(words.trouble(trouble));
      }
      return trouble === null;
    });

  const latest = useRef({ ask, lift });
  latest.current = { ask, lift };
  return {
    words,
    isWorking,
    /** Asks first. Resolves true once they are blocked. */
    askToBlock: useCallback(() => latest.current.ask(), []),
    /** One tap, as it takes nothing away. Resolves true once they are unblocked. */
    unblock: useCallback(() => latest.current.lift(), []),
  };
}
