import { PostHogMaskView } from 'posthog-react-native';
import { useArchiveSections } from './use-archive-sections';
import { useCallback, useMemo, useState } from 'react';
import { Redirect, router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { useGradeFormat } from '../../../hooks/use-grade-format';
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
import { trackOpened } from '../../video-compare/track-opened';
import { useComparisons } from '../../video-compare/use-comparisons';
import { buildNoticesSection } from './notices-section';
import { useEditorSettings } from './use-editor-settings';
import { useRailSettings } from './use-rail-settings';
import { useSpeedSettings } from './use-speed-settings';
import { useVideoNotices } from './use-video-notices';
import { useVideosPage, type VideosPage } from './use-videos-page';
import { useWatching } from './use-watching';
import { buildVideosModel } from './videos-model';
import { buildWatchingSection } from './watching-section';

/** Android draws a whole section at once, so a long history comes in pages. */
const PAGE = 20;

/** Hiding the row in Settings is not a guard: a link reaches this page directly. */
export function VideosSettingsScreen() {
  const page = useVideosPage();
  if (page === null) {
    return <Redirect href="/settings" />;
  }
  return page ? <VideosSettings {...page} /> : null;
}

/** Settings › Videos. Keep private storage controls separate from account watch history and analytics. */
function VideosSettings({ compares, adds, watches }: VideosPage) {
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
  const editor = useEditorSettings();
  const watching = useWatching(watches);
  const notices = useVideoNotices(adds || watches);
  const rail = useRailSettings();
  const speeds = useSpeedSettings();

  const onOfferChange = useCallback(
    (shown: boolean) => {
      hapticSelection();
      setOfferShown(shown);
    },
    [setOfferShown],
  );
  const pairs = useMemo(
    () =>
      saved?.map(({ comparison: { id, climb, other, moves }, playable }) => ({
        id,
        climbName: climb.name,
        climbLine: climbLine(climb, formatGrade, t),
        other: other.kind === 'climber' ? (other.name ?? t('video:compare.otherClimber')) : null,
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
        trackOpened('settings', 'saved', pair.comparison);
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
          offer: compares || adds ? { shown: offerShown, compares, adds, onChange: onOfferChange } : null,
          // Someone who can only add videos has nothing to compare, so nothing about comparing either.
          pairs: compares ? pairs : null,
          listed,
          onShowMore,
          bytes,
          deleting,
          onOpen,
          onDeleteAll: () => void onDeleteAll(),
        }),
        'videos',
      ),
    [t, offerShown, compares, adds, onOfferChange, pairs, listed, onShowMore, bytes, deleting, onOpen, onDeleteAll],
  );
  const archiveSections = useArchiveSections();
  const whole = useMemo(() => {
    const logbook = model.sections.filter(({ key }) => key === 'offer');
    const saved = model.sections.filter(({ key }) => key !== 'offer');
    return {
      ...model,
      sections: [
        ...archiveSections,
        // Whether somebody wants their watch history kept is nobody's business, so no `Setting Changed` for it.
        ...(watches ? [buildWatchingSection(t, watching)] : []),
        // Not reported either, and gone while the server says nothing about them.
        ...(notices ? [buildNoticesSection(t, notices)] : []),
        // These rows and the editor's report their own changes, so they stay out of what does that for the others.
        ...(watches ? [rail, speeds] : []),
        ...logbook,
        ...(adds ? editor : []),
        ...saved,
      ],
    };
  }, [model, editor, adds, watches, watching, notices, rail, speeds, t, archiveSections]);
  const form = <MoreForm model={whole} />;
  return archiveSections.length ? <PostHogMaskView style={{ flex: 1 }}>{form}</PostHogMaskView> : form;
}
