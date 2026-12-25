import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  ADMIN_REFERRAL_ACCOUNTS,
  ADMIN_REFERRAL_CLAIMS,
  CREATE_REFERRAL_DEAL,
  END_REFERRAL_DEAL,
  REVIEW_REFERRAL_BONUS,
  SET_REFERRAL_EXCLUSION,
  type ReferralDeal,
} from '@boardsesh/shared-schema/referrals';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import AffiliateDashboard from '../affiliate-dashboard';
import { todayUtc } from '../deal-form';

const request = vi.fn();
vi.mock('react-i18next', () => ({
  useTranslation: (namespace?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('@/app/components/providers/session-provider', () => ({
  useBrowserSession: () => ({ data: { user: { id: 'admin' } } }),
}));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: () => ({ token: 'admin-token' }) }));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request }) }));

const deal: ReferralDeal = {
  id: 'summer',
  userId: 'maya-id',
  instagram: 'maya.climbs',
  name: 'maya',
  currency: 'USD',
  status: 'active',
  startsAt: '2026-01-01T00:00:00Z',
  endsAt: '2027-01-01T00:00:00Z',
  budgetCents: 3000,
  counts: { signup: 10, activation: 7, retention: 2, contributors: null },
  needsReview: 1,
  rules: [{ id: 'rule', target: 'signup', threshold: 10, amountCents: 1000, repeats: 3 }],
  bonuses: [
    {
      id: 'bonus',
      ruleId: 'rule',
      occurrence: 1,
      amountCents: 1000,
      status: 'pending',
      reason: null,
      paidAt: null,
      reference: null,
    },
  ],
};

function mount(id = 'admin') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AffiliateDashboard adminId={id} />
    </QueryClientProvider>,
  );
}
function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}
function type(label: RegExp, input: string) {
  fireEvent.change(screen.getByLabelText(label, { selector: 'input:not([type=checkbox]),textarea' }), {
    target: { value: input },
  });
}
async function details() {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'View details' }));
}

beforeEach(() => {
  request.mockReset().mockResolvedValue({ adminReferralDeals: [deal] });
});

describe('affiliate dashboard', { timeout: 15000 }, () => {
  it('keeps approved payment recording available for archived deals without allowing further reviews', async () => {
    request.mockResolvedValueOnce({
      adminReferralDeals: [
        {
          ...deal,
          userId: '',
          bonuses: [deal.bonuses[0], { ...deal.bonuses[0], id: 'another', status: 'approved' }],
        },
      ],
    });
    await details();
    expect(screen.getByText('Deleted account')).toBeTruthy();
    expect(screen.queryByText('@maya.climbs')).toBeNull();
    expect(screen.queryByText('Review bonus')).toBeNull();
    expect(screen.queryByText('End deal early')).toBeNull();
    expect(screen.queryByText('Review referrals')).toBeNull();
    click('Record payment');
    expect(screen.getByLabelText(/Transfer reference/)).toBeTruthy();
  });
  it('avoids querying when the client account differs from the authorised server viewer', () => {
    mount('different');
    expect(request).not.toHaveBeenCalled();
    expect(screen.queryByText('New deal')).toBeNull();
  });
  it('requires an exact account, verified handle and fully allocated budget', async () => {
    mount();
    await screen.findByText('@maya.climbs');
    click('New deal');
    request.mockResolvedValueOnce({
      adminReferralAccounts: [{ userId: 'confirmed-id', displayName: 'Jules', email: 'j@example.org', name: null }],
    });
    type(/Account ID or exact email/, 'j@example.org');
    click('Search');
    await screen.findByText('Jules');
    expect(request).toHaveBeenCalledWith(ADMIN_REFERRAL_ACCOUNTS, { query: 'j@example.org' });
    type(/^Instagram handle/, '@jules');
    type(/Total budget/, '100');
    type(/Count per bonus/, '10');
    type(/Bonus amount/, '30');
    type(/Payments/, '3');
    const save = screen.getByRole('button', { name: 'Confirm one-year deal' });
    expect(screen.getByText('$10.00 left to allocate')).toBeTruthy();
    expect(save.hasAttribute('disabled')).toBe(true);
    type(/Total budget/, '90');
    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    request.mockResolvedValueOnce({ createReferralDeal: 'new-id' });
    fireEvent.click(save);
    await screen.findByText('Changes saved');
    expect(request).toHaveBeenCalledWith(CREATE_REFERRAL_DEAL, {
      input: {
        userId: 'confirmed-id',
        instagram: 'jules',
        currency: 'USD',
        shortName: null,
        applePageId: null,
        startsAt: todayUtc(),
        budgetCents: 9000,
        rules: [{ target: 'signup', threshold: 10, amountCents: 3000, repeats: 3 }],
      },
    });
  });
  it('does not silently choose the first match for an ambiguous email', async () => {
    mount();
    await screen.findByText('@maya.climbs');
    click('New deal');
    request.mockResolvedValueOnce({ adminReferralAccounts: [{ userId: 'a' }, { userId: 'b' }] });
    type(/Account ID or exact email/, 'j@example.org');
    click('Search');
    expect(await screen.findByText(/Several accounts/)).toBeTruthy();
    expect(screen.queryByText('Confirm one-year deal')).toBeNull();
  });
  it('reviews a pending bonus without recording a payment', async () => {
    await details();
    click('Review bonus');
    request.mockResolvedValueOnce({ reviewReferralBonus: true });
    click('Approve');
    await screen.findByText('Changes saved');
    expect(request).toHaveBeenCalledWith(REVIEW_REFERRAL_BONUS, { input: { bonusId: 'bonus', status: 'approved' } });
  });
  it('requires the external reference before recording an approved payment', async () => {
    request.mockResolvedValueOnce({
      adminReferralDeals: [{ ...deal, bonuses: [{ ...deal.bonuses[0], status: 'approved' }] }],
    });
    await details();
    click('Record payment');
    const save = within(screen.getByRole('dialog')).getByRole('button', { name: 'Record payment' });
    expect(save.hasAttribute('disabled')).toBe(true);
    type(/Transfer reference/, ' transfer-123 ');
    request.mockResolvedValueOnce({ reviewReferralBonus: true });
    fireEvent.click(save);
    await screen.findByText('Changes saved');
    expect(request).toHaveBeenCalledWith(REVIEW_REFERRAL_BONUS, {
      input: {
        bonusId: 'bonus',
        status: 'paid',
        reference: 'transfer-123',
        paidAt: todayUtc(),
      },
    });
  });
  it('requires confirmation before ending a deal', async () => {
    await details();
    click('End deal early');
    expect(request).toHaveBeenCalledTimes(1);
    request.mockResolvedValueOnce({ endReferralDeal: true });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End deal early' }));
    await screen.findByText('Changes saved');
    expect(request).toHaveBeenCalledWith(END_REFERRAL_DEAL, { id: 'summer' });
  });
  it('fetches account IDs on demand and requires a reason to exclude a duplicate', async () => {
    await details();
    request.mockResolvedValueOnce({
      adminReferralClaims: [
        {
          userId: 'new-account',
          signedUpAt: deal.startsAt,
          activatedAt: null,
          retainedAt: null,
          needsReview: true,
          excluded: false,
        },
      ],
    });
    click('Review referrals');
    await screen.findByText(/new-account/);
    expect(request).toHaveBeenCalledWith(ADMIN_REFERRAL_CLAIMS, { dealId: 'summer' });
    click('Exclude referral');
    expect(screen.getByRole('button', { name: 'Exclude referral' }).hasAttribute('disabled')).toBe(true);
    type(/Internal reason/, 'Duplicate account');
    request.mockResolvedValueOnce({ setReferralExclusion: true }).mockResolvedValueOnce({ adminReferralClaims: [] });
    click('Exclude referral');
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(SET_REFERRAL_EXCLUSION, {
        dealId: 'summer',
        userId: 'new-account',
        excluded: true,
        reason: 'Duplicate account',
      }),
    );
  });
});
