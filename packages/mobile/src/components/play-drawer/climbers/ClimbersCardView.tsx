import { memo, type ReactNode } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useTranslation } from 'react-i18next';
import { NavigationChevron } from '../../NavigationChevron';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import { ClimberCellLine } from './ClimberCell';
import { ClimberNoteRow } from './ClimberNoteRow';
import type { ClimberEntry, ClimbersCardPlan } from './climber-log-model';
import type { LogWords } from './use-log-words';
import { getCachedNumberFormat } from '../../../lib/intl-formatter-cache';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

const CHEVRON_SIZE = 16;
/** From this text size up, two names to a line no longer fit: one each. */
export const ONE_COLUMN_FONT_SCALE = 1.3;

export function useClimberColumns(): 1 | 2 {
  const { fontScale } = useWindowDimensions();
  return fontScale >= ONE_COLUMN_FONT_SCALE ? 1 : 2;
}

export type ClimbersCardViewProps = {
  plan: ClimbersCardPlan;
  /** How many other climbers logged it, or null when the server gave no number. */
  count: number | null;
  words: LogWords;
  onPressEntry: (entry: ClimberEntry) => void;
  renderSocial?: (entry: ClimberEntry) => ReactNode;
  renderVideos?: (entry: ClimberEntry) => ReactNode;
  onSeeAll: () => void;
};

/** A short, fixed list two to a line. Never a growable one: see the note in the view below. */
function CellBlock({
  entries,
  words,
  onPressEntry,
}: {
  entries: readonly ClimberEntry[];
  words: LogWords;
  onPressEntry: (entry: ClimberEntry) => void;
}) {
  const columns = useClimberColumns();
  const lines: ClimberEntry[][] = [];
  for (let index = 0; index < entries.length; index += columns) {
    lines.push(entries.slice(index, index + columns));
  }
  return lines.map((line) => (
    <ClimberCellLine key={line[0].log.uuid} entries={line} columns={columns} words={words} onPress={onPressEntry} />
  ));
}

/**
 * The Climbers card's rows: what other climbers wrote about the climb, newest
 * first and whoever they are, then the climbers who send what the viewer sends,
 * then the way to everybody. Props only, so the stories can show every state
 * without an account.
 *
 * At most three rows and six cells, never the whole result: the drawer body is a
 * plain ScrollView (docs/mobile/react-native-performance.md section 2).
 */
export const ClimbersCardView = memo(function ClimbersCardView({
  plan,
  count,
  words,
  onPressEntry,
  renderSocial,
  renderVideos,
  onSeeAll,
}: ClimbersCardViewProps) {
  const { t, i18n } = useTranslation('session');
  const { systemColors } = useTheme();
  const { notes, likeYou, quiet } = plan;
  const rule = { borderTopColor: systemColors.separator };

  if (notes.length + likeYou.length + quiet.length === 0) {
    return (
      <Text variant="subheadline" color={systemColors.secondaryLabel}>
        {t('mobile.climberLogs.everyone.empty')}
      </Text>
    );
  }

  const seeAll =
    count === null
      ? t('mobile.climberLogs.seeAll')
      : t('mobile.climberLogs.seeAllCount', {
          count,
          formattedCount: getCachedNumberFormat(i18n.language).format(count),
        });
  return (
    <View>
      {notes.map((entry) => (
        <ClimberNoteRow
          key={entry.log.uuid}
          entry={entry}
          words={words}
          onPress={onPressEntry}
          renderSocial={renderSocial}
          renderVideos={renderVideos}
        />
      ))}
      {quiet.length > 0 ? (
        <View testID="climbers-quiet">
          <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.blockHeading}>
            {t('mobile.climberLogs.quiet')}
          </Text>
          <CellBlock entries={quiet} words={words} onPressEntry={onPressEntry} />
        </View>
      ) : null}
      {likeYou.length > 0 ? (
        <View testID="climbers-like-you" style={[styles.ruled, rule]}>
          <Text emphasized variant="subheadline" accessibilityRole="header" style={styles.blockHeading}>
            {t('mobile.climberLogs.likeYouHeading')}
          </Text>
          <CellBlock entries={likeYou} words={words} onPressEntry={onPressEntry} />
        </View>
      ) : null}
      <PressableSurface
        testID="climbers-see-all"
        onPress={onSeeAll}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={seeAll}
        style={[styles.seeAll, rule]}
      >
        <Text emphasized variant="subheadline" style={styles.seeAllLabel}>
          {seeAll}
        </Text>
        <NavigationChevron size={CHEVRON_SIZE} color={systemColors.secondaryLabel} />
      </PressableSurface>
    </View>
  );
});

const styles = StyleSheet.create({
  blockHeading: {
    paddingBottom: spacing[2],
  },
  ruled: {
    marginTop: spacing[2],
    paddingTop: spacing[3],
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  seeAll: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
    minHeight: 44,
    marginTop: spacing[2],
    paddingTop: spacing[1],
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  seeAllLabel: {
    flex: 1,
  },
});
