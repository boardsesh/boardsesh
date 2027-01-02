import { memo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { PostHogMaskView } from 'posthog-react-native';
import { useTranslation } from 'react-i18next';
import type { GymGuestWifi } from '../../lib/guest-wifi/guest-wifi-requests';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { ART_SLOTS, ROW_ART_GAP } from '../art-slot';
import { Button } from '../Button';
import { ChromeIconButton } from '../ChromeIconButton';
import { Icon } from '../Icon';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import type { WifiNews } from './use-gym-wifi';

const MONOSPACE = Platform.select({ ios: 'Menlo', default: 'monospace' });
const HIDDEN_PASSWORD = '••••••••';

export type GymWifiCardViewProps = {
  ssid: string;
  access: GymGuestWifi['passwordAccess'];
  /** The climber is at the gym, as far as the phone can tell, or runs it. Away from it there is nothing to join. */
  isHere: boolean;
  /** Once they asked for it. */
  password: string | null;
  task: 'join' | 'show' | null;
  isDone: boolean;
  /** How the last tap went. */
  news: WifiNews | null;
  onJoin: () => void;
  onShowPassword: () => void;
  onCopyPassword: () => void;
};

/** The gym's network with Join, and its password under it. Without a tap the password is only dots: it isn't here yet. */
export const GymWifiCardView = memo(function GymWifiCardView({
  ssid,
  access,
  isHere,
  password,
  task,
  isDone,
  news,
  onJoin,
  onShowPassword,
  onCopyPassword,
}: GymWifiCardViewProps) {
  const { t } = useTranslation('boards');
  const { brandColors, systemColors } = useTheme();
  const canJoin = isHere && access !== 'ASK_STAFF' && !isDone;
  return (
    <View style={styles.card}>
      <InsetGroupedList testID="gym-wifi-card">
        <View style={insetGroupedRowStyles.row}>
          <View style={insetGroupedRowStyles.leading}>
            <Icon name="wifi" size={20} color={systemColors.secondaryLabel} />
          </View>
          <PostHogMaskView style={insetGroupedRowStyles.text}>
            <Text variant="body" selectable>
              {ssid}
            </Text>
          </PostHogMaskView>
          {canJoin ? (
            <Button
              title={t('mobile.gymWifi.join')}
              accessibilityLabel={t('mobile.gymWifi.joinLabel')}
              variant="tonal"
              // On an iPhone: a violet wash, as Android's tonal button has. Its glass is hardly there on this card.
              over="glass"
              tintColor={brandColors.primaryStrong}
              size="small"
              minHeight={44}
              loading={task === 'join'}
              disabled={task === 'show'}
              onPress={onJoin}
              testID="gym-wifi-join"
            />
          ) : null}
        </View>
        <PasswordRow {...{ access, isHere, password, task, onShowPassword, onCopyPassword }} />
      </InsetGroupedList>
      {news ? (
        <Text
          variant="footnote"
          color={news.tone === 'error' ? systemColors.error : systemColors.secondaryLabel}
          accessibilityLiveRegion="polite"
          testID="gym-wifi-news"
        >
          {news.text}
        </Text>
      ) : null}
    </View>
  );
});

type PasswordRowProps = Pick<
  GymWifiCardViewProps,
  'access' | 'isHere' | 'password' | 'task' | 'onShowPassword' | 'onCopyPassword'
>;

function PasswordRow({ access, isHere, password, task, onShowPassword, onCopyPassword }: PasswordRowProps) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const label = (
    <Text variant="subheadline" tone="secondary">
      {t('mobile.gymWifi.password')}
    </Text>
  );
  if (access !== 'SHARED') {
    return (
      <View style={[insetGroupedRowStyles.row, styles.password]}>
        {access === 'OPEN' ? null : label}
        <Text variant="subheadline" tone={access === 'OPEN' ? 'secondary' : undefined} style={styles.words}>
          {access === 'OPEN' ? t('mobile.gymWifi.none') : t('mobile.gymWifi.askStaff')}
        </Text>
      </View>
    );
  }
  if (password !== null) {
    return (
      <View style={[insetGroupedRowStyles.row, styles.password]}>
        <PostHogMaskView style={styles.shown}>
          {label}
          {/* Not selectable: the phone's own Copy knows no expiry and doesn't mark it as sensitive. */}
          <Text variant="body" style={[styles.words, styles.monospaced]} testID="gym-wifi-password">
            {password}
          </Text>
        </PostHogMaskView>
        <ChromeIconButton
          icon="copy"
          appearance="bare"
          role="action"
          color={systemColors.accent}
          accessibilityLabel={t('mobile.gymWifi.copy')}
          onPress={onCopyPassword}
          testID="gym-wifi-copy"
        />
      </View>
    );
  }
  return (
    <View style={[insetGroupedRowStyles.row, styles.password]}>
      {label}
      <Text
        variant="subheadline"
        tone="secondary"
        style={styles.words}
        {...(isHere ? { accessibilityElementsHidden: true, importantForAccessibility: 'no' as const } : null)}
      >
        {isHere ? HIDDEN_PASSWORD : t('mobile.gymWifi.atGym')}
      </Text>
      {task === 'show' ? (
        <ActivityIndicator size="small" />
      ) : (
        <TextAction
          label={t('mobile.gymWifi.show')}
          accessibilityLabel={t('mobile.gymWifi.showLabel')}
          onPress={onShowPassword}
          testID="gym-wifi-show"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: spacing[4], gap: spacing[2] },
  // Under the network's name, where the line above it starts as well.
  password: { paddingStart: spacing[4] + ART_SLOTS.regular.width + ROW_ART_GAP, flexWrap: 'wrap' },
  shown: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: spacing[3],
  },
  // 63 characters without a space: it wraps, and is never cut.
  words: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  monospaced: { fontFamily: MONOSPACE },
});
