import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Card } from '../Card';
import { CardActionRow } from '../CardActionRow';
import { ChromeIconButton } from '../ChromeIconButton';
import { Text } from '../Text';

/**
 * Above the picks, once per gym, right after its first pick saves: the picks
 * are live, and climbers only see them if they reach the gym's page, so Share
 * and the QR poster are one tap away. A card in the list, closed with its ✕;
 * never a modal, never a button pinned to the bottom.
 */
export const GymPicksLivePrompt = memo(function GymPicksLivePrompt({
  gymName,
  onShare,
  onPrintPoster,
  onClose,
}: {
  gymName: string;
  onShare: () => void;
  onPrintPoster: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  return (
    <View style={styles.frame} testID="gym-picks-live-prompt">
      <Card>
        <View style={styles.titleRow}>
          <Text variant="headline" style={styles.title} accessibilityRole="header">
            {t('mobile.gymPicksEditor.live.title')}
          </Text>
          <ChromeIconButton
            icon="close"
            appearance="bare"
            onPress={onClose}
            accessibilityLabel={t('mobile.gymPicksEditor.live.close')}
            testID="gym-picks-live-prompt-close"
          />
        </View>
        <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.body}>
          {t('mobile.gymPicksEditor.live.body', { gym: gymName })}
        </Text>
        <CardActionRow
          primary={{
            testID: 'gym-picks-live-prompt-share',
            title: t('mobile.gymPicksEditor.live.share'),
            onPress: onShare,
            variant: 'filled',
            size: 'small',
          }}
          secondary={{
            testID: 'gym-picks-live-prompt-poster',
            title: t('mobile.gymPicksEditor.live.poster'),
            onPress: onPrintPoster,
            variant: 'text',
            size: 'small',
          }}
          style={styles.actions}
        />
      </Card>
    </View>
  );
});

const styles = StyleSheet.create({
  frame: { paddingHorizontal: spacing[4], paddingBottom: spacing[5] },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  title: { flex: 1 },
  body: { marginTop: spacing[1] },
  actions: { marginTop: spacing[3] },
});
