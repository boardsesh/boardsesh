import { toBoardName } from '@boardsesh/board-config';
import { DEFAULT_GRADE_COLOR, getGradeColor } from '@boardsesh/board-constants/grade-colors';
import type { RecapPage } from '@boardsesh/profile-stats';
import { memo, useEffect } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';
import { springs } from '../../../theme/animations';
import { borderRadius, spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { storyColors } from '../../story-player/story-palette';
import { StoryPageLayout, storyPageStyles, useStorySlot } from '../../story-player/StoryPageLayout';
import { barShare } from '../bar-scale';
import { ProfileGradePill } from '../ProfileGradePill';
import { TOP_SEND_ART, type TopSendCardItem, type TopSendThumbnail } from '../TopSendsShelf';
import { gradesPageText, topClimbPageText, type RecapFormat } from './recap-page-text';

type PageOf<Kind extends RecapPage['kind']> = Extract<RecapPage, { kind: Kind }>;

const ART_ASPECT = TOP_SEND_ART.width / TOP_SEND_ART.height;
// The arrival replay's board: at most 340pt wide.
const ART_MAX_WIDTH = 340;
// Under this the holds stop reading: the page drops the art and keeps every word.
const ART_MIN_HEIGHT = 140;

/** The board art, as large as the room the words leave. One climb, nothing drawn over it. */
function ClimbArt({ climb, Thumbnail }: { climb: TopSendCardItem; Thumbnail: TopSendThumbnail }) {
  const [slot, onLayout] = useStorySlot();
  const boardName = toBoardName(climb.boardType);
  const { layoutId } = climb;
  const height = Math.floor(Math.min(slot.height, Math.min(slot.width, ART_MAX_WIDTH) / ART_ASPECT));
  return (
    <View style={storyPageStyles.slot} onLayout={onLayout}>
      {boardName && layoutId !== null && height >= ART_MIN_HEIGHT ? (
        <View style={styles.artFrame}>
          <Thumbnail
            climbUuid={`${climb.climbUuid}-${climb.angle}`}
            frames={climb.frames}
            boardName={boardName}
            layoutId={layoutId}
            sizeId={climb.sizeId}
            setIds={climb.setIds}
            mirrored={climb.isMirror}
            size={{ width: Math.floor(height * ART_ASPECT), height }}
          />
        </View>
      ) : null}
    </View>
  );
}

export type RecapTopClimbPageProps = {
  page: PageOf<'topClimb'>;
  /** The top send with what its art needs; null draws the words alone. */
  art: TopSendCardItem | null;
  Thumbnail: TopSendThumbnail;
  format: RecapFormat;
};

/** The top send: the board as the hero, its grade, name and details centred under it. */
export const RecapTopClimbPage = memo(function RecapTopClimbPage({
  page,
  art,
  Thumbnail,
  format,
}: RecapTopClimbPageProps) {
  const text = topClimbPageText(page, art ?? page.climb, format);
  const heading = (
    <Text variant="title3" emphasized color={storyColors.secondaryLabel} accessibilityRole="header">
      {text.eyebrow}
    </Text>
  );
  if (!art) {
    return (
      <StoryPageLayout heading={heading} focusAlign="end">
        <Text variant="largeTitle" emphasized color={storyColors.label}>
          {text.name}
        </Text>
        <View style={styles.metaRow}>
          {text.grade ? <ProfileGradePill grade={text.grade} /> : null}
          <Text variant="title3" color={storyColors.secondaryLabel} style={styles.meta}>
            {text.meta}
          </Text>
        </View>
      </StoryPageLayout>
    );
  }
  return (
    <StoryPageLayout
      heading={heading}
      caption={
        // Under the art, never on it.
        <View style={styles.caption}>
          {text.grade ? <ProfileGradePill grade={text.grade} /> : null}
          <Text variant="title2" emphasized color={storyColors.label} style={styles.centred}>
            {text.name}
          </Text>
          <Text variant="subheadline" color={storyColors.secondaryLabel} style={styles.centred}>
            {text.meta}
          </Text>
        </View>
      }
    >
      <ClimbArt climb={art} Thumbnail={Thumbnail} />
    </StoryPageLayout>
  );
});

const GRADE_BAR_MAX = 32;
const GRADE_BAR_MIN = 14;
const GRADE_BAR_MIN_SHARE = 0.08;
// The grade and count columns match, so the bars centre on the page. They grow with the text.
const SIDE_COLUMN = 52;
const BAR_STAGGER_MS = 40;

type GradeBar = ReturnType<typeof gradesPageText>['bars'][number];

const PyramidRow = memo(function PyramidRow({
  bar,
  share,
  height,
  column,
  index,
  animate,
}: {
  bar: GradeBar;
  share: number;
  height: number;
  column: number;
  index: number;
  animate: boolean;
}) {
  const grow = useSharedValue(animate ? 0 : 1);
  useEffect(() => {
    grow.value = animate ? withDelay(index * BAR_STAGGER_MS, withSpring(1, springs.gentle)) : 1;
  }, [animate, index, grow]);
  const growStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: grow.value }] }));
  return (
    <View style={styles.gradeRow}>
      {/* The column grows with its label: a grade is never cut. */}
      <Text variant="headline" emphasized color={storyColors.label} style={[styles.gradeLabel, { minWidth: column }]}>
        {bar.label}
      </Text>
      <View style={[styles.gradeTrack, { height }]}>
        <Animated.View
          style={[
            styles.gradeBar,
            {
              height,
              width: `${share * 100}%`,
              borderRadius: Math.min(borderRadius.md, height / 2),
              backgroundColor: getGradeColor(bar.label) ?? DEFAULT_GRADE_COLOR,
            },
            growStyle,
          ]}
        />
      </View>
      <Text
        variant="headline"
        numeric
        color={storyColors.secondaryLabel}
        style={[styles.gradeCount, { minWidth: column }]}
      >
        {bar.sends}
      </Text>
    </View>
  );
});

/** Where the sends sat: a centred pyramid, hardest on top, the most-sent grades in a sentence. */
export const RecapGradesPage = memo(function RecapGradesPage({
  page,
  format,
  animate,
}: {
  page: PageOf<'grades'>;
  format: RecapFormat;
  animate: boolean;
}) {
  const text = gradesPageText(page, format);
  const [slot, onLayout] = useStorySlot();
  const column = Math.ceil(SIDE_COLUMN * Math.min(useWindowDimensions().fontScale, 2));
  const most = text.bars.reduce((max, bar) => Math.max(max, bar.sends), 0);
  const rows = Math.max(1, text.bars.length);
  const height = Math.max(GRADE_BAR_MIN, Math.min(GRADE_BAR_MAX, (slot.height - (rows - 1) * spacing[3]) / rows));
  const caption =
    text.flashes || text.hardest ? (
      <>
        {text.flashes ? (
          <Text variant="title3" color={storyColors.label}>
            {text.flashes}
          </Text>
        ) : null}
        {text.hardest ? (
          <Text variant="title3" color={storyColors.secondaryLabel}>
            {text.hardest}
          </Text>
        ) : null}
      </>
    ) : null;
  return (
    <StoryPageLayout
      heading={
        <Text variant="title1" emphasized color={storyColors.label} accessibilityRole="header">
          {text.headline}
        </Text>
      }
      caption={caption}
    >
      <View style={storyPageStyles.slot} onLayout={onLayout}>
        {slot.height > 0 ? (
          <View style={styles.pyramid}>
            {text.bars.map((bar, index) => (
              <PyramidRow
                key={bar.label}
                bar={bar}
                share={barShare(bar.sends, most, GRADE_BAR_MIN_SHARE)}
                height={height}
                column={column}
                index={index}
                animate={animate}
              />
            ))}
          </View>
        ) : null}
      </View>
    </StoryPageLayout>
  );
});

const styles = StyleSheet.create({
  artFrame: { borderRadius: borderRadius.lg, borderCurve: 'continuous', overflow: 'hidden' },
  caption: { alignItems: 'center', gap: spacing[1] },
  centred: { textAlign: 'center' },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing[2], marginTop: spacing[3] },
  meta: { flexShrink: 1 },
  pyramid: { alignSelf: 'stretch', gap: spacing[3] },
  gradeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  gradeLabel: { flexShrink: 0, textAlign: 'right' },
  gradeTrack: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  gradeBar: { borderCurve: 'continuous' },
  gradeCount: { flexShrink: 0, textAlign: 'left' },
});
