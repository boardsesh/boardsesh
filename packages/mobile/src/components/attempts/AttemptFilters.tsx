import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { nowDate } from '../../lib/clock';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { Button } from '../Button';
import { ClimbedAtField } from '../logbook/ClimbedAtField';
import type { AttemptFilters } from './attempt-view';

type Props = {
  angles: number[];
  fromLog: boolean;
  filters: AttemptFilters;
  setFilters: (filters: AttemptFilters) => void;
};

export function Filters({ angles, fromLog, filters, setFilters }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { day, angle, onlySends, thisLog } = filters;
  const angleTitle = (chosen?: number) =>
    chosen === undefined ? t('attempts.angles') : t('compare.angle', { angle: chosen });
  return (
    <View style={styles.row}>
      {fromLog ? (
        <Button
          title={thisLog ? t('attempts.all') : t('attempts.thisLog')}
          variant="tonal"
          onPress={() => setFilters({ ...filters, thisLog: !thisLog })}
        />
      ) : null}
      <AppMenu
        label={angleTitle(angle)}
        actions={[undefined, ...angles].map((choice) => ({ label: angleTitle(choice), selected: choice === angle }))}
        onSelectIndex={(index) => setFilters({ ...filters, angle: angles[index - 1] })}
      />
      <Button
        variant={onlySends ? 'tonal' : 'text'}
        title={onlySends ? t('attempts.allResults') : t('attempts.sendsOnly')}
        onPress={() => setFilters({ ...filters, onlySends: !onlySends })}
      />
      {day ? (
        <>
          <ClimbedAtField
            mode="date"
            accessibilityLabel={t('attempts.date')}
            value={day}
            onChange={(next) => setFilters({ ...filters, day: next })}
          />
          <Button
            variant="text"
            title={common('actions.clear')}
            accessibilityLabel={t('attempts.allDates')}
            onPress={() => setFilters({ ...filters, day: undefined })}
          />
        </>
      ) : (
        <Button
          title={t('attempts.date')}
          variant="text"
          icon="calendar"
          onPress={() => setFilters({ ...filters, day: nowDate() })}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[1] },
});
