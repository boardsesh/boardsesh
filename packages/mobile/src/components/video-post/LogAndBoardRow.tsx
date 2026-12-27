import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import { videoPlace, whatOthersSee } from '../../lib/climb-videos/video-place';
import { nowMs } from '../../lib/clock';
import type { ClimbVideoBoard } from '../../lib/video-post/climb-video-requests';
import { isBeingSaved } from '../../lib/video-post/log-to-post';
import { spacing } from '../../theme/tokens';
import { logDay, logTime, logWords } from '../climb-videos/log-words';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

/** What the video goes on. `waiting` while the logbook has not answered, and then the server picks. */
export type LogOnPost =
  | { kind: 'log'; log: LogbookEntry }
  /** One they came from, before the logbook has it. */
  | { kind: 'unseen' }
  /** `climbedAt` is null while its day is not known, and `isDayOnly` when nobody knows the time. */
  | { kind: 'new'; angle: number; climbedAt: string | null; isDayOnly?: boolean }
  /** Theirs to say. Until then nobody knows who can watch. */
  | { kind: 'which' }
  | { kind: 'waiting' }
  /** The same where the server can't pick, so they wait for the logbook, or make a new log. */
  | { kind: 'getting'; hasFailed: boolean };

export type LogAndBoardRowProps = {
  on: LogOnPost;
  /** Who can watch because of the log. */
  audience: string;
  /** Null when none of their boards have the climb. One that isn't picked yet is asked for. */
  board: { board: ClimbVideoBoard | null; boardName: string } | null;
  disabled?: boolean;
  /** Null when there is nothing to change. */
  onPress: (() => void) | null;
};

/** The log as a name, what there is to know about it, and whether that is a sentence. */
function useLogOnPost(on: LogOnPost): { title: string; about: string; isSentence: boolean } {
  const { t } = useTranslation('video');
  const { t: sessionT } = useTranslation('session');
  const sentence = (about: string, title = t('log.yours')) => ({ title, about, isSentence: true });
  switch (on.kind) {
    case 'log': {
      const { title, when } = logWords(on.log, nowMs(), t, sessionT);
      return isBeingSaved(on.log.uuid)
        ? sentence(t('log.beingSaved'), title)
        : { title, about: when, isSentence: false };
    }
    case 'new': {
      const { angle, climbedAt, isDayOnly } = on;
      const when = () => {
        if (climbedAt === null) {
          return '';
        }
        return isDayOnly ? logDay(climbedAt, nowMs(), sessionT) : logTime(climbedAt, nowMs(), t, sessionT);
      };
      return { title: t('log.newAt', { angle }), about: when(), isSentence: false };
    }
    case 'which':
      return sentence('', t('log.which'));
    case 'unseen':
      return sentence(t('log.cameFrom'));
    case 'waiting':
      return sentence(t('log.fits'));
    case 'getting':
      return sentence(on.hasFailed ? t('log.failed') : t('log.loading'));
  }
}

/** The log and the board of a video in one row, which leaves the room to the video. */
export function LogAndBoardRow({ on, audience, board, disabled = false, onPress }: LogAndBoardRowProps) {
  const { t } = useTranslation('video');
  const { title, about, isSentence } = useLogOnPost(on);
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
  const heading = on.kind === 'which' ? title : `${title} · ${audience}`;
  const place = where();
  // Only names and times fit on one line with the board.
  const lines = (isSentence ? [about, place.join(' · ')] : [[about, ...place].filter(Boolean).join(' · ')]).filter(
    Boolean,
  );
  const content = (
    <View style={styles.words}>
      <Text variant="body" color={storyColors.label}>
        {heading}
      </Text>
      {lines.map((line) => (
        <Text key={line} variant="subheadline" color={storyColors.secondaryLabel}>
          {line}
        </Text>
      ))}
    </View>
  );
  if (!onPress) {
    return (
      <View style={styles.row} accessible testID="post-place">
        {content}
      </View>
    );
  }
  return (
    <PressableSurface
      testID="post-place"
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={[heading, ...lines].join(', ')}
      style={styles.row}
    >
      {content}
      <NavigationChevron color={storyColors.tertiaryLabel} />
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
