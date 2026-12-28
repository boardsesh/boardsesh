// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type RecordedModifier = { name: string; args: unknown[] };
type RecordedIcon = { size?: number; modifiers?: RecordedModifier[] };

type RecordedButton = { component: string; colors?: { containerColor?: string; contentColor?: string } };

const drawnButtons = vi.hoisted(() => ({ current: [] as RecordedButton[] }));
const drawnIcons = vi.hoisted(() => ({ current: [] as RecordedIcon[] }));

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
  const Container = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  const recordButton =
    (component: string) =>
    ({ colors, children }: { colors?: RecordedButton['colors']; children?: ReactNode }) => {
      drawnButtons.current.push({ component, colors });
      return createElement('div', null, children);
    };
  return {
    Button: recordButton('Button'),
    OutlinedButton: recordButton('OutlinedButton'),
    TextButton: recordButton('TextButton'),
    Column: Container,
    Row: Container,
    Text: Container,
    Badge: Container,
    Spacer: Container,
    Icon: (props: RecordedIcon) => {
      drawnIcons.current.push(props);
      return null;
    },
  };
});
vi.mock('@expo/ui/jetpack-compose/modifiers', () => {
  const recorder =
    (name: string) =>
    (...args: unknown[]): RecordedModifier => ({ name, args });
  return {
    fillMaxWidth: recorder('fillMaxWidth'),
    padding: recorder('padding'),
    alpha: recorder('alpha'),
    weight: recorder('weight'),
    clickable: recorder('clickable'),
    size: recorder('size'),
    semantics: recorder('semantics'),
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

import { errorLabelOnContainer } from '../../theme/expo-ui-modifiers';
import { makeThemeMock } from '../../test/theme-mock';
import type { MoreButtonRow } from '../MoreForm.types';
import { renderSettingsRow, useSettingsRowColors } from '../settings-rows.android';

function ButtonRowUnderTest(props: Pick<MoreButtonRow, 'role' | 'emphasis'>) {
  const colors = useSettingsRowColors();
  return renderSettingsRow({ kind: 'button', key: 'action', label: 'Action', onPress: vi.fn(), ...props }, colors);
}

function NavRowWithIcon() {
  const colors = useSettingsRowColors();
  return renderSettingsRow(
    { kind: 'nav', key: 'general', label: 'General', icon: 'general', onPress: vi.fn() },
    colors,
  );
}

afterEach(() => {
  cleanup();
  drawnButtons.current = [];
  drawnIcons.current = [];
});

describe('Android settings nav row', () => {
  // Compose applies the `size` prop before the modifiers, so a padded icon sized
  // by prop loses the padding from its own box and draws as a dot (#9021).
  it('keeps the leading icon at 22dp, with the gap to the label outside it', () => {
    render(<NavRowWithIcon />);

    expect(drawnIcons.current).toHaveLength(1);
    const [leadingIcon] = drawnIcons.current;
    expect(leadingIcon.size).toBeUndefined();
    expect(leadingIcon.modifiers).toEqual([
      { name: 'padding', args: [0, 0, 12, 0] },
      { name: 'size', args: [22, 22] },
    ]);
  });
});

describe('Android settings button row', () => {
  // White on the dark error fill is 2.77:1 (#9022), so red is only ever the label.
  it('outlines Sign out in red and keeps Delete account a red text button', () => {
    render(
      <>
        <ButtonRowUnderTest role="destructive" emphasis="primary" />
        <ButtonRowUnderTest role="destructive" emphasis="subtle" />
      </>,
    );

    const { error } = makeThemeMock({ variant: 'material' }).brandColors;
    const contentColor = errorLabelOnContainer('light', error);
    expect(drawnButtons.current).toEqual([
      { component: 'OutlinedButton', colors: { contentColor } },
      { component: 'TextButton', colors: { contentColor } },
    ]);
  });

  it('keeps an ordinary primary action filled', () => {
    render(<ButtonRowUnderTest />);

    expect(drawnButtons.current).toEqual([{ component: 'Button', colors: undefined }]);
  });
});
