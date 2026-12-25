import { PostHogMaskView } from 'posthog-react-native';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, BackHandler, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Archive } from '../../lib/attempts/use-archive';
import { useReviewMatches } from '../../lib/attempts/use-review-matches';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { ReadableColumn } from '../ReadableColumn';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { attemptDate } from './attempt-view';
import { OutcomeButtons } from './OutcomeButtons';
import { ReviewChoice, ReviewProject } from './ReviewChoice';
import { ReviewPlayer } from './ReviewPlayer';
import { ReviewStrip } from './ReviewStrip';
import { ReviewSummary } from './ReviewSummary';
import { useVideoReview } from './use-video-review';

export type ReviewVideosProps = { archive: Archive; focused: boolean; onClose: () => void };

export function ReviewVideos({ archive, focused, onClose }: ReviewVideosProps) {
  const { t, i18n } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { top, bottom } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const review = useVideoReview(archive, focused, onClose);
  const { clips, clip, screen, index, busy, progress, error, back } = review;
  const { matches, loading, recent } = useReviewMatches(archive, clips);
  const match = clip && matches.get(clip.id);
  const suggestion = clip?.project ? undefined : match?.suggested;
  const choosing = screen === 'choose';
  const watching = screen === 'play' && !!clip && !progress;
  const position = t('bulk.position', { index: index + 1, total: clips.length });
  const when = clip?.filmedMs ? attemptDate(clip.filmedMs, i18n.language) : t('bulk.unknown');
  const fallback = loading && !clip?.project ? t('share.loading') : undefined;
  const heading = watching ? position : t('bulk.review');
  const addMore = screen === 'summary' ? { label: t('bulk.more'), onPress: review.add, disabled: busy } : undefined;
  const button = review.count ? t('bulk.save', { number: review.count }) : common('actions.done');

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

  const remove = () =>
    Alert.alert(t('bulk.remove'), t('bulk.original'), [
      { text: common('actions.cancel'), style: 'cancel' },
      { text: common('actions.delete'), style: 'destructive', onPress: review.remove },
    ]);

  const content = () => {
    if (progress || (busy && !clips.length)) {
      return (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.accent} />
          <Text accessibilityLiveRegion="polite" color={colors.label}>
            {progress ?? common('actions.loading')}
          </Text>
        </View>
      );
    }
    if (screen === 'summary') {
      return <ReviewSummary archive={archive} review={review} />;
    }
    if (!clip) {
      return error ? <Button title={t('attempts.import')} onPress={review.add} /> : null;
    }
    if (choosing) {
      return (
        <ReviewChoice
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
    return (
      <ScrollView contentContainerStyle={styles.body} alwaysBounceVertical={false}>
        <ReviewPlayer
          key={clip.id}
          archive={archive}
          clip={clip}
          active={focused && !busy}
          initialTime={review.initialTime}
          onTime={review.remember}
          autoPlay={review.initialTime === 0}
        />
        <ReviewStrip
          archive={archive}
          clips={clips}
          currentId={clip.id}
          onChoose={review.watch}
          disabled={busy}
          compact={height < 780}
        />
        <View style={styles.controls}>
          <ReviewProject
            project={clip.project ?? suggestion?.project ?? null}
            caption={suggestion ? t('bulk.suggested') : fallback}
            evidence={suggestion ?? undefined}
            onPress={() => review.navigate('choose')}
            disabled={busy}
          />
          {clip.missing ? (
            <Text accessibilityRole="alert" color={colors.error}>
              {t('attempts.missing')}
            </Text>
          ) : null}
          <OutcomeButtons
            context={[position, clip.project?.climbName ?? suggestion?.project.climbName ?? t('bulk.choose')].join(
              ', ',
            )}
            outcome={clip.outcome}
            disabled={busy || !!clip.missing}
            onMark={(outcome) => review.mark(outcome, suggestion?.project)}
          />
          <View style={styles.tools}>
            <Button
              title={t('bulk.undo')}
              variant="text"
              icon="undo"
              disabled={busy || !review.canUndo}
              onPress={review.undo}
            />
            <PressableSurface
              style={styles.remove}
              accessibilityRole="button"
              accessibilityLabel={t('bulk.remove')}
              disabled={busy}
              onPress={remove}
            >
              <Icon name="delete" color={colors.secondaryLabel} size={21} />
            </PressableSurface>
            <Button title={t('bulk.skip')} variant="text" disabled={busy} onPress={review.skip} />
          </View>
          <Text variant="footnote" color={colors.secondaryLabel} style={styles.note}>
            {t('bulk.private')}
          </Text>
        </View>
      </ScrollView>
    );
  };
  return (
    <AlwaysDark>
      <PostHogMaskView style={[styles.stage, { paddingTop: top, paddingBottom: bottom }]}>
        <ReadableColumn style={styles.column}>
          <SheetTopBar
            title={choosing ? t('share.title') : heading}
            subtitle={watching || choosing ? when : undefined}
            leading={{ kind: choosing ? 'back' : 'close', onPress: back, disabled: busy }}
            trailing={watching ? { label: button, onPress: () => review.navigate('summary'), disabled: busy } : addMore}
          />
          {error ? (
            <Text accessibilityRole="alert" variant="body" style={styles.error} color={colors.error}>
              {error}
            </Text>
          ) : null}
          {content()}
        </ReadableColumn>
      </PostHogMaskView>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: colors.ground },
  column: { flex: 1 },
  body: { flexGrow: 1, gap: spacing[1] },
  controls: { paddingHorizontal: spacing[4], paddingBottom: spacing[2], gap: spacing[2] },
  tools: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' },
  remove: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  note: { textAlign: 'center' },
  loading: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: spacing[3] },
  error: { padding: spacing[4] },
});
