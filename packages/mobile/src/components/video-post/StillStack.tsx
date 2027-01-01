import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { borderRadius } from '../../theme/tokens';
import { ART_SLOTS } from '../art-slot';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

type WithStill = { id: string; still: ReactNode };

const MOST = 3;
const WIDTH = 28;
const { width: SLOT } = ART_SLOTS.regular;

/**
 * Which sends a row is about, where other rows have a glyph: the first stills, and how many more. As wide as the still
 * of a send, so the words of every row start at the same place. The row itself says the names.
 */
export function StillStack({ sends, hasCount = true }: { sends: readonly WithStill[]; hasCount?: boolean }) {
  const shown = sends.slice(0, MOST);
  const more = sends.length - shown.length;
  const step = shown.length > 1 ? (SLOT - WIDTH) / (shown.length - 1) : 0;
  return (
    <View style={styles.slot} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.stack, { width: WIDTH + step * (shown.length - 1) }]}>
        {shown.map(({ id, still }, place) => (
          <View key={id} style={[styles.still, { left: place * step, zIndex: MOST - place }]}>
            {still}
          </View>
        ))}
      </View>
      {hasCount && more > 0 ? (
        <Text variant="caption1" color={storyColors.secondaryLabel}>
          {`+${more}`}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { width: SLOT, flexShrink: 0, alignItems: 'center' },
  stack: { height: 36 },
  still: {
    position: 'absolute',
    top: 0,
    width: WIDTH,
    height: 36,
    borderRadius: borderRadius.sm,
    overflow: 'hidden',
    boxShadow: `0 0 0 2px ${storyColors.card}`,
  },
});
