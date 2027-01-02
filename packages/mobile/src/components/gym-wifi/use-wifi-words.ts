import { useCallback, useMemo } from 'react';
import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PasswordTrouble } from '../../lib/guest-wifi/guest-wifi-trouble';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DATE: Intl.DateTimeFormatOptions = { month: 'long', day: 'numeric' };

/** What is said around a join. Never the network's name: toasts and dialogs are outside what session replay masks. */
export function useWifiWords() {
  const { t, i18n } = useTranslation('boards');
  const language = i18n.resolvedLanguage ?? i18n.language;

  const troubleWords = useCallback(
    (trouble: PasswordTrouble): string => {
      switch (trouble.kind) {
        case 'notHere':
          return t('mobile.gymWifi.trouble.notHere');
        case 'unavailable':
          return t('mobile.gymWifi.trouble.unavailable');
        case 'unreadable':
          return t('mobile.gymWifi.trouble.unreadable');
        case 'failed':
          return t('mobile.gymWifi.trouble.failed');
        case 'limit': {
          const seconds = trouble.retryAfterSeconds;
          if (seconds === null) {
            return t('mobile.gymWifi.trouble.limit');
          }
          if (seconds <= HOUR) {
            return t('mobile.gymWifi.trouble.limitMinutes', { minutes: Math.max(1, Math.ceil(seconds / MINUTE)) });
          }
          if (seconds <= DAY) {
            return t('mobile.gymWifi.trouble.limitHours', { hours: Math.ceil(seconds / HOUR) });
          }
          const date = getCachedDateTimeFormat(language, DATE).format(new Date(Date.now() + seconds * 1000));
          return t('mobile.gymWifi.trouble.limitDate', { date });
        }
      }
    },
    [t, language],
  );

  /** For a phone that didn't get on the network through the app: how to do it in its settings. */
  const offerWords = useCallback(
    ({ isSupported, hasPassword }: { isSupported: boolean; hasPassword: boolean }) => {
      const steps = () => {
        if (Platform.OS === 'ios') {
          return hasPassword ? t('mobile.gymWifi.offer.stepsIos') : t('mobile.gymWifi.offer.openStepsIos');
        }
        return hasPassword ? t('mobile.gymWifi.offer.stepsAndroid') : t('mobile.gymWifi.offer.openStepsAndroid');
      };
      return {
        title: isSupported ? t('mobile.gymWifi.offer.failedTitle') : t('mobile.gymWifi.offer.unsupportedTitle'),
        message: steps(),
        confirmLabel: hasPassword ? t('mobile.gymWifi.offer.copy') : t('mobile.gymWifi.offer.settings'),
      };
    },
    [t],
  );

  return useMemo(
    () => ({
      troubleWords,
      offerWords,
      joined: t('mobile.gymWifi.joined'),
      saved: t('mobile.gymWifi.saved'),
      offline: t('mobile.gymWifi.trouble.offline'),
      copied: t('mobile.gymWifi.copied'),
      copyFailed: t('mobile.gymWifi.copyFailed'),
    }),
    [troubleWords, offerWords, t],
  );
}
