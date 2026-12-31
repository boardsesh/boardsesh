// RadioGroup — Android implementation, real Jetpack Compose via
// @expo/ui/jetpack-compose.
//
// A Compose `Column` (marked a `selectableGroup` for TalkBack) of `Row`s, each a
// leading `RadioButton` + a label/description `Column`. The whole row owns the
// selection via the `selectable` modifier (role 'radioButton'), so a tap anywhere
// picks it and TalkBack reads the row as a radio option labelled by its text. The
// RadioButton's own `onClick` is left undefined so the tap fires once, not twice.
// Unlike iOS, Android CAN show the per-option `description` and disable a row, so
// the public API's full fidelity survives here. The dot takes the brand control
// tint (radioControlColors), matching the Switch and Slider beside it.
//
// One Host per control is intentional for now (RadioGroup is used one-per-card).

import { useMemo } from 'react';
import { ComposeHost } from './ComposeHost.android';
import { Column, Row, Text, RadioButton } from '@expo/ui/jetpack-compose';
import {
  fillMaxWidth,
  weight,
  selectable,
  selectableGroup,
  padding,
  defaultMinSize,
  alpha,
  semantics,
} from '@expo/ui/jetpack-compose/modifiers';
import { StyleSheet } from 'react-native';
import { useTheme } from '../providers/theme-provider';
import { radioControlColors } from '../theme/expo-ui-modifiers';
import { spacing } from '../theme/tokens';
import { makeRadioSelectHandler } from './RadioGroup.logic';
import type { RadioGroupProps } from './RadioGroup.types';

export function RadioGroup<T extends string>({ options, value, onChange }: RadioGroupProps<T>) {
  const { brandColors, m3 } = useTheme();
  const radioColors = radioControlColors(brandColors, m3);
  // Memoize so a stable `onChange` doesn't push a new handler into the native Host
  // (and re-render the Compose tree) on every parent render.
  const handleSelect = useMemo(() => makeRadioSelectHandler(onChange), [onChange]);

  return (
    // `matchContents={{ vertical: true }}` (NOT the boolean form, which sizes both
    // axes): the Host fills the parent's width so each Row's `fillMaxWidth()` has a
    // bounded width, while height tracks content. Mirrors SwitchRow.
    <ComposeHost matchContents={{ vertical: true }} style={styles.host}>
      <Column modifiers={[fillMaxWidth(), selectableGroup()]}>
        {options.map((option) => {
          const selected = option.value === value;
          const disabled = !!option.disabled;
          const rowModifiers = [
            fillMaxWidth(),
            // ≥48dp tap target — the Material minimum touch target.
            defaultMinSize({ minHeight: 48 }),
            // The row owns the selection so the whole surface is tappable; omitted
            // when disabled so a tap is a no-op. `selectable` sits before `padding`
            // so the ripple covers the padded row, not just the content.
            ...(disabled ? [] : [selectable(selected, () => handleSelect(option), 'radioButton')]),
            padding(spacing[4], spacing[2], spacing[4], spacing[2]),
          ];
          return (
            <Row key={option.value} verticalAlignment="center" modifiers={rowModifiers}>
              {/* The Row's `selectable` owns the tap — leave the RadioButton passive
                  so a tap on it doesn't double-fire the selection. */}
              <RadioButton selected={selected} colors={radioColors} />
              <Column modifiers={disabled ? [weight(1), alpha(0.4)] : [weight(1)]}>
                <Text
                  style={{ typography: 'bodyLarge' }}
                  modifiers={option.spokenLabel ? [semantics({ contentDescription: option.spokenLabel })] : undefined}
                >
                  {option.label}
                </Text>
                {option.description ? (
                  <Text
                    style={{ typography: 'bodySmall' }}
                    modifiers={
                      option.spokenDescription
                        ? [alpha(0.6), semantics({ contentDescription: option.spokenDescription })]
                        : [alpha(0.6)]
                    }
                  >
                    {option.description}
                  </Text>
                ) : null}
              </Column>
            </Row>
          );
        })}
      </Column>
    </ComposeHost>
  );
}

const styles = StyleSheet.create({
  host: {
    width: '100%',
  },
});
