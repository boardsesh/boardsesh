import { memo, useCallback, useEffect, useRef } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { Text } from '../Text';

/** One "this didn't go as you tapped" line: a refused tap, or a control move someone else beat. */
export type CompNotice = {
  /** Stable while the line stands; a new id is read out again. */
  id: string;
  line: string;
};

type CompNoticesProps = {
  notices: readonly CompNotice[];
  onDismiss: (id: string) => void;
  testID?: string;
};

/**
 * The comp screens' one pattern for something that didn't go as the judge or
 * host tapped: a warning mark, the line, and Dismiss trailing. Each new line
 * is read out by the screen reader once while the screen is open, so someone
 * looking at the wall in a loud gym still hears it.
 */
export const CompNotices = memo(function CompNotices({ notices, onDismiss, testID }: CompNoticesProps) {
  const announced = useRef(new Set<string>());
  useEffect(() => {
    const fresh = notices.filter((notice) => !announced.current.has(notice.id));
    if (fresh.length === 0) {
      return;
    }
    for (const notice of fresh) {
      announced.current.add(notice.id);
    }
    AccessibilityInfo.announceForAccessibility(fresh.map((notice) => notice.line).join('\n'));
  }, [notices]);

  if (notices.length === 0) {
    return null;
  }
  return (
    <View style={styles.list} testID={testID}>
      {notices.map((notice) => (
        <CompNoticeRow key={notice.id} notice={notice} onDismiss={onDismiss} />
      ))}
    </View>
  );
});

const CompNoticeRow = memo(function CompNoticeRow({
  notice,
  onDismiss,
}: {
  notice: CompNotice;
  onDismiss: (id: string) => void;
}) {
  const { t } = useTranslation('comps');
  const { brandColors, systemColors } = useTheme();
  const dismiss = useCallback(() => onDismiss(notice.id), [onDismiss, notice.id]);
  return (
    <View
      style={[styles.notice, { backgroundColor: systemColors.secondaryBackground }]}
      testID={`comp-notice-${notice.id}`}
    >
      <Icon name="warning" size={20} color={brandColors.warning} />
      <Text variant="subheadline" style={styles.line}>
        {notice.line}
      </Text>
      <Button
        title={t('notice.dismiss')}
        variant="text"
        size="small"
        onPress={dismiss}
        accessibilityLabel={t('notice.dismissLabel', { what: notice.line })}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  list: { gap: spacing[2] },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    borderRadius: borderRadius.lg,
    padding: spacing[3],
  },
  line: { flex: 1 },
});
