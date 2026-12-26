import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../../Text';
import { Icon } from '../../Icon';
import type { AscentStatusValue } from '../../../lib/ascent-status-utils';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

const GLYPH_SIZE = 16;
/** The mark of how a log went, wherever a row or a card shows one. */
export const STATUS_GLYPHS = { flash: 'flash.fill', send: 'check.small', attempt: 'minus' } as const;

type LogbookHeadlineProps = {
  /** Picks the glyph only: the words carry the result. */
  status: AscentStatusValue;
  text: string;
};

/**
 * A result in the Logbook card: one small glyph and the words. The glyph is
 * decoration (a green bolt or tick for a send, a grey dash otherwise), so the
 * text is the whole accessibility label.
 */
export const LogbookHeadline = memo(function LogbookHeadline({ status, text }: LogbookHeadlineProps) {
  const { brandColors, systemColors } = useTheme();
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={text} style={styles.row}>
      <Icon
        name={STATUS_GLYPHS[status]}
        size={GLYPH_SIZE}
        color={status === 'attempt' ? systemColors.secondaryLabel : brandColors.success}
      />
      <Text variant="headline" style={styles.headline}>
        {text}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  headline: {
    flex: 1,
  },
});
