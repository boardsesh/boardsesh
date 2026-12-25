import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../../hooks/use-auth-generation';
import { isAuthCredentialGenerationCurrent } from '../../../lib/auth-store';
import { useConnectivity } from '../../../lib/connectivity/use-connectivity';
import { reportHandledError } from '../../../lib/error-reporting';
import { hapticSelection } from '../../../lib/haptics';
import { openAppSettings } from '../../../lib/open-app-settings';
import {
  changeVideoNoticeSettings,
  videoNoticeSettings,
  type VideoNoticeSettings,
} from '../../../lib/video-post/climb-video-notice-requests';
import { usePhonePush } from '../../../notifications/phone-push';
import { useToast } from '../../../providers/toast-provider';
import type { NoticesState, NoticeSwitch } from './notices-section';

/** What the account wants to hear about, asked anew on every visit. Null until the server has said it. */
export function useVideoNotices(isEnabled: boolean): NoticesState | null {
  const { t } = useTranslation('video');
  const { showToast } = useToast();
  const { effectiveOffline: isOffline } = useConnectivity();
  const generation = useAuthGeneration();
  const client = useQueryClient();
  const queryKey = useMemo(() => ['climbVideoNotificationSettings', generation] as const, [generation]);
  const { data: saved, refetch } = useQuery<VideoNoticeSettings>({
    queryKey,
    queryFn: videoNoticeSettings,
    enabled: isEnabled,
    staleTime: 0,
  });
  const { state: phone, ask } = usePhonePush(isEnabled);
  // From the tap until it is settled, or the native switch doesn't go back when it wasn't saved.
  const [picked, setPicked] = useState<Partial<VideoNoticeSettings>>({});

  const onChange = useCallback(
    async (which: NoticeSwitch, isOn: boolean) => {
      const isStillThem = () => isAuthCredentialGenerationCurrent(generation);
      hapticSelection();
      setPicked((others) => ({ ...others, [which]: isOn }));
      if (which === 'commentPushes' && isOn && phone === 'ask') {
        // What they want is saved whatever they answer: it is for their other phones too.
        void ask();
      }
      try {
        await client.cancelQueries({ queryKey });
        const now = await changeVideoNoticeSettings({ [which]: isOn });
        if (isStillThem()) {
          // Only this one: an answer about another switch can be on its way.
          client.setQueryData<VideoNoticeSettings>(queryKey, (before) => before && { ...before, [which]: now[which] });
        }
      } catch (error) {
        reportHandledError(error);
        if (isStillThem()) {
          showToast(t('settings.watchedNotSaved'), 'error');
          void refetch();
        }
      } finally {
        setPicked(({ [which]: _settled, ...others }) => others);
      }
    },
    [ask, client, generation, phone, queryKey, refetch, showToast, t],
  );

  return useMemo(
    () =>
      saved
        ? {
            saved,
            picked,
            isOffline,
            phone,
            onChange: (which, isOn) => void onChange(which, isOn),
            onAllow: () => void ask(),
            onOpenSettings: () => void openAppSettings(),
          }
        : null,
    [saved, picked, isOffline, phone, onChange, ask],
  );
}
