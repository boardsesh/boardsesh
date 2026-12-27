import { withAlpha } from '@boardsesh/velvet-tokens';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet } from 'react-native';
import { storyColors as colors } from '../story-player/story-palette';

const tint = [colors.wash, colors.washClear] as const;
const shade = [withAlpha(colors.ground, 0.84), withAlpha(colors.ground, 0.85), colors.ground] as const;

/** The colour behind the review. Also behind its bar while its code still loads. */
export function ReviewWash() {
  return (
    <>
      <LinearGradient colors={shade} locations={[0, 0.32, 0.82]} style={StyleSheet.absoluteFill} pointerEvents="none" />
      <LinearGradient colors={tint} style={styles.tint} pointerEvents="none" />
    </>
  );
}

const styles = StyleSheet.create({ tint: { position: 'absolute', left: 0, right: 0, top: 0, height: '64%' } });
