// The Logbook filter sheet's first section: the climb-name search. The Logbook
// screen leaves it out, because its search lives in the navigation bar.

import { useTranslation } from 'react-i18next';
import { FilterNameField } from '../filter-sheet/FilterNameField';
import { FilterSheetSection } from '../filter-sheet/FilterSheetSection';

type LogbookSheetNameSectionProps = {
  /** The field's own display text (a trailing space survives while typing). */
  value: string;
  onChangeText: (text: string) => void;
  onClear: () => void;
};

export function LogbookSheetNameSection({ value, onChangeText, onClear }: LogbookSheetNameSectionProps) {
  const { t } = useTranslation('you');
  return (
    <FilterSheetSection title={t('mobile.logbook.filterSheet.sectionName')} first>
      <FilterNameField
        value={value}
        onChangeText={onChangeText}
        onClear={onClear}
        placeholder={t('mobile.logbook.filterSheet.namePlaceholder')}
        accessibilityLabel={t('mobile.logbook.filterSheet.sectionName')}
      />
    </FilterSheetSection>
  );
}
