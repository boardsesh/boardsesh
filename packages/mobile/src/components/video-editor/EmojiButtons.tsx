import { StyleSheet } from 'react-native';
import { textStyles } from '../../theme/typography';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

/** What climbers put under a send. Any other goes in as text. */
const EMOJI = ['💪', '🔥', '🎉', '🙌', '👏', '⚡', '😅', '🤯', '🥵', '🫠'];

type EmojiButtonsProps = { disabled: boolean; onPick: (emoji: string) => void };

/** The emoji to put on a video, side by side. */
export const EmojiButtons = ({ disabled, onPick }: EmojiButtonsProps) =>
  EMOJI.map((emoji) => (
    <PressableSurface
      key={emoji}
      onPress={() => onPick(emoji)}
      disabled={disabled}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={emoji}
      style={styles.emoji}
    >
      <Text allowFontScaling={false} style={styles.face}>
        {emoji}
      </Text>
    </PressableSurface>
  ));

const styles = StyleSheet.create({
  emoji: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  face: textStyles.largeTitle,
});
