import { toBoardName } from '@boardsesh/board-config';
import type { YearRecapPage } from '@boardsesh/profile-stats';
import { memo, useCallback, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, View } from 'react-native';
import { borderRadius, spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { storyColors } from '../../story-player/story-palette';
import { StoryPageLayout, storyPageStyles, useStorySlot } from '../../story-player/StoryPageLayout';
import { ProfileGradePill } from '../ProfileGradePill';
import { TOP_SEND_ART, type TopSendCardItem, type TopSendThumbnail } from '../TopSendsShelf';
import type { RecapFormat } from './recap-page-text';
import { yearTopClimbsPageText } from './year-recap-page-text';

type YearPageOf<Kind extends YearRecapPage['kind']> = Extract<YearRecapPage, { kind: Kind }>;

const ART_ASPECT = TOP_SEND_ART.width / TOP_SEND_ART.height;
const ART_MAX_HEIGHT = TOP_SEND_ART.height;
// Under this the holds stop reading: every row drops its art and keeps its words.
const ART_MIN_HEIGHT = 96;
const ROW_GAP = spacing[4];
// The words beside the art grow with Dynamic Type, then stop, so three rows still fit at XXXL:
// a long name takes two lines, the angle and date one.
const NAME_SCALE_CAP = 1.5;
const META_SCALE_CAP = 1.5;

/** The art height each row gets in `height`, or 0 when the art would be too small to read. */
export function yearTopClimbArtHeight(height: number, rows: number): number {
  const perRow = Math.floor((height - (rows - 1) * ROW_GAP) / Math.max(1, rows));
  const art = Math.min(ART_MAX_HEIGHT, perRow);
  return art >= ART_MIN_HEIGHT ? art : 0;
}

/** A row's words: the grade as a pill, the name, then where and when. */
export type RecapClimbLine = Pick<
  ReturnType<typeof yearTopClimbsPageText>['climbs'][number],
  'name' | 'grade' | 'meta'
>;

/** What a row's board art needs: the year's top sends and the period's benchmarks both carry it. */
export type RecapClimbArt = Pick<
  TopSendCardItem,
  'boardType' | 'layoutId' | 'climbUuid' | 'angle' | 'frames' | 'sizeId' | 'setIds' | 'isMirror'
>;

/** One climb: its own board render on the left, nothing drawn over it, its words beside it. */
export const RecapClimbRow = memo(function RecapClimbRow({
  line,
  art,
  artHeight,
  Thumbnail,
}: {
  line: RecapClimbLine;
  art: RecapClimbArt | undefined;
  artHeight: number;
  Thumbnail: TopSendThumbnail;
}) {
  const boardName = art ? toBoardName(art.boardType) : null;
  const layoutId = art?.layoutId ?? null;
  const drawsArt = art !== undefined && boardName !== null && layoutId !== null && artHeight > 0;
  return (
    <View style={styles.row}>
      {drawsArt ? (
        <View style={styles.artFrame}>
          <Thumbnail
            climbUuid={`${art.climbUuid}-${art.angle}`}
            frames={art.frames}
            boardName={boardName}
            layoutId={layoutId}
            sizeId={art.sizeId}
            setIds={art.setIds}
            mirrored={art.isMirror}
            size={{ width: Math.floor(artHeight * ART_ASPECT), height: artHeight }}
          />
        </View>
      ) : null}
      <View style={styles.words}>
        {line.grade ? (
          <View style={styles.pill}>
            <ProfileGradePill grade={line.grade} />
          </View>
        ) : null}
        <Text
          variant="title3"
          emphasized
          numberOfLines={2}
          maxFontSizeMultiplier={NAME_SCALE_CAP}
          color={storyColors.label}
        >
          {line.name}
        </Text>
        <Text
          variant="subheadline"
          numberOfLines={1}
          maxFontSizeMultiplier={META_SCALE_CAP}
          color={storyColors.secondaryLabel}
        >
          {line.meta}
        </Text>
      </View>
    </View>
  );
});

export type RecapYearTopClimbsPageProps = {
  page: YearPageOf<'yearTopClimbs'>;
  /** The climbs with what their art needs, in the page's order; a missing one draws its words alone. */
  art: readonly TopSendCardItem[];
  Thumbnail: TopSendThumbnail;
  format: RecapFormat;
};

/**
 * Up to three of the year's hardest climbs, hardest first, each its own board render. If the rows
 * still overrun the room (a narrow phone at the largest text), the last one goes, never the
 * hardest; VoiceOver's sentence names all of them either way.
 */
export const RecapYearTopClimbsPage = memo(function RecapYearTopClimbsPage({
  page,
  art,
  Thumbnail,
  format,
}: RecapYearTopClimbsPageProps) {
  const text = yearTopClimbsPageText(page, art, format);
  const [slot, onLayout] = useStorySlot();
  const [dropped, setDropped] = useState(0);
  const lines = text.climbs.slice(0, Math.max(1, text.climbs.length - dropped));
  const artHeight = art.length > 0 ? yearTopClimbArtHeight(slot.height, lines.length) : 0;
  const onListLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (lines.length > 1 && event.nativeEvent.layout.height > slot.height + 1) {
        setDropped((count) => count + 1);
      }
    },
    [lines.length, slot.height],
  );
  return (
    <StoryPageLayout
      heading={
        <Text variant="title1" emphasized color={storyColors.label} accessibilityRole="header">
          {text.eyebrow}
        </Text>
      }
      focusAlign="start"
    >
      <View style={storyPageStyles.slot} onLayout={onLayout}>
        {slot.height > 0 ? (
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
  list: { alignSelf: 'stretch', gap: ROW_GAP },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[4] },
  artFrame: { borderRadius: borderRadius.lg, borderCurve: 'continuous', overflow: 'hidden' },
  words: { flex: 1, minWidth: 0, gap: spacing[1] },
  pill: { flexDirection: 'row' },
});
