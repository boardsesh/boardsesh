// The "Bring your logbook" card in Home's notices: while a logbook copies, and
// once it lands until its replay is seen. Draws what it is given; the state is
// picked by `useHomeLogbookImportNotice` and formatted by HomeLogbookImportCard.
import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { FadeIn } from 'react-native-reanimated';
import type { ArrivalClimb } from '@boardsesh/graphql/operations';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { BoardThumbnail, type BoardThumbnailBoard } from '../boards/BoardThumbnail';
import { Card } from '../Card';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { ArrivalFrost } from './ArrivalFrost';
import { IndeterminateSweep } from './IndeterminateSweep';

/** The landed card's frost tile. */
export const ARRIVAL_TILE = 56;
/** The landed card crossfades in from the copying one. */
const CROSSFADE_MS = 250;
const MONTH_YEAR: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' };

export type HomeLogbookImportCardViewProps =
  | {
      kind: 'copying';
      brand: string;
      /** The brand's board, for the thumbnail; null shows the boards glyph. */
      board: BoardThumbnailBoard | null;
      /**
       * "4 minutes ago" for when the copy started, or '' when unknown. The
       * container formats it on every read, so it keeps moving while Home
       * stays open (this view is memoised).
       */
      ago: string;
      /** Queued 24 hours or more: "Still in the queue". */
      stale: boolean;
      /** The sweep moves; off under Reduce Motion and in captures. */
      animate: boolean;
      onArtReadinessChange?: (readiness: BoardArtReadiness) => void;
    }
  | {
      kind: 'done';
      brand: string;
      boardType: string;
      /** The hardest send, whose lights make the tile's frost. */
      frostClimb: ArrivalClimb | null;
      count: number;
      unit: 'sends' | 'ticks';
      /** ISO date of the oldest imported tick. */
      since: string | null;
      onPress: () => void;
    };

export const HomeLogbookImportCardView = memo(function HomeLogbookImportCardView(
  props: HomeLogbookImportCardViewProps,
) {
  return (
    <View style={styles.frame} testID={`home-logbook-import-card-${props.kind}`}>
      <Animated.View key={props.kind} entering={FadeIn.duration(CROSSFADE_MS)}>
        {props.kind === 'copying' ? <CopyingCard {...props} /> : <LandedCard {...props} />}
      </Animated.View>
    </View>
  );
});

function CopyingCard({
  brand,
  board,
  ago,
  stale,
  animate,
  onArtReadinessChange,
}: Extract<HomeLogbookImportCardViewProps, { kind: 'copying' }>) {
  const { t } = useTranslation('you');
  const { systemColors } = useTheme();
  const resolveBody = () => {
    if (stale) {
      return t('mobile.logbookArrival.card.stillQueued');
    }
    return ago
      ? t('mobile.logbookArrival.card.copyingStarted', { ago })
      : t('mobile.logbookArrival.card.copyingNoTime');
  };
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <View style={styles.art}>
          {board ? (
            <BoardThumbnail board={board} size="regular" onArtReadinessChange={onArtReadinessChange} />
          ) : (
            <Icon name="boards" size={22} color={systemColors.tertiaryLabel} />
          )}
        </View>
        <View style={styles.text}>
          <Text variant="headline">{t('mobile.logbookArrival.card.copyingTitle', { brand })}</Text>
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {resolveBody()}
          </Text>
          <View style={styles.sweep}>
            <IndeterminateSweep animate={animate} accessibilityLabel={t('mobile.logbookArrival.card.progressLabel')} />
          </View>
        </View>
      </View>
    </Card>
  );
}

function LandedCard({
  brand,
  boardType,
  frostClimb,
  count,
  unit,
  since,
  onPress,
}: Extract<HomeLogbookImportCardViewProps, { kind: 'done' }>) {
  const { t, i18n } = useTranslation('you');
  const { systemColors } = useTheme();
  const headline =
    unit === 'sends'
      ? t('mobile.logbookArrival.card.landedSends', { count })
      : t('mobile.logbookArrival.card.landedTicks', { count });
  const sinceLabel = useMemo(() => {
    const sinceMs = Date.parse(since ?? '');
    return Number.isFinite(sinceMs) ? getCachedDateTimeFormat(i18n.language, MONTH_YEAR).format(sinceMs) : null;
  }, [since, i18n.language]);
  const subtitle = sinceLabel ? t('mobile.logbookArrival.card.landedSince', { brand, date: sinceLabel }) : brand;
  return (
    <Card
      style={styles.card}
      onPress={onPress}
      accessibilityLabel={`${headline}. ${subtitle}`}
      accessibilityHint={t('mobile.logbookArrival.card.openHint')}
    >
      <View style={styles.row}>
        <ArrivalFrost boardType={boardType} climb={frostClimb} width={ARRIVAL_TILE} height={ARRIVAL_TILE} radius={12} />
        <View style={styles.text}>
          <Text variant="headline">{headline}</Text>
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {subtitle}
          </Text>
        </View>
        <Icon name="chevron.right" size={16} color={systemColors.tertiaryLabel} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  frame: { paddingHorizontal: spacing[4], paddingBottom: spacing[5] },
  card: { overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: ARRIVAL_TILE },
  art: { width: ARRIVAL_TILE, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 2 },
  sweep: { marginTop: spacing[2] },
});
