import { useTranslation } from 'react-i18next';
import { Alert, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { attemptStorage } from '../../../modules/attempt-storage/src';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import type { ReadClip } from '../../lib/attempts/review-groups';
import type { Archive } from '../../lib/attempts/use-archive';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { TransportButton } from '../video-compare/TransportButton';
import { ClimbHeading } from './ClimbHeading';
import { OutcomeButtons } from './OutcomeButtons';
import { ReviewPlayer } from './ReviewPlayer';
import { ReviewStrip } from './ReviewStrip';
import { ReviewTurns } from './ReviewTurns';
import { useReviewText } from './review-text';
import type { VideoReview } from './use-video-review';

/** The top bar and the row an import may put under it. */
const chrome = 56 + 56;

type TrackProps = { review: VideoReview; reading: ReadClip; remove: () => void };

function Track({ review, reading, remove }: TrackProps) {
  const { t } = useTranslation('video');
  const { boardOf, evidence } = useReviewText();
  const { busy, groups, loading } = review;
  const { clip, project } = reading;
  const canSplit =
    !!attemptStorage?.reviewTurns &&
    !!attemptStorage.reserveEnding &&
    !!attemptStorage.cancelEnding &&
    isVideoCutAvailable() &&
    clip.durationMs >= 2000 &&
    !clip.missing &&
    (!clip.link || (clip.link === 'here' && !!clip.sourceRevision));
  const group = groups.find(({ clips }) => clips.includes(reading));
  const reason = group && evidence(group);
  const isSuggested = reading.evidence === 'log' || reading.evidence === 'lit';
  const note = [isSuggested && t('bulk.suggested'), reason].filter(Boolean).join(' · ');
  return (
    <View style={styles.track}>
      <PressableSurface
        style={styles.climb}
        feedback="opacity"
        accessibilityRole="button"
        // No label of its own: the heading inside has the name and the grade.
        accessibilityHint={t('bulk.changeClimb')}
        disabled={busy}
        testID="review-choose-climb"
        onPress={() => review.chooseFor([clip.id])}
      >
        {project ? (
          <ClimbHeading project={project} detail={boardOf(project)} note={note || undefined} />
        ) : (
          <Text variant="title3" emphasized color={colors.label}>
            {loading ? t('bulk.matching') : t('bulk.choose')}
          </Text>
        )}
        <Icon name="chevron.right" size={16} weight="semibold" color={colors.secondaryLabel} />
      </PressableSurface>
      <View style={styles.actions}>
        {review.canUndo ? (
          <TransportButton label={t('bulk.undo')} icon="undo" target={48} disabled={busy} onPress={review.undo} />
        ) : null}
        <TransportButton
          label={t('bulk.skip')}
          icon="skip.next.fill"
          target={48}
          disabled={busy}
          onPress={review.skip}
        />
        <AppMenu
          iconName="more"
          iconAppearance="plain"
          iconColor={colors.label}
          anchorSize={48}
          accessibilityLabel={t('editor.more')}
          actions={[
            { label: t('bulk.more'), systemIcon: 'plus', disabled: !review.canAdd },
            ...(canSplit ? [{ label: t('turns.find'), systemIcon: 'scissors', disabled: !review.canAdd }] : []),
            {
              label: t('bulk.removeAction'),
              destructive: true,
              systemIcon: 'trash',
              disabled: busy,
              dividerBefore: true,
            },
          ]}
          onSelectIndex={(index) => {
            if (index === 0) {
              review.add();
            } else if (index === 1 && canSplit && review.canAdd) {
              review.findTurns();
            } else if (index === (canSplit ? 2 : 1) && !busy) {
              remove();
            }
          }}
        />
      </View>
    </View>
  );
}

type Props = { archive: Archive; review: VideoReview; reading: ReadClip; focused: boolean };

/** One video at a time, for when the still does not say enough. */
export function ReviewWatch(props: Props) {
  const { review, archive, reading, focused } = props;
  if (review.splitting) {
    return (
      <ReviewTurns
        archive={archive}
        clip={reading.clip}
        focused={focused}
        back={review.back}
        onAdded={review.partAdded}
        onReview={review.showList}
      />
    );
  }
  return <WatchOne {...props} />;
}

function WatchOne({ archive, review, reading, focused }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { timeOf } = useReviewText();
  const { top, bottom } = useSafeAreaInsets();
  const { height, width, fontScale } = useWindowDimensions();
  const reducesMotion = useReducedMotion();
  const { ordered, busy, error } = review;
  const { clip, project, outcome } = reading;
  // The layout must not depend on what an import adds, or the video being watched starts over:
  // room for its row is always kept, and the rail's place with it.
  const available = height - top - bottom - chrome;
  // Never nest a vertical list in a vertical scroll view. At accessibility
  // sizes leave room for controls to wrap, with the horizontal strip below.
  const fitsRail = available >= 590 && width >= 350 && fontScale <= 1.2 && !error && !clip.missing;
  const vertical = fitsRail && clip.height > clip.width;
  const remove = () =>
    Alert.alert(t('bulk.remove'), clip.link ? t('storage.removeLinked', { count: 1 }) : t('bulk.original'), [
      { text: common('actions.cancel'), style: 'cancel' },
      { text: t('bulk.removeAction'), style: 'destructive', onPress: review.remove },
    ]);
  const strip =
    ordered.length > 1 ? (
      <ReviewStrip
        archive={archive}
        readings={ordered}
        currentId={clip.id}
        onChoose={review.watch}
        disabled={busy}
        vertical={vertical}
        compact={available < 610}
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
        endingLoop={review.endingLoop}
        trimmed={review.trimmed}
        onTime={review.remember}
        onRemove={remove}
        autoPlay={review.initialTime === 0 && !reducesMotion}
      />
      {vertical ? null : strip}
      <Track review={review} reading={reading} remove={remove} />
      {/* One that stays in their photos says why in the player. */}
      {clip.missing && !clip.link ? (
        <View style={styles.missing} accessibilityRole="alert">
          <Icon name="error" size={18} color={colors.error} />
          <Text color={colors.label}>{t('attempts.missing')}</Text>
        </View>
      ) : null}
      <OutcomeButtons
        context={[timeOf(clip), project?.climbName ?? t('bulk.choose')].join(', ')}
        outcome={clip.outcome}
        suggested={outcome}
        disabled={busy || !!clip.missing}
        onMark={review.mark}
      />
    </>
  );
  return vertical ? (
    <View style={styles.body}>{player}</View>
  ) : (
    <ScrollView contentContainerStyle={styles.scroll} alwaysBounceVertical={false}>
      {player}
    </ScrollView>
  );
}

const contentInsets = {
  paddingHorizontal: spacing[4],
  paddingBottom: spacing[3],
  paddingTop: spacing[1],
  gap: spacing[1],
};
const styles = StyleSheet.create({
  body: { ...contentInsets, flex: 1 },
  scroll: { ...contentInsets, flexGrow: 1 },
  track: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', minHeight: 84 },
  climb: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 200,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: 52,
    paddingVertical: spacing[2],
  },
  actions: { flexDirection: 'row', alignItems: 'center', marginRight: -spacing[2] },
  missing: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
