import { toBoardName } from '@boardsesh/board-config';
import { DEFAULT_GRADE_COLOR, getGradeColor } from '@boardsesh/board-constants/grade-colors';
import type { RecapPage } from '@boardsesh/profile-stats';
import { memo, useCallback, useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { borderRadius, spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { barShare } from '../bar-scale';
import { heroStatsStack } from '../hero-layout';
import { ProfileGradePill } from '../ProfileGradePill';
import { TOP_SEND_ART, type TopSendCardItem, type TopSendThumbnail } from '../TopSendsShelf';
import { recapColors } from './recap-palette';
import { gradesPageText, sharePageText, topClimbPageText, type RecapFormat } from './recap-page-text';
import { RecapSendsLead } from './RecapStoryPages';

type PageOf<Kind extends RecapPage['kind']> = Extract<RecapPage, { kind: Kind }>;

const ART_ASPECT = TOP_SEND_ART.width / TOP_SEND_ART.height;
const ART_MAX_WIDTH = 280;
// Under this the holds stop reading: the page drops the art and keeps every word.
const ART_MIN_HEIGHT = 120;

/** The board art, as large as the room the words leave. Nothing is drawn over it. */
function ClimbArt({ climb, Thumbnail }: { climb: TopSendCardItem; Thumbnail: TopSendThumbnail }) {
  const [slot, setSlot] = useState({ width: 0, height: 0 });
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSlot({ width, height });
  }, []);
  const boardName = toBoardName(climb.boardType);
  const { layoutId } = climb;
  const height = Math.floor(Math.min(slot.height, Math.min(slot.width, ART_MAX_WIDTH) / ART_ASPECT));
  return (
    <View style={styles.artSlot} onLayout={onLayout}>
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

export const RecapTopClimbPage = memo(function RecapTopClimbPage({
  page,
  art,
  Thumbnail,
  format,
}: RecapTopClimbPageProps) {
  const text = topClimbPageText(page, art ?? page.climb, format);
  return (
    <View style={[styles.page, art ? styles.pageWithArt : null]}>
      <Text variant="title3" emphasized color={recapColors.secondaryLabel}>
        {text.eyebrow}
      </Text>
      {art ? <ClimbArt climb={art} Thumbnail={Thumbnail} /> : null}
      {/* The name and grade sit under the art, never on it. */}
      <Text variant={art ? 'title2' : 'largeTitle'} emphasized color={recapColors.label} style={styles.climbName}>
        {text.name}
      </Text>
      <View style={styles.metaRow}>
        {text.grade ? <ProfileGradePill grade={text.grade} /> : null}
        <Text variant="title3" color={recapColors.secondaryLabel} style={styles.meta}>
          {text.meta}
        </Text>
      </View>
    </View>
  );
});

const GRADE_BAR_HEIGHT = 18;
const GRADE_BAR_MIN_SHARE = 0.06;

export const RecapGradesPage = memo(function RecapGradesPage({
  page,
  format,
}: {
  page: PageOf<'grades'>;
  format: RecapFormat;
}) {
  const text = gradesPageText(page, format);
  const most = text.bars.reduce((max, bar) => Math.max(max, bar.sends), 0);
  return (
    <View style={styles.page}>
      <Text variant="title1" emphasized color={recapColors.label}>
        {text.headline}
      </Text>
      <View style={styles.grades}>
        {text.bars.map((bar) => (
          <View key={bar.label} style={styles.gradeRow}>
            {/* The column grows with the label: a grade is never cut. */}
            <Text variant="headline" emphasized color={recapColors.label} style={styles.gradeLabel}>
              {bar.label}
            </Text>
            <View style={styles.gradeTrack}>
              <View
                style={[
                  styles.gradeFill,
                  {
                    width: `${barShare(bar.sends, most, GRADE_BAR_MIN_SHARE) * 100}%`,
                    backgroundColor: getGradeColor(bar.label) ?? DEFAULT_GRADE_COLOR,
                  },
                ]}
              />
            </View>
            <Text variant="headline" numeric color={recapColors.secondaryLabel} style={styles.gradeCount}>
              {bar.sends}
            </Text>
          </View>
        ))}
      </View>
      {text.flashes ? (
        <Text variant="title3" color={recapColors.label} style={styles.fact}>
          {text.flashes}
        </Text>
      ) : null}
      {text.hardest ? (
        <Text variant="title3" color={recapColors.secondaryLabel} style={styles.factAfter}>
          {text.hardest}
        </Text>
      ) : null}
    </View>
  );
});

/** One closing number over its label; at large text the number leads its label on one row. */
function ClosingStat({
  label,
  first,
  stacked,
  children,
}: {
  label: string;
  first: boolean;
  stacked: boolean;
  children: ReactNode;
}) {
  if (stacked) {
    return (
      <View style={styles.statRow}>
        {children}
        <Text variant="footnote" color={recapColors.secondaryLabel} style={styles.statRowLabel}>
          {label}
        </Text>
      </View>
    );
  }
  return (
    <View style={[styles.stat, first ? null : styles.statDivided]}>
      {children}
      <Text variant="footnote" color={recapColors.secondaryLabel}>
        {label}
      </Text>
    </View>
  );
}

/** The closing page: the numbers the share card draws, in its order. Share sits below, outside the tap area. */
export const RecapClosingPage = memo(function RecapClosingPage({
  page,
  format,
}: {
  page: PageOf<'share'>;
  format: RecapFormat;
}) {
  const text = sharePageText(page, format);
  const { t } = format;
  const stacked = heroStatsStack(useWindowDimensions().fontScale);
  return (
    <View style={styles.page}>
      <Text variant="title3" emphasized color={recapColors.secondaryLabel} style={styles.eyebrow}>
        {text.eyebrow}
      </Text>
      <RecapSendsLead number={text.number} noun={text.noun} caption={text.caption} />
      <View style={stacked ? styles.statsStacked : styles.stats}>
        <ClosingStat label={t('mobile.profileSummary.stats.sessions')} first stacked={stacked}>
          <Text variant="title2" emphasized numeric color={recapColors.label}>
            {text.sessions}
          </Text>
        </ClosingStat>
        <ClosingStat label={t('mobile.profileSummary.stats.flashes')} first={false} stacked={stacked}>
          <Text variant="title2" emphasized numeric color={recapColors.label}>
            {text.flashes}
          </Text>
        </ClosingStat>
        <ClosingStat label={t('mobile.profileSummary.stats.hardest')} first={false} stacked={stacked}>
          {text.hardest ? (
            <View style={styles.pillRow}>
              <ProfileGradePill grade={text.hardest} />
            </View>
          ) : (
            <Text variant="title2" emphasized color={recapColors.tertiaryLabel}>
              –
            </Text>
          )}
        </ClosingStat>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: 'center', paddingHorizontal: spacing[5] },
  pageWithArt: { justifyContent: 'flex-start', paddingTop: spacing[4], paddingBottom: spacing[6] },
  eyebrow: { marginBottom: spacing[2] },
  artSlot: { flex: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center', marginVertical: spacing[4] },
  artFrame: { borderRadius: borderRadius.lg, overflow: 'hidden' },
  climbName: { marginTop: spacing[1] },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing[2], marginTop: spacing[2] },
  meta: { flexShrink: 1 },
  grades: { marginTop: spacing[6], gap: spacing[3] },
  gradeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  gradeLabel: { minWidth: 44, flexShrink: 0 },
  gradeTrack: { flex: 1, height: GRADE_BAR_HEIGHT, justifyContent: 'center' },
  gradeFill: { height: GRADE_BAR_HEIGHT, borderRadius: GRADE_BAR_HEIGHT / 2 },
  gradeCount: { minWidth: 28, textAlign: 'right', flexShrink: 0 },
  fact: { marginTop: spacing[6] },
  factAfter: { marginTop: spacing[2] },
  stats: { flexDirection: 'row', marginTop: spacing[8] },
  stat: { flex: 1, gap: 2, alignItems: 'flex-start', justifyContent: 'flex-end' },
  statDivided: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderColor: recapColors.separator,
    paddingLeft: spacing[3],
  },
  statsStacked: { marginTop: spacing[6], gap: spacing[2] },
  statRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: spacing[2] },
  statRowLabel: { flexShrink: 1 },
  pillRow: { minHeight: 28, justifyContent: 'center' },
});
