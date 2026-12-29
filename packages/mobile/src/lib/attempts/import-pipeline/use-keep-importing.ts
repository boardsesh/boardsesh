import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { importWork } from '../../background-work/shared-work';
import { isImportBusy, subscribeImport } from '../import-job-state';
import { keepImporting } from './keep-importing';
import { importPipeline } from './pipeline';

/** Keeps an import going on Android when they leave the app. On an iPhone it still needs the app open. */
export function useKeepImporting() {
  const { t } = useTranslation('video');
  const { t: tCommon } = useTranslation('common');
  const say = useRef({ t, tCommon });
  say.current = { t, tCommon };
  useEffect(() => {
    if (Platform.OS !== 'android') {
      return;
    }
    return keepImporting({
      work: importWork,
      run: { now: importPipeline.snapshot, subscribe: importPipeline.subscribe },
      copies: { now: importPipeline.copies, isBusy: isImportBusy, subscribe: subscribeImport },
      app: {
        isFront: () => AppState.currentState === 'active',
        subscribe: (listener) => {
          const subscription = AppState.addEventListener('change', listener);
          return () => subscription.remove();
        },
      },
      words: ({ done, total }) => {
        const { t } = say.current;
        return {
          title: t('bulk.arriving.title', { count: total }),
          subtitle: t('bulk.arriving.cardLine', { done, total }),
        };
      },
      channel: () => {
        const { tCommon } = say.current;
        return tCommon('backgroundWork.channel');
      },
    });
  }, []);
}
