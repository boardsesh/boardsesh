import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { Appbar } from 'react-native-paper';

/** The M3 icon button's tap target. */
export const MATERIAL_APP_BAR_ACTION_SIZE = 48;
/** The box and margin Paper gives a 24dp action. */
const PAPER_ACTION_SIZE = 40;
const PAPER_ACTION_MARGIN = 6;

type MaterialAppBarActionProps = ComponentProps<typeof Appbar.Action>;

/**
 * An app-bar icon action with a 48dp target. Paper draws a 40dp box with a 6dp
 * margin and clips its hit slop to that box, so the box itself grows and the
 * margin gives the room back: every glyph stays where it was.
 */
export function MaterialAppBarAction({ style, ...props }: MaterialAppBarActionProps) {
  return <Appbar.Action {...props} style={[styles.action, style]} />;
}

// Paper's Appbar only hands its colours to children it knows by this name.
MaterialAppBarAction.displayName = 'Appbar.Action';

const styles = StyleSheet.create({
  action: {
    width: MATERIAL_APP_BAR_ACTION_SIZE,
    height: MATERIAL_APP_BAR_ACTION_SIZE,
    borderRadius: MATERIAL_APP_BAR_ACTION_SIZE / 2,
    margin: PAPER_ACTION_MARGIN - (MATERIAL_APP_BAR_ACTION_SIZE - PAPER_ACTION_SIZE) / 2,
  },
});
