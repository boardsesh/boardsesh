import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { render, screen } from '@testing-library/react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

vi.mock('@/app/lib/i18n/server', () => ({
  getServerTranslation: async (namespace: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    locale: 'en-US',
  }),
}));

const { default: PrivacyPolicyPage } = await import('@/app/(site)/privacy/page');

beforeEach(() => {
  for (const name of [
    'STRIPE_DONATE_URL',
    'STRIPE_DONATE_URL_USD',
    'SUPPORT_MONTHLY_LINKS_AUD',
    'SUPPORT_MONTHLY_LINKS_USD',
  ]) {
    vi.stubEnv(name, '');
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('privacy policy, apps you connect', () => {
  it('says nothing about connected apps while partner apps are off', async () => {
    vi.stubEnv('PARTNER_OAUTH_MODE', 'off');
    render(await PrivacyPolicyPage());
    expect(screen.queryByRole('heading', { name: 'Apps you connect' })).toBeNull();
  });

  it.each(['hold', 'allowlist', 'open'])('says what a connected app receives once the mode is %s', async (mode) => {
    vi.stubEnv('PARTNER_OAUTH_MODE', mode);
    render(await PrivacyPolicyPage());
    expect(screen.getByRole('heading', { name: 'Apps you connect' })).toBeTruthy();
    expect(screen.getByText(/including ticks you keep to “Only me”/)).toBeTruthy();
    expect(screen.getByText(/a climb someone else set that is still a draft or unlisted/)).toBeTruthy();
    expect(screen.getByText(/not the climb’s name or the spray wall’s name/)).toBeTruthy();
    // Every password write ends connections (the user_credentials trigger), not only a reset.
    expect(screen.getByText(/Any change to your password, including resetting it or setting one/)).toBeTruthy();
    expect(screen.getByText(/does not delete what the app already copied/)).toBeTruthy();
  });
});

describe('privacy policy, videos on climbs', () => {
  it('says who watches, how long things are kept and what is stored about the rules', async () => {
    render(await PrivacyPolicyPage());
    expect(screen.getByRole('heading', { name: 'Videos you post' })).toBeTruthy();
    expect(screen.getByText(/Last updated: January 1, 2027/)).toBeTruthy();
    expect(
      screen.getByText(/anyone who can open the climb can watch it and see your name, even if your account is private/),
    ).toBeTruthy();
    expect(screen.getByText(/Your log settings still apply to your notes, tries and date/)).toBeTruthy();
    expect(screen.queryByText(/This includes earlier posts/)).toBeNull();
    expect(screen.getByText(/can keep playing for them for up to two hours/)).toBeTruthy();
    expect(screen.getByText(/If its owner makes the wall public, everyone can watch\./)).toBeTruthy();
    expect(
      screen.getByText(/that we took down, or that the owner of a spray wall took off their wall, is deleted after 30/),
    ).toBeTruthy();
    expect(screen.getByText(/we keep what you wrote at most as long as the video/)).toBeTruthy();
    expect(screen.getByText(/If we stop you posting videos, we store that and when we did it/)).toBeTruthy();
    expect(screen.getByText(/which version of the video rules you agreed to, and when/)).toBeTruthy();
    expect(screen.getByText(/Cloudflare stores and converts the videos for us/)).toBeTruthy();
  });
});

describe('privacy policy, videos on climbs you watch', () => {
  it('says what is remembered, what needs analytics, how to stop it and that nobody else sees it', async () => {
    render(await PrivacyPolicyPage());
    expect(screen.getByText(/we remember which climb videos you watched and when/)).toBeTruthy();
    expect(screen.getByText(/Only if you allowed analytics and our question about it named this/)).toBeTruthy();
    expect(
      screen.getByText(/to pick which videos to show you, and to see whether slow motion and replays/),
    ).toBeTruthy();
    expect(screen.getByText(/while you are signed out, that doesn’t reach your account/)).toBeTruthy();
    expect(screen.getByText(/A data export you asked for earlier keeps its copy for up to 14 days/)).toBeTruthy();
    expect(screen.getByText(/turn all of this off or clear it at any time in the app’s settings/)).toBeTruthy();
    expect(screen.getByText(/The climber who posted a video never sees who watched it/)).toBeTruthy();
    expect(screen.getByText(/180 days after you last watched it/)).toBeTruthy();
  });
});

describe('privacy policy, board accounts and payment availability', () => {
  it('names the operator and explains saved credentials and one-way imports', async () => {
    render(await PrivacyPolicyPage());
    expect(screen.getByText(/run by Marco de Jongh/)).toBeTruthy();
    expect(screen.getByText(/checks for new sends in the background/)).toBeTruthy();
    expect(screen.getByText(/Kilter.*encrypted sign-in token, not your Kilter password/)).toBeTruthy();
    expect(screen.getByText(/Unlink removes the saved credential/)).toBeTruthy();
    expect(screen.getByText(/Decoy, Touchstone, Grasshopper and So iLL/)).toBeTruthy();
    expect(screen.queryByText(/Party Mode/)).toBeNull();
  });

  it('does not describe Stripe as available without a configured card payment route', async () => {
    render(await PrivacyPolicyPage());
    expect(screen.queryByRole('link', { name: "Stripe's privacy policy" })).toBeNull();
  });

  it.each([
    ['STRIPE_DONATE_URL', 'https://donate.stripe.com/test_link'],
    ['SUPPORT_MONTHLY_LINKS_USD', '[{"label":"Monthly support","url":"https://buy.stripe.com/monthly"}]'],
  ])('discloses Stripe when %s provides a usable card payment route', async (name, configured) => {
    vi.stubEnv(name, configured);
    render(await PrivacyPolicyPage());
    expect(screen.getByRole('link', { name: "Stripe's privacy policy" })).toBeTruthy();
  });
});
