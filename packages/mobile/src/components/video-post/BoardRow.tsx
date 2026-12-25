import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { videoPlace, whatOthersSee } from '../../lib/climb-videos/video-place';
import type { ClimbVideoBoard } from '../../lib/video-post/climb-video-requests';
import { useTheme } from '../../providers/theme-provider';
import { Icon } from '../Icon';
import { insetGroupedRowStyles } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

export type BoardRowProps = {
  board: ClimbVideoBoard | null;
  /** The climb's type of board. */
  boardName: string;
  disabled?: boolean;
  onPress: () => void;
};

/** On the Post screen: the board the video says it was filmed on, and what others get to see of that. */
export function BoardRow({ board, boardName, disabled = false, onPress }: BoardRowProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const title = board ? videoPlace(board, boardName, t) : t('place.which');
  const whoSees = () => {
    if (!board) {
      return t('place.optional');
    }
    if (board.seenBy === 'EVERYONE') {
      return t('place.shown');
    }
    // Only this phone knows of the board so far.
    return whatOthersSee(board, boardName, t) ?? t('place.unsure');
  };
  const line = whoSees();
  return (
    <PressableSurface
      testID="post-board"
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${line}`}
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      style={insetGroupedRowStyles.row}
    >
      <View style={insetGroupedRowStyles.leading}>
        <Icon name="gym" size={22} color={systemColors.secondaryLabel} />
      </View>
      <View style={insetGroupedRowStyles.text}>
        <Text variant="body">{title}</Text>
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {line}
        </Text>
      </View>
      <Icon name="chevron.right" size={16} color={systemColors.tertiaryLabel} />
    </PressableSurface>
  );
}
