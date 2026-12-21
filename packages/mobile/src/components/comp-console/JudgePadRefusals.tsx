import { memo, useCallback, useEffect, useRef } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { PadRefusal } from '../../lib/comps/comp-pad-refusals';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { refusalLine } from './judge-pad-copy';

type RefusalNoticesProps = {
  refusals: readonly PadRefusal[];
  onDismiss: (tapId: string) => void;
};

/**
 * One line per tap the server turned down, at the top of the pad, until the
 * judge dismisses it or a later tap for that climber counts. Each new line is
 * read out by the screen reader once while the pad is open, so a judge who
 * isn't looking at the phone still hears that a go didn't count.
 */
export const RefusalNotices = memo(function RefusalNotices({ refusals, onDismiss }: RefusalNoticesProps) {
  const { t } = useTranslation('comps');
  const announced = useRef(new Set<string>());
  useEffect(() => {
    const fresh = refusals.filter((refusal) => !announced.current.has(refusal.id));
    if (fresh.length === 0) {
      return;
    }
    for (const refusal of fresh) {
      announced.current.add(refusal.id);
    }
    AccessibilityInfo.announceForAccessibility(fresh.map((refusal) => refusalLine(t, refusal)).join('\n'));
  }, [refusals, t]);

  if (refusals.length === 0) {
    return null;
  }
  return (
    <View style={styles.list} testID="judge-pad-refusals">
      {refusals.map((refusal) => (
        <RefusalNotice key={refusal.id} refusal={refusal} onDismiss={onDismiss} />
      ))}
    </View>
  );
});

const RefusalNotice = memo(function RefusalNotice({
  refusal,
  onDismiss,
}: {
  refusal: PadRefusal;
  onDismiss: (tapId: string) => void;
}) {
  const { t } = useTranslation('comps');
  const { brandColors, systemColors } = useTheme();
  const line = refusalLine(t, refusal);
  const dismiss = useCallback(() => onDismiss(refusal.id), [onDismiss, refusal.id]);
  return (
    <View
      style={[styles.notice, { backgroundColor: systemColors.secondaryBackground }]}
      testID={`judge-pad-refusal-${refusal.id}`}
    >
      <Icon name="warning" size={20} color={brandColors.warning} />
      <Text variant="subheadline" style={styles.line}>
        {line}
      </Text>
      <Button
        title={t('pad.refusalDismiss')}
        variant="text"
        size="small"
        onPress={dismiss}
        accessibilityLabel={t('pad.refusalDismissLabel', { what: line })}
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
