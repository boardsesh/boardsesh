import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { storyColors as colors } from '../story-player/story-palette';
import { Text } from '../Text';
import { TextAction } from '../TextAction';

type Props = {
  /** What was done. */
  line: string;
  action: string;
  accessibilityLabel?: string;
  onPress: () => void;
  /** Under the header it stands in the middle, like the line above it. */
  isCentred?: boolean;
  testID: string;
};

/** What the app or the climber did just now, with the way back beside it. Not a toast: that is behind this cover. */
export function InlineUndo({ line, action, accessibilityLabel, onPress, isCentred, testID }: Props) {
  return (
    <View style={[styles.row, isCentred && styles.centred]} testID={testID}>
      <Text variant="subheadline" color={colors.secondaryLabel} numberOfLines={1} style={styles.line}>
        {line}
      </Text>
      <TextAction label={action} accessibilityLabel={accessibilityLabel} onPress={onPress} testID={`${testID}-undo`} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  centred: { justifyContent: 'center', paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
  line: { flexShrink: 1 },
});
