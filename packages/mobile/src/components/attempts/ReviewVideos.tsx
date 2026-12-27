import { PostHogMaskView } from 'posthog-react-native';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AccessibilityInfo, BackHandler, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { needsImportRow } from '../../lib/attempts/arrival';
import { isImporting } from '../../lib/attempts/import-job-state';
import { AlwaysDark } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { ReadableColumn } from '../ReadableColumn';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { SortingPlayer } from '../your-videos/SortingPlayer';
import { useSortingHabits } from '../your-videos/use-sorting-habits';
import { ClimbOfRecordings } from './ClimbOfRecordings';
import { ImportGate } from './ImportGate';
import { ImportStatus } from './ImportStatus';
import type { ReviewIntent } from './open-review';
import { ReviewArrival } from './ReviewArrival';
import { ReviewBackdrop } from './ReviewBackdrop';
import { ReviewList } from './ReviewList';
import { ReviewSaved, type SavedReview } from './ReviewSaved';
import { ReviewTopBar } from './ReviewTopBar';
import { useReviewText } from './review-text';
import { useSpokenImport } from './use-import-text';
import { useVideoReview } from './use-video-review';

/** The list takes the place of what stood in for it once, and the page after a save comes in the same way. */
const comesIn = FadeIn.duration(200);
const goesOut = FadeOut.duration(200);

export type ReviewVideosProps = ReviewIntent & { focused: boolean; onClose: () => void };

/** A screen reader stays on a button that is gone when the content swaps. Say what is there now. */
function useSpokenPlace(text: string | null, focused: boolean) {
  const spoken = useRef(text);
  useEffect(() => {
    if (focused && spoken.current !== text) {
      spoken.current = text;
      if (text !== null) {
        AccessibilityInfo.announceForAccessibility(text);
      }
    }
  }, [focused, text]);
}

export function ReviewVideos({ focused, onClose, ...intent }: ReviewVideosProps) {
  const { archive } = intent;
  const { t } = useTranslation('video');
  const { whenOf } = useReviewText();
  const { top, bottom } = useSafeAreaInsets();
  const review = useVideoReview(intent, focused, onClose);
  const habits = useSortingHabits();
  const { clips, reading, chosen, place, busy, job, error, back, arrival } = review;
  // A locked phone interrupts copying and ending checks.
  useKeepAwakeWhile(focused && (isImporting(job) || !!review.endings?.running), 'video-import');
  const isListShown = place.screen === 'list';
  const hasStatus = !!job && needsImportRow(job);
  const isStarting = arrival?.step === 'starting';
  // Neither videos nor any on their way: an import that brought none, or one that failed.
  const isEmpty = isListShown && !clips.length && !arrival;
  // A list runs on under the home indicator and keeps the room inside itself.
  const isList = (isListShown && !isEmpty) || place.screen === 'choose' || place.screen === 'saved';
  // The choice has a bar of its own. Both answer Android's Back themselves.
  const hasOwnBar = place.screen === 'choose';
  const hasOwnBack = hasOwnBar || place.screen === 'saved';
  const savedTitle = ({ ids, linked }: SavedReview) =>
    linked ? t('linking.saved', { count: ids.length }) : t('bulk.saved', { count: ids.length });
  const titles = {
    list: t('bulk.title'),
    choose: t('share.title'),
    saved: place.screen === 'saved' ? savedTitle(place.saved) : '',
    // With its number, because two videos of one climb can have the same minute.
    play: reading
      ? [t('bulk.position', { index: review.index + 1, total: review.ordered.length }), whenOf(reading.clip)].join(', ')
      : '',
  };
  const spoken = [titles[place.screen], place.screen === 'play' && reading?.project?.climbName];
  // The screen before the picker says its own title. Null, so that this one is said again after it.
  const announced = review.splitting ? t('turns.find') : spoken.filter(Boolean).join(', ');
  useSpokenPlace(review.gate.step ? null : announced, focused);
  // After the place, which is what they came for.
  useSpokenImport(job, focused);

  useEffect(() => {
    if (!focused || hasOwnBack) {
      return;
    }
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => listener.remove();
  }, [focused, back, hasOwnBack]);

  const notice = (
    <>
      {error ? (
        <View style={styles.error} accessibilityRole="alert">
          <Icon name="error" size={18} color={colors.error} />
          <Text variant="body" color={colors.label} style={styles.words}>
            {error}
          </Text>
        </View>
      ) : null}
      {hasStatus ? <ImportStatus job={job} onStop={review.stop} /> : null}
    </>
  );

  const content = () => {
    if (place.screen === 'saved') {
      return (
        <Animated.View entering={comesIn} style={styles.column}>
          <ReviewSaved
            archive={archive}
            saved={place.saved}
            left={clips.filter(({ missing }) => !missing).length}
            session={intent.session}
            onLogged={review.noteLogged}
            onBack={focused ? back : undefined}
          />
        </Animated.View>
      );
    }
    if (place.screen === 'choose') {
      const { clip } = chosen[0];
      return (
        <ClimbOfRecordings
          title={titles.choose}
          archive={archive}
          chosen={chosen}
          match={review.matches.get(clip.id)}
          logs={review.logs}
          recent={review.recent}
          previous={review.climbBefore(clip.id)}
          isMatching={review.loading}
          isFocused={focused}
          isBusy={busy}
          notice={notice}
          onLeave={back}
          onChoose={review.choose}
        />
      );
    }
    return isEmpty ? (
      <View style={styles.empty}>
        <Button title={t('attempts.import')} onPress={review.add} disabled={!review.canAdd} />
      </View>
    ) : null;
  };

  if (review.gate.step) {
    return <ImportGate gate={review.gate} step={review.gate.step} />;
  }
  return (
    <AlwaysDark>
      <PostHogMaskView style={styles.stage}>
        {/* The intro may still come, and that has none. */}
        {isStarting ? null : (
          <ReviewBackdrop archive={archive} clip={place.screen === 'saved' ? place.saved.covers[0] : reading?.clip} />
        )}
        <ReadableColumn
          style={[styles.column, { paddingTop: top, paddingBottom: isList ? 0 : bottom }]}
          // Under the player nobody sees it.
          accessibilityElementsHidden={!!reading}
          importantForAccessibility={reading ? 'no-hide-descendants' : 'auto'}
        >
          {hasOwnBar || review.splitting ? null : <ReviewTopBar review={review} />}
          {place.screen !== 'choose' ? notice : null}
          <View style={styles.column}>
            {arrival && arrival.step !== 'starting' && isListShown ? (
              <Animated.View key="arrival" exiting={goesOut} style={StyleSheet.absoluteFill}>
                <ReviewArrival moment={arrival} hasRow={hasStatus} hasCheck={review.hasCheck} />
              </Animated.View>
            ) : null}
            {clips.length && !arrival && place.screen !== 'saved' ? (
              <Animated.View key="list" entering={comesIn} exiting={goesOut} style={StyleSheet.absoluteFill}>
                {/* Stays under the player and the climb choice, so it is where it was on the way back. */}
                <View
                  style={[styles.column, !isListShown && styles.behind]}
                  pointerEvents={isListShown ? 'auto' : 'none'}
                  accessibilityElementsHidden={!isListShown}
                  importantForAccessibility={isListShown ? 'auto' : 'no-hide-descendants'}
                >
                  <ReviewList
                    archive={archive}
                    groups={review.groups}
                    endings={review.endings}
                    onWatchEnding={review.watchEnding}
                    isReading={review.isReading}
                    job={job}
                    busy={busy}
                    onOpen={review.watch}
                    onFlip={review.flip}
                    onChange={review.chooseFor}
                  />
                </View>
              </Animated.View>
            ) : null}
            {content()}
          </View>
        </ReadableColumn>
        {reading ? (
          <SortingPlayer archive={archive} review={review} reading={reading} focused={focused} habits={habits} />
        ) : null}
      </PostHogMaskView>
    </AlwaysDark>
  );
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: colors.ground },
  column: { flex: 1 },
  behind: { opacity: 0 },
  empty: { flex: 1, justifyContent: 'center', padding: spacing[4] },
  error: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], padding: spacing[4] },
  words: { flex: 1 },
});
