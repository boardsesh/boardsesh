import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Button } from '../Button';
import { Text } from '../Text';
import { Card } from '../Card';
import { spacing } from '../../theme/tokens';
import { useCriticalOtaNotification } from '../../lib/critical-ota/use-critical-ota-notification';

/** Existing What's New update controls retain download ownership and restart confirmation. */
export function CriticalOtaCard({ enabled, style }: { enabled: boolean; style?: StyleProp<ViewStyle> }) {
  const { announcement, dismiss } = useCriticalOtaNotification(enabled);
  const { t } = useTranslation('common');
  if (!announcement) return null;
  return (
    <Card style={style}>
      <View testID="critical-ota-card" style={styles.card}>
        <Text variant="headline" accessibilityRole="header">
          {t('mobile.criticalOta.title')}
        </Text>
        <Text variant="subheadline">{t('mobile.criticalOta.body')}</Text>
        <Button title={t('mobile.criticalOta.update')} onPress={() => router.push('/changelog')} variant="filled" />
        <Button title={t('mobile.criticalOta.later')} onPress={dismiss} variant="text" />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({ card: { gap: spacing[2] } });
