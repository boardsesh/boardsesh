// The Android settings toggle row (MoreForm, the climb filter sheet, Customize
// Home): a label and subtitle, optional leading move buttons, and a trailing
// Switch. A tap anywhere on the row flips it, as SwitchRow does; the move
// buttons and the Switch keep their own taps, since Compose gives a child's own
// click to the child first. `toggleable` sits before the padding so the ripple
// covers the whole row, and TalkBack reads the row as a switch named by its text.

import { Column, Icon, IconButton, Row, Switch, Text } from '@expo/ui/jetpack-compose';
import { alpha, fillMaxWidth, padding, toggleable, weight } from '@expo/ui/jetpack-compose/modifiers';
import { spacing } from '../theme/tokens';
import type { MoreToggleRow } from './MoreForm.types';
import { ROW_ACTION_ICON_SOURCE } from './settings-row-icons.android';
import type { RowColors } from './settings-rows.android';

/** The inset every settings row draws its content with. */
export const ROW_PADDING = padding(spacing[4], spacing[3], spacing[4], spacing[3]);

export function ToggleRow({ row, colors }: { row: MoreToggleRow; colors: RowColors }) {
  const rowToggle =
    row.disabled || row.switchHidden
      ? []
      : [toggleable(row.value, () => row.onValueChange(!row.value), { role: 'switch' })];
  return (
    <Row modifiers={[fillMaxWidth(), ...rowToggle, ROW_PADDING]} verticalAlignment="center">
      {/* Leading move buttons, as in Customize Home's sheet. Each is its own
        TalkBack stop with a full label ("Move Playlists up"); this Compose
        bridge has no custom accessibility actions. The icon takes the
        button's content colour, so a disabled one dims with it. */}
      {row.actions?.map((action) => (
        <IconButton
          key={action.key}
          onClick={() => {
            if (!action.disabled) {
              action.onPress();
            }
          }}
          enabled={!action.disabled}
          colors={{ contentColor: colors.brandColors.primary }}
        >
          <Icon source={ROW_ACTION_ICON_SOURCE[action.icon]} size={22} contentDescription={action.accessibilityLabel} />
        </IconButton>
      ))}
      <Column modifiers={[weight(1)]} verticalArrangement={{ spacedBy: spacing[1] }}>
        <Text style={{ typography: 'bodyLarge' }}>{row.label}</Text>
        {row.subtitle ? (
          <Text style={{ typography: 'bodySmall' }} modifiers={[alpha(0.6)]}>
            {row.subtitle}
          </Text>
        ) : null}
      </Column>
      {row.switchHidden ? null : (
        <Switch
          value={row.value}
          enabled={!row.disabled}
          onCheckedChange={(next) => {
            if (!row.disabled) {
              row.onValueChange(next);
            }
          }}
          colors={colors.switchColors}
        />
      )}
    </Row>
  );
}
