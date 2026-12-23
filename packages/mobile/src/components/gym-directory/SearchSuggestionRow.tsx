import { StyleSheet, View } from 'react-native';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, shadows, spacing } from '../../theme/tokens';

/** The suggestions keep at least one row's height, however little room is left. */
const MIN_SUGGESTIONS_HEIGHT = 44;

/**
 * The floating suggestions' height cap: from under the field (`fieldBottom`, in
 * its parent) down to `suggestionsBottom`, less the gap above and below them.
 */
export function suggestionsMaxHeight(suggestionsBottom: number, fieldBottom: number): number {
  return Math.max(MIN_SUGGESTIONS_HEIGHT, suggestionsBottom - fieldBottom - spacing[1] - spacing[2]);
}

export type SearchSuggestionRowProps = {
  icon: IconName;
  title: string;
  /** "Regents Place, London · 2.3 km", or nothing. */
  detail?: string | null;
  onPress: () => void;
  testID?: string;
};

/** One row in a gym search's floating list: a gym, a town, a recent or "Gyms near me". */
export function SearchSuggestionRow({ icon, title, detail, onPress, testID }: SearchSuggestionRowProps) {
  const { systemColors } = useTheme();
  return (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={detail ? `${title}, ${detail}` : title}
      style={searchSuggestionStyles.row}
      testID={testID}
    >
      <Icon name={icon} size={16} color={systemColors.secondaryLabel} />
      <View style={searchSuggestionStyles.label}>
        <Text variant="body" numberOfLines={1}>
          {title}
        </Text>
        {detail ? (
          <Text variant="caption1" tone="secondary" numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
    </PressableSurface>
  );
}

export const searchSuggestionStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: 44,
    paddingHorizontal: spacing[3],
  },
  label: { flex: 1, paddingVertical: spacing[1] },
  /** The list floats under the field, over whatever is below it. */
  panel: {
    position: 'absolute',
    top: '100%',
    left: 0,
    right: 0,
    marginTop: spacing[1],
    borderRadius: borderRadius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    zIndex: 10,
    ...shadows.md,
  },
  sectionTitle: {
    paddingHorizontal: spacing[3],
    paddingTop: spacing[2],
    paddingBottom: spacing[1],
  },
  attribution: {
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
});
