import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../../Avatar';
import { Icon } from '../../Icon';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import type { ClimberEntry } from './climber-log-model';
import { LOG_LINE_SEPARATOR, type LogWords } from './use-log-words';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

const AVATAR_SIZE = 44;
const LIKE_GLYPH_SIZE = 12;
const MIN_CELL_HEIGHT = 56;

type ClimberCellProps = {
  entry: ClimberEntry;
  words: LogWords;
  onPress: (entry: ClimberEntry) => void;
};

/**
 * A climber with nothing written down: a face, a name and one line, the climbs
 * they share with the viewer when there are any and how it went when not, and
 * whether the viewer follows them. No buttons. A log that has likes shows how
 * many, and the log itself opens from here.
 */
const ClimberCell = memo(function ClimberCell({ entry, words, onPress }: ClimberCellProps) {
  const { t } = useTranslation('session');
  const { t: tCommon } = useTranslation('common');
  const { systemColors } = useTheme();
  const { log, following, sharedSends, anonymous, social } = entry;
  const name = log.userDisplayName || t('mobile.climberLogs.unknownClimber');
  const result = words.result(log);
  const shared = sharedSends === null ? null : t('mobile.climberLogs.sharedSends', { count: sharedSends });
  const followingMark = following ? tCommon('follow.following') : null;
  const line = [shared ?? result, followingMark].filter(Boolean).join(LOG_LINE_SEPARATOR);
  const likes = social ? (log.upvotes ?? 0) : 0;
  // Spoken in full: there is room for how it went beside the shared sends.
  const spoken = [shared, result, followingMark, likes > 0 ? t('mobile.climberLogs.likeCount', { count: likes }) : null]
    .filter(Boolean)
    .join(', ');
  const handlePress = useCallback(() => onPress(entry), [onPress, entry]);

  const cellBody = (
    <>
      <Avatar uri={log.userAvatarUrl} name={log.userDisplayName} size={AVATAR_SIZE} />
      <View style={styles.text}>
        <Text emphasized variant="subheadline" numberOfLines={1}>
          {name}
        </Text>
        <View style={styles.line}>
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.lineText}>
            {line}
          </Text>
          {likes > 0 ? (
            <View style={styles.likes}>
              <Icon name="favorite.fill" size={LIKE_GLYPH_SIZE} color={systemColors.secondaryLabel} />
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {likes}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </>
  );

  if (anonymous) {
    return (
      <View accessible accessibilityLabel={`${name}, ${spoken}`} style={styles.cell}>
        {cellBody}
      </View>
    );
  }
  return (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={
        social
          ? t('mobile.climberLogs.openLogA11y', { name, result: spoken })
          : t('mobile.climberLogs.rowA11y', { name, result: spoken })
      }
      style={styles.cell}
    >
      {cellBody}
    </PressableSurface>
  );
});

type ClimberCellLineProps = {
  entries: readonly ClimberEntry[];
  /** Two to a line, one at large text. A lone climber still takes half a line. */
  columns: 1 | 2;
  words: LogWords;
  onPress: (entry: ClimberEntry) => void;
};

/** One line of the two-column block. */
export const ClimberCellLine = memo(function ClimberCellLine({
  entries,
  columns,
  words,
  onPress,
}: ClimberCellLineProps) {
  return (
    <View style={styles.cellLine}>
      {entries.map((entry) => (
        <ClimberCell key={entry.log.uuid} entry={entry} words={words} onPress={onPress} />
      ))}
      {columns === 2 && entries.length === 1 ? <View style={styles.emptyCell} /> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  cellLine: {
    flexDirection: 'row',
    gap: spacing[3],
  },
  cell: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_CELL_HEIGHT,
    paddingVertical: (MIN_CELL_HEIGHT - AVATAR_SIZE) / 2,
    flexDirection: 'row',
    // From the top, so the names on one line stay level when one cell is taller.
    alignItems: 'flex-start',
    gap: spacing[3],
  },
  emptyCell: {
    flex: 1,
  },
  text: {
    flex: 1,
    minWidth: 0,
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: spacing[2],
  },
  lineText: {
    flexShrink: 1,
  },
  likes: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
});
