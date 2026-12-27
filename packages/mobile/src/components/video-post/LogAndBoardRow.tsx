import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { videoPlace, whatOthersSee } from '../../lib/climb-videos/video-place';
import { nowMs } from '../../lib/clock';
import { spacing } from '../../theme/tokens';
import { logTime, logWords } from '../climb-videos/log-words';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import type { BoardRowProps } from './BoardRow';
import type { LogOnPost } from './LogRow';

export type LogAndBoardRowProps = {
  on: Extract<LogOnPost, { kind: 'log' | 'new' }>;
  /** Who can watch because of the log. */
  audience: string;
  /** Null when none of their boards have the climb. One that isn't picked yet is asked for. */
  board: Pick<BoardRowProps, 'board' | 'boardName'> | null;
  onPress: () => void;
};

/** The log and the board of a video in one row, which leaves the room to the video. */
export function LogAndBoardRow({ on, audience, board, onPress }: LogAndBoardRowProps) {
  const { t } = useTranslation('video');
  const { t: sessionT } = useTranslation('session');
  const { title, when } =
    on.kind === 'log'
      ? logWords(on.log, nowMs(), t, sessionT)
      : { title: t('log.newAt', { angle: on.angle }), when: logTime(on.climbedAt, nowMs(), t, sessionT) };
  const where = () => {
    if (!board?.board) {
      return board ? [t('place.which')] : [];
    }
    const { board: picked, boardName } = board;
    const isForEveryone = picked.seenBy === 'EVERYONE';
    return [
      videoPlace(picked, boardName, t),
      ...(isForEveryone ? [] : [whatOthersSee(picked, boardName, t) ?? t('place.unsure')]),
    ];
  };
  const heading = `${title} · ${audience}`;
  const line = [when, ...where()].join(' · ');
  return (
    <PressableSurface
      testID="post-place"
      onPress={onPress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={`${heading}, ${line}`}
      style={styles.row}
    >
      <View style={styles.words}>
        <Text variant="body" color={storyColors.label}>
          {heading}
        </Text>
        <Text variant="subheadline" color={storyColors.secondaryLabel}>
          {line}
        </Text>
      </View>
      <Icon name="chevron.right" size={16} color={storyColors.tertiaryLabel} />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    minHeight: 56,
  },
  words: { flex: 1, minWidth: 0, gap: 2 },
});
