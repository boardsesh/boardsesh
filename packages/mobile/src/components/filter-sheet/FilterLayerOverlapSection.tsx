import { useTranslation } from 'react-i18next';
import type { BoardOverlapFilter } from '@boardsesh/board-layers';
import { Text } from '../Text';
import { SegmentedControl } from '../SegmentedControl';
import { FilterSheetSection } from './FilterSheetSection';

export type FilterLayerOverlapSectionProps = {
  /** False while the wall's layer geometry is unknown: the overlap levels are disabled and the note says why. */
  geometryAvailable: boolean;
  options: { key: BoardOverlapFilter; label: string }[];
  selected: BoardOverlapFilter;
  disabledKeys: ReadonlySet<BoardOverlapFilter>;
  onSelect: (value: BoardOverlapFilter) => void;
};

/** The React Native Filters body's lit-hold overlap section, on a board with layers. */
export function FilterLayerOverlapSection({
  geometryAvailable,
  options,
  selected,
  disabledKeys,
  onSelect,
}: FilterLayerOverlapSectionProps) {
  const { t } = useTranslation('climbs');
  return (
    <FilterSheetSection title={t('mobile.filter.layerOverlap.label')}>
      <Text variant="footnote">
        {geometryAvailable ? t('mobile.filter.layerOverlap.description') : t('mobile.filter.layerOverlap.unavailable')}
      </Text>
      <SegmentedControl<BoardOverlapFilter>
        options={options}
        selectedKey={selected}
        onSelect={onSelect}
        disabledKeys={disabledKeys}
        accessibilityLabel={t('mobile.filter.layerOverlap.label')}
      />
    </FilterSheetSection>
  );
}
