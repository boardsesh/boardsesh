import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { SegmentedControl } from '../SegmentedControl';
import type { SegmentOption } from '../SegmentedControl.types';
import { Stepper } from '../Stepper';
import { Text } from '../Text';
import type { NewLog } from './use-save-new-log';

/** More than anyone counts. */
const MOST_TRIES = 999;

/** From this text size the three don't fit side by side, so each takes a line of its own. */
const STACKED_FONT_SCALE = 1.3;

export type NewLogFormProps = { form: NewLog; onChange: (form: NewLog) => void };

/** How it went, for a new log. A row of the same card. */
export function NewLogStatus({ form, onChange }: NewLogFormProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const isStacked = useWindowDimensions().fontScale >= STACKED_FONT_SCALE;
  const options: SegmentOption<NewLog['status']>[] = [
    { key: 'flash', label: t('log.flash') },
    { key: 'send', label: t('log.sent') },
    { key: 'attempt', label: t('log.attempt') },
  ];
  if (isStacked) {
    return (
      <View style={styles.status} accessibilityRole="tablist" accessibilityLabel={t('log.howItWent')}>
        {options.map((option) => {
          const isSelected = form.status === option.key;
          return (
            <PressableSurface
              key={option.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: isSelected }}
              onPress={() => onChange({ ...form, status: option.key })}
              style={styles.choice}
              feedback="opacity"
              testID={`new-log-status-${option.key}`}
            >
              <Text variant="subheadline" emphasized={isSelected} color={systemColors.label} style={styles.choiceLabel}>
                {option.label}
              </Text>
              {isSelected ? <Icon name="confirm" size={20} color={systemColors.accent} /> : null}
            </PressableSurface>
          );
        })}
      </View>
    );
  }
  return (
    <View style={styles.status}>
      <SegmentedControl
        options={options}
        selectedKey={form.status}
        onSelect={(status) => onChange({ ...form, status })}
        accessibilityLabel={t('log.howItWent')}
      />
    </View>
  );
}

/** A flash took one try, so then there is nothing to count. */
export function NewLogTries({ form, onChange }: NewLogFormProps) {
  const { t } = useTranslation('video');
  return (
    <Stepper
      label={t('log.tries')}
      value={form.tries}
      min={1}
      max={MOST_TRIES}
      onChange={(tries) => onChange({ ...form, tries })}
    />
  );
}

const styles = StyleSheet.create({
  status: {
    minHeight: spacing[12],
    justifyContent: 'center',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[1],
  },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    minHeight: spacing[12],
    paddingVertical: spacing[2],
  },
  choiceLabel: { flex: 1 },
});
