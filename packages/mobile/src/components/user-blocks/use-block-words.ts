import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { BlockTrouble } from '../../lib/user-blocks/block-trouble';

/** What is said about blocking one climber. Without a name it is about "this climber". */
export function useBlockWords(displayName: string | null | undefined) {
  const { t } = useTranslation('settings');
  const name = displayName?.trim();
  return useMemo(() => {
    const troubles: Record<BlockTrouble, string> = {
      limit: t('block.limit'),
      gone: t('block.gone'),
      busy: t('block.busy'),
      failed: t('block.failed'),
    };
    return {
      block: name ? t('block.block', { name }) : t('block.blockUnknown'),
      unblock: name ? t('block.unblockNamed', { name }) : t('block.unblockUnknown'),
      ask: name ? t('block.ask', { name }) : t('block.askUnknown'),
      body: name ? t('block.body', { name }) : t('block.bodyUnknown'),
      done: name ? t('block.done', { name }) : t('block.doneUnknown'),
      youBlocked: name ? t('block.youBlocked', { name }) : t('block.youBlockedUnknown'),
      trouble: (kind: BlockTrouble) => troubles[kind],
    };
  }, [t, name]);
}
