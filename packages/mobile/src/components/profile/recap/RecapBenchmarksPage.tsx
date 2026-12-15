import type { RecapBenchmarkExample, RecapBenchmarksPage as BenchmarksPage } from '@boardsesh/profile-stats';
import { memo, useCallback, useMemo, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { storyColors } from '../../story-player/story-palette';
import { StoryPageLayout, storyPageStyles, useStorySlot } from '../../story-player/StoryPageLayout';
import type { TopSendThumbnail } from '../TopSendsShelf';
import { benchmarksPageText } from './recap-benchmarks-page-text';
import type { RecapFormat } from './recap-page-text';
import { RecapClimbRow, yearTopClimbArtHeight, type RecapClimbArt } from './RecapYearTopClimbsPage';

/** An example's board art in the row's shape; undefined when the server joined none. */
function artOf(example: RecapBenchmarkExample): RecapClimbArt | undefined {
  const { art } = example;
  if (!art) {
    return undefined;
  }
  return {
    boardType: example.boardType,
    layoutId: art.layoutId,
    climbUuid: example.climbUuid,
    angle: example.angle,
    frames: art.frames,
    sizeId: art.sizeId,
    setIds: art.setIds.join(','),
    // A benchmark is the list's climb at its angle, never a mirrored send of it.
    isMirror: false,
  };
}

export type RecapBenchmarksPageProps = {
  page: BenchmarksPage;
  Thumbnail: TopSendThumbnail;
  format: RecapFormat;
};

/**
 * The benchmarks first sent in the month or year: the count, the grades finished, then up to three
 * of the climbs, each its own board render with its board named beside it, and the all-time count
 * on the busiest setup at the foot. When the room runs short (large text, a small phone) the
 * all-time line goes first, then climbs from the last, then grade lines from the easiest into
 * "+N more", keeping one climb and one grade; VoiceOver's sentence names all of them either way.
 * Nothing moves, so Reduce Motion changes nothing here.
 */
export const RecapBenchmarksPage = memo(function RecapBenchmarksPage({
  page,
  Thumbnail,
  format,
}: RecapBenchmarksPageProps) {
  const [gradesDropped, setGradesDropped] = useState(0);
  const text = benchmarksPageText(page, format, page.gradeLines.length - gradesDropped);
  const art = useMemo(() => page.examples.map(artOf), [page.examples]);
  const [slot, onLayout] = useStorySlot();
  const [overallDropped, setOverallDropped] = useState(false);
  const [dropped, setDropped] = useState(0);
  const lines = text.examples.slice(0, Math.max(1, text.examples.length - dropped));
  const drawsArt = art.some((item) => item !== undefined);
  const artHeight = drawsArt ? yearTopClimbArtHeight(slot.height, lines.length) : 0;
  const showsOverall = text.overall !== null && !overallDropped;
  // Measured (the slot always has a width) and too small for readable art, or for anything at
  // all: the words around it give way one at a time until the holds fit.
  const crowded = slot.width > 0 && (drawsArt ? artHeight === 0 : slot.height === 0);
  if (crowded) {
    if (showsOverall) {
      setOverallDropped(true);
    } else if (lines.length > 1) {
      setDropped(dropped + 1);
    } else if (text.grades.length > 1) {
      setGradesDropped(gradesDropped + 1);
    }
  }
  const onListLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (event.nativeEvent.layout.height <= slot.height + 1) {
        return;
      }
      if (showsOverall) {
        setOverallDropped(true);
      } else if (lines.length > 1) {
        setDropped((count) => count + 1);
      }
    },
    [showsOverall, lines.length, slot.height],
  );
  return (
    <StoryPageLayout
      heading={
        <>
          <Text variant="title1" emphasized color={storyColors.label} accessibilityRole="header">
            {text.headline}
          </Text>
          {text.grades.map((line) => (
            <Text key={line.key} variant="title3" color={storyColors.label}>
              {line.text}
            </Text>
          ))}
          {text.more ? (
            <Text variant="title3" color={storyColors.secondaryLabel}>
              {text.more}
            </Text>
          ) : null}
        </>
      }
      caption={
        showsOverall ? (
          <Text variant="subheadline" color={storyColors.secondaryLabel}>
            {text.overall}
          </Text>
        ) : null
      }
      focusAlign="start"
    >
      <View style={storyPageStyles.slot} onLayout={onLayout}>
        {slot.height > 0 && lines.length > 0 ? (
          <View style={styles.list} onLayout={onListLayout}>
            {lines.map((line, index) => (
              <RecapClimbRow key={line.key} line={line} art={art[index]} artHeight={artHeight} Thumbnail={Thumbnail} />
            ))}
          </View>
        ) : null}
      </View>
    </StoryPageLayout>
  );
});

const styles = StyleSheet.create({
  list: { alignSelf: 'stretch', gap: spacing[4] },
});
