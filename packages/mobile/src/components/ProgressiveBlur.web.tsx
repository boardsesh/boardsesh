import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../providers/theme-provider';

type ProgressiveBlurProps = {
  style?: StyleProp<ViewStyle>;
  blurAmount?: number;
  layers?: number;
  /** Solid down to this far above the bottom edge, as in the native file. */
  fadeLength?: number;
  scrim?: boolean;
  washOpacity?: number;
};

const FADE_LOCATIONS = [0, 0.55, 1] as const;

export function ProgressiveBlur({ style, fadeLength }: ProgressiveBlurProps) {
  const { colorScheme } = useTheme();
  const backgroundColor = colorScheme === 'dark' ? '#000000' : '#FFFFFF';

  if (fadeLength != null) {
    return (
      <View pointerEvents="none" style={style}>
        <View style={[styles.plateau, { backgroundColor }]} />
        <LinearGradient
          colors={[backgroundColor, `${backgroundColor}00`]}
          pointerEvents="none"
          style={{ height: fadeLength }}
        />
      </View>
    );
  }
  return (
    <View pointerEvents="none" style={style}>
      <LinearGradient
        colors={[backgroundColor, backgroundColor, 'transparent']}
        locations={FADE_LOCATIONS}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

const styles = StyleSheet.create({ plateau: { flex: 1 } });
