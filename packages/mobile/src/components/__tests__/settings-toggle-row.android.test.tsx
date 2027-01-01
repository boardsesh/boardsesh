// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type RecordedModifier = { name: string; args: unknown[] };

const drawnRows = vi.hoisted(() => ({ current: [] as RecordedModifier[][] }));

// The row require()s Android vector-drawable .xml assets, which Metro treats as
// assets; node cannot parse them, so stub the extension to a number.
vi.hoisted(() => {
  // oxlint-disable-next-line no-require-imports
  const nodeModule = require('node:module') as { _extensions: Record<string, (target: { exports: unknown }) => void> };
  nodeModule._extensions['.xml'] = (target) => {
    target.exports = 1;
  };
});

vi.mock('@expo/ui/jetpack-compose', async () => {
  const { createElement } = await import('react');
  const Container = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  return {
    Row: ({ modifiers, children }: { modifiers: RecordedModifier[]; children?: ReactNode }) => {
      drawnRows.current.push(modifiers);
      return createElement('div', null, children);
    },
    Column: Container,
    Text: Container,
    Switch: () => null,
    IconButton: Container,
    Icon: () => null,
  };
});
vi.mock('@expo/ui/jetpack-compose/modifiers', () => {
  const recorder =
    (name: string) =>
    (...args: unknown[]): RecordedModifier => ({ name, args });
  return {
    alpha: recorder('alpha'),
    fillMaxWidth: recorder('fillMaxWidth'),
    padding: recorder('padding'),
    toggleable: recorder('toggleable'),
    weight: recorder('weight'),
  };
});
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: { android?: unknown }) => options.android },
  PlatformColor: (name: string) => name,
  StyleSheet: { create: (styles: unknown) => styles },
}));

import type { MoreToggleRow } from '../MoreForm.types';
import type { RowColors } from '../settings-rows.android';
import { ToggleRow } from '../settings-toggle-row.android';

const colors = { brandColors: { primary: '#9784FF' }, switchColors: {} } as unknown as RowColors;

function drawRow(overrides: Partial<MoreToggleRow> = {}) {
  const onValueChange = vi.fn();
  const row: MoreToggleRow = {
    kind: 'toggle',
    key: 'footless',
    label: 'Footless',
    value: false,
    onValueChange,
    ...overrides,
  };
  render(<ToggleRow row={row} colors={colors} />);
  const [modifiers] = drawnRows.current;
  return { onValueChange, toggle: modifiers.find((modifier) => modifier.name === 'toggleable') };
}

afterEach(() => {
  cleanup();
  drawnRows.current = [];
});

describe('Android settings toggle row', () => {
  it('flips from a tap anywhere on the row, read as a switch', () => {
    const { onValueChange, toggle } = drawRow({ value: true });
    if (!toggle) {
      throw new Error('the row has no toggleable modifier');
    }
    expect(toggle.args[0]).toBe(true);
    expect(toggle.args[2]).toEqual({ role: 'switch' });
    (toggle.args[1] as () => void)();
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('puts the row tap before the padding, so the ripple covers the whole row', () => {
    drawRow();
    expect(drawnRows.current[0].map((modifier) => modifier.name)).toEqual(['fillMaxWidth', 'toggleable', 'padding']);
  });

  it.each([{ disabled: true }, { switchHidden: true }])('gives the row no tap when %j', (overrides) => {
    expect(drawRow(overrides).toggle).toBeUndefined();
  });
});
