import { useEffect, useLayoutEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { useScreenReaderEnabled } from '../../hooks/use-screen-reader-enabled';
import type { DismissSurfaceAndWait } from '../create-climb/use-create-climb-navigation';
import { ClimbLaterLine } from './ClimbLaterLine';
import { useClimbLaterNews, type ClimbLaterNewsEntry, type ClimbLaterNewsStore } from './climb-later-news';
import { PlayListContext } from './PlayListContext';
import type { TopBarCaption } from './top-bar-caption';
import type { TopListContextFrame } from './top-list-context-frame';
import type { TrackLabelParts } from './track-label-text';
import { useSeeClimbLaterList } from './use-see-climb-later-list';

/** As long as the video's line. */
export const CLIMB_LATER_LINE_MS = 5_000;

export type PlayerTopCaptionProps = {
  /** Line 1: the workout stage, or the list the player walks. */
  parts: TrackLabelParts | null;
  /** Line 2 (`resolveTopBarCaption`). */
  caption: TopBarCaption;
  /** The room between ⌄ and the timer + ⋯ cluster. */
  frame: TopListContextFrame;
  height: number;
  climbLaterNews: ClimbLaterNewsStore;
  /** The climb on screen, as the news names it. */
  climbKey: string | null;
  dismissPlayerAndWait?: DismissSurfaceAndWait;
};

/**
 * The player's top bar between ⌄ and ⋯: where the player is, then one caption.
 * After a Climb later tap the caption is what became of it, for a moment, unless
 * the wall or the connection has something to say. It reads that news itself, so
 * a save renders this line and not the player. In the bar and never over the climb.
 */
export function PlayerTopCaption({
  parts,
  caption: { topBarCaption, outranksClimbLater },
  frame,
  height,
  climbLaterNews,
  climbKey,
  dismissPlayerAndWait,
}: PlayerTopCaptionProps) {
  const last = useClimbLaterNews(climbLaterNews);
  useLayoutEffect(() => {
    climbLaterNews.setRoom(!outranksClimbLater);
    return () => climbLaterNews.setRoom(false);
  }, [climbLaterNews, outranksClimbLater]);
  // Never the last climb's words, not even for the frame before they are cleared.
  const news = last !== null && last.climbKey === climbKey && !outranksClimbLater ? last.news : null;
  // Runs while something else has the line too: old news never comes back.
  const timer = last === null ? null : <NewsTimer news={last} store={climbLaterNews} />;
  if (!parts && !topBarCaption && news === null) {
    return timer;
  }
  // The full list takes a sentence more, so it has both lines.
  const line1 = news === 'full' ? null : parts;
  return (
    <>
      {timer}
      <View
        style={[
          styles.frame,
          { height, left: frame.left, right: frame.right },
          frame.measured ? null : styles.unmeasured,
        ]}
      >
        <PlayListContext
          parts={line1}
          caption={news === null ? topBarCaption : null}
          isLineTwoTaken={news !== null}
          testID="play-drawer-track-label"
        />
        {news === null ? null : <NewsLine news={news} hasLineAbove={line1 !== null} dismiss={dismissPlayerAndWait} />}
      </View>
    </>
  );
}

/** Takes the line down after a moment. Apart, so the player only listens for a screen reader while there is one. */
function NewsTimer({ news, store }: { news: ClimbLaterNewsEntry; store: ClimbLaterNewsStore }) {
  const isScreenReaderOn = useScreenReaderEnabled();
  useEffect(() => {
    // A screen reader needs longer than that to get to See list.
    if (isScreenReaderOn) {
      return;
    }
    const timer = setTimeout(store.clear, CLIMB_LATER_LINE_MS);
    return () => clearTimeout(timer);
  }, [news, isScreenReaderOn, store]);
  return null;
}

/** Apart, so the way to the list is only set up while there is a line that leads there. */
function NewsLine({
  dismiss,
  ...line
}: Pick<Parameters<typeof ClimbLaterLine>[0], 'news' | 'hasLineAbove'> & { dismiss?: DismissSurfaceAndWait }) {
  return <ClimbLaterLine {...line} onSeeList={useSeeClimbLaterList(dismiss)} />;
}

const styles = StyleSheet.create({
  // Spans the room ⌄ and the timer + ⋯ cluster leave (insets set inline), and
  // centres the label on the buttons' centre line.
  frame: {
    position: 'absolute',
    top: 0,
    justifyContent: 'center',
  },
  unmeasured: {
    opacity: 0,
  },
});
