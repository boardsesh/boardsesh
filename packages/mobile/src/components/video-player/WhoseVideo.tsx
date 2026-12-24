import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { Avatar } from '../Avatar';
import { Button } from '../Button';
import type { ButtonProps } from '../Button.types';
import { storyColors } from '../story-player/story-palette';
import { COMPARE_TEXT_SCALE } from '../video-compare/compare-styles';
import { CompareText } from '../video-compare/CompareText';

type WhoseVideoProps = {
  /** How the row names them. "You" for the climber's own. */
  name: string;
  /** Whose picture. Its initials come from their own name, never from "You". */
  face: { name: string | null; avatarUrl: string | null };
  /** How the climber's own is doing, until it is live. */
  line?: string | null;
  note?: string | null;
  isWrong?: boolean;
  /** At the trailing edge, where the thumb is. */
  action?: Pick<ButtonProps, 'title' | 'icon' | 'onPress'> | null;
};

/** Under the video: who is climbing, how their own is doing, and the one thing to do next. */
export function WhoseVideo({ name, face, line, note, isWrong = false, action }: WhoseVideoProps) {
  return (
    <View style={styles.row}>
      <Avatar uri={face.avatarUrl} name={face.name} size={36} />
      <View style={styles.words}>
        <CompareText variant="subheadline" emphasized color={storyColors.label} numberOfLines={line ? 1 : 2}>
          {name}
        </CompareText>
        {line ? (
          <CompareText variant="footnote" color={isWrong ? storyColors.error : storyColors.secondaryLabel}>
            {line}
          </CompareText>
        ) : null}
        {note ? (
          <CompareText variant="footnote" color={storyColors.secondaryLabel}>
            {note}
          </CompareText>
        ) : null}
      </View>
      {action ? (
        <Button {...action} variant="tonal" size="small" maxFontSizeMultiplier={COMPARE_TEXT_SCALE} minHeight={44} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
  words: { flex: 1 },
});
