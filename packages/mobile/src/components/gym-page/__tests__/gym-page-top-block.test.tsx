// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { GymPageActions } from '../GymPageSections';
import type { GymPageViewModel } from '../gym-page-view-model';

type Children = { children?: ReactNode };

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children, testID }: Children & { testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  Image: ({
    source,
    testID,
    onError,
    accessibilityElementsHidden,
  }: {
    source: { uri: string };
    testID?: string;
    onError?: () => void;
    accessibilityElementsHidden?: boolean;
  }) =>
    createElement('img', {
      'data-testid': testID,
      src: source.uri,
      onError,
      'aria-hidden': accessibilityElementsHidden ? 'true' : undefined,
    }),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, hairlineWidth: 1 },
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/env', () => ({ BACKEND_URL: 'https://ws.example.com' }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: 'liquidGlass',
    colorScheme: 'light',
    systemColors: { accent: '#5B22F2', separator: '#ccc', secondaryLabel: '#666' },
  }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 1: 4, 2: 8, 3: 12, 4: 16 }, borderRadius: { lg: 12 } }));
vi.mock('../../../theme/colors', () => ({
  avatarFallbackFill: { liquidGlass: { light: '#E5E5EA', dark: '#2C2C2E' } },
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children }: Children) => createElement('div', null, children),
}));
vi.mock('../../ShelfHeader', () => ({ SHELF_SECTION_GAP: 24 }));
vi.mock('../../StatusPill', () => ({ StatusPill: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ children, accessibilityRole }: Children & { accessibilityRole?: string }) =>
    createElement('span', { role: accessibilityRole === 'header' ? 'heading' : undefined }, children),
}));
vi.mock('../../TextAction', () => ({ TextAction: () => null }));

import { GymPageTopBlock } from '../GymPageTopBlock';

const actions = {
  onOpenAddress: vi.fn(),
  onClaim: vi.fn(),
  onSignIn: vi.fn(),
} as unknown as GymPageActions;

const model = {
  pill: 'runByGym',
  pillTone: 'positive',
  runByLine: { kind: 'none' },
  inlineClaim: false,
  claimCard: null,
} as unknown as GymPageViewModel;

const STORED_LOGO = '/static/gym-logos/11111111-2222-3333-4444-555555555555.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.png';

function renderTop(logoUrl: string | null) {
  return render(
    <GymPageTopBlock
      gym={{ name: 'Crux Climbing', address: null, logoUrl }}
      model={model}
      canOpenAddress={false}
      actions={actions}
    />,
  );
}

afterEach(cleanup);

describe('GymPageTopBlock: the gym logo', () => {
  it('shows the logo beside the name, from the backend, hidden from screen readers', () => {
    renderTop(STORED_LOGO);
    const logo = screen.getByTestId('gym-page-logo');
    expect(logo.getAttribute('src')).toBe(`https://ws.example.com${STORED_LOGO}`);
    expect(logo.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('heading').textContent).toBe('Crux Climbing');
  });

  it('draws no logo and keeps the name for a gym without one', () => {
    renderTop(null);
    expect(screen.queryByTestId('gym-page-logo')).toBeNull();
    expect(screen.getByRole('heading').textContent).toBe('Crux Climbing');
  });

  it('loads no third-party logo and keeps the name alone', () => {
    renderTop('https://cdn.example.com/logo.png');
    expect(screen.queryByTestId('gym-page-logo')).toBeNull();
    expect(screen.getByRole('heading').textContent).toBe('Crux Climbing');
  });

  it('drops the logo when it fails to load, leaving the name alone', () => {
    renderTop(STORED_LOGO);
    act(() => {
      fireEvent.error(screen.getByTestId('gym-page-logo'));
    });
    expect(screen.queryByTestId('gym-page-logo')).toBeNull();
    expect(screen.getByRole('heading').textContent).toBe('Crux Climbing');
  });
});
