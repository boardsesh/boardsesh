import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SORT_OPTIONS, type SortOption, type SortOrder } from '@boardsesh/climb-filters';
import { useTheme } from '../../providers/theme-provider';
import { Button } from '../Button';
import { SegmentedControl } from '../SegmentedControl';
import type { FilterSortControl } from '../ClimbFilterSheet';
import { filterSheetStyles } from './filter-sheet-styles';
import { FilterSheetSection } from './FilterSheetSection';
import { FilterLabelRow } from './FilterLabelRow';
import { FilterChip, FilterChipGroup } from './FilterChip';

export type FilterSortSectionProps = {
  /** The list's own sorts (a playlist's). Without it the Climbs `SORT_OPTIONS` show. */
  sortControl: FilterSortControl | undefined;
  sortBy: SortOption;
  sortOrder: SortOrder;
  sortLabels: Record<SortOption, string>;
  sortOrderOptions: { key: string; label: string }[];
  handleSortByChange: (sortBy: SortOption) => void;
  handleSortOrderChange: (sortOrder: string) => void;
  handleReshuffle: () => void;
  pinProps: { pinned?: undefined; onTogglePin?: undefined } | { pinned: boolean; onTogglePin: () => void };
};

/** The React Native Filters body's Sort section: sort key, then direction (or reshuffle for Random). */
export function FilterSortSection({
  sortControl,
  sortBy,
  sortOrder,
  sortLabels,
  sortOrderOptions,
  handleSortByChange,
  handleSortOrderChange,
  handleReshuffle,
  pinProps,
}: FilterSortSectionProps) {
  const { t } = useTranslation('climbs');
  const { systemColors } = useTheme();
  const reshuffleButton = (onReshuffle: () => void) => (
    <>
      <View style={filterSheetStyles.subsectionGap} />
      <Button
        title={t('mobile.filter.sort.reshuffle')}
        onPress={onReshuffle}
        variant="tonal"
        size="medium"
        icon="shuffle"
      />
    </>
  );
  // A list's own sorts: its keys, then its directions in words ("Easiest
  // first"), Shuffle again for Random, nothing for a one-direction key such as
  // the playlist's own order.
  const renderSortDetail = (control: FilterSortControl) => {
    if (control.showReshuffle) {
      return reshuffleButton(control.onReshuffle);
    }
    if (!control.orderOptions) {
      return null;
    }
    return (
      <>
        <View style={filterSheetStyles.subsectionGap} />
        <FilterLabelRow label={t('mobile.filter.sortOrderLabel')} />
        <View style={filterSheetStyles.controlGap} />
        <SegmentedControl
          options={control.orderOptions}
          selectedKey={control.order}
          onSelect={control.onOrderChange}
          accessibilityLabel={t('mobile.filter.sortOrderLabel')}
        />
      </>
    );
  };
  // For random, direction is meaningless — swap the asc/desc control for an
  // explicit reshuffle button (re-tapping the Random chip also works).
  const renderSortOrderControls = () => {
    if (sortBy === 'random') {
      return reshuffleButton(handleReshuffle);
    }
    return (
      <>
        <View style={filterSheetStyles.subsectionGap} />
        <FilterLabelRow label={t('mobile.filter.sortOrderLabel')} />
        <View style={filterSheetStyles.controlGap} />
        <SegmentedControl
          options={sortOrderOptions}
          selectedKey={sortOrder}
          onSelect={handleSortOrderChange}
          textVariant="footnote"
          trackColor={systemColors.fill}
        />
      </>
    );
  };
  return (
    <FilterSheetSection title={t('mobile.filter.section.sort')}>
      <FilterLabelRow label={t('mobile.filter.sortBy')} {...pinProps} />
      {/* Flex-wrap (matching the popularity/rating chip rows), not a horizontal
          ScrollView: a gesture-handler ScrollView nested in the native bottom
          sheet collapsed the chip row's height on iOS and clipped the labels.
          SORT_OPTIONS is short, so wrapping is fine. */}
      {sortControl ? (
        <>
          <FilterChipGroup>
            {sortControl.options.map((option) => (
              <FilterChip
                key={option.key}
                label={option.label}
                value={option.key}
                selected={sortControl.selected === option.key}
                onPress={sortControl.onSelect}
              />
            ))}
          </FilterChipGroup>
          {renderSortDetail(sortControl)}
        </>
      ) : (
        <>
          <FilterChipGroup>
            {SORT_OPTIONS.map((option) => (
              <FilterChip
                key={option}
                label={sortLabels[option]}
                value={option}
                selected={sortBy === option}
                onPress={handleSortByChange}
              />
            ))}
          </FilterChipGroup>
          {renderSortOrderControls()}
        </>
      )}
    </FilterSheetSection>
  );
}
