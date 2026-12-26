import { memo, useCallback, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../../Avatar';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import { BESIDE_PICTURE } from '../../climb-videos/log-picture-size';
import type { ClimberEntry } from './climber-log-model';
import { LOG_LINE_SEPARATOR, type LogWords } from './use-log-words';
import { formatRelativeTime } from '../../../lib/format-relative-time';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

const AVATAR_SIZE = 44;

/** Under the note and on the line of the buttons, with room around it so it doesn't stick to the next climber. */
export const NOTE_ROW_PICTURE = {
  marginLeft: AVATAR_SIZE + spacing[3] - BESIDE_PICTURE,
  marginRight: 'auto',
  marginTop: spacing[2],
  marginBottom: 14,
} as const;

export type ClimberNoteRowProps = {
  entry: ClimberEntry;
  words: LogWords;
  noteLines?: number;
  /** Opens the log's thread, or the climber's profile where there is no thread. */
  onPress: (entry: ClimberEntry) => void;
  /** Like and reply, for a log that has them. A slot: the buttons read the network, this row does not. */
  renderSocial?: (entry: ClimberEntry) => ReactNode;
  /**
   * The videos on the log, or null. A slot too: they are a button of their own, which leaves this page. It takes
   * `NOTE_ROW_PICTURE`, so there is no room for a picture that isn't there.
   */
  renderVideos?: (entry: ClimberEntry) => ReactNode;
  /** The Follow button, where the list offers one. */
  renderFollow?: (entry: ClimberEntry) => ReactNode;
};

/**
 * A climber who said something about the climb: who, how it went, what they
 * share with the viewer, and the note in full words. The row opens the log; the
 * buttons under it are their own targets, beside the row and never inside it.
 */
export const ClimberNoteRow = memo(function ClimberNoteRow({
  entry,
  words,
  noteLines = 3,
  onPress,
  renderSocial,
  renderVideos,
  renderFollow,
}: ClimberNoteRowProps) {
  const { t } = useTranslation('session');
  const { t: tCommon } = useTranslation('common');
  const { systemColors } = useTheme();
  const { log, note, following, sharedSends, anonymous, social } = entry;
  const name = log.userDisplayName || t('mobile.climberLogs.unknownClimber');
  const graded = words.graded(log);
  const result = [words.result(log), graded].filter(Boolean).join(LOG_LINE_SEPARATOR);
  const when = formatRelativeTime(log.climbedAt);
  const shared = sharedSends === null ? null : t('mobile.climberLogs.sharedSends', { count: sharedSends });
  const followingMark = following ? tCommon('follow.following') : null;
  const spoken = [result, shared, followingMark, when, note].filter(Boolean).join(', ');

  const handlePress = useCallback(() => onPress(entry), [onPress, entry]);

  const rowBody = (
    <>
      <Avatar uri={log.userAvatarUrl} name={log.userDisplayName} size={AVATAR_SIZE} />
      <View style={styles.body}>
        <View style={styles.firstLine}>
          {/* Wraps instead of clipping: a long name or a large text size pushes
              "Following" to the next line, never off the row. */}
          <Text variant="subheadline" style={styles.name}>
            <Text emphasized variant="subheadline">
              {name}
            </Text>
            {followingMark ? (
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {'  '}
                {followingMark}
              </Text>
            ) : null}
          </Text>
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {when}
          </Text>
        </View>
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {result}
        </Text>
        {shared ? (
          <Text emphasized variant="footnote">
            {shared}
          </Text>
        ) : null}
        {note ? (
          <Text variant="body" numberOfLines={noteLines} style={styles.note}>
            {note}
          </Text>
        ) : null}
      </View>
    </>
  );

  const follow = renderFollow && !anonymous ? renderFollow(entry) : null;
  const socialRow = renderSocial && social ? renderSocial(entry) : null;
  const videos = renderVideos && !anonymous ? renderVideos(entry) : null;

  const resolveRowStyle = () => {
    if (follow) {
      return styles.rowWithFollow;
    }
    return socialRow ? undefined : styles.rowWithoutActions;
  };

  return (
    <View style={resolveRowStyle()}>
      {anonymous ? (
        // Nothing to open: the author on this log is made up for the answer.
        <View accessible accessibilityLabel={`${name}, ${spoken}`} style={styles.identity}>
          {rowBody}
        </View>
      ) : (
        <PressableSurface
          onPress={handlePress}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={
            social
              ? t('mobile.climberLogs.openLogA11y', { name, result: spoken })
              : t('mobile.climberLogs.rowA11y', { name, result: spoken })
          }
          style={styles.identity}
        >
          {rowBody}
        </PressableSurface>
      )}
      {follow || socialRow || videos ? (
        <View style={styles.actions}>
          {videos}
          {follow}
          {socialRow}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  // The gap to the next row is about 14 pt. Like and reply are 44 pt tall around
  // a 16 pt glyph, so what they leave empty is that gap already. The Follow
  // capsule fills more of its 44 pt, and a row with no buttons brings it all.
  rowWithFollow: {
    paddingBottom: spacing[2],
  },
  rowWithoutActions: {
    paddingBottom: spacing[4],
  },
  identity: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
    minHeight: 44,
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  firstLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  name: {
    flex: 1,
    minWidth: 0,
  },
  note: {
    marginTop: spacing[1],
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
});
