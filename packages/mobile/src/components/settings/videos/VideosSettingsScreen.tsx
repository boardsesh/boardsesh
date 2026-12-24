import { useCallback, useMemo, useState } from 'react';
import { Redirect, router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { compareOpened } from '@boardsesh/analytics';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { track } from '../../../lib/analytics';
import { reportError } from '../../../lib/error-reporting';
import { hapticLight, hapticSelection } from '../../../lib/haptics';
import { withSettingTracking } from '../../../lib/settings-analytics';
import { comparedVideosSize, deleteComparison, dropOldVideos } from '../../../lib/video-compare/comparison-store';
import { useAuth } from '../../../providers/auth-provider';
import { useConfirm } from '../../../providers/dialog-provider';
import { useToast } from '../../../providers/toast-provider';
import { useSetting } from '../../../settings';
import { MoreForm } from '../../MoreForm';
import { climbLine } from '../../video-compare/climb-line';
import { useCompareTriesOn } from '../../video-compare/use-compare-tries-on';
import { useComparisons } from '../../video-compare/use-comparisons';
import { buildVideosModel } from './videos-model';

/** Android draws a whole section at once, so a long history comes in pages. */
const PAGE = 20;

/** Hiding the row in Settings is not a guard: a link reaches this page directly. */
export function VideosSettingsScreen() {
  const on = useCompareTriesOn();
  if (on === false) {
    return <Redirect href="/settings" />;
  }
  return on ? <VideosSettings /> : null;
}

/** Settings › Videos. Everything listed here is on this phone only. */
function VideosSettings() {
  const { t } = useTranslation('common');
  const { formatGrade } = useGradeFormat();
  const confirm = useConfirm();
  const { showToast } = useToast();
  const { isAuthenticated } = useAuth();
  const { userId } = useStoredUserId(isAuthenticated);
  const saved = useComparisons(userId);
  const [offerShown, setOfferShown] = useSetting('logbookCompareOfferShown');
  const [deleting, setDeleting] = useState(false);
  const [listed, setListed] = useState(PAGE);
  const onShowMore = useCallback(() => setListed((already) => already + PAGE), []);

  const onOfferChange = useCallback(
    (shown: boolean) => {
      hapticSelection();
      setOfferShown(shown);
    },
    [setOfferShown],
  );
  const pairs = useMemo(
    () =>
      saved?.map(({ comparison: { id, climb, moves }, playable }) => ({
        id,
        climbName: climb.name,
        climbLine: climbLine(climb, formatGrade, t),
        moves: moves.length,
        playable,
      })) ?? null,
    [saved, formatGrade, t],
  );
  const bytes = useMemo(() => comparedVideosSize((saved ?? []).map(({ comparison }) => comparison)), [saved]);

  const onOpen = useCallback(
    (id: string) => {
      const pair = saved?.find(({ comparison }) => comparison.id === id);
      if (!pair) {
        return;
      }
      hapticLight();
      if (pair.playable) {
        const { mode, moves } = pair.comparison;
        const opened = compareOpened({ surface: 'settings', source: 'saved', mode, moves: moves.length });
        track(opened.name, opened.properties);
      }
      router.push({ pathname: '/compare', params: { id } });
    },
    [saved],
  );
  const onDeleteAll = useCallback(async () => {
    const sure = await confirm({
      title: t('video:settings.deleteAllTitle'),
      message: t('video:settings.deleteAllBody'),
      confirmLabel: t('video:settings.deleteAll'),
      cancelLabel: t('actions.cancel'),
      destructive: true,
    });
    if (!sure || !saved) {
      return;
    }
    setDeleting(true);
    try {
      for (const { comparison } of saved) {
        await deleteComparison(comparison);
      }
      await dropOldVideos();
    } catch (error) {
      reportError(error);
      showToast(t('video:compare.deleteFailed'), 'error');
    } finally {
      setDeleting(false);
    }
  }, [confirm, saved, showToast, t]);

  const model = useMemo(
    () =>
      withSettingTracking(
        buildVideosModel({
          t,
          offer: { shown: offerShown, onChange: onOfferChange },
          pairs,
          listed,
          onShowMore,
          bytes,
          deleting,
          onOpen,
          onDeleteAll: () => void onDeleteAll(),
        }),
        'videos',
      ),
    [t, offerShown, onOfferChange, pairs, listed, onShowMore, bytes, deleting, onOpen, onDeleteAll],
  );
  return <MoreForm model={model} />;
}
