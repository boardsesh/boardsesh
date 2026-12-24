import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Text } from '../../Text';
import { CardActionRow } from '../../CardActionRow';
import { useTheme } from '../../../providers/theme-provider';

type LogbookUntriedProps = {
  /** Opens the sheet the player's tick button opens. Absent where there is none to open. */
  onLogTry?: () => void;
};

/** The Logbook card on a climb this climber has never logged. */
export const LogbookUntried = memo(function LogbookUntried({ onLogTry }: LogbookUntriedProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const title = t('mobile.logbook.untriedTitle');
  const body = t('mobile.logbook.untriedBody');
  const words = (
    <View style={styles.words}>
      <Text variant="body">{title}</Text>
      <Text variant="footnote" color={systemColors.secondaryLabel}>
        {body}
      </Text>
    </View>
  );
  if (!onLogTry) {
    return words;
  }
  return (
    <CardActionRow
      leading={words}
      leadingKey={`${title}\n${body}`}
      // `over: 'glass'` draws the secondary button's solid neutral capsule. Its Liquid Glass one
      // takes its body from what is behind it, and on this card's own fill only a hairline shows.
      primary={{ title: t('mobile.logbook.logTry'), onPress: onLogTry, variant: 'tonal', over: 'glass' }}
    />
  );
});

const styles = StyleSheet.create({
  words: {
    gap: 2,
  },
});
