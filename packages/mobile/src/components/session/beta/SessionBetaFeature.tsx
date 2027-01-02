import { getGradeColor } from '@boardsesh/board-constants/grade-colors';
import type { SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import type { SessionVideoItem } from '../../../lib/climb-videos/session-page-videos';
import { borderRadius, spacing } from '../../../theme/tokens';
import type { ClimbArtThumbnail } from '../../ClimbArtCard';
import { COVER_STOP_LOCATIONS, gradeStops } from '../../home/cards/climb-cover-ground';
import { GradeGround } from '../../playlist/GradeGround';
import { PressableSurface } from '../../PressableSurface';
import { ShelfSection } from '../../ShelfHeader';
import { CoverGrade } from '../CoverGrade';
import { SessionCoverBoard } from '../SessionCoverBoard';
import { SessionCoverLines, useResultWords } from '../SessionCoverLines';
import type { SessionBetaActions } from './SessionBetaShelf';
import { SessionVideoStill } from './SessionStill';

const HEIGHT = 340;
const STILL_WIDTH = 191;
const BOARD_HEIGHT = 168;

type SessionBetaFeatureProps = Pick<SessionBetaActions, 'onOpenVideo' | 'onOpenClimb' | 'onPosterError'> & {
  item: SessionVideoItem;
  tick: SessionDetailTick;
  climber: SessionFeedParticipant | null;
  isMultiUser: boolean;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
};

/** One video is not a shelf: its still and its climb share one wide cover, side by side. */
export const SessionBetaFeature = memo(function SessionBetaFeature({
  item,
  tick,
  climber,
  isMultiUser,
  onOpenVideo,
  onOpenClimb,
  onPosterError,
  Thumbnail,
}: SessionBetaFeatureProps) {
  const { t } = useTranslation('session');
  const { t: tFeed } = useTranslation('feed');
  const { formatGrade } = useGradeFormat();
  const grade = formatGrade(tick.difficultyName, tick.boardType);
  const stops = useMemo(() => gradeStops(getGradeColor(tick.difficultyName)), [tick.difficultyName]);
  const climberName = (isMultiUser && climber?.displayName?.trim()) || null;
  const result = useResultWords()(tick);
  const openClimb = useCallback(() => onOpenClimb(tick), [onOpenClimb, tick]);
  const climb = tick.climbName ?? t('detail.unknownClimb');
  return (
    <ShelfSection title={t('mobile.sessionPage.beta')}>
      <View style={styles.cover}>
        <SessionVideoStill item={item} onOpen={onOpenVideo} onPosterError={onPosterError} style={styles.still} />
        <PressableSurface
          onPress={openClimb}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={[
            tFeed('mobile.home.sections.beta.openClimb', { climb }),
            grade,
            result,
            climberName,
            tick.comment,
          ]
            .filter(Boolean)
            .join(', ')}
          style={styles.climb}
        >
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <GradeGround stops={stops} locations={COVER_STOP_LOCATIONS} />
          </View>
          {grade ? <CoverGrade grade={grade} size={34} /> : null}
          <View style={styles.board}>
            <SessionCoverBoard tick={tick} height={BOARD_HEIGHT} Thumbnail={Thumbnail} />
          </View>
          <SessionCoverLines tick={tick} climberName={climberName} />
        </PressableSurface>
      </View>
    </ShelfSection>
  );
});

const styles = StyleSheet.create({
  cover: {
    minHeight: HEIGHT,
    marginHorizontal: spacing[4],
    flexDirection: 'row',
    overflow: 'hidden',
    borderRadius: borderRadius.xl,
    borderCurve: 'continuous',
  },
  // The climb keeps half, and takes what the still leaves. A `maxWidth` on the still would leave a gap at the end.
  still: { width: STILL_WIDTH, flexShrink: 1, borderRadius: 0 },
  climb: { flexGrow: 1, flexShrink: 0, flexBasis: '50%', padding: spacing[3] },
  board: { flexGrow: 1, justifyContent: 'center', paddingVertical: spacing[1] },
});
