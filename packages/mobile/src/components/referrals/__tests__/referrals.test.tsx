// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  CLAIM_REFERRAL,
  CLAIM_REFERRAL_USERNAME,
  REFERRAL_DASHBOARD,
  SEARCH_REFERRAL_CREATORS,
  SET_REFERRAL_ALERTS,
  type ReferralDashboard,
  type ReferralDeal,
} from '@boardsesh/shared-schema/referrals';

const calls = vi.hoisted(() => ({
  request: vi.fn(),
  permission: vi.fn(),
  toast: vi.fn(),
  clear: vi.fn(),
  consumePlay: vi.fn(async () => {}),
  push: vi.fn(),
}));
type BoxProps = { children?: ReactNode };
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: BoxProps) => createElement('div', null, children),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (label: string, parts?: Record<string, unknown>) => [label, ...Object.values(parts ?? {})].join(' '),
  }),
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: calls.push }) }));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, label),
}));
vi.mock('../../../lib/referrals/play', () => ({ consumePlayInvite: calls.consumePlay }));
vi.mock('../../../lib/referrals/invitation', () => ({ clearInvitation: calls.clear }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: calls.request }) }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../notifications/device-registration', () => ({ registerNotificationDevice: calls.permission }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: calls.toast }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ spacing: {}, cardCorners: {}, borderRadius: {} }));
vi.mock('../../ShareAppSheet', () => ({ ShareAppSheet: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: BoxProps) => createElement('span', null, children) }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled: boolean }) =>
    createElement('button', { onClick: onPress, disabled }, title),
}));
vi.mock('../../SwitchRow', () => ({
  SwitchRow: ({
    label,
    onValueChange,
    value,
  }: {
    label: string;
    onValueChange: (next: boolean) => void;
    value: boolean;
  }) => createElement('button', { onClick: () => onValueChange(!value) }, label),
}));
vi.mock('../../AuthTextInput', () => ({
  AuthTextInput: ({ value, onChangeText }: { value: string; onChangeText: (entry: string) => void }) =>
    createElement('input', {
      value,
      onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
    }),
}));

import { dashboardKey, useReferralDashboard } from '../../../lib/referrals/hooks';
import { ReferralClaim } from '../ReferralClaim';
import { PersonalProgress, CreatorProgressRow, creatorRows } from '../ReferralProgress';
import { ReferralAlerts, ReferralLink } from '../ReferralSettings';

const dashboard: ReferralDashboard = {
  name: 'chalkfox42',
  username: null,
  counts: { signup: 3, activation: null, retention: null, contributors: null },
  reminders: false,
  celebrations: false,
  deals: [],
  contributorPoints: false,
};

const deal: ReferralDeal = {
  id: 'deal',
  userId: 'creator',
  instagram: 'mayaclimbs',
  name: 'maya',
  currency: 'USD',
  budgetCents: 2000,
  needsReview: 0,
  status: 'active',
  startsAt: '2026-01-01',
  endsAt: '2027-01-01',
  counts: { signup: 15, activation: 2, retention: 1, contributors: null },
  rules: [{ id: 'signup', target: 'signup', threshold: 10, repeats: 2, amountCents: 1000 }],
  bonuses: [
    {
      ruleId: 'signup',
      id: 'b',
      occurrence: 1,
      amountCents: 1000,
      reason: null,
      status: 'pending',
      reference: null,
      paidAt: null,
    },
  ],
};

let client: QueryClient;
function wrapper({ children }: BoxProps) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  calls.request.mockImplementation(async (query: string) => {
    switch (query) {
      case REFERRAL_DASHBOARD:
        return { referralDashboard: dashboard };
      case CLAIM_REFERRAL:
        return { claimReferral: true };
      case CLAIM_REFERRAL_USERNAME:
        return { claimReferralUsername: 'crimpcrew' };
      case SET_REFERRAL_ALERTS:
        return { setReferralAlerts: true };
      case SEARCH_REFERRAL_CREATORS:
        return { searchReferralCreators: [{ instagram: 'mayaclimbs', name: 'maya' }] };
      default:
        throw new Error('unexpected request');
    }
  });
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe('Referrals', () => {
  it('respects manual selection when a late Play result arrives', async () => {
    const done = vi.fn();
    const view = render(<ReferralClaim userId="new" suggestion="maya" onDone={done} />, { wrapper });
    expect(screen.getByText('credit maya')).toBeDefined();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'CrimpCrew' } });
    view.rerender(<ReferralClaim userId="new" suggestion="newername" onDone={done} />);
    fireEvent.click(screen.getByText('credit crimpcrew'));
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
    expect(calls.request).toHaveBeenCalledWith(CLAIM_REFERRAL, { name: 'crimpcrew' });
    expect(calls.clear).toHaveBeenCalledWith('new');
    expect(calls.consumePlay).toHaveBeenCalledWith('new');
  });

  it('uses the approved creator link even if the Instagram handle differs', async () => {
    render(<ReferralClaim userId="new" suggestion={null} />, { wrapper });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '@maya' } });
    expect(screen.getByText('confirm').hasAttribute('disabled')).toBe(true);
    fireEvent.click(await screen.findByText('creator mayaclimbs'));
    fireEvent.click(screen.getByText('credit maya'));
    await waitFor(() => expect(calls.request).toHaveBeenCalledWith(CLAIM_REFERRAL, { name: 'maya' }));
  });

  it('sends a dismissal without claiming the detected name', async () => {
    render(<ReferralClaim userId="new" suggestion="maya" />, { wrapper });
    fireEvent.click(screen.getByText('skip'));
    await waitFor(() => expect(calls.consumePlay).toHaveBeenCalledWith('new'));
    expect(calls.clear).toHaveBeenCalledWith('new');
    expect(calls.request).toHaveBeenCalledWith(CLAIM_REFERRAL, { name: null });
  });

  it('keeps the generated link and only permits seven or more alphanumerics', async () => {
    render(<ReferralLink userId="creator" dashboard={dashboard} edit />, { wrapper });
    expect(screen.getByText('https://www.boardsesh.com/r/chalkfox42')).toBeDefined();
    for (const name of ['maya12', 'three words', 'x'.repeat(33)]) {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: name } });
      expect(screen.getByText('save').hasAttribute('disabled')).toBe(true);
    }
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'CrimpCrew' } });
    expect(screen.getByText('https://www.boardsesh.com/r/crimpcrew')).toBeDefined();
    fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(calls.request).toHaveBeenCalledWith(CLAIM_REFERRAL_USERNAME, { name: 'crimpcrew' }));
  });

  it('separates masked lifetime progress from a paid creator’s counts and pending cash bonus', () => {
    const rows = creatorRows([deal], 'en-US');
    render(
      <>
        <PersonalProgress dashboard={dashboard} />
        <CreatorProgressRow item={rows[0]} />
        <CreatorProgressRow item={rows[1]} />
      </>,
      { wrapper },
    );
    expect(screen.getByText('unlock')).toBeDefined();
    expect(screen.getByText('– / 5')).toBeDefined();
    expect(screen.getByText('5 / 10')).toBeDefined();
    expect(screen.getByText('status.pending')).toBeDefined();
    expect(screen.getByText('budget $0.00 $20.00')).toBeDefined();
  });

  it('shows the Community builder bar second, and only while contributor points are on', () => {
    const counted = { ...dashboard, counts: { signup: 6, activation: 2, retention: 1, contributors: 2 } };
    const { unmount } = render(<PersonalProgress dashboard={counted} />, { wrapper });
    expect(screen.queryByText('achievement.communityBuilder')).toBeNull();
    unmount();
    render(<PersonalProgress dashboard={{ ...counted, contributorPoints: true }} />, { wrapper });
    const labels = screen.getAllByText(/^achievement\./).map((label) => label.textContent);
    expect(labels.slice(0, 2)).toEqual(['achievement.firstInvite', 'achievement.communityBuilder']);
    expect(screen.getByText('2 / 3')).toBeDefined();
  });

  it('keeps the placeholder while contributor points are off, with no way to Your points', () => {
    render(<PersonalProgress dashboard={dashboard} />, { wrapper });
    expect(screen.getByText('contribution')).toBeDefined();
    expect(screen.queryByText(/^contributionFootnote/)).toBeNull();
    expect(screen.queryByText('seeYourPoints')).toBeNull();
  });

  it('names the first tier of the taper in force and opens Your points', () => {
    render(<PersonalProgress dashboard={{ ...dashboard, contributorPoints: true }} />, { wrapper });
    expect(screen.queryByText('contribution')).toBeNull();
    // The first 3 invites of a month earn 10 when they start climbing and 20 more when they come back;
    // the 10 land 7 days after signup and the 20 land 28 days after, whenever they came back.
    expect(screen.getByText('contributionFootnote 3 10 20 7 28')).toBeDefined();
    fireEvent.click(screen.getByText('seeYourPoints'));
    expect(calls.push).toHaveBeenCalledWith('/contributions');
  });

  it('keeps 1,000 recurring bonuses independently renderable alongside previous deals', () => {
    const bonuses = Array.from({ length: 1000 }, (_, index) => ({
      ...deal.bonuses[0],
      id: String(index),
      occurrence: index + 1,
    }));
    const current = {
      ...deal,
      bonuses,
      rules: [{ ...deal.rules[0], repeats: 1000 }],
      counts: { ...deal.counts, signup: 10_000 },
      budgetCents: 1_000_000,
    };
    const previous = { ...deal, id: 'previous', bonuses: [] };
    const rows = creatorRows([current, previous], 'en-US');
    expect(creatorRows([], 'en-US')).toEqual([]);
    expect(rows).toHaveLength(1002);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
    expect(rows[0]).toMatchObject({ type: 'deal', deal: { id: 'deal' } });
    expect(rows[1]).toMatchObject({ type: 'bonus', last: false });
    expect(rows[1000]).toMatchObject({ type: 'bonus', last: true });
    expect(rows[1001]).toMatchObject({ type: 'deal', deal: { id: 'previous' } });
    const view = render(<CreatorProgressRow item={rows[0]} />, { wrapper });
    expect(screen.queryByText('status.pending')).toBeNull();
    view.rerender(<CreatorProgressRow item={rows[1000]} />);
    expect(screen.getByText('$10.00 · target.signup × 10000')).toBeDefined();
    expect(screen.getAllByText('status.pending')).toHaveLength(1);
  });

  it('refetches progress when reopening a recently cached dashboard', async () => {
    client.setDefaultOptions({ queries: { staleTime: 60_000 } });
    client.setQueryData(dashboardKey('creator'), { ...dashboard, name: 'previous' });
    const { result } = renderHook(() => useReferralDashboard('creator'), { wrapper });
    await waitFor(() => expect(result.current.data?.name).toBe(dashboard.name));
    expect(calls.request).toHaveBeenCalledWith(REFERRAL_DASHBOARD);
  });

  it('preserves paid cents and UTC dates even in currencies with no default decimals', () => {
    const rows = creatorRows(
      [
        {
          id: 'deal',
          userId: 'creator',
          instagram: 'mayaclimbs',
          name: 'maya',
          currency: 'JPY',
          budgetCents: 1050,
          needsReview: 0,
          status: 'active',
          startsAt: '2026-01-01T00:00:00Z',
          endsAt: '2027-01-01T00:00:00Z',
          counts: { signup: 1, activation: 0, retention: 0, contributors: null },
          rules: [{ id: 'signup', target: 'signup', threshold: 1, repeats: 1, amountCents: 1050 }],
          bonuses: [
            {
              ruleId: 'signup',
              id: 'b',
              occurrence: 1,
              amountCents: 1050,
              reason: null,
              status: 'paid',
              reference: null,
              paidAt: '2026-03-02T00:00:00Z',
            },
          ],
        },
      ],
      'en-US',
    );
    render(
      <>
        <CreatorProgressRow item={rows[0]} />
        <CreatorProgressRow item={rows[1]} />
      </>,
      { wrapper },
    );
    expect(screen.getByText('budget ¥10.50 ¥10.50')).toBeDefined();
    expect(screen.getByText('dealStatus.active · 1/1/2026 – 1/1/2027')).toBeDefined();
    expect(screen.getByText('3/2/2026')).toBeDefined();
  });

  it('requires device permission before enabling alerts and permits opt-out after revocation', async () => {
    calls.permission.mockResolvedValue(false);
    const view = render(<ReferralAlerts dashboard={dashboard} userId="creator" />, { wrapper });
    fireEvent.click(screen.getByText('alert.reminders'));
    await waitFor(() => expect(calls.toast).toHaveBeenCalledWith('permission', 'error'));
    expect(calls.request).not.toHaveBeenCalled();
    view.rerender(
      <ReferralAlerts dashboard={{ ...dashboard, reminders: true, celebrations: true }} userId="creator" />,
    );
    fireEvent.click(screen.getByText('alert.reminders'));
    await waitFor(() =>
      expect(calls.request).toHaveBeenCalledWith(SET_REFERRAL_ALERTS, { reminders: false, celebrations: true }),
    );
    expect(calls.permission).toHaveBeenCalledOnce();
  });
});
