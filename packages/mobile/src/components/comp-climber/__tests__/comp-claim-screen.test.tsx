// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { STORY_MY_ENTRY } from '../../../dev/fixtures/comp-live';

// A scanned claim link (slice 7 of #8916): with the `gym-comps` flag off it
// says comps are unavailable and sends nothing.

type Children = { children?: ReactNode };

const state = vi.hoisted(() => ({ enabled: true, request: vi.fn() }));

vi.mock('react-native', () => ({
  View: ({ children, testID }: Children & { testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ token: 'claim-token', comp: STORY_MY_ENTRY.compUuid }),
  useRouter: () => ({ canGoBack: () => true, back: vi.fn(), replace: vi.fn() }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../hooks/use-stack-screen-options', () => ({ useStackScreenOptions: () => ({}) }));
vi.mock('../../../lib/haptics', () => ({ hapticSuccess: vi.fn() }));
vi.mock('../../../lib/routing/open-sign-in', () => ({ openSignIn: vi.fn() }));
vi.mock('../../../lib/comps/use-gym-comps-enabled', () => ({ useGymCompsEnabled: () => state.enabled }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: state.request }) }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: new Proxy({}, { get: () => '#888' }) }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: new Proxy({}, { get: () => 8 }) }));
vi.mock('../../ActivityIndicator', () => ({
  ActivityIndicator: ({ accessibilityLabel }: { accessibilityLabel: string }) =>
    createElement('progress', { 'aria-label': accessibilityLabel }),
}));
vi.mock('../../Button', () => ({
  Button: ({ title, testID }: { title: string; testID?: string }) =>
    createElement('button', { type: 'button', 'data-testid': testID }, title),
}));
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title }: { title: string }) => createElement('h1', null, title),
}));
vi.mock('../../Text', () => ({
  Text: ({ children, testID }: Children & { testID?: string }) =>
    createElement('span', { 'data-testid': testID }, children),
}));

import CompClaimScreen from '../CompClaimScreen';

function renderScreen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <CompClaimScreen />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.enabled = true;
  state.request.mockReset();
  state.request.mockImplementation(async (document: unknown) =>
    String(document).includes('claimCompEntry') ? { claimCompEntry: STORY_MY_ENTRY } : { comp: null },
  );
});

afterEach(cleanup);

describe('CompClaimScreen', () => {
  it('says comps are unavailable and claims nothing with the flag off, with no retry', () => {
    state.enabled = false;
    renderScreen();
    expect(screen.getByTestId('comp-claim-error').textContent).toBe('climber.errors.unavailable');
    expect(screen.queryByText('climber.claim.retry')).toBeNull();
    expect(state.request).not.toHaveBeenCalled();
  });

  it('claims the entry once with the flag on', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('comp-claim-open')).toBeTruthy());
    const claims = state.request.mock.calls.filter(([document]) => String(document).includes('claimCompEntry'));
    expect(claims).toEqual([[expect.anything(), { token: 'claim-token' }]]);
  });
});
