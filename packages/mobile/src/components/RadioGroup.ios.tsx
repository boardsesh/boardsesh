// RadioGroup, the iOS implementation: rows with a checkmark in an inset-grouped card, as iOS
// Settings draws a choice.
//
// Not a SwiftUI `Picker`. Outside a `Form` or a `List` its `inline` style is a wheel, and a wheel
// always has a row under its marker: with nothing chosen yet it looked as if the first option was,
// and that one could only be picked by turning away from it and back. A `Form` would draw rows, but
// it scrolls and can't size itself to its content inside a sheet.

import { memo, useCallback, useMemo } from 'react';
import { View } from 'react-native';
import { useTheme } from '../providers/theme-provider';
import { Icon } from './Icon';
import { InsetGroupedList, insetGroupedRowStyles } from './InsetGroupedList';
import { PressableSurface } from './PressableSurface';
import { makeRadioSelectHandler } from './RadioGroup.logic';
import type { RadioGroupProps, RadioOption } from './RadioGroup.types';
import { Text } from './Text';

type RadioRowProps = {
  option: RadioOption<string>;
  selected: boolean;
  onSelect: (option: RadioOption<string>) => void;
};

const RadioRow = memo(function RadioRow({ option, selected, onSelect }: RadioRowProps) {
  const { systemColors, selection } = useTheme();
  const { label, spokenLabel = label, description, spokenDescription = description, disabled = false } = option;
  const choose = useCallback(() => onSelect(option), [onSelect, option]);
  return (
    <PressableSurface
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      accessibilityLabel={description ? `${spokenLabel}, ${spokenDescription}` : spokenLabel}
      onPress={choose}
      disabled={disabled}
      feedback="opacity"
      style={selected ? [insetGroupedRowStyles.row, { backgroundColor: selection.fill }] : insetGroupedRowStyles.row}
    >
      <View style={insetGroupedRowStyles.text}>
        <Text
          variant="body"
          emphasized={selected}
          color={disabled ? systemColors.tertiaryLabel : (selected && selection.text) || undefined}
        >
          {label}
        </Text>
        {description ? (
          <Text variant="subheadline" tone="secondary">
            {description}
          </Text>
        ) : null}
      </View>
      {/* Laid out on every row, so a label never wraps differently once it is chosen. */}
      <View style={selected ? undefined : HIDDEN}>
        <Icon name="check.small" size={17} color={selection.checkmark} />
      </View>
    </PressableSurface>
  );
});

const HIDDEN = { opacity: 0 } as const;

export function RadioGroup<T extends string>({ options, value, onChange }: RadioGroupProps<T>) {
  const select = useMemo(() => makeRadioSelectHandler(onChange), [onChange]);
  // The rows only know that a value is a string. Each hands back the option it was given.
  const selectRow = select as (option: RadioOption<string>) => void;
  return (
    <View accessibilityRole="radiogroup">
      <InsetGroupedList separatorInset="gutter">
        {options.map((option) => (
          <RadioRow key={option.value} option={option} selected={option.value === value} onSelect={selectRow} />
        ))}
      </InsetGroupedList>
    </View>
  );
}
