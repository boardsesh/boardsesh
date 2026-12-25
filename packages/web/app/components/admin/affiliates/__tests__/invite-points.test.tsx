import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  ADMIN_REFERRAL_ACCOUNTS,
  ADMIN_REFERRAL_INVITE_BLOCKS,
  ADMIN_REFERRAL_INVITE_EVENTS,
  ADMIN_REFERRAL_INVITES,
  SET_REFERRAL_COHORT_POINTS,
  SET_REFERRAL_INVITE_POINTS,
  SET_REFERRAL_INVITER_POINTS,
  type AdminReferralInvite,
  type AdminReferralInviteBlocks,
  type AdminReferralInviteEvent,
} from '@boardsesh/shared-schema/referrals';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import InvitePoints from '../invite-points';

const request = vi.fn();
vi.mock('react-i18next', () => ({
  useTranslation: (namespace?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request }) }));

const invite = (overrides: Partial<AdminReferralInvite>): AdminReferralInvite => ({
  referredUserId: 'invitee',
  signedUpAt: '2026-03-02T09:00:00Z',
  cohortMonth: '2026-03',
  dealAttributed: false,
  activated: true,
  retained: false,
  needsReview: false,
  excluded: false,
  vetoed: false,
  livePoints: 10,
  ...overrides,
});

const INVITES = [
  invite({ referredUserId: 'march-deal', dealAttributed: true }),
  invite({ referredUserId: 'march-personal', livePoints: 30, retained: true }),
  invite({
    referredUserId: 'april-vetoed',
    signedUpAt: '2026-04-03T09:00:00Z',
    cohortMonth: '2026-04',
    vetoed: true,
    livePoints: 0,
  }),
];
const EVENTS: AdminReferralInviteEvent[] = [
  {
    kind: 'community_referral_activation',
    action: 'vetoed',
    reason: 'same phone as the inviter',
    adminId: 'admin-1',
    createdAt: '2026-04-12T10:00:00Z',
  },
];

const NO_BLOCKS: AdminReferralInviteBlocks = { allInvites: false, months: [] };

let invites = INVITES;
let blocks = NO_BLOCKS;
let invitePointsResult = true;
let queryClient = new QueryClient();
function respond(query: string) {
  switch (query) {
    case ADMIN_REFERRAL_ACCOUNTS:
      return { adminReferralAccounts: [{ userId: 'maya-id', email: 'maya@example.org', displayName: 'Maya' }] };
    case ADMIN_REFERRAL_INVITES:
      return { adminReferralInvites: invites };
    case ADMIN_REFERRAL_INVITE_EVENTS:
      return { adminReferralInviteEvents: EVENTS };
    case ADMIN_REFERRAL_INVITE_BLOCKS:
      return { adminReferralInviteBlocks: blocks };
    case SET_REFERRAL_INVITER_POINTS:
      return { setReferralInviterPoints: true };
    case SET_REFERRAL_INVITE_POINTS:
      return { setReferralInvitePoints: invitePointsResult };
    case SET_REFERRAL_COHORT_POINTS:
      return { setReferralCohortPoints: 2 };
    default:
      throw new Error(`unexpected ${query}`);
  }
}

async function openInviter() {
  render(
    <QueryClientProvider client={queryClient}>
      <InvitePoints token="admin-token" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Review invite points' }));
  fireEvent.change(screen.getByLabelText(/Account ID or exact email/), { target: { value: 'maya@example.org' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByText('Inviter · Maya');
  // The list queries start in an effect after the inviter renders.
  await waitFor(() => expect(request).toHaveBeenCalledWith(ADMIN_REFERRAL_INVITES, { inviterId: 'maya-id' }));
}

function month(name: string) {
  return within(screen.getByRole('region', { name }));
}

function rowOf(scope: ReturnType<typeof within>, referredUserId: string) {
  const label = scope.getByText(`Account ID · ${referredUserId}`);
  return within(label.parentElement!.parentElement as HTMLElement);
}

/** Another admin's change, picked up by a refetch while a form is open. */
async function refetchWith(next: AdminReferralInvite[], nextBlocks = blocks) {
  invites = next;
  blocks = nextBlocks;
  await act(() =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-referral-invites'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-referral-invite-blocks'] }),
    ]),
  );
}

function inviteListCalls() {
  return request.mock.calls.filter(([query]) => query === ADMIN_REFERRAL_INVITES).length;
}

beforeEach(() => {
  invites = INVITES;
  blocks = NO_BLOCKS;
  invitePointsResult = true;
  queryClient = new QueryClient();
  request.mockReset().mockImplementation((query: string) => Promise.resolve(respond(query)));
});

describe('InvitePoints', () => {
  it('lists invites by cohort month, newest first, with deal and veto markers', async () => {
    await openInviter();
    const headings = await screen.findAllByRole('heading', { level: 3 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      'April 2026 · Invites 1 · Points 0',
      'March 2026 · Invites 2 · Points 40',
    ]);
    const march = month('March 2026');
    expect(rowOf(march, 'march-deal').getByText('Creator deal')).toBeTruthy();
    expect(rowOf(march, 'march-personal').queryByText('Creator deal')).toBeNull();
    expect(
      rowOf(march, 'march-personal').getByText(
        'Joined Mar 2, 2026 · Started climbing: yes · Came back: yes · Points now: 30',
      ),
    ).toBeTruthy();
    const april = month('April 2026');
    expect(rowOf(april, 'april-vetoed').getByText('Points vetoed')).toBeTruthy();
    expect(april.getByRole('button', { name: 'Restore this month' })).toBeTruthy();
    expect(march.getByRole('button', { name: 'Veto this month' })).toBeTruthy();
  });

  it('vetoes one invite only after a reason is given, and restores a vetoed one', async () => {
    await openInviter();
    await screen.findByText('Account ID · march-deal');
    const row = rowOf(month('March 2026'), 'march-deal');
    fireEvent.click(row.getByRole('button', { name: 'Veto points' }));
    const confirm = row.getByRole('button', { name: 'Veto points' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(row.getByLabelText(/Internal reason/), { target: { value: '  farmed signup  ' } });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(SET_REFERRAL_INVITE_POINTS, {
        referredUserId: 'march-deal',
        earnsPoints: false,
        reason: 'farmed signup',
      }),
    );

    const vetoed = rowOf(month('April 2026'), 'april-vetoed');
    fireEvent.click(await vetoed.findByRole('button', { name: 'Restore points' }));
    fireEvent.change(vetoed.getByLabelText(/Internal reason/), { target: { value: 'real climber' } });
    fireEvent.click(vetoed.getByRole('button', { name: 'Restore points' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(SET_REFERRAL_INVITE_POINTS, {
        referredUserId: 'april-vetoed',
        earnsPoints: true,
        reason: 'real climber',
      }),
    );
  });

  it('vetoes a whole cohort month with a required reason and reports how many changed', async () => {
    await openInviter();
    await screen.findByText('Account ID · march-deal');
    const march = month('March 2026');
    fireEvent.click(march.getByRole('button', { name: 'Veto this month' }));
    expect(
      march.getByText(
        'Applies to every invite this account made in March 2026 (UTC), and to invites added to that month later.',
      ),
    ).toBeTruthy();
    const confirm = march.getByRole('button', { name: 'Veto this month' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(march.getByLabelText(/Internal reason/), { target: { value: 'sybil farm' } });
    fireEvent.click(confirm);
    await screen.findByText('Invites changed: 2');
    expect(request).toHaveBeenCalledWith(SET_REFERRAL_COHORT_POINTS, {
      inviterId: 'maya-id',
      month: '2026-03',
      earnsPoints: false,
      reason: 'sybil farm',
    });
    expect(request).not.toHaveBeenCalledWith(SET_REFERRAL_INVITE_POINTS, expect.anything());
  });

  it('shows an invite’s audit rows, newest first, from adminReferralInviteEvents', async () => {
    await openInviter();
    await screen.findByText('Account ID · april-vetoed');
    const row = rowOf(month('April 2026'), 'april-vetoed');
    fireEvent.click(row.getByRole('button', { name: 'Show history' }));
    await row.findByText('same phone as the inviter');
    expect(row.getByText(/^Vetoed · Started climbing · .* · Admin admin-1$/)).toBeTruthy();
    expect(request).toHaveBeenCalledWith(ADMIN_REFERRAL_INVITE_EVENTS, { referredUserId: 'april-vetoed' });
  });

  it('says when an inviter has no invites', async () => {
    invites = [];
    await openInviter();
    expect(await screen.findByText('This account hasn’t invited anyone yet.')).toBeTruthy();
  });

  describe('when the state changed after the form opened', () => {
    it('disables the invite confirm once a refetch shows the invite already vetoed', async () => {
      await openInviter();
      await screen.findByText('Account ID · march-deal');
      const row = rowOf(month('March 2026'), 'march-deal');
      fireEvent.click(row.getByRole('button', { name: 'Veto points' }));
      fireEvent.change(row.getByLabelText(/Internal reason/), { target: { value: 'farmed signup' } });
      expect((row.getByRole('button', { name: 'Veto points' }) as HTMLButtonElement).disabled).toBe(false);

      await refetchWith(
        INVITES.map((each) => (each.referredUserId === 'march-deal' ? { ...each, vetoed: true } : each)),
      );
      await waitFor(() => expect(inviteListCalls()).toBe(2));
      const confirm = await row.findByRole('button', { name: 'Restore points' });
      await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(true));
      fireEvent.click(confirm);
      expect(request).not.toHaveBeenCalledWith(SET_REFERRAL_INVITE_POINTS, expect.anything());
    });

    it('disables the month veto once a refetch shows the month vetoed', async () => {
      await openInviter();
      await screen.findByText('Account ID · march-deal');
      const march = month('March 2026');
      fireEvent.click(march.getByRole('button', { name: 'Veto this month' }));
      fireEvent.change(march.getByLabelText(/Internal reason/), { target: { value: 'sybil farm' } });

      await refetchWith(
        INVITES.map((each) => (each.cohortMonth === '2026-03' ? { ...each, vetoed: true } : each)),
        { allInvites: false, months: ['2026-03'] },
      );
      await waitFor(() => expect(inviteListCalls()).toBe(2));
      const confirm = march.getByRole('button', { name: 'Veto this month' });
      await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(true));
      fireEvent.click(confirm);
      expect(request).not.toHaveBeenCalledWith(SET_REFERRAL_COHORT_POINTS, expect.anything());
    });
  });

  it('says the change was not confirmed when the server changed nothing, and reloads the list', async () => {
    invitePointsResult = false;
    await openInviter();
    await screen.findByText('Account ID · march-deal');
    const row = rowOf(month('March 2026'), 'march-deal');
    fireEvent.click(row.getByRole('button', { name: 'Veto points' }));
    fireEvent.change(row.getByLabelText(/Internal reason/), { target: { value: 'farmed signup' } });
    fireEvent.click(row.getByRole('button', { name: 'Veto points' }));
    expect(
      await row.findByText('Couldn’t confirm this change. Refresh and check the latest status before trying again.'),
    ).toBeTruthy();
    await waitFor(() => expect(inviteListCalls()).toBe(2));
  });

  describe('with the browser east of UTC', () => {
    const zone = process.env.TZ;
    beforeEach(() => {
      process.env.TZ = 'Australia/Sydney';
    });
    afterEach(() => {
      process.env.TZ = zone;
    });

    it('shows the signup date in UTC, matching the month the invite is listed under', async () => {
      invites = [invite({ referredUserId: 'march-late', signedUpAt: '2026-03-31T20:00:00Z' })];
      await openInviter();
      await screen.findByText('Account ID · march-late');
      const row = rowOf(month('March 2026'), 'march-late');
      expect(row.getByText(/^Joined Mar 31, 2026 · /)).toBeTruthy();
    });
  });

  it('marks a vetoed month and offers only its restore, even with no invite vetoed on its own', async () => {
    blocks = { allInvites: false, months: ['2026-03'] };
    await openInviter();
    await screen.findByText('Account ID · march-deal');
    const march = month('March 2026');
    await march.findByText('Month vetoed');
    expect(march.queryByRole('button', { name: 'Veto this month' })).toBeNull();
    fireEvent.click(march.getByRole('button', { name: 'Restore this month' }));
    fireEvent.change(march.getByLabelText(/Internal reason/), { target: { value: 'cleared' } });
    fireEvent.click(march.getByRole('button', { name: 'Restore this month' }));
    await screen.findByText('Invites changed: 2');
    expect(request).toHaveBeenCalledWith(SET_REFERRAL_COHORT_POINTS, {
      inviterId: 'maya-id',
      month: '2026-03',
      earnsPoints: true,
      reason: 'cleared',
    });
  });

  it('stops every invite of the account, now and later, with a required reason, and resumes them', async () => {
    await openInviter();
    await screen.findByText('Account ID · march-deal');
    fireEvent.click(screen.getByRole('button', { name: 'Stop all invite points' }));
    expect(
      screen.getByText(
        'Every invite this account has made, and every invite it makes later, earns no points. Cash bonuses stay as they are.',
      ),
    ).toBeTruthy();
    const confirm = screen.getByRole('button', { name: 'Stop all invite points' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Internal reason/), { target: { value: 'sybil farm' } });
    blocks = { allInvites: true, months: [] };
    fireEvent.click(confirm);
    await screen.findByText('Invite points stopped');
    expect(request).toHaveBeenCalledWith(SET_REFERRAL_INVITER_POINTS, {
      inviterId: 'maya-id',
      earnsPoints: false,
      reason: 'sybil farm',
    });
    expect(screen.getByRole('button', { name: 'Resume invite points' })).toBeTruthy();
  });
});
