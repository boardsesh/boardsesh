import { StyleSheet, Text as RNText } from 'react-native';
import { iosSystemColors } from '../../theme/ios-colors';

/** A grade as part of a cover's artwork, as on Home's covers, so it has one size and is never cut. */
export function CoverGrade({ grade, size }: { grade: string; size: number }) {
  return (
    <RNText
      allowFontScaling={false}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.5}
      style={[styles.grade, { fontSize: size, lineHeight: Math.ceil(size * 1.08), letterSpacing: -size * 0.03 }]}
    >
      {grade}
    </RNText>
  );
}

const styles = StyleSheet.create({ grade: { color: iosSystemColors.white, fontWeight: '900' } });
