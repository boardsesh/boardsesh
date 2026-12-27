import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { ChromeIconButton } from '../ChromeIconButton';
import { storyColors } from '../story-player/story-palette';
import type { PageParts } from '../video-player/FeedPage';
import { overVideo } from '../video-player/over-video';
import { ClipWords } from './ClipWords';
import { SortAnswers } from './SortAnswers';
import type { Outcome, VideoClimb } from './your-video';

export const ANSWERS_HEIGHT = 56 + spacing[3] + spacing[2];

type SortingParts = Pick<PageParts, 'size' | 'still' | 'sound' | 'menu' | 'onClose' | 'part'> & {
  climb: VideoClimb | null;
  /** Where it was climbed, or when it was filmed. */
  line: string;
  /** What the climb and the guess come from. */
  note?: string | null;
  /** ‹ to the list that it came out of, ✕ when there is none. */
  leading: 'back' | 'close';
  /** Which one of how many. */
  step: { index: number; total: number };
  answer: Outcome | null;
  guess: Outcome | null;
  onAnswer: (outcome: Outcome) => void;
  /** Its file is gone, or an answer is being saved. */
  isOff?: boolean;
  /** Null when there is nothing to take back. */
  onUndo: (() => void) | null;
  /** To pick another climb. */
  onClimb: () => void;
  /** Room above the answers for the import, which the pages have in common. */
  above?: number;
};

/**
 * What is on the page of a video that waits for its answers: the bars of the posted ones, which climb it is, and
 * the two answers under everything else. It has no buttons for other climbers, who never see it.
 */
export function useSortingParts({
  climb,
  line,
  note,
  leading,
  step: { index, total },
  answer,
  guess,
  onAnswer,
  isOff,
  onUndo,
  onClimb,
  above = 0,
  ...parts
}: SortingParts): PageParts {
  const { t } = useTranslation('video');
  const top = useMemo(
    () => ({
      leading,
      // One video is not the first of anything.
      title: total > 1 ? t('yours.step', { index, total }) : undefined,
      before: onUndo ? (
        <ChromeIconButton
          icon="undo"
          role="action"
          onPress={onUndo}
          accessibilityLabel={t('bulk.undo')}
          color={storyColors.progress}
          style={overVideo.circle}
          testID="sorting-undo"
        />
      ) : null,
    }),
    [t, leading, index, total, onUndo],
  );
  const name = climb?.name ?? t('share.title');
  return {
    ...parts,
    label: name,
    names: <ClipWords climb={climb} line={line} note={note} onClimb={onClimb} />,
    rail: null,
    isRailHidden: true,
    like: null,
    top,
    under: {
      height: ANSWERS_HEIGHT + above,
      node: (
        <View style={styles.answers}>
          <SortAnswers
            answer={answer}
            guess={guess}
            context={[name, line].join(', ')}
            disabled={isOff}
            onAnswer={onAnswer}
          />
        </View>
      ),
    },
  };
}

const styles = StyleSheet.create({
  answers: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
});
