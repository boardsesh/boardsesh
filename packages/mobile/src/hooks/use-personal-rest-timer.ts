import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { changePersonalRestTimer } from '../lib/rest-timer-personal';
import { useQueueSessionId } from '../providers/queue-provider';
import { useSetting } from '../settings';
import { useSessionTimerDriver } from './use-session-timer-driver';
import { useRestTimerStagePacing } from './use-effective-rest-pacing';

/** One preference and transition for Record, the timer sheet and Settings. */
export function usePersonalRestTimer() {
  const { t } = useTranslation('session');
  const [personal] = useSetting('restTimerPersonal');
  const { sessionId } = useQueueSessionId();
  const stage = useRestTimerStagePacing();
  const { role } = useSessionTimerDriver();
  const onValueChange = useCallback((enabled: boolean) => changePersonalRestTimer(enabled, sessionId), [sessionId]);
  const resolveDescription = () => {
    if (personal && role === 'holder') {
      return t('mobile.restTimer.personalHolderHint');
    }
    if (stage) {
      return t('mobile.restTimer.personalWorkoutHint');
    }
    return t('mobile.restTimer.personalHint');
  };

  return {
    label: t('mobile.restTimer.personal'),
    description: resolveDescription(),
    value: personal,
    onValueChange,
  };
}
