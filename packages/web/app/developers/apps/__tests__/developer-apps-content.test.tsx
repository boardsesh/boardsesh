import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PARTNER_DEVELOPER_TERMS_VERSION } from '@boardsesh/auth-protocol/partner-oauth';
import type { OAuthClient } from '@boardsesh/shared-schema';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
}));

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  showMessage: vi.fn(),
  writeText: vi.fn(),
  token: { current: 'developer-token' as string | null },
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'developer' } }, status: 'authenticated' }),
}));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({
  useWsAuthToken: () => ({ token: mocks.token.current, isLoading: false }),
}));
vi.mock('@/app/components/providers/snackbar-provider', () => ({
  useSnackbar: () => ({ showMessage: mocks.showMessage }),
}));
vi.mock('@/app/lib/graphql/client', () => ({
  createGraphQLHttpClient: () => ({ request: mocks.request }),
}));

const { default: DeveloperAppsContent } = await import('../developer-apps-content');

const SECRET = 'NewlyMintedSecretShownExactlyOnceZ';

function app(overrides: Partial<OAuthClient> = {}): OAuthClient {
  return {
    clientId: 'bsk_planner',
    name: 'Hangboard Planner',
    publisherName: 'Planner Labs',
    homepageUrl: 'https://planner.example/',
    privacyPolicyUrl: 'https://planner.example/privacy',
    applicationType: 'WEB',
    tokenEndpointAuthMethod: 'CLIENT_SECRET_BASIC',
    redirectUris: ['https://planner.example/oauth/boardsesh'],
    createdAt: '2026-11-10T09:00:00.000Z',
    suspendedAt: null,
    suspensionReason: null,
    maxActiveConnections: 25,
    maxNewConnectionsPerDay: 20,
    activeConnections: 3,
    acceptedTermsVersion: PARTNER_DEVELOPER_TERMS_VERSION,
    acceptedTermsCurrent: true,
    canAcceptTerms: true,
    ...overrides,
  };
}

/** Answers each operation by its name, as the backend would. */
function serve(handlers: Record<string, (variables: Record<string, unknown>) => unknown>) {
  mocks.request.mockImplementation(async (document: string, variables: Record<string, unknown> = {}) => {
    const name = Object.keys(handlers).find((operation) => String(document).includes(operation));
    if (!name) {
      throw new Error(`Unexpected operation ${String(document).slice(0, 60)}`);
    }
    return handlers[name](variables);
  });
}

function graphQLRefusal(extensions: Record<string, unknown>, message = 'Refused') {
  return Object.assign(new Error(message), { response: { errors: [{ message, extensions }] } });
}

let queryClient: QueryClient;

function renderConsole() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <DeveloperAppsContent />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.request.mockReset();
  mocks.showMessage.mockReset();
  mocks.token.current = 'developer-token';
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: mocks.writeText.mockReset().mockResolvedValue(undefined) },
    configurable: true,
  });
});

afterEach(() => {
  queryClient?.clear();
});

describe('DeveloperAppsContent', () => {
  it('offers to register a first app when there are none', async () => {
    serve({ MyOAuthClients: () => ({ myOAuthClients: [] }) });
    renderConsole();
    expect(await screen.findByText('No apps yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Register your first app' })).toBeTruthy();
  });

  it('lists each app with its publisher, client ID, client type and connected climbers', async () => {
    serve({ MyOAuthClients: () => ({ myOAuthClients: [app()] }) });
    renderConsole();
    const card = await screen.findByRole('listitem', { name: 'Hangboard Planner' });
    const scoped = within(card);
    expect(scoped.getByText('Made by Planner Labs')).toBeTruthy();
    expect(scoped.getByRole('textbox', { name: 'Client ID' }).textContent).toBe('bsk_planner');
    expect(scoped.getByText('Confidential: secret in an HTTP Basic header')).toBeTruthy();
    expect(scoped.getByText('3 of 25 climbers connected')).toBeTruthy();
    expect(scoped.getByRole('button', { name: 'New secret' })).toBeTruthy();
  });

  it('shows the terms version each app accepted, and asks nothing of an app on the current terms', async () => {
    serve({ MyOAuthClients: () => ({ myOAuthClients: [app()] }) });
    renderConsole();
    const card = within(await screen.findByRole('listitem', { name: 'Hangboard Planner' }));
    expect(card.getByText('Developer terms')).toBeTruthy();
    expect(card.getByText(`Version ${PARTNER_DEVELOPER_TERMS_VERSION}`)).toBeTruthy();
    expect(card.queryByText('New developer terms')).toBeNull();
    expect(card.queryByRole('button', { name: 'Accept current terms' })).toBeNull();
  });

  it('asks an app on older terms to accept the current ones, and records them', async () => {
    const accept = vi.fn(({ clientId }: Record<string, unknown>) => ({
      acceptOAuthClientTerms: app({
        clientId: String(clientId),
        acceptedTermsVersion: PARTNER_DEVELOPER_TERMS_VERSION,
        acceptedTermsCurrent: true,
      }),
    }));
    serve({
      MyOAuthClients: () => ({
        myOAuthClients: [app({ acceptedTermsVersion: '2026-01-01', acceptedTermsCurrent: false })],
      }),
      AcceptOAuthClientTerms: accept,
    });
    renderConsole();
    const card = within(await screen.findByRole('listitem', { name: 'Hangboard Planner' }));
    expect(card.getByText('Version 2026-01-01')).toBeTruthy();
    expect(card.getByText('New developer terms')).toBeTruthy();
    const termsLink = card.getByRole('link', { name: 'Read the terms (opens in a new tab)' });
    expect(termsLink.getAttribute('href')).toBe('/developers/terms');
    expect(termsLink.getAttribute('target')).toBe('_blank');

    fireEvent.click(card.getByRole('button', { name: 'Accept current terms' }));
    await waitFor(() => expect(card.queryByText('New developer terms')).toBeNull());
    expect(accept).toHaveBeenCalledWith({
      clientId: 'bsk_planner',
      acceptedTermsVersion: PARTNER_DEVELOPER_TERMS_VERSION,
    });
    expect(card.getByText(`Version ${PARTNER_DEVELOPER_TERMS_VERSION}`)).toBeTruthy();
    expect(mocks.showMessage).toHaveBeenCalledWith('Current terms accepted for Hangboard Planner', 'success');
  });

  it('offers the terms to an app registered before terms were recorded, but not to a suspended app', async () => {
    serve({
      MyOAuthClients: () => ({
        myOAuthClients: [
          app({ acceptedTermsVersion: null, acceptedTermsCurrent: false }),
          app({
            clientId: 'bsk_paused',
            name: 'Paused Planner',
            suspendedAt: '2026-11-20T09:00:00.000Z',
            acceptedTermsVersion: null,
            acceptedTermsCurrent: false,
            canAcceptTerms: false,
          }),
        ],
      }),
    });
    renderConsole();
    const card = within(await screen.findByRole('listitem', { name: 'Hangboard Planner' }));
    expect(card.getByText('None accepted yet')).toBeTruthy();
    expect(card.getByRole('button', { name: 'Accept current terms' })).toBeTruthy();
    const suspended = within(screen.getByRole('listitem', { name: 'Paused Planner' }));
    expect(suspended.getByText('None accepted yet')).toBeTruthy();
    expect(suspended.queryByRole('button', { name: 'Accept current terms' })).toBeNull();
  });

  it('gives an app Boardsesh manages the support address instead of a button that would be refused', async () => {
    serve({
      MyOAuthClients: () => ({
        myOAuthClients: [app({ acceptedTermsVersion: null, acceptedTermsCurrent: false, canAcceptTerms: false })],
      }),
    });
    renderConsole();
    const card = within(await screen.findByRole('listitem', { name: 'Hangboard Planner' }));
    expect(card.getByText('New developer terms')).toBeTruthy();
    expect(card.queryByRole('button', { name: 'Accept current terms' })).toBeNull();
    expect(
      card.getByText(/Boardsesh manages this app's settings, so they can't be changed here\. Write to /),
    ).toBeTruthy();
    expect(card.getByRole('link', { name: 'Read the terms (opens in a new tab)' })).toBeTruthy();
  });

  it("shows the server's reason when accepting is refused, and keeps the notice", async () => {
    serve({
      MyOAuthClients: () => ({
        myOAuthClients: [app({ acceptedTermsVersion: '2026-01-01', acceptedTermsCurrent: false })],
      }),
      AcceptOAuthClientTerms: () => {
        throw graphQLRefusal(
          { code: 'BAD_USER_INPUT', reason: 'INVALID_INPUT' },
          'These are not the current Boardsesh developer terms. Reload the page to see the current ones.',
        );
      },
    });
    renderConsole();
    const card = within(await screen.findByRole('listitem', { name: 'Hangboard Planner' }));
    fireEvent.click(card.getByRole('button', { name: 'Accept current terms' }));
    await waitFor(() =>
      expect(mocks.showMessage).toHaveBeenCalledWith(
        'These are not the current Boardsesh developer terms. Reload the page to see the current ones.',
        'error',
      ),
    );
    expect(card.getByText('New developer terms')).toBeTruthy();
    expect((card.getByRole('button', { name: 'Accept current terms' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('says plainly when the account is not invited, instead of an empty list', async () => {
    mocks.request.mockRejectedValue(graphQLRefusal({ code: 'FORBIDDEN', reason: 'NOT_ALLOWLISTED' }));
    renderConsole();
    expect(await screen.findByText('App registration is invite-only for now')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Register an app' })).toBeNull();
  });

  it('says the account is banned, with no list and no way to register', async () => {
    mocks.request.mockRejectedValue(graphQLRefusal({ code: 'FORBIDDEN', reason: 'DEVELOPER_BANNED' }));
    renderConsole();
    expect(await screen.findByText("This account can't use developer apps")).toBeTruthy();
    expect(screen.getByText(/banned this account from the developer console.*support@boardsesh\.com/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Register/ })).toBeNull();
  });

  it('keeps the form open and says registration is paused, while the apps stay listed', async () => {
    serve({
      MyOAuthClients: () => ({ myOAuthClients: [app()] }),
      CreateOAuthClient: () => {
        throw graphQLRefusal({ code: 'SERVICE_UNAVAILABLE', reason: 'REGISTRATION_PAUSED' });
      },
    });
    renderConsole();
    expect(await screen.findByRole('listitem', { name: 'Hangboard Planner' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Register an app' }));
    const form = await screen.findByRole('dialog', { name: 'Register an app' });
    fireEvent.change(within(form).getByLabelText(/App name/), { target: { value: 'Campus Log' } });
    fireEvent.change(within(form).getByLabelText(/Publisher/), { target: { value: 'Planner Labs' } });
    fireEvent.change(within(form).getByLabelText(/Privacy policy URL/), {
      target: { value: 'https://planner.example/privacy' },
    });
    fireEvent.change(within(form).getByLabelText(/Redirect URIs/), {
      target: { value: 'https://planner.example/oauth/campus' },
    });
    fireEvent.click(within(form).getByRole('checkbox', { name: /I accept the Boardsesh developer terms/ }));
    fireEvent.click(within(form).getByRole('button', { name: 'Register app' }));
    expect(await within(form).findByText(/New app registration is paused for now/)).toBeTruthy();
    // The form keeps what was typed, and the app behind it is still listed.
    expect((within(form).getByLabelText(/App name/) as HTMLInputElement).value).toBe('Campus Log');
    expect(screen.getByRole('listitem', { name: 'Hangboard Planner', hidden: true })).toBeTruthy();
  });

  it('says registration is paused when a newcomer asks for the confirmation email', async () => {
    serve({
      MyOAuthClients: () => {
        throw graphQLRefusal({ code: 'FORBIDDEN', reason: 'EMAIL_NOT_VERIFIED' });
      },
      PartnerDeveloperEmailStatus: () => ({
        partnerDeveloperEmailStatus: { email: 'dev@planner.example', verified: false },
      }),
      RequestPartnerDeveloperEmail: () => {
        throw graphQLRefusal({ code: 'SERVICE_UNAVAILABLE', reason: 'REGISTRATION_PAUSED' });
      },
    });
    renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'Send confirmation email' }));
    expect(await screen.findByText(/New developer sign-up is paused for now/)).toBeTruthy();
    expect(screen.queryByText('The email could not be sent. Wait one minute, then try again.')).toBeNull();
  });

  it('shows only the latest answer when Send is pressed twice inside a minute', async () => {
    let requests = 0;
    serve({
      MyOAuthClients: () => {
        throw graphQLRefusal({ code: 'FORBIDDEN', reason: 'EMAIL_NOT_VERIFIED' });
      },
      PartnerDeveloperEmailStatus: () => ({
        partnerDeveloperEmailStatus: { email: 'dev@planner.example', verified: false },
      }),
      RequestPartnerDeveloperEmail: () => {
        requests += 1;
        if (requests === 1) {
          return { requestPartnerDeveloperEmail: true };
        }
        throw graphQLRefusal({ code: 'SERVICE_UNAVAILABLE', reason: 'BUSY' });
      },
    });
    renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'Send confirmation email' }));
    expect(await screen.findByText('Check your inbox. The link expires in 30 minutes.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send confirmation email' }));
    expect(await screen.findByText('The email could not be sent. Wait one minute, then try again.')).toBeTruthy();
    expect(screen.queryByText('Check your inbox. The link expires in 30 minutes.')).toBeNull();
  });

  it('moves on to the apps when another tab already confirmed the email', async () => {
    let confirmedElsewhere = false;
    serve({
      MyOAuthClients: () => {
        if (!confirmedElsewhere) {
          throw graphQLRefusal({ code: 'FORBIDDEN', reason: 'EMAIL_NOT_VERIFIED' });
        }
        return { myOAuthClients: [app()] };
      },
      PartnerDeveloperEmailStatus: () => ({
        partnerDeveloperEmailStatus: { email: 'dev@planner.example', verified: confirmedElsewhere },
      }),
      // Nothing is sent for a proven address, and the answer says so.
      RequestPartnerDeveloperEmail: () => ({ requestPartnerDeveloperEmail: false }),
    });
    renderConsole();
    const send = await screen.findByRole('button', { name: 'Send confirmation email' });
    confirmedElsewhere = true;
    fireEvent.click(send);
    expect(await screen.findByRole('listitem', { name: 'Hangboard Planner' })).toBeTruthy();
    expect(screen.queryByText('Check your inbox. The link expires in 30 minutes.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send confirmation email' })).toBeNull();
  });

  it('words the rolling registration limit with its numbers', async () => {
    serve({
      MyOAuthClients: () => ({ myOAuthClients: [] }),
      CreateOAuthClient: () => {
        throw graphQLRefusal({ code: 'BAD_USER_INPUT', reason: 'REGISTRATION_LIMIT_REACHED' }, 'Server text');
      },
    });
    renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'Register your first app' }));
    const form = await screen.findByRole('dialog', { name: 'Register an app' });
    fireEvent.change(within(form).getByLabelText(/App name/), { target: { value: 'Campus Log' } });
    fireEvent.change(within(form).getByLabelText(/Publisher/), { target: { value: 'Planner Labs' } });
    fireEvent.change(within(form).getByLabelText(/Privacy policy URL/), {
      target: { value: 'https://planner.example/privacy' },
    });
    fireEvent.change(within(form).getByLabelText(/Redirect URIs/), {
      target: { value: 'https://planner.example/oauth/campus' },
    });
    fireEvent.click(within(form).getByRole('checkbox', { name: /I accept the Boardsesh developer terms/ }));
    fireEvent.click(within(form).getByRole('button', { name: 'Register app' }));
    expect(
      await within(form).findByText(
        'This account registered 20 apps in the last 30 days, which is the limit. Deleted apps count too, so try again later.',
      ),
    ).toBeTruthy();
  });

  it('offers a retry, not "invite-only", when the backend could not check the invite', async () => {
    mocks.request.mockRejectedValueOnce(
      graphQLRefusal({ code: 'SERVICE_UNAVAILABLE', reason: 'ALLOWLIST_UNAVAILABLE', retryAfterSeconds: 60 }),
    );
    renderConsole();
    expect(await screen.findByText("We couldn't check your invite")).toBeTruthy();
    expect(screen.queryByText('App registration is invite-only for now')).toBeNull();
    serve({ MyOAuthClients: () => ({ myOAuthClients: [] }) });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No apps yet')).toBeTruthy();
  });

  it('shows a new secret once, warns it will not be shown again, and keeps it out of the query cache', async () => {
    let createdInput: Record<string, unknown> | undefined;
    serve({
      MyOAuthClients: () => ({ myOAuthClients: [] }),
      CreateOAuthClient: ({ input }) => {
        createdInput = input as Record<string, unknown>;
        return { createOAuthClient: { client: app({ activeConnections: 0 }), clientSecret: SECRET } };
      },
    });
    renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'Register your first app' }));
    const form = await screen.findByRole('dialog', { name: 'Register an app' });
    fireEvent.change(within(form).getByLabelText(/App name/), { target: { value: 'Hangboard Planner' } });
    fireEvent.change(within(form).getByLabelText(/Publisher/), { target: { value: 'Planner Labs' } });
    fireEvent.change(within(form).getByLabelText(/Privacy policy URL/), {
      target: { value: 'https://planner.example/privacy' },
    });
    fireEvent.change(within(form).getByLabelText(/Redirect URIs/), {
      target: { value: 'https://planner.example/oauth/boardsesh' },
    });
    fireEvent.click(within(form).getByRole('checkbox', { name: /I accept the Boardsesh developer terms/ }));
    fireEvent.click(within(form).getByRole('button', { name: 'Register app' }));

    const reveal = await screen.findByRole('dialog', { name: 'Hangboard Planner is registered' });
    expect(createdInput).toMatchObject({
      publisherName: 'Planner Labs',
      tokenEndpointAuthMethod: 'CLIENT_SECRET_BASIC',
      acceptedTermsVersion: PARTNER_DEVELOPER_TERMS_VERSION,
    });
    expect(within(reveal).getByText("Copy the client secret now. Boardsesh won't show it again.")).toBeTruthy();
    expect(within(reveal).getByRole('textbox', { name: 'Client secret' }).textContent).toBe(SECRET);
    fireEvent.click(within(reveal).getAllByRole('button', { name: 'Copy' })[1]);
    await waitFor(() => expect(mocks.writeText).toHaveBeenCalledWith(SECRET));
    // Neither the query cache nor the address bar ever holds it.
    expect(
      JSON.stringify(
        queryClient
          .getQueryCache()
          .getAll()
          .map((query) => query.state.data),
      ),
    ).not.toContain(SECRET);
    expect(window.location.href).not.toContain(SECRET);

    fireEvent.click(within(reveal).getByRole('button', { name: "I've stored the secret" }));
    await waitFor(() => expect(screen.queryByText(SECRET)).toBeNull());
    expect(await screen.findByRole('listitem', { name: 'Hangboard Planner' })).toBeTruthy();
  });

  it('registers nothing until the developer accepts the terms, and links to them', async () => {
    const create = vi.fn();
    serve({ MyOAuthClients: () => ({ myOAuthClients: [] }), CreateOAuthClient: create });
    renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'Register your first app' }));
    const form = await screen.findByRole('dialog', { name: 'Register an app' });
    const termsLink = within(form).getByRole('link', { name: /Read the developer terms/ });
    expect(termsLink.getAttribute('href')).toBe('/developers/terms');
    expect(termsLink.getAttribute('target')).toBe('_blank');
    fireEvent.change(within(form).getByLabelText(/App name/), { target: { value: 'Hangboard Planner' } });
    fireEvent.change(within(form).getByLabelText(/Publisher/), { target: { value: 'Planner Labs' } });
    fireEvent.change(within(form).getByLabelText(/Privacy policy URL/), {
      target: { value: 'https://planner.example/privacy' },
    });
    fireEvent.change(within(form).getByLabelText(/Redirect URIs/), {
      target: { value: 'https://planner.example/oauth/boardsesh' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Register app' }));
    expect(await within(form).findByText('Accept the developer terms to register an app.')).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
  });

  it('does not ask an edit to accept the terms again', async () => {
    serve({ MyOAuthClients: () => ({ myOAuthClients: [app()] }) });
    renderConsole();
    const card = await screen.findByRole('listitem', { name: 'Hangboard Planner' });
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('dialog', { name: 'Edit Hangboard Planner' });
    expect(within(form).queryByRole('checkbox', { name: /developer terms/ })).toBeNull();
  });

  it("shows the server's refusal inside the form and keeps what the developer typed", async () => {
    serve({
      MyOAuthClients: () => ({ myOAuthClients: [app()] }),
      UpdateOAuthClient: () => {
        throw graphQLRefusal(
          { code: 'BAD_USER_INPUT', reason: 'INVALID_INPUT' },
          'The publisher name must be 3 to 50 characters.',
        );
      },
    });
    renderConsole();
    const card = await screen.findByRole('listitem', { name: 'Hangboard Planner' });
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('dialog', { name: 'Edit Hangboard Planner' });
    fireEvent.change(within(form).getByLabelText(/Publisher/), { target: { value: 'Lo' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(await within(form).findByText('The publisher name must be 3 to 50 characters.')).toBeTruthy();
    expect((within(form).getByLabelText(/Publisher/) as HTMLInputElement).value).toBe('Lo');
  });

  it("says a name is too close to a protected one, in the reader's language, without naming it", async () => {
    serve({
      MyOAuthClients: () => ({ myOAuthClients: [app()] }),
      UpdateOAuthClient: () => {
        throw graphQLRefusal({ code: 'BAD_USER_INPUT', reason: 'NAME_RESERVED', field: 'publisherName' }, 'English');
      },
    });
    renderConsole();
    const card = await screen.findByRole('listitem', { name: 'Hangboard Planner' });
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }));
    const form = await screen.findByRole('dialog', { name: 'Edit Hangboard Planner' });
    fireEvent.change(within(form).getByLabelText(/Publisher/), { target: { value: 'K1lter Grips' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(
      await within(form).findByText(
        'This publisher name is too close to a name Boardsesh protects. If you have the right to use it, write to support@boardsesh.com.',
      ),
    ).toBeTruthy();
  });

  it('says confirmation emails are paused for the hour, and how to reach support after a send', async () => {
    let requests = 0;
    serve({
      MyOAuthClients: () => {
        throw graphQLRefusal({ code: 'FORBIDDEN', reason: 'EMAIL_NOT_VERIFIED' });
      },
      PartnerDeveloperEmailStatus: () => ({
        partnerDeveloperEmailStatus: { email: 'dev@planner.example', verified: false },
      }),
      RequestPartnerDeveloperEmail: () => {
        requests += 1;
        if (requests === 1) {
          return { requestPartnerDeveloperEmail: true };
        }
        throw graphQLRefusal({ code: 'SERVICE_UNAVAILABLE', reason: 'EMAIL_PROOF_PAUSED' });
      },
    });
    renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'Send confirmation email' }));
    expect(
      await screen.findByText(
        'No email after a few minutes? Check your spam folder, then write to support@boardsesh.com.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send confirmation email' }));
    expect(await screen.findByText('Confirmation emails are paused for now. Try again in an hour.')).toBeTruthy();
  });

  it.each([
    [
      { code: 'BAD_USER_INPUT', reason: 'EMAIL_INBOX_LIMIT' },
      "This inbox has had today's confirmation emails. Write to support@boardsesh.com and we'll confirm your address.",
    ],
    [
      { code: 'SERVICE_UNAVAILABLE', reason: 'EMAIL_PROOF_UNAVAILABLE' },
      "Confirmation emails aren't available right now. Try again later, or write to support@boardsesh.com.",
    ],
  ])('says plainly when no confirmation email can go out: %j', async (refusal, message) => {
    serve({
      MyOAuthClients: () => {
        throw graphQLRefusal({ code: 'FORBIDDEN', reason: 'EMAIL_NOT_VERIFIED' });
      },
      PartnerDeveloperEmailStatus: () => ({
        partnerDeveloperEmailStatus: { email: 'dev+console@planner.example', verified: false },
      }),
      RequestPartnerDeveloperEmail: () => {
        throw graphQLRefusal(refusal);
      },
    });
    renderConsole();
    fireEvent.click(await screen.findByRole('button', { name: 'Send confirmation email' }));
    expect(await screen.findByText(message)).toBeTruthy();
  });

  it('asks before deleting, says how many climbers it disconnects, then removes the app', async () => {
    let deleted: unknown;
    serve({
      MyOAuthClients: () => ({ myOAuthClients: deleted ? [] : [app()] }),
      DeleteOAuthClient: ({ clientId }) => {
        deleted = clientId;
        return { deleteOAuthClient: true };
      },
    });
    renderConsole();
    const card = await screen.findByRole('listitem', { name: 'Hangboard Planner' });
    fireEvent.click(within(card).getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete Hangboard Planner?' });
    expect(
      within(confirm).getByText(
        '3 climbers are connected. Deleting the app disconnects all of them at once, and their tokens stop working.',
      ),
    ).toBeTruthy();
    expect(deleted).toBeUndefined();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete app' }));
    await waitFor(() => expect(deleted).toBe('bsk_planner'));
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Hangboard Planner' })).toBeNull());
    expect(mocks.showMessage).toHaveBeenCalledWith('Hangboard Planner deleted', 'success');
  });

  it('rotates a secret only after a confirmation that says the old one stops at once', async () => {
    serve({
      MyOAuthClients: () => ({ myOAuthClients: [app()] }),
      RotateOAuthClientSecret: () => ({ rotateOAuthClientSecret: { client: app(), clientSecret: SECRET } }),
    });
    renderConsole();
    const card = await screen.findByRole('listitem', { name: 'Hangboard Planner' });
    fireEvent.click(within(card).getByRole('button', { name: 'New secret' }));
    const confirm = await screen.findByRole('dialog', { name: 'Make a new secret for Hangboard Planner?' });
    expect(mocks.request).toHaveBeenCalledTimes(1);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Make new secret' }));
    const reveal = await screen.findByRole('dialog', { name: 'New secret for Hangboard Planner' });
    expect(within(reveal).getByRole('textbox', { name: 'Client secret' }).textContent).toBe(SECRET);
    expect(
      within(reveal).getByText(
        "The old secret has stopped working. Copy the new one now: Boardsesh won't show it again.",
      ),
    ).toBeTruthy();
  });

  describe('a change that needs a sign-in from the last five minutes', () => {
    const recentSignInRequired = () =>
      graphQLRefusal({ code: 'FORBIDDEN', reason: 'RECENT_SIGN_IN_REQUIRED', maxAgeSeconds: 300 });
    const SIGN_IN_AGAIN_HREF = `/auth/signout?callbackUrl=${encodeURIComponent(
      `/auth/login?callbackUrl=${encodeURIComponent('/developers/apps')}`,
    )}`;

    function expectSignInAgainPrompt() {
      return screen.findByRole('dialog', { name: 'Sign in again to make this change' }).then((prompt) => {
        expect(
          within(prompt).getByText(
            'Changing redirect URIs, making a new secret or deleting an app needs a sign-in from the last 5 minutes. That way, nobody else who has your session can take over your app.',
          ),
        ).toBeTruthy();
        const link = within(prompt).getByRole('link', { name: 'Sign in again' });
        expect(link.getAttribute('href')).toBe(SIGN_IN_AGAIN_HREF);
        return prompt;
      });
    }

    it('asks for a fresh sign-in when a new secret is refused, and shows no error toast', async () => {
      serve({
        MyOAuthClients: () => ({ myOAuthClients: [app()] }),
        RotateOAuthClientSecret: () => {
          throw recentSignInRequired();
        },
      });
      renderConsole();
      const card = await screen.findByRole('listitem', { name: 'Hangboard Planner' });
      fireEvent.click(within(card).getByRole('button', { name: 'New secret' }));
      const confirm = await screen.findByRole('dialog', { name: 'Make a new secret for Hangboard Planner?' });
      fireEvent.click(within(confirm).getByRole('button', { name: 'Make new secret' }));
      const prompt = await expectSignInAgainPrompt();
      expect(screen.queryByRole('dialog', { name: 'Make a new secret for Hangboard Planner?' })).toBeNull();
      expect(mocks.showMessage).not.toHaveBeenCalled();
      fireEvent.click(within(prompt).getByRole('button', { name: 'Cancel' }));
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Sign in again to make this change' })).toBeNull(),
      );
    });

    it('asks for a fresh sign-in when a delete is refused', async () => {
      serve({
        MyOAuthClients: () => ({ myOAuthClients: [app()] }),
        DeleteOAuthClient: () => {
          throw recentSignInRequired();
        },
      });
      renderConsole();
      const card = await screen.findByRole('listitem', { name: 'Hangboard Planner' });
      fireEvent.click(within(card).getByRole('button', { name: 'Delete' }));
      const confirm = await screen.findByRole('dialog', { name: 'Delete Hangboard Planner?' });
      fireEvent.click(within(confirm).getByRole('button', { name: 'Delete app' }));
      await expectSignInAgainPrompt();
      // The app is still listed behind the prompt: nothing was deleted.
      expect(screen.getByRole('listitem', { name: 'Hangboard Planner', hidden: true })).toBeTruthy();
      expect(mocks.showMessage).not.toHaveBeenCalled();
    });

    it('keeps the typed redirect URIs behind the prompt, and says signing in again clears them', async () => {
      serve({
        MyOAuthClients: () => ({ myOAuthClients: [app()] }),
        UpdateOAuthClient: () => {
          throw recentSignInRequired();
        },
      });
      renderConsole();
      const card = await screen.findByRole('listitem', { name: 'Hangboard Planner' });
      fireEvent.click(within(card).getByRole('button', { name: 'Edit' }));
      const form = await screen.findByRole('dialog', { name: 'Edit Hangboard Planner' });
      const typed = 'https://planner.example/oauth/boardsesh\nhttps://planner.example/oauth/second';
      fireEvent.change(within(form).getByLabelText(/Redirect URIs/), { target: { value: typed } });
      fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
      const prompt = await expectSignInAgainPrompt();
      expect(
        within(prompt).getByText(
          'Your edits stay in the form behind this message. Signing in again leaves this page and clears them, so copy any redirect URIs you typed before you go.',
        ),
      ).toBeTruthy();
      fireEvent.click(within(prompt).getByRole('button', { name: 'Cancel' }));
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'Sign in again to make this change' })).toBeNull(),
      );
      const kept = screen.getByRole('dialog', { name: 'Edit Hangboard Planner' });
      expect((within(kept).getByLabelText(/Redirect URIs/) as HTMLTextAreaElement).value).toBe(typed);
    });

    it('says nothing about a form when a secret or delete was refused', async () => {
      serve({
        MyOAuthClients: () => ({ myOAuthClients: [app()] }),
        RotateOAuthClientSecret: () => {
          throw recentSignInRequired();
        },
      });
      renderConsole();
      const card = await screen.findByRole('listitem', { name: 'Hangboard Planner' });
      fireEvent.click(within(card).getByRole('button', { name: 'New secret' }));
      const confirm = await screen.findByRole('dialog', { name: 'Make a new secret for Hangboard Planner?' });
      fireEvent.click(within(confirm).getByRole('button', { name: 'Make new secret' }));
      const prompt = await expectSignInAgainPrompt();
      expect(within(prompt).queryByText(/Your edits stay in the form/)).toBeNull();
    });
  });

  it('offers no change to a suspended app, and says why', async () => {
    serve({
      MyOAuthClients: () => ({
        myOAuthClients: [app({ suspendedAt: '2026-11-10T10:00:00.000Z', suspensionReason: 'Phishing reports' })],
      }),
    });
    renderConsole();
    const card = await screen.findByRole('listitem', { name: 'Hangboard Planner' });
    expect(
      within(card).getByText("This app gets no tokens and can't be changed or deleted. Reason: Phishing reports"),
    ).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Delete' })).toBeNull();
  });
});
