import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { Card } from '../../Card';
import { Icon } from '../../Icon';
import { NavigationChevron } from '../../NavigationChevron';
import { Text } from '../../Text';

/** The live session's row that opens the invite sheet. */
export function SessionInviteCard({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  return (
    <Card onPress={onPress}>
      <View style={styles.inviteRow}>
        <Icon name="person.badge.plus" size={22} color={systemColors.accent} />
        <View style={styles.inviteTextColumn}>
          <Text emphasized variant="body" color={systemColors.accent}>
            {t('mobile.session.invite')}
          </Text>
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {t('mobile.session.inviteSubtitle')}
          </Text>
        </View>
        <NavigationChevron size={18} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  inviteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  inviteTextColumn: {
    flex: 1,
    gap: 2,
  },
});
