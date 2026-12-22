import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import type { GymRowModel } from '@boardsesh/gym-finder';
import { Text } from '../Text';
import { PressableSurface } from '../PressableSurface';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import { GymBadge } from './GymBadge';

export type GymMapRowProps = {
  model: GymRowModel;
  copy: GymFinderCopy;
  onPress: (slug: string) => void;
  /** Press-in starts the place card's reads, so they are often back by the time it opens. */
  onPressIn: (slug: string) => void;
};

/**
 * One gym in the map's list (verdict §3): badge, name, distance trailing, at
 * most two board lines, then where it is and whether the gym runs it. No
 * accessory: Use, Directions and editing live on the place card and gym page.
 */
export const GymMapRow = memo(function GymMapRow({ model, copy, onPress, onPressIn }: GymMapRowProps) {
  const { systemColors } = useTheme();
  const handlePress = useCallback(() => onPress(model.key), [onPress, model.key]);
  const handlePressIn = useCallback(() => onPressIn(model.key), [onPressIn, model.key]);
  const distance = model.distance ? copy.render(model.distance) : null;
  const footer = copy.renderLine(model.footer);
  return (
    <PressableSurface
      onPress={handlePress}
      onPressIn={handlePressIn}
      accessibilityRole="button"
      style={styles.row}
      testID={`gym-map-row-${model.key}`}
    >
      <GymBadge letters={model.letters} family={model.family} logoUrl={model.logoUrl} size={32} />
      <View style={styles.text}>
        <View style={styles.titleLine}>
          <Text variant="headline" numberOfLines={2} style={styles.name}>
            {model.name}
          </Text>
          {distance ? (
            <Text variant="subheadline" color={systemColors.secondaryLabel} numeric>
              {distance}
            </Text>
          ) : null}
        </View>
        {model.boardLines.map((line) => (
          <Text key={`${line.boardType}:${line.label}`} variant="subheadline" color={systemColors.secondaryLabel}>
            {copy.renderLine([{ text: line.label }, ...line.qualifiers])}
          </Text>
        ))}
        {model.moreBoards ? (
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {copy.render(model.moreBoards)}
          </Text>
        ) : null}
        {footer ? (
          <Text variant="footnote" color={systemColors.tertiaryLabel} numberOfLines={1}>
            {footer}
          </Text>
        ) : null}
      </View>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
  text: {
    flex: 1,
    gap: 2,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing[2],
  },
  name: {
    flex: 1,
  },
});
