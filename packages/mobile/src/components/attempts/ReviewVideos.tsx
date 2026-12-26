import { PostHogMaskView } from 'posthog-react-native';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, BackHandler, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { isImporting } from '../../lib/attempts/import-job';
import { useReviewMatches } from '../../lib/attempts/use-review-matches';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { ReadableColumn } from '../ReadableColumn';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { ImportStatus, ImportWaiting } from './ImportStatus';
import { OutcomeButtons } from './OutcomeButtons';
import type { ReviewIntent } from './open-review';
import { ReviewChoice } from './ReviewChoice';
import { ReviewBackdrop, ReviewHeader } from './ReviewChrome';
import { ReviewPlayer } from './ReviewPlayer';
import { ReviewStrip } from './ReviewStrip';
import { ReviewSummary } from './ReviewSummary';
import { ReviewTrack } from './ReviewTrack';
import { useVideoReview } from './use-video-review';

export type ReviewVideosProps = ReviewIntent & { focused: boolean; onClose: () => void };

export function ReviewVideos({ archive, mode, session, focused, onClose }: ReviewVideosProps) {
  const { t } = useTranslation('video');
  const { top, bottom } = useSafeAreaInsets();
  const { height, width, fontScale } = useWindowDimensions();
  const review = useVideoReview(archive, mode, focused, onClose);
  const { clips, clip, screen, index, busy, job, error, back } = review;
  const { matches, loading, recent } = useReviewMatches(archive, clips, session);
  const match = clip && matches.get(clip.id);
  const suggestion = clip?.project ? undefined : match?.suggested;
  // A locked phone cuts the copies short.
  useKeepAwakeWhile(focused && isImporting(job), 'video-import');
  const hasStatus = !!job && (!!clip || screen === 'summary');
  const position = t('bulk.position', { index: index + 1, total: clips.length });

  useEffect(() => {
    if (!focused) {
      return;
    }
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => listener.remove();
  }, [focused, back]);

  const content = () => {
    if (screen === 'summary') {
      return <ReviewSummary archive={archive} review={review} />;
    }
    if (!clip) {
      if (job) {
        return <ImportWaiting job={job} onStop={review.stop} />;
      }
      return error ? (
        <Button title={t('attempts.import')} onPress={review.add} />
      ) : (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      );
    }
    if (screen === 'choose') {
      return (
        <ReviewChoice
          archive={archive}
          clip={clip}
          match={match}
          manual={review.manual}
          setManual={review.setManual}
          recent={recent}
          previous={clips[index - 1]?.project}
          disabled={busy}
          onChoose={review.choose}
        />
      );
    }
    // The layout must not depend on what an import adds, or the video being watched starts over:
    // room for the status row is always kept, and the rail's place with it.
    const available = height - top - bottom - 56;
    // Never nest a vertical list in a vertical scroll view. At accessibility
    // sizes leave room for controls to wrap, with the horizontal strip below.
    const fitsRail = available >= 650 && width >= 350 && fontScale <= 1.2 && !error && !clip.missing;
    const vertical = fitsRail && clip.height > clip.width;
    const strip =
      clips.length > 1 ? (
        <ReviewStrip
          archive={archive}
          clips={clips}
          currentId={clip.id}
          onChoose={review.watch}
          disabled={busy}
          vertical={vertical}
          compact={available < 665}
        />
      ) : null;
    const player = (
      <>
        <ReviewPlayer
          archive={archive}
          clip={clip}
          active={focused && !busy}
          vertical={vertical && !!strip}
          rail={vertical ? strip : undefined}
          initialTime={review.initialTime}
          onTime={review.remember}
          autoPlay={review.initialTime === 0}
        />
        {vertical ? null : strip}
        <ReviewTrack review={review} suggestion={suggestion} loading={loading} />
        {clip.missing ? (
          <Text accessibilityRole="alert" color={colors.error}>
            {t('attempts.missing')}
          </Text>
        ) : null}
        <OutcomeButtons
          context={[position, clip.project?.climbName ?? suggestion?.project.climbName ?? t('bulk.choose')].join(', ')}
          outcome={clip.outcome}
          disabled={busy || !!clip.missing}
          onMark={(outcome) => review.mark(outcome, suggestion?.project)}
        />
      </>
    );
    return !vertical ? (
      <ScrollView contentContainerStyle={styles.scroll} alwaysBounceVertical={false}>
        {player}
      </ScrollView>
    ) : (
      <View style={styles.body}>{player}</View>
    );
  };

  return (
    <AlwaysDark>
      <PostHogMaskView style={styles.stage}>
        <ReviewBackdrop archive={archive} clip={review.covers?.[0] ?? clip} />
        <ReadableColumn style={[styles.column, { paddingTop: top, paddingBottom: bottom }]}>
          <ReviewHeader review={review} position={position} />
          {error ? (
            <Text accessibilityRole="alert" variant="body" style={styles.error} color={colors.error}>
              {error}
            </Text>
          ) : null}
          {hasStatus ? <ImportStatus job={job} onStop={review.stop} /> : null}
          {content()}
        </ReadableColumn>
      </PostHogMaskView>
    </AlwaysDark>
  );
}

const contentInsets = {
  paddingHorizontal: spacing[4],
  paddingBottom: spacing[3],
  paddingTop: spacing[1],
  gap: spacing[1],
};
const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: colors.ground },
  column: { flex: 1 },
  body: { ...contentInsets, flex: 1 },
  scroll: { ...contentInsets, flexGrow: 1 },
  loading: { flex: 1 },
  error: { padding: spacing[4] },
});
