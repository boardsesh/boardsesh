import { memo, useCallback } from 'react';
import { FilterSheetSection } from './FilterSheetSection';
import { FilterLabelRow } from './FilterLabelRow';
import { FilterChip, FilterChipGroup } from './FilterChip';
import type { ClimbRuleFilterChoice, ClimbRuleFilterControl } from './climb-rule-filter-control';

/**
 * The Rules section of the React Native Filters body (#5533): a chip per rule,
 * any number on. The native Forms draw the same control as toggle rows (see
 * climb-filter-form-model.ts).
 */
export const FilterRulesSection = memo(function FilterRulesSection({ control }: { control: ClimbRuleFilterControl }) {
  const { onToggle } = control;
  const handlePress = useCallback(
    (choice: ClimbRuleFilterChoice) => onToggle(choice.rule, !choice.selected),
    [onToggle],
  );
  return (
    <FilterSheetSection title={control.title}>
      <FilterLabelRow label={control.description} />
      <FilterChipGroup>
        {control.choices.map((choice) => (
          <FilterChip
            key={choice.rule}
            label={choice.label}
            value={choice}
            selected={choice.selected}
            onPress={handlePress}
          />
        ))}
      </FilterChipGroup>
    </FilterSheetSection>
  );
});
