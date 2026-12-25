import { StyleSheet, View } from 'react-native';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

export const PIN = 18;

type MovePinProps = {
  number: number;
  /** Points from the start of the track. */
  left: number;
  /** The move on screen can't be next to this one. A square as well as red, for whoever can't tell the colour. */
  clashes?: boolean;
};

/** A lined-up move on a track. The same number stands on every track. */
export function MovePin({ number, left, clashes = false }: MovePinProps) {
  return (
    <View style={[styles.pin, clashes ? styles.clash : null, { left: left - PIN / 2 }]} pointerEvents="none">
      <Text variant="caption2" emphasized numeric color={storyColors.ground} maxFontSizeMultiplier={1}>
        {number}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pin: {
    position: 'absolute',
    minWidth: PIN,
    height: PIN,
    borderRadius: PIN / 2,
    borderWidth: 1,
    borderColor: storyColors.ground,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: storyColors.progress,
  },
  // Over its neighbours, or a move close by could hide it.
  clash: { zIndex: 1, borderRadius: 4, backgroundColor: storyColors.error },
});
