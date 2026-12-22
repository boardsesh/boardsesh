// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { GymLogoEditorStatus } from '../use-gym-logo-editor';

type Children = { children?: ReactNode };

vi.mock('react-native', () => ({
  View: ({ children, testID }: Children & { testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1, absoluteFill: {} },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: 'liquidGlass',
    colorScheme: 'light',
    systemColors: { separator: '#ccc', secondaryLabel: '#666', tertiaryLabel: '#999' },
  }),
}));
vi.mock('../../../theme/tokens', () => ({ borderRadius: { lg: 12 } }));
vi.mock('../../../theme/colors', () => ({
  avatarFallbackFill: { liquidGlass: { light: '#E5E5EA', dark: '#2C2C2E' } },
}));
vi.mock('../../GymLogo', () => ({
  GymLogo: ({ logoUrl }: { logoUrl: string }) => createElement('img', { 'data-testid': 'logo', src: logoUrl }),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children }: Children) => createElement('div', null, children),
  insetGroupedRowStyles: {},
}));
vi.mock('../../InsetGroupedActionRow', () => ({
  InsetGroupedActionRow: ({
    label,
    onPress,
    disabled,
    loading,
    destructive,
  }: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    loading?: boolean;
    destructive?: boolean;
  }) =>
    createElement(
      'button',
      {
        type: 'button',
        onClick: onPress,
        disabled: disabled || loading,
        'data-loading': loading ? 'true' : 'false',
        'data-destructive': destructive ? 'true' : 'false',
      },
      label,
    ),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: Children) => createElement('span', null, children) }));

import { GymLogoSection } from '../GymLogoSection';

function renderSection(logoUrl: string | null, status: GymLogoEditorStatus = 'idle') {
  const onChoose = vi.fn();
  const onRemove = vi.fn();
  render(<GymLogoSection logoUrl={logoUrl} status={status} onChoose={onChoose} onRemove={onRemove} />);
  return { onChoose, onRemove };
}

afterEach(cleanup);

describe('GymLogoSection', () => {
  it('offers Choose a logo, and no Remove, before the gym has a logo', () => {
    const { onChoose } = renderSection(null);
    expect(screen.getByTestId('gym-logo-empty')).toBeTruthy();
    expect(screen.queryByTestId('logo')).toBeNull();
    expect(screen.getByText('mobile.gymEdit.logoHint')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'mobile.gymEdit.logoRemove' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'mobile.gymEdit.logoChoose' }));
    expect(onChoose).toHaveBeenCalledTimes(1);
  });

  it('shows the logo with Replace logo and a destructive Remove logo once there is one', () => {
    const { onChoose, onRemove } = renderSection('/static/gym-logos/a.png');
    expect(screen.getByTestId('gym-logo-preview')).toBeTruthy();
    expect(screen.getByTestId('logo').getAttribute('src')).toBe('/static/gym-logos/a.png');
    fireEvent.click(screen.getByRole('button', { name: 'mobile.gymEdit.logoReplace' }));
    const remove = screen.getByRole('button', { name: 'mobile.gymEdit.logoRemove' });
    expect(remove.getAttribute('data-destructive')).toBe('true');
    fireEvent.click(remove);
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('spins on Choose and holds Remove while an upload runs', () => {
    renderSection('/static/gym-logos/a.png', 'uploading');
    const replace = screen.getByRole('button', { name: 'mobile.gymEdit.logoReplace' });
    expect(replace.getAttribute('data-loading')).toBe('true');
    expect((screen.getByRole('button', { name: 'mobile.gymEdit.logoRemove' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('spins on Remove and holds Replace while the logo is cleared', () => {
    renderSection('/static/gym-logos/a.png', 'removing');
    const remove = screen.getByRole('button', { name: 'mobile.gymEdit.logoRemove' });
    expect(remove.getAttribute('data-loading')).toBe('true');
    expect((screen.getByRole('button', { name: 'mobile.gymEdit.logoReplace' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
