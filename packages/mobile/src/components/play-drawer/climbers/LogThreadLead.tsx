import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../../Avatar';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import { noteOf, type ClimberLog } from './climber-log-model';
import { LOG_LINE_SEPARATOR, type LogWords } from './use-log-words';
import { formatRelativeTime } from '../../../lib/format-relative-time';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

const AVATAR_SIZE = 44;

export type LogThreadLeadProps = {
  log: ClimberLog;
  words: LogWords;
  /** Opens the climber's profile. Left out on the viewer's own log. */
  onOpenProfile?: (userId: string) => void;
  /** The videos on the log. A slot as well. */
  videos?: ReactNode;
  /** The like button. A slot: it reads the network, this block does not. */
  social?: ReactNode;
};

/**
 * The log a thread is about, over its replies: who, how it went, and every word
 * of the note. A log with no note says so in nothing at all; it can still be
 * liked and replied to.
 */
export const LogThreadLead = memo(function LogThreadLead({
  log,
  words,
  onOpenProfile,
  videos,
  social,
}: LogThreadLeadProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const name = log.userDisplayName || t('mobile.climberLogs.unknownClimber');
  const note = noteOf(log);
  const result = [words.result(log), words.graded(log)].filter(Boolean).join(LOG_LINE_SEPARATOR);
  const when = formatRelativeTime(log.climbedAt);

  const climber = (
    <>
      <Avatar uri={log.userAvatarUrl} name={log.userDisplayName} size={AVATAR_SIZE} />
      <View style={styles.words}>
        <View style={styles.firstLine}>
          <Text emphasized variant="subheadline" style={styles.name}>
            {name}
          </Text>
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {when}
          </Text>
        </View>
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {result}
        </Text>
      </View>
    </>
  );

  return (
    <View style={[styles.block, { borderBottomColor: systemColors.separator }]}>
      {onOpenProfile ? (
        <PressableSurface
          onPress={() => onOpenProfile(log.userId)}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={t('mobile.climberLogs.rowA11y', { name, result: `${result}, ${when}` })}
          style={styles.climber}
        >
          {climber}
        </PressableSurface>
      ) : (
        <View style={styles.climber}>{climber}</View>
      )}
      {note ? <Text variant="body">{note}</Text> : null}
      {videos ? <View style={styles.videos}>{videos}</View> : null}
      {social ? <View style={styles.social}>{social}</View> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  block: {
    gap: spacing[2],
    marginHorizontal: spacing[4],
    paddingTop: spacing[3],
    marginBottom: spacing[2],
    paddingBottom: spacing[1],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  climber: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    minHeight: 44,
  },
  words: {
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
  videos: {
    alignItems: 'flex-start',
  },
  social: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
});
