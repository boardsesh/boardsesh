import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { PostHogMaskView } from 'posthog-react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Icon } from '../Icon';
import { ShelfDismissButton } from '../ShelfDismissButton';
import { Text } from '../Text';
import { TextAction } from '../TextAction';

export type GymWifiRowViewProps = {
  ssid: string;
  isJoining: boolean;
  onJoin: () => void;
  onDismiss: () => void;
};

/** "Gym Wi-Fi · Sharma_Guest", with Join and a ✕. Text and no card: the tiles above it are the way to climbing. */
export const GymWifiRowView = memo(function GymWifiRowView({
  ssid,
  isJoining,
  onJoin,
  onDismiss,
}: GymWifiRowViewProps) {
  const { t } = useTranslation('boards');
  return (
    <View style={styles.row} testID="home-gym-wifi">
      <GymWifiName ssid={ssid} />
      {isJoining ? (
        <ActivityIndicator size="small" />
      ) : (
        <TextAction
          label={t('mobile.gymWifi.join')}
          accessibilityLabel={t('mobile.gymWifi.joinLabel')}
          onPress={onJoin}
          testID="home-gym-wifi-join"
        />
      )}
      <ShelfDismissButton
        accessibilityLabel={t('mobile.gymWifi.hide')}
        onPress={onDismiss}
        testID="home-gym-wifi-dismiss"
      />
    </View>
  );
});

/** The same row as staff see it in the form, before anything is saved: nothing in it can be tapped. */
export function GymWifiRowPreview({ ssid }: { ssid: string }) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  return (
    <View style={styles.row}>
      <GymWifiName ssid={ssid} />
      <Text variant="subheadline" emphasized color={systemColors.accent}>
        {t('mobile.gymWifi.join')}
      </Text>
    </View>
  );
}

/** The name is the gym's, and session replay would show which gym the climber is at. */
function GymWifiName({ ssid }: { ssid: string }) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  return (
    <PostHogMaskView style={styles.name}>
      <Icon name="wifi" size={18} color={systemColors.secondaryLabel} />
      <Text variant="subheadline" style={styles.words}>
        {t('mobile.gymWifi.title')}
        <Text variant="subheadline" tone="secondary">
          {ssid ? ` · ${ssid}` : ''}
        </Text>
      </Text>
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[4], minHeight: 44, paddingHorizontal: spacing[1] },
  name: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  // A name has no spaces to break at, and is never cut: it's what they look for in their phone's settings.
  words: { flex: 1, minWidth: 0 },
});
