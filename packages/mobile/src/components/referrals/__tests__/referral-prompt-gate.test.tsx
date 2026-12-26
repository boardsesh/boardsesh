// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('expo-router', () => ({ useSegments: () => ['(tabs)', 'home'] }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../providers/launch-ready-context', () => ({ useLaunchReady: () => true }));
vi.mock('../../../lib/consent-hooks', () => ({ useConsentSettled: () => true }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: { id: 'ana', createdAt: new Date().toISOString() } }),
}));
vi.mock('../../../lib/referrals/hooks', () => ({
  useEligibility: () => ({ eligible: true, data: { dismissed: false } }),
  useInvitation: () => null,
  useClaim: () => ({ mutate: vi.fn() }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: {} }));
vi.mock('../../sheet-snap-points', () => ({ MEDIUM_LARGE_SNAP_POINTS: [] }));
vi.mock('../../ModalSheet', () => ({ ModalSheet: () => <div role="dialog" /> }));
vi.mock('../../SheetTopBar', () => ({ SheetTopBar: () => null }));
vi.mock('../ReferralClaim', () => ({ ReferralClaim: () => null }));

import { noteLaunchPrompt, resetLaunchPromptsForTests, wasLaunchPromptShown } from '../../../lib/launch-prompts';
import { ReferralPromptGate } from '../ReferralPromptGate';

beforeEach(() => {
  vi.useFakeTimers();
  resetLaunchPromptsForTests();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const settle = () => act(async () => await vi.advanceTimersByTimeAsync(5_000));

describe('the invitation sheet and the Climb later introduction', () => {
  it('comes up and says so, which keeps the introduction away', async () => {
    render(<ReferralPromptGate />);
    await settle();
    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(wasLaunchPromptShown('referral')).toBe(true);
  });

  it('stays away when the introduction came first', async () => {
    noteLaunchPrompt('climbLaterIntro');
    render(<ReferralPromptGate />);
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(wasLaunchPromptShown('referral')).toBe(false);
  });
});
