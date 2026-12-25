import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { formatRelativeTime } from '../../lib/format-relative-time';
import type { ClimberReviewItem } from '../../lib/user-reports/climber-report-requests';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

const AVATAR_SIZE = 44;

type ReviewedClimberProps = Pick<
  ClimberReviewItem,
  'climber' | 'waitingReports' | 'waitingSince' | 'postingStopped'
> & {
  onOpenProfile: () => void;
};

/** Who a card is about, with the way to their profile, how much waits, and for how long. */
export function ReviewedClimber({
  climber,
  waitingReports,
  waitingSince,
  postingStopped,
  onOpenProfile,
}: ReviewedClimberProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { systemColors } = useTheme();
  const name = climber.displayName?.trim() || t('compare.climber');
  const secondary = systemColors.secondaryLabel;
  return (
    <>
      <PressableSurface
        onPress={onOpenProfile}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={common('mobile.avatar.viewProfile', { name })}
        style={styles.climber}
      >
        <Avatar uri={climber.avatarUrl} name={climber.displayName} size={AVATAR_SIZE} />
        <Text variant="headline" style={styles.name}>
          {name}
        </Text>
        <Icon name="chevron.right" size={14} color={systemColors.tertiaryLabel} />
      </PressableSurface>
      <View style={styles.about}>
        <Text variant="footnote" color={secondary}>
          {t('review.count', { count: waitingReports })}
        </Text>
        <Text variant="footnote" color={secondary}>
          {t('review.since', { when: formatRelativeTime(waitingSince) })}
        </Text>
        {postingStopped ? <Text variant="footnote">{t('review.stopped', { name })}</Text> : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  climber: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  name: { flex: 1 },
  about: { gap: spacing[1] },
});
