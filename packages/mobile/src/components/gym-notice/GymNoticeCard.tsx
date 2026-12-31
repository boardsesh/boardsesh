import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { formatRelativeTime } from '../../lib/format-relative-time';
import type { GymNotice } from '../../lib/gym-notices/gym-notice-requests';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { Card } from '../Card';
import { Text } from '../Text';

type GymNoticeCardProps = {
  notice: GymNotice;
  onReport: (notice: GymNotice) => void;
  onRemove: (notice: GymNotice) => void;
};

/**
 * What the gym's staff put up for their climbers. It says "From the gym" and never who wrote it. The ⋯ removes it
 * for whoever may, and reports it for everybody else: the server takes no report from somebody who can remove it.
 */
export const GymNoticeCard = memo(function GymNoticeCard({ notice, onReport, onRemove }: GymNoticeCardProps) {
  const { t } = useTranslation('boards');
  const { viewerCanRemove, postedByStaff, createdAt, body } = notice;
  const posted = formatRelativeTime(createdAt);
  return (
    <Card>
      <View style={styles.head}>
        <Text variant="footnote" tone="secondary" style={styles.source}>
          {postedByStaff ? t('mobile.gymNotice.fromGym', { posted }) : posted}
        </Text>
        <AppMenu
          iconName="more"
          iconAppearance="plain"
          accessibilityLabel={t('mobile.gymNotice.options')}
          actions={[
            viewerCanRemove
              ? { label: t('mobile.gymNotice.remove.action'), systemIcon: 'trash', destructive: true }
              : { label: t('mobile.gymNotice.report.title'), systemIcon: 'flag' },
          ]}
          onSelectIndex={() => (viewerCanRemove ? onRemove : onReport)(notice)}
        />
      </View>
      <Text variant="body" testID="gym-notice-body">
        {body}
      </Text>
    </Card>
  );
});

const styles = StyleSheet.create({
  // The ⋯ is a 44pt target. Its dots line up with the card's edge, and the line beside it sits at their height.
  head: { flexDirection: 'row', alignItems: 'center', marginTop: -spacing[2], marginEnd: -spacing[3] },
  source: { flex: 1 },
});
