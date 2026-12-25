import { memo } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { LedgerAngleSection } from '@boardsesh/profile-stats';
import { Text } from '../../Text';
import { formatAngleResult } from './angle-result';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

type LogbookAngleLineProps = {
  section: LedgerAngleSection<unknown>;
  /** The board is set to this section's angle. */
  isBoardAngle: boolean;
};

/**
 * How the climb went at one angle, as plain text: the angle, "board is here" when
 * the board is set to it, and that angle's own story and totals.
 */
export const LogbookAngleLine = memo(function LogbookAngleLine({ section, isBoardAngle }: LogbookAngleLineProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();

  const parts: string[] = [];
  if (isBoardAngle) {
    parts.push(t('mobile.logbook.angleBoardIsHere'));
  }
  // Segments pluralize individually; the TEMPLATES own word order and joining
  // so a locale can rearrange the clauses.
  const recap = t('mobile.logbook.lifetimeRecap', {
    tries: t('mobile.logbook.lifetimeTries', { count: section.totalTries }),
    sessions: t('mobile.logbook.lifetimeSessions', { count: section.dayCount }),
  });
  parts.push(t('mobile.logbook.angleLine', { result: formatAngleResult(t, section), recap }));
  const angleLabel = `${section.angle}°`;

  return (
    <Text
      variant="footnote"
      color={systemColors.secondaryLabel}
      accessibilityLabel={[angleLabel, ...parts].join(', ')}
      style={styles.line}
    >
      <Text emphasized variant="footnote" color={systemColors.label}>
        {angleLabel}
      </Text>
      {parts.map((part) => ` · ${part}`).join('')}
    </Text>
  );
});

const styles = StyleSheet.create({
  line: {
    paddingVertical: spacing[1],
  },
});
