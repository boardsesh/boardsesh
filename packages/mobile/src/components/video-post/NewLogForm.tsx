import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { SegmentedControl } from '../SegmentedControl';
import type { SegmentOption } from '../SegmentedControl.types';
import { Stepper } from '../Stepper';
import type { NewLog } from './use-save-new-log';

/** More than anyone counts. */
const MOST_TRIES = 999;

export type NewLogFormProps = { form: NewLog; onChange: (form: NewLog) => void };

/** How it went, for a new log. A row of the same card. */
export function NewLogStatus({ form, onChange }: NewLogFormProps) {
  const { t } = useTranslation('video');
  const options: SegmentOption<NewLog['status']>[] = [
    { key: 'flash', label: t('log.flash') },
    { key: 'send', label: t('log.sent') },
    { key: 'attempt', label: t('log.attempt') },
  ];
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
});
