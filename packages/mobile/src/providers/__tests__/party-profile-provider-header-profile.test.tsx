// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const { rememberHeaderProfile } = vi.hoisted(() => ({ rememberHeaderProfile: vi.fn() }));
vi.mock('../../lib/header-profile-store', () => ({ rememberHeaderProfile, clearHeaderProfile: vi.fn() }));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'test-uuid' }));
vi.mock('../../lib/party-profile-store', () => ({
  partyProfileStorage: { get: async () => null, set: async () => {}, clear: async () => {} },
}));
vi.mock('../../lib/consent-hooks', () => ({ useAnalyticsConsent: () => false }));
vi.mock('../../lib/analytics', () => ({
  getAnalyticsIdentity: () => null,
  identify: vi.fn(),
  onAnalyticsReady: vi.fn(),
  reset: vi.fn(),
  setPersonProperties: vi.fn(),
}));
vi.mock('../auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: { id: 'user-1', displayName: 'Sam', email: 'sam@example.com', avatarUrl: 'photo.png' } }),
}));
vi.mock('../../lib/graphql/hooks/use-home-board', () => ({ useHomeBoard: () => ({ board: null }) }));
vi.mock('../../lib/graphql/hooks/use-integrations', () => ({ useIntegrationStatuses: () => ({ data: undefined }) }));

import { PartyProfileProvider } from '../party-profile-provider';

it('keeps the signed-in name and photo for the next cold open', () => {
  render(<PartyProfileProvider>{null}</PartyProfileProvider>);
  expect(rememberHeaderProfile).toHaveBeenCalledExactlyOnceWith('user-1', {
    displayName: 'Sam',
    avatarUrl: 'photo.png',
  });
});
