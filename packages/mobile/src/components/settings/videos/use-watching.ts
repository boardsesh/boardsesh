import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuthGeneration } from '../../../hooks/use-auth-generation';
import { isAuthCredentialGenerationCurrent } from '../../../lib/auth-store';
import { refreshCrewRings, refreshVideoCounts } from '../../../lib/climb-videos/video-lists';
import { useConnectivity } from '../../../lib/connectivity/use-connectivity';
import { forgetCrewRingMarks } from '../../../lib/crew-rings-memory';
import { reportHandledError } from '../../../lib/error-reporting';
import { hapticSelection } from '../../../lib/haptics';
import { forgetProjectBetaSeen } from '../../../lib/project-beta-seen';
import { askWatchHistory, videoWatches } from '../../../lib/video-watches/video-watches';
import { clearWatched, setWatchHistory, type WatchHistory } from '../../../lib/video-watches/watch-requests';
import { useConfirm } from '../../../providers/dialog-provider';
import { useToast } from '../../../providers/toast-provider';
import type { WatchingState } from './watching-section';

/** Off, on or cleared, but whether how they watch is kept has to be asked again. */
type Shown = Omit<WatchHistory, 'hasDetail'> & { hasDetail: boolean | null };

/** The account's watch history, asked anew on every visit: another phone may have changed it. */
export function useWatching(watches: boolean): WatchingState {
  const { t } = useTranslation('video');
  const { showToast } = useToast();
  const { effectiveOffline: isOffline } = useConnectivity();
  const confirm = useConfirm();
  const generation = useAuthGeneration();
  const client = useQueryClient();
  const queryKey = useMemo(() => ['videoWatchHistory', generation] as const, [generation]);
  const { data, isError, isFetching, refetch } = useQuery<Shown>({
    queryKey,
    queryFn: askWatchHistory,
    enabled: watches,
    staleTime: 0,
  });
  // What they picked, from the tap until it is settled. The native switch moves by itself and only comes
  // back when its value changes back, so it has to follow the tap also when they then say no.
  const [picked, setPicked] = useState<boolean | null>(null);
  const [isClearing, setIsClearing] = useState(false);

  const isOn = data?.isOn;
  useEffect(() => {
    if (isOn !== undefined) {
      videoWatches.setOff(!isOn);
    }
  }, [isOn]);

  const change = useCallback(
    async (next: boolean) => {
      const isStillThem = () => isAuthCredentialGenerationCurrent(generation);
      hapticSelection();
      setPicked(next);
      try {
        const isSure =
          next ||
          (await confirm({
            title: t('settings.turnOffTitle'),
            message: t('settings.turnOffBody'),
            confirmLabel: t('settings.turnOff'),
            cancelLabel: t('common:actions.cancel'),
            destructive: true,
          }));
        if (!isSure || !isStillThem()) {
          return;
        }
        if (!next) {
          // Before the server knows: from here on nothing they watched leaves this phone.
          videoWatches.setOff(true);
        }
        // What this phone marked by itself belongs to the time before this.
        forgetCrewRingMarks();
        forgetProjectBetaSeen();
        await client.cancelQueries({ queryKey });
        const saved = await setWatchHistory(next);
        if (isStillThem()) {
          videoWatches.setOff(!saved);
          client.setQueryData<Shown>(queryKey, { isOn: saved, hasDetail: null });
          void refreshCrewRings(client);
          void refetch();
          void refreshVideoCounts(client);
        }
      } catch (error) {
        reportHandledError(error);
        if (isStillThem()) {
          if (!next) {
            videoWatches.setOff(false);
          }
          showToast(t('settings.watchedNotSaved'), 'error');
          void refetch();
        }
      } finally {
        setPicked(null);
      }
    },
    [client, confirm, generation, queryKey, refetch, showToast, t],
  );

  const clear = useCallback(async () => {
    const isStillThem = () => isAuthCredentialGenerationCurrent(generation);
    const isSure = await confirm({
      title: t('settings.clearWatchedTitle'),
      message: t('settings.clearWatchedBody'),
      confirmLabel: t('settings.clearWatched'),
      cancelLabel: t('common:actions.cancel'),
      destructive: true,
    });
    if (!isSure || !isStillThem()) {
      return;
    }
    setIsClearing(true);
    try {
      // First here, and with it whatever is on its way: the server also refuses looks from before the clearing.
      videoWatches.empty();
      forgetCrewRingMarks();
      forgetProjectBetaSeen();
      await clearWatched();
      if (isStillThem()) {
        void refreshCrewRings(client);
        void refreshVideoCounts(client);
        showToast(t('settings.watchedCleared'), 'success');
      }
    } catch (error) {
      reportHandledError(error);
      if (isStillThem()) {
        showToast(t('settings.watchedNotCleared'), 'error');
      }
    } finally {
      setIsClearing(false);
    }
  }, [client, confirm, generation, showToast, t]);

  return useMemo<WatchingState>(() => {
    if (data) {
      return {
        kind: 'known',
        isOn: data.isOn,
        picked,
        hasDetail: data.hasDetail,
        isOffline,
        isClearing,
        onChange: (next) => void change(next),
        onClear: () => void clear(),
      };
    }
    if (isOffline) {
      return { kind: 'offline' };
    }
    return isError && !isFetching ? { kind: 'failed', onRetry: () => void refetch() } : { kind: 'loading' };
  }, [data, picked, isOffline, isClearing, change, clear, isError, isFetching, refetch]);
}
