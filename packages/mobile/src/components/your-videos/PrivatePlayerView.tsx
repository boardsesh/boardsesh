import { useMemo, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { ChromeIconButton } from '../ChromeIconButton';
import { SheetTopBarTrailingButton } from '../SheetTopBar';
import { storyColors } from '../story-player/story-palette';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import type { TransportSound } from '../video-compare/CompareTransport';
import type { Size } from '../video-compare/stage-layout';
import type { Playback } from '../video-compare/use-deck';
import { FeedPage } from '../video-player/FeedPage';
import { overVideo } from '../video-player/over-video';
import type { UnderFinger } from '../video-player/use-study';
import { ClipWords } from './ClipWords';
import { SortAnswers } from './SortAnswers';
import type { Outcome, VideoClimb } from './your-video';

const ANSWERS_HEIGHT = 56 + spacing[3] + spacing[2];

/** Sorting: which one of how many, the two answers and a way back. */
export type SortingPlayer = {
  step: { index: number; total: number };
  answer: Outcome | null;
  guess: Outcome | null;
  onAnswer: (outcome: Outcome) => void;
  /** Null when there is nothing to take back. */
  onUndo: (() => void) | null;
};

export type PrivatePlayerViewProps = {
  climb: VideoClimb | null;
  line: string;
  note?: string | null;
  size: Size;
  playback: Playback;
  sound: TransportSound | null;
  menu: CompareMenuAction[];
  /** Null for a video that was sorted before. */
  sorting: SortingPlayer | null;
  /** Null where there is nothing to post, such as an attempt. */
  onPost: (() => void) | null;
  onClimb: () => void;
  onClose: () => void;
  children: ReactNode;
};

/** A climber's own private video: the player of posted videos, without its buttons for other climbers. */
export function PrivatePlayerView({
  climb,
  line,
  note,
  size,
  playback,
  sound,
  menu,
  sorting,
  onPost,
  onClimb,
  onClose,
  children,
}: PrivatePlayerViewProps) {
  const { t } = useTranslation('video');
  const finger = useRef<UnderFinger | null>(null);
  const onUndo = sorting?.onUndo ?? null;
  const step = sorting?.step;
  const top = useMemo(
    () => ({
      leading: 'back' as const,
      title: step ? t('yours.step', step) : undefined,
      before: onUndo ? (
        <ChromeIconButton
          icon="undo"
          role="action"
          onPress={onUndo}
          accessibilityLabel={t('bulk.undo')}
          color={storyColors.progress}
          style={overVideo.circle}
        />
      ) : null,
      after: onPost ? (
        <SheetTopBarTrailingButton kind="send" label={t('post.post')} prominent onPress={onPost} />
      ) : null,
    }),
    [t, step, onUndo, onPost],
  );
  return (
    <FeedPage
      label={climb?.name ?? t('share.title')}
      size={size}
      still={null}
      names={<ClipWords climb={climb} line={line} note={note} onClimb={onClimb} />}
      rail={null}
      isRailHidden
      menu={menu}
      onClose={onClose}
      top={top}
      under={
        sorting && {
          height: ANSWERS_HEIGHT,
          node: (
            <View style={styles.answers}>
              <SortAnswers look="wide" answer={sorting.answer} guess={sorting.guess} onAnswer={sorting.onAnswer} />
            </View>
          ),
        }
      }
      sound={sound}
      like={null}
      playback={playback}
      finger={finger}
      notice={null}
      hasControls
      isActive
    >
      {children}
    </FeedPage>
  );
}

const styles = StyleSheet.create({
  answers: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
});
