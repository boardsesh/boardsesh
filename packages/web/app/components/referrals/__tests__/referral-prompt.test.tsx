import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CLAIM_REFERRAL, REFERRAL_ELIGIBILITY, SEARCH_REFERRAL_CREATORS } from '@boardsesh/shared-schema/referrals';
import { clearInvitation, readInvitation } from '@/app/lib/referral-invitation';
import '../referral-invitation';
import ReferralPrompt from '../referral-prompt';

const request = vi.fn();
let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('@/app/components/providers/session-provider', () => ({
  useBrowserSession: () => ({ data: { user: { id: 'climber' } }, status: 'authenticated' }),
}));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: () => ({ token: 'token' }) }));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request }) }));

function mount(settings = false) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReferralPrompt settings={settings} />
    </QueryClientProvider>,
  );
}
function eligibility(canClaim: boolean, dismissed = false) {
  return { referralEligibility: { canClaim, dismissed, deadline: new Date(Date.now() + 600000).toISOString() } };
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

beforeEach(() => {
  pathname = '/';
  request.mockReset().mockResolvedValueOnce(eligibility(true));
  document.cookie = 'bse_ref=crimpcrew; Path=/';
});

afterEach(() => {
  document.cookie = 'bse_ref=; Path=/; Max-Age=0';
});

describe('referral on first use', { timeout: 15000 }, () => {
  it.each([
    '/api/links/auth/verify-email',
    '/api/links/auth/confirm-email',
    '/api/links/auth/confirm-first-password',
    '/es/api/links/auth/confirm-email',
    '/auth/confirm-first-password',
  ])('leaves %s unobstructed and keeps the referral for the next page', async (path) => {
    pathname = path;
    mount();
    expect(request).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(readInvitation()).toBe('crimpcrew');
    pathname = '/';
    mount();
    expect(await screen.findByDisplayValue('crimpcrew', {}, { timeout: 5000 })).toBeTruthy();
    expect(request).toHaveBeenCalledOnce();
  });

  it('prefills a link but only submits on confirmation and clears it on success', async () => {
    mount();
    expect(await screen.findByDisplayValue('crimpcrew', {}, { timeout: 5000 })).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(REFERRAL_ELIGIBILITY);
    request.mockResolvedValueOnce({ claimReferral: true });
    click('Credit crimpcrew');
    expect(await screen.findByText('Referral saved')).toBeTruthy();
    expect(request).toHaveBeenCalledWith(CLAIM_REFERRAL, { name: 'crimpcrew' });
    expect(readInvitation()).toBeNull();
  });
  it('requires an approved creator selection before submitting an Instagram handle', async () => {
    mount();
    const field = await screen.findByDisplayValue('crimpcrew');
    fireEvent.change(field, { target: { value: '@maya' } });
    expect(screen.getByRole('button', { name: 'Confirm referral' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Use creator search for Instagram handles.')).toBeTruthy();
    click('Find an approved creator');
    expect(screen.getByDisplayValue('@maya')).toBeTruthy();
    request.mockResolvedValueOnce({ searchReferralCreators: [{ instagram: 'maya', name: 'crimpqueen' }] });
    click('Search');
    fireEvent.click(await screen.findByRole('button', { name: '@maya' }));
    request.mockResolvedValueOnce({ claimReferral: true });
    click('Credit crimpqueen');
    await screen.findByText('Referral saved');
    expect(request).toHaveBeenCalledWith(CLAIM_REFERRAL, { name: 'crimpqueen' });
    expect(request).not.toHaveBeenCalledWith(CLAIM_REFERRAL, { name: 'maya' });
  });
  it('supports an explicit override through approved creator search, using the linked name', async () => {
    mount();
    await screen.findByDisplayValue('crimpcrew');
    click('Find an approved creator');
    request.mockResolvedValueOnce({ searchReferralCreators: [{ name: 'maya', instagram: 'maya.climbs' }] });
    fireEvent.change(screen.getByLabelText(/Creator’s Instagram/), { target: { value: '@maya' } });
    click('Search');
    fireEvent.click(await screen.findByRole('button', { name: '@maya.climbs' }));
    expect(request).toHaveBeenCalledWith(SEARCH_REFERRAL_CREATORS, { query: 'maya' });
    request.mockResolvedValueOnce({ claimReferral: true });
    click('Credit maya');
    await screen.findByText('Referral saved');
    expect(request).toHaveBeenCalledWith(CLAIM_REFERRAL, { name: 'maya' });
  });
  it('removes a declined invitation and offers manual settings recovery before expiry', async () => {
    mount(true);
    await screen.findByDisplayValue('crimpcrew');
    request.mockResolvedValueOnce({ claimReferral: true });
    click('Skip for now');
    await waitFor(() => expect(readInvitation()).toBeNull());
    expect(request).toHaveBeenCalledWith(CLAIM_REFERRAL, { name: null });
    fireEvent.click(await screen.findByRole('button', { name: 'Add a referral' }));
    const field = screen.getByLabelText('Referral name or link');
    fireEvent.change(field, { target: { value: 'https://www.boardsesh.com/r/ChalkFox42?igsh=abc' } });
    request.mockResolvedValueOnce({ claimReferral: false });
    click('Credit chalkfox42');
    expect(await screen.findByText(/Couldn’t save the referral/)).toBeTruthy();
    expect(request).toHaveBeenCalledWith(CLAIM_REFERRAL, { name: 'chalkfox42' });
    expect(request).toHaveBeenCalledTimes(3);
  });
  it('suppresses the prompt for ineligible accounts and expires stale suggestions', async () => {
    request.mockReset().mockResolvedValueOnce(eligibility(false));
    mount();
    await waitFor(() => expect(readInvitation()).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('follows the newest link on focus and history restore until a climber makes an explicit choice', async () => {
    mount();
    await screen.findByDisplayValue('crimpcrew');
    document.cookie = 'bse_ref=maya; Path=/';
    fireEvent(window, new Event('focus'));
    await screen.findByDisplayValue('maya');
    document.cookie = 'bse_ref=alex; Path=/';
    fireEvent(window, new Event('pageshow'));
    const field = await screen.findByDisplayValue('alex');
    fireEvent.change(field, { target: { value: 'manual' } });
    document.cookie = 'bse_ref=later; Path=/';
    fireEvent(window, new Event('focus'));
    expect(screen.getByDisplayValue('manual')).toBeTruthy();
    request.mockResolvedValueOnce({ claimReferral: true });
    click('Credit manual');
    await screen.findByText('Referral saved');
    expect(request).toHaveBeenCalledWith(CLAIM_REFERRAL, { name: 'manual' });
    expect(readInvitation()).toBe('later');
  });
  it('does not preselect a new cookie after the climber clears the selection', async () => {
    mount();
    const field = await screen.findByDisplayValue('crimpcrew');
    fireEvent.change(field, { target: { value: '' } });
    document.cookie = 'bse_ref=maya; Path=/';
    fireEvent(window, new Event('focus'));
    expect(screen.getByRole('button', { name: 'Confirm referral' }).hasAttribute('disabled')).toBe(true);
  });
  it('keeps an invitation that arrived in a different tab', () => {
    document.cookie = 'bse_ref=latest; Path=/';
    clearInvitation('crimpcrew');
    expect(readInvitation()).toBe('latest');
  });
});
