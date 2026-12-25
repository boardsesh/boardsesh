import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { spokenTime } from '@boardsesh/video-edit';
import { getCachedNumberFormat } from '../../lib/intl-formatter-cache';

/** A moment or a length the way it is said: "1 minute 5.2 seconds". */
export function useSpokenTime() {
  const { t, i18n } = useTranslation('video');
  const { language } = i18n;
  return useCallback(
    (ms: number) => {
      const { minutes, seconds, tenths } = spokenTime(ms);
      const count = seconds + tenths / 10;
      const parts: string[] = [];
      if (minutes > 0) {
        parts.push(t('spoken.minutes', { count: minutes }));
      }
      if (count > 0 || minutes === 0) {
        const written = getCachedNumberFormat(language, { maximumFractionDigits: 1 }).format(count);
        parts.push(t('spoken.seconds', { count, seconds: written }));
      }
      return parts.join(' ');
    },
    [t, language],
  );
}
