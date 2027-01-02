import { memo, useMemo } from 'react';
import { StyleSheet, Text as RNText, View } from 'react-native';
import { iosSystemColors } from '../../../theme/ios-colors';
import { borderRadius } from '../../../theme/tokens';
import { textStyles } from '../../../theme/typography';
import type { ClimbArtThumbnail } from '../../ClimbArtCard';
import { CoverPlate } from '../../playlist/CoverPlate';
import { GradeGround } from '../../playlist/GradeGround';
import { COVER_STOP_LOCATIONS, gradeStops } from './climb-cover-ground';
import { COVER_GRADE, climbCoverLayout } from './climb-cover-layout';
import { useCardAspect, useCardRender, type HomeCardClimb } from './home-card-climb';

/** A square cover with one whole climb on it, and its grade when asked. The same in light and dark mode. */
export const ClimbCover = memo(function ClimbCover({
  climb,
  size,
  gradeColor,
  grade = null,
  angle,
  inset,
  mirrored,
  Thumbnail,
}: {
  climb: HomeCardClimb;
  size: number;
  /** The ground's colour. Grey without one. */
  gradeColor: string | null | undefined;
  grade?: string | null;
  /** Beside the grade: "40°". */
  angle?: string;
  inset?: number;
  /** The climb was done mirrored. */
  mirrored?: boolean;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
}) {
  const render = useCardRender(climb);
  const aspect = useCardAspect(render);
  const stops = useMemo(() => gradeStops(gradeColor), [gradeColor]);
  const { plate, grade: lockup } = useMemo(
    () => climbCoverLayout({ size, aspect, grade, inset }),
    [size, aspect, grade, inset],
  );
  return (
    <View style={[styles.cover, { width: size, height: size }]}>
      <GradeGround stops={stops} locations={COVER_STOP_LOCATIONS} />
      {render ? (
        <CoverPlate render={render} plate={plate} mirrored={mirrored} loadSprayWall Thumbnail={Thumbnail} />
      ) : null}
      {lockup ? (
        <View style={[styles.lockup, lockup.isAcross ? styles.across : null, { width: lockup.width }]}>
          <RNText
            allowFontScaling={false}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
            style={styles.grade}
          >
            {grade}
          </RNText>
          <RNText allowFontScaling={false} numberOfLines={1} style={styles.angle}>
            {angle}
          </RNText>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  cover: { overflow: 'hidden', borderRadius: borderRadius.xl, borderCurve: 'continuous' },
  lockup: { position: 'absolute', left: COVER_GRADE.left, top: COVER_GRADE.top },
  across: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  grade: {
    color: iosSystemColors.white,
    fontWeight: '900',
    fontSize: COVER_GRADE.fontSize,
    lineHeight: COVER_GRADE.lineHeight,
    letterSpacing: COVER_GRADE.letterSpacing,
  },
  angle: {
    color: iosSystemColors.white,
    fontWeight: '700',
    fontSize: textStyles.footnote.fontSize,
    lineHeight: textStyles.footnote.lineHeight,
  },
});
