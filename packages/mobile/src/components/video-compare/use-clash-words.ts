import { useTranslation } from 'react-i18next';

/** What lining up here would do to the moves in its way, or null with none there. */
export function useClashWords(clashes: readonly number[]): string | null {
  const { t } = useTranslation('video');
  if (clashes.length === 0) {
    return null;
  }
  return clashes.length > 1
    ? t('lineUp.clashMany', { count: clashes.length })
    : t('lineUp.clash', { number: clashes[0] });
}
