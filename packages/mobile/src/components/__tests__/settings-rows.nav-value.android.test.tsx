// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MoreNavRow } from '../MoreForm.types';

// The rows require() Android vector-drawable .xml assets, which Metro treats as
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
  const slot = (testId: string) => {
    const Slot = ({ children }: { children?: ReactNode }) => createElement('div', { 'data-testid': testId }, children);
    return Slot;
  };
  return {
    Column: slot('column'),
    Row: slot('row'),
    Text: slot('text'),
    Badge: slot('badge'),
    Spacer: slot('spacer'),
    Icon: slot('icon'),
  };
});
vi.mock('@expo/ui/jetpack-compose/modifiers', () => {
  const modifier = () => ({});
  return {
    fillMaxWidth: modifier,
    padding: modifier,
    alpha: modifier,
    weight: modifier,
    clickable: modifier,
    size: modifier,
    semantics: modifier,
  };
});
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: { android?: unknown }) => options.android },
  PlatformColor: (name: string) => name,
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../providers/theme-provider', async () => {
  const { makeThemeMock } = await import('../../test/theme-mock');
  const theme = makeThemeMock({ variant: 'material' });
  return { useTheme: () => theme };
});

import { renderSettingsRow, useSettingsRowColors } from '../settings-rows.android';

function NavRow({ valuePlacement }: Pick<MoreNavRow, 'valuePlacement'>) {
  const colors = useSettingsRowColors();
  return renderSettingsRow(
    { kind: 'nav', key: 'board', label: 'Board', value: 'Aura', valuePlacement, onPress: vi.fn() },
    colors,
  );
}

afterEach(cleanup);

describe('Android settings nav row value', () => {
  // A value under the label makes that row taller than the ones without a value.
  it('sits after the label column, so every row keeps a one-line height', () => {
    const { getByTestId, getByText } = render(<NavRow />);

    expect(getByTestId('column').textContent).toBe('Board');
    expect(getByTestId('row').textContent).toBe('BoardAura›');
    expect(getByText('Aura').parentElement).toBe(getByTestId('row'));
  });

  it('goes under the label when the row asks for it', () => {
    const { getByTestId } = render(<NavRow valuePlacement="below" />);

    expect(getByTestId('column').textContent).toBe('BoardAura');
    expect(getByTestId('row').textContent).toBe('BoardAura›');
  });
});
