// Test stub for SheetTopBar, for screen suites that mock react-native to DOM
// and only care what the bar offers: each slot is a plain `<button>` with its
// label, so a test finds the way out and the primary action by role and name
// and presses them. Load it with
// `vi.mock('<path>/SheetTopBar', () => import('<path>/test/sheet-top-bar-stub'))`.
// A suite that asserts the bar's own look tests SheetTopBar itself.
import { createElement } from 'react';
import type { SheetTopBarLeading, SheetTopBarTextLeading, SheetTopBarTrailing } from '../src/components/SheetTopBar';

type SheetTopBarStubProps = {
  title: string;
  leading?: SheetTopBarLeading | SheetTopBarTextLeading;
  trailing?: SheetTopBarTrailing;
};

function leadingLabel(leading: SheetTopBarLeading | SheetTopBarTextLeading): string {
  if (leading.label) {
    return leading.label;
  }
  return leading.kind === 'cancel' ? 'Cancel' : leading.kind;
}

export function SheetTopBar({ title, leading, trailing }: SheetTopBarStubProps) {
  return createElement(
    'header',
    null,
    leading
      ? createElement(
          'button',
          {
            type: 'button',
            'data-slot': 'leading',
            disabled: Boolean(leading.disabled),
            onClick: leading.onPress,
          },
          leadingLabel(leading),
        )
      : null,
    title ? createElement('span', { role: 'heading' }, title) : null,
    trailing
      ? createElement(
          'button',
          {
            type: 'button',
            'data-slot': 'trailing',
            'data-testid': trailing.testID,
            'data-prominent': String(Boolean(trailing.prominent)),
            'aria-label': trailing.accessibilityLabel ?? trailing.label,
            disabled: Boolean(trailing.disabled || trailing.loading),
            onClick: trailing.onPress,
          },
          trailing.label,
        )
      : null,
  );
}
