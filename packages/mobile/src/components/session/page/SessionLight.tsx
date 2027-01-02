import { DEFAULT_GRADE_COLOR, getGradeColor } from '@boardsesh/board-constants/grade-colors';
import { blobGradient, type BokehBlob } from '@boardsesh/frosted-bokeh';
import { tameForWhite } from '@boardsesh/playlist-covers';
import { LinearGradient } from 'expo-linear-gradient';
import { memo, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { withAlpha } from '../../../theme/colors';
import { FrostedBokeh, type FrostedBokehLayer } from '../../FrostedBokeh';

const HEIGHT = 560;
/** As on Home's covers: the colour is the corner's, and is nearly gone a third of the way across. */
const CORNER = { x: 0, y: 0, r: 330, peak: 0.85 };
const FAR_SIDE = { y: 150, r: 400, peak: 0.2 };
/** Of the contrast of white words on it. */
const TAME = 5.3;
const FADE_STOPS = [0.2, 0.55, 1] as const;

/** The page's ground. A hex, because a gradient that ends in a system colour shows a seam. */
export function usePageColor(): string {
  const { colorScheme, systemColors } = useTheme();
  if (typeof systemColors.background === 'string') {
    return systemColors.background;
  }
  return colorScheme === 'dark' ? '#000000' : '#FFFFFF';
}

/** The light at the top of a session's page, in the colour of its hardest grade. */
export const SessionLight = memo(function SessionLight({ gradeName }: { gradeName: string | null }) {
  const { width } = useWindowDimensions();
  const { colorScheme } = useTheme();
  const page = usePageColor();
  const isDark = colorScheme === 'dark';
  const layer = useMemo<FrostedBokehLayer>(() => {
    const own = getGradeColor(gradeName) ?? DEFAULT_GRADE_COLOR;
    const color = isDark ? tameForWhite(own, TAME) : own;
    const strength = isDark ? 1 : 0.34;
    const blobs: BokehBlob[] = [
      { ...CORNER, color },
      { ...FAR_SIDE, x: width, color },
    ];
    return {
      key: `${gradeName}-${colorScheme}`,
      blobs: blobs.map((blob) => ({ ...blob, gradient: blobGradient(blob, strength) })),
      surface: { base: page, frost: false },
      blend: 'normal',
      opacityScale: strength,
    };
  }, [gradeName, width, isDark, colorScheme, page]);
  const fade = useMemo(() => [withAlpha(page, 0), withAlpha(page, 0.35), page] as const, [page]);
  return (
    <View style={styles.light} pointerEvents="none">
      <FrostedBokeh layer={layer} testID="session-light" />
      <LinearGradient colors={fade} locations={FADE_STOPS} style={StyleSheet.absoluteFill} />
    </View>
  );
});

const styles = StyleSheet.create({ light: { height: HEIGHT } });
