import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { announceQueued } from '../../lib/announce-queued';
import { needsImportRow } from '../../lib/attempts/arrival';
import type { ReadClip } from '../../lib/attempts/review-groups';
import type { Archive } from '../../lib/attempts/use-archive';
import { borderRadius, spacing } from '../../theme/tokens';
import { ReviewTurns } from '../attempts/ReviewTurns';
import type { VideoReview } from '../attempts/use-video-review';
import { Icon } from '../Icon';
import { SHEET_TOP_BAR_HEIGHT } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { PagerList, type PagerListHandle } from '../video-player/PagerList';
import { SlowSpeedContext } from '../video-player/slow-speed';
import { ImportNews, ONE_LINE } from './ImportNews';
import { SortingPage } from './SortingPage';
import type { SortingHabits } from './use-sorting-habits';

type SortingPlayerProps = {
  archive: Archive;
  review: VideoReview;
  /** The one in front of them. */
  reading: ReadClip;
  /** False under another screen. */
  focused: boolean;
  habits: SortingHabits;
};

/** What went wrong, under the top bar. A toast would be behind it, because the player covers the whole screen. */
function Problem({ words }: { words: string }) {
  const { top, left, right } = useSafeAreaInsets();
  useEffect(() => announceQueued(words), [words]);
  const beside = { left: left + spacing[4], right: right + spacing[4] };
  return (
    <View
      style={[styles.problem, { top: top + SHEET_TOP_BAR_HEIGHT + spacing[1], ...beside }]}
      accessible
      accessibilityRole="alert"
    >
      <Icon name="error" size={18} color={storyColors.error} />
      <Text variant="subheadline" color={storyColors.label} style={styles.words}>
        {words}
      </Text>
    </View>
  );
}

const keyOf = ({ clip }: ReadClip) => clip.id;

/**
 * The videos of an import on pages, in the order of the list. `VideoPager` counts its own pages, and here the
 * review says which one is next: after an answer, Undo or Skip. So this is `PagerList` with less around it. The
 * files are on this phone, so only the page in front gets a player.
 */
function Pages({ archive, review, reading, focused, habits, above }: SortingPlayerProps & { above: number }) {
  const { ordered, index } = review;
  const pager = useRef<PagerListHandle>(null);
  const [first] = useState(reading.clip.id);
  const [hasTurned, setTurned] = useState(false);
  if (!hasTurned && reading.clip.id !== first) {
    setTurned(true);
  }
  const go = (to: number) => () => {
    if (!review.busy) {
      pager.current?.goTo(to);
    }
  };
  return (
    <PagerList
      ref={pager}
      pages={ordered}
      keyOf={keyOf}
      active={index}
      onActive={(to) => ordered[to] && review.watch(ordered[to].clip.id)}
      isLocked={review.busy}
      onPullDown={review.back}
      renderPage={(each, page) => (
        <SortingPage
          archive={archive}
          review={review}
          reading={each}
          focused={focused}
          isActive={page === index}
          hasTurned={hasTurned}
          turns={{
            onNext: page < ordered.length - 1 ? go(page + 1) : null,
            isLast: false,
            onPrevious: page > 0 ? go(page - 1) : null,
          }}
          sound={habits.sound}
          above={above}
        />
      )}
    />
  );
}

/** Where a climber watches an import and sorts it, before any of it is saved. It covers the whole screen. */
export function SortingPlayer(props: SortingPlayerProps) {
  const { archive, review, reading, focused, habits } = props;
  // Links are all in at once, so only copies have something to stop or wait for.
  const job = review.job && needsImportRow(review.job) ? review.job : null;
  const [newsHeight, setNewsHeight] = useState(ONE_LINE);
  return (
    <SlowSpeedContext value={habits.lastSlow}>
      <View style={styles.player}>
        {review.splitting ? (
          <ReviewTurns
            archive={archive}
            clip={reading.clip}
            suggestions={review.turnSuggestions}
            focused={focused}
            back={review.back}
            onAdded={review.partAdded}
            onReview={review.showList}
          />
        ) : (
          <>
            <Pages {...props} above={job ? newsHeight : 0} />
            {job ? <ImportNews job={job} onStop={review.stop} onHeight={setNewsHeight} /> : null}
          </>
        )}
        {review.error ? <Problem words={review.error} /> : null}
      </View>
    </SlowSpeedContext>
  );
}

const styles = StyleSheet.create({
  player: { ...StyleSheet.absoluteFill, backgroundColor: storyColors.ground },
  problem: {
    position: 'absolute',
    zIndex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
    backgroundColor: storyColors.card,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  words: { flex: 1 },
});
