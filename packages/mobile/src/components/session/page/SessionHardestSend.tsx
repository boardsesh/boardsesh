import { getGradeColor } from '@boardsesh/board-constants/grade-colors';
import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { borderRadius, spacing } from '../../../theme/tokens';
import type { ClimbArtThumbnail } from '../../ClimbArtCard';
import { COVER_STOP_LOCATIONS, gradeStops } from '../../home/cards/climb-cover-ground';
import { GradeGround } from '../../playlist/GradeGround';
import { PressableSurface } from '../../PressableSurface';
import { ShelfSection } from '../../ShelfHeader';
import { CoverGrade } from '../CoverGrade';
import { SessionCoverBoard } from '../SessionCoverBoard';
import { SessionCoverLines, useResultWords } from '../SessionCoverLines';
import type { GradedTick } from './session-standing';

const HEIGHT = 196;
const BOARD_HEIGHT = 172;

type SessionHardestSendProps = {
  send: GradedTick;
  /** In a session of several. */
  climberName: string | null;
  onOpenClimb: (tick: SessionDetailTick) => void;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
};

/** Nobody filmed: the hardest send is the cover. */
export const SessionHardestSend = memo(function SessionHardestSend({
  send: { tick, gradeName },
  climberName,
  onOpenClimb,
  Thumbnail,
}: SessionHardestSendProps) {
  const { t } = useTranslation('session');
  const { t: tFeed } = useTranslation('feed');
  const { formatGrade } = useGradeFormat();
  const grade = formatGrade(gradeName, tick.boardType);
  const stops = useMemo(() => gradeStops(getGradeColor(gradeName)), [gradeName]);
  const result = useResultWords()(tick);
  const open = useCallback(() => onOpenClimb(tick), [onOpenClimb, tick]);
  const climb = tick.climbName ?? t('detail.unknownClimb');
  return (
    <ShelfSection title={t('mobile.sessionPage.hardestSend')}>
      <PressableSurface
        onPress={open}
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
        style={styles.cover}
      >
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <GradeGround stops={stops} locations={COVER_STOP_LOCATIONS} />
        </View>
        <View style={styles.words}>
          {grade ? <CoverGrade grade={grade} size={44} /> : null}
          <View style={styles.room} />
          <SessionCoverLines tick={tick} climberName={climberName} />
        </View>
        <View style={styles.board}>
          <SessionCoverBoard tick={tick} height={BOARD_HEIGHT} align="center" Thumbnail={Thumbnail} />
        </View>
      </PressableSurface>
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
  words: { flex: 1, padding: spacing[3] },
  room: { flexGrow: 1, minHeight: spacing[2] },
  board: { width: BOARD_HEIGHT, justifyContent: 'center', marginEnd: spacing[3] },
});
