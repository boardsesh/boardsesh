import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { ClimbedAtField } from '../logbook/ClimbedAtField';
import { SwitchRow } from '../SwitchRow';
import { CompFootnote } from './CompFormParts';
import { deviceTimeZone } from './comp-setup-format';

type CompStartFieldProps = {
  /** The planned time, or null for "not set yet". */
  value: Date | null;
  onChange: (next: Date | null) => void;
  /** What turning the switch on starts from. */
  defaultValue: Date;
  label: string;
  hint?: string;
};

/**
 * An optional planned time: a switch, then a date and a time picker side by
 * side. Times are the phone's own zone, said under the pickers, because the API
 * has no gym time zone yet.
 */
export function CompStartField({ value, onChange, defaultValue, label, hint }: CompStartFieldProps) {
  const { t } = useTranslation('comps');
  const zone = deviceTimeZone();
  return (
    <View style={styles.block}>
      <SwitchRow
        label={label}
        description={hint}
        wrapDescription
        value={value !== null}
        onValueChange={(next) => onChange(next ? (value ?? defaultValue) : null)}
      />
      {value ? (
        <>
          <View style={styles.pickers}>
            <ClimbedAtField
              value={value}
              mode="date"
              allowFuture
              onChange={onChange}
              accessibilityLabel={t('time.date', { label })}
            />
            <ClimbedAtField
              value={value}
              mode="time"
              allowFuture
              onChange={onChange}
              accessibilityLabel={t('time.time', { label })}
            />
          </View>
          {zone ? <CompFootnote>{t('time.zone', { zone })}</CompFootnote> : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: spacing[2] },
  pickers: { flexDirection: 'row', gap: spacing[3], alignItems: 'center' },
});
