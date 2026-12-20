import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PARTNER_CONSOLE_RECENT_SIGN_IN_REQUIRED } from '@boardsesh/auth-protocol/partner-oauth';
import type { AdminPartnerApp, AdminPartnerAppHistoryEntry } from '@boardsesh/shared-schema';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import PartnerAppsPanel from '../partner-apps-panel';

const mockRequest = vi.fn();
const tokenHolder = vi.hoisted(() => ({ token: 'global-admin-token' as string | null }));
vi.mock('react-i18next', () => ({
  useTranslation: (namespace: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: () => ({ token: tokenHolder.token }) }));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request: mockRequest }) }));
vi.mock('@boardsesh/graphql/operations', () => ({
  ADMIN_PARTNER_APPS: 'DIRECTORY',
  ADMIN_PARTNER_APP_HISTORY: 'HISTORY',
  UPDATE_PARTNER_APP_LIMITS: 'LIMITS',
  SUSPEND_PARTNER_APP: 'SUSPEND',
  UNSUSPEND_PARTNER_APP: 'UNSUSPEND',
  BAN_PARTNER_DEVELOPER: 'BAN',
  UNBAN_PARTNER_DEVELOPER: 'UNBAN',
  VERIFY_PARTNER_DEVELOPER_EMAIL: 'VERIFY',
}));

const app: AdminPartnerApp = {
  clientId: 'app-example',
  name: 'Training Planner',
  publisherName: 'Planner Team',
  ownerUserId: 'developer',
  ownerName: 'Developer',
  ownerEmail: 'developer@example.invalid',
  disabled: false,
  suspendedAt: null,
  suspensionReason: null,
  suspendedByUserId: null,
  suspendedByName: null,
  ownerBan: null,
  ownerIsAdmin: false,
  ownerEmailVerified: true,
  homepageUrl: 'https://planner.example.invalid',
  createdAt: '2026-11-17T12:00:00.000Z',
  activeConnections: 12,
  newConnectionsLast24Hours: 3,
  maxActiveConnections: 25,
  maxNewConnectionsPerDay: 20,
};
const suspendedApp: AdminPartnerApp = {
  ...app,
  disabled: true,
  suspendedAt: '2026-12-03T08:00:00.000Z',
  suspensionReason: 'Phishing reports',
  suspendedByUserId: 'admin',
  suspendedByName: 'Ana Admin',
};
const ban = {
  reason: 'Spam apps',
  bannedAt: '2026-12-03T08:00:00.000Z',
  bannedByUserId: 'admin',
  bannedByName: 'Ana Admin',
  bannedUserId: 'developer',
  matchedByAddress: false,
};
const directory = { adminPartnerApps: { apps: [app], totalCount: 1, hasMore: false } };

beforeEach(() => {
  vi.clearAllMocks();
  tokenHolder.token = 'global-admin-token';
});

/** A graphql-request failure carrying one GraphQL error. */
function refusal(code: string, reason?: string) {
  return Object.assign(new Error(code), {
    response: { errors: [{ message: code, extensions: { code, ...(reason ? { reason } : {}) } }] },
  });
}

/** Answers each operation with its own response, and records nothing else. */
function serve(responses: Record<string, (variables: Record<string, unknown>) => unknown>) {
  mockRequest.mockImplementation(async (document: string, variables: Record<string, unknown>) => {
    const answer = responses[document];
    if (!answer) {
      throw new Error(`Unexpected request ${document}`);
    }
    return answer(variables);
  });
}

function requestsFor(document: string) {
  return mockRequest.mock.calls.filter(([sent]) => sent === document).map(([, variables]) => variables);
}

describe('partner app connection limits', () => {
  it('shows the developer and counts, then saves zero without disconnecting climbers', async () => {
    mockRequest
      .mockResolvedValueOnce(directory)
      .mockResolvedValueOnce({ updatePartnerAppLimits: { ...app, maxActiveConnections: 0 } });
    render(<PartnerAppsPanel />);
    expect(await screen.findByText('Training Planner')).toBeTruthy();
    expect(screen.getByText('developer@example.invalid')).toBeTruthy();
    expect(screen.getByText('12 active · 3 new in 24 hours')).toBeTruthy();
    expect(screen.getByText(/Lowering a limit keeps existing connections working/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Maximum active connections'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save limits' }));
    await waitFor(() =>
      expect(mockRequest).toHaveBeenCalledWith('LIMITS', {
        input: { clientId: 'app-example', maxActiveConnections: 0, maxNewConnectionsPerDay: 20 },
      }),
    );
    expect(await screen.findByText('Limits saved')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /delete|disconnect/i })).toBeNull();
  });

  it.each(['-1', '1.5', '2147483648'])('does not submit invalid cap %s', async (cap) => {
    mockRequest.mockResolvedValue(directory);
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    fireEvent.change(screen.getByLabelText('Maximum new connections per 24 hours'), { target: { value: cap } });
    expect(screen.getByRole('button', { name: 'Save limits' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('Use a whole number from 0 to 2147483647.')).toBeTruthy();
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  it('searches and fetches only one bounded page per next action', async () => {
    mockRequest
      .mockResolvedValueOnce({ adminPartnerApps: { apps: [app], totalCount: 51, hasMore: true } })
      .mockResolvedValueOnce(directory)
      .mockResolvedValueOnce(directory);
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() =>
      expect(mockRequest).toHaveBeenCalledWith('DIRECTORY', { input: { query: undefined, limit: 50, offset: 50 } }),
    );
    await screen.findByText('Training Planner');
    fireEvent.change(screen.getByLabelText('Search app, publisher, or developer'), { target: { value: 'Planner' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() =>
      expect(mockRequest).toHaveBeenCalledWith('DIRECTORY', { input: { query: 'Planner', limit: 50, offset: 0 } }),
    );
    expect(mockRequest).toHaveBeenCalledTimes(3);
  });

  it('keeps edited caps available after a failed save', async () => {
    mockRequest.mockResolvedValueOnce(directory).mockRejectedValueOnce(new Error('Unavailable'));
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    fireEvent.change(screen.getByLabelText('Maximum active connections'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save limits' }));
    expect(await screen.findByText("Couldn't save these limits. Try again.")).toBeTruthy();
    expect((screen.getByLabelText('Maximum active connections') as HTMLInputElement).value).toBe('30');
    expect(screen.getByRole('button', { name: 'Save limits' }).hasAttribute('disabled')).toBe(false);
  });
});

describe('suspending and banning from the directory', () => {
  it('suspends only after a reason, sends the optional message, and shows the new state', async () => {
    serve({
      DIRECTORY: () => directory,
      SUSPEND: () => ({ suspendPartnerApp: { changed: true, app: suspendedApp } }),
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    expect(screen.getByText('Active')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Suspend app' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Suspend Training Planner?')).toBeTruthy();
    expect(within(dialog).getByText(/The developer sees this on the app's card/)).toBeTruthy();
    const confirm = within(dialog).getByRole('button', { name: 'Suspend app' });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: '   ' } });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: ' Phishing reports ' } });
    fireEvent.change(within(dialog).getByLabelText('Message to the developer (optional)'), {
      target: { value: 'Reply to this email.' },
    });
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(requestsFor('SUSPEND')).toEqual([
        { input: { clientId: 'app-example', reason: 'Phishing reports', developerMessage: 'Reply to this email.' } },
      ]),
    );
    expect(await screen.findByText('Training Planner is suspended.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Suspended')).toBeTruthy();
    expect(screen.getByText('Reason: Phishing reports')).toBeTruthy();
    expect(screen.getByText(/^Suspended by Ana Admin on/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unsuspend app' })).toBeTruthy();
  });

  it('keeps the dialog and the reason when the server refuses, and cancels without a request', async () => {
    serve({
      DIRECTORY: () => directory,
      SUSPEND: () => {
        throw Object.assign(new Error('Not found'), {
          response: { errors: [{ message: 'No app', extensions: { code: 'NOT_FOUND' } }] },
        });
      },
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    fireEvent.click(screen.getByRole('button', { name: 'Suspend app' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: 'Phishing reports' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend app' }));
    expect(await within(dialog).findByText('That app or account no longer exists. Reload the page.')).toBeTruthy();
    expect((within(dialog).getByLabelText(/^Reason/) as HTMLTextAreaElement).value).toBe('Phishing reports');
    expect(screen.getByText('Active')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(requestsFor('SUSPEND')).toHaveLength(1);
  });

  it('bans the developer, marks every row, and unbans without a message field', async () => {
    const otherApp = { ...app, clientId: 'app-other', name: 'Hang Timer' };
    serve({
      DIRECTORY: () => ({ adminPartnerApps: { apps: [app, otherApp], totalCount: 2, hasMore: false } }),
      BAN: () => ({
        banPartnerDeveloper: {
          changed: true,
          developerUserId: 'developer',
          ban,
          liftedBans: [],
          apps: [
            { ...suspendedApp, suspensionReason: 'Spam apps', ownerBan: ban },
            {
              ...suspendedApp,
              clientId: 'app-other',
              name: 'Hang Timer',
              suspensionReason: 'Spam apps',
              ownerBan: ban,
            },
          ],
        },
      }),
      UNBAN: () => ({
        unbanPartnerDeveloper: {
          changed: true,
          developerUserId: 'developer',
          ban: null,
          liftedBans: [ban],
          apps: [
            { ...suspendedApp, suspensionReason: 'Spam apps' },
            { ...suspendedApp, clientId: 'app-other', name: 'Hang Timer', suspensionReason: 'Spam apps' },
          ],
        },
      }),
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Hang Timer');
    fireEvent.click(screen.getAllByRole('button', { name: 'Ban developer' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Ban Developer?')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: 'Spam apps' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ban developer' }));

    await waitFor(() =>
      expect(requestsFor('BAN')).toEqual([
        { input: { developerUserId: 'developer', reason: 'Spam apps', developerMessage: null } },
      ]),
    );
    expect(await screen.findByText('Developer is banned and their apps are suspended.')).toBeTruthy();
    expect(screen.getAllByText('Developer banned')).toHaveLength(2);
    expect(screen.getAllByText('Suspended')).toHaveLength(2);
    // A banned developer's apps come back only after the unban.
    for (const button of screen.getAllByRole('button', { name: 'Unsuspend app' })) {
      expect(button.hasAttribute('disabled')).toBe(true);
    }
    expect(screen.getAllByText('Unban the developer before you unsuspend this app.')).toHaveLength(2);

    fireEvent.click(screen.getAllByRole('button', { name: 'Unban developer' })[0]);
    const unbanDialog = await screen.findByRole('dialog');
    expect(within(unbanDialog).queryByLabelText('Message to the developer (optional)')).toBeNull();
    expect(within(unbanDialog).getByText(/Its apps stay suspended until you unsuspend each one/)).toBeTruthy();
    fireEvent.change(within(unbanDialog).getByLabelText(/^Reason/), { target: { value: 'Appeal upheld' } });
    fireEvent.click(within(unbanDialog).getByRole('button', { name: 'Unban developer' }));
    await waitFor(() =>
      expect(requestsFor('UNBAN')).toEqual([{ input: { developerUserId: 'developer', reason: 'Appeal upheld' } }]),
    );
    await waitFor(() => expect(screen.queryByText('Developer banned')).toBeNull());
    expect(screen.getAllByText('Suspended')).toHaveLength(2);
    for (const button of screen.getAllByRole('button', { name: 'Unsuspend app' })) {
      expect(button.hasAttribute('disabled')).toBe(false);
    }
  });

  it("lifts a deleted account's ban from the row of the account that now has its address", async () => {
    const carriedOver = { ...ban, bannedUserId: 'deleted-developer', matchedByAddress: true };
    const bannedRow = { ...suspendedApp, suspensionReason: 'Spam apps', ownerBan: carriedOver };
    serve({
      DIRECTORY: () => ({ adminPartnerApps: { apps: [bannedRow], totalCount: 1, hasMore: false } }),
      UNBAN: () => ({
        unbanPartnerDeveloper: {
          changed: true,
          developerUserId: 'developer',
          ban: null,
          liftedBans: [carriedOver],
          apps: [{ ...bannedRow, ownerBan: null }],
        },
      }),
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    expect(screen.getByText('Developer banned')).toBeTruthy();
    expect(screen.getByText('Made against an earlier account with this address. You can lift it here.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Unban developer' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: 'New account, appeal upheld' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unban developer' }));
    await waitFor(() =>
      expect(requestsFor('UNBAN')).toEqual([
        { input: { developerUserId: 'developer', reason: 'New account, appeal upheld' } },
      ]),
    );
    await waitFor(() => expect(screen.queryByText('Developer banned')).toBeNull());
    expect(screen.queryByText(/Made against an earlier account/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Unsuspend app' }).hasAttribute('disabled')).toBe(false);
  });

  it('explains a refused unsuspend when the developer was banned in the meantime', async () => {
    serve({
      DIRECTORY: () => ({ adminPartnerApps: { apps: [suspendedApp], totalCount: 1, hasMore: false } }),
      UNSUSPEND: () => {
        throw Object.assign(new Error('Banned'), {
          response: { errors: [{ message: 'Banned', extensions: { code: 'CONFLICT', reason: 'DEVELOPER_BANNED' } }] },
        });
      },
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    fireEvent.click(screen.getByRole('button', { name: 'Unsuspend app' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: 'Fixed' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unsuspend app' }));
    expect(
      await within(dialog).findByText('The developer is banned. Unban them first, then unsuspend the app.'),
    ).toBeTruthy();
  });

  it('loads the history only when opened, and again after an action', async () => {
    const entries: AdminPartnerAppHistoryEntry[] = [
      {
        id: 'suspension:2',
        action: 'SUSPENDED',
        actorUserId: 'admin',
        actorName: 'Ana Admin',
        reason: 'Phishing reports',
        createdAt: '2026-12-03T08:00:00.000Z',
        previousMaxActiveConnections: null,
        previousMaxNewConnectionsPerDay: null,
        maxActiveConnections: null,
        maxNewConnectionsPerDay: null,
      },
      {
        id: 'limits:1',
        action: 'LIMITS_CHANGED',
        actorUserId: 'admin',
        actorName: null,
        reason: null,
        createdAt: '2026-12-02T08:00:00.000Z',
        previousMaxActiveConnections: 25,
        previousMaxNewConnectionsPerDay: 20,
        maxActiveConnections: 5,
        maxNewConnectionsPerDay: 2,
      },
    ];
    serve({
      DIRECTORY: () => directory,
      HISTORY: () => ({ adminPartnerAppHistory: entries }),
      SUSPEND: () => ({ suspendPartnerApp: { changed: true, app: suspendedApp } }),
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    expect(requestsFor('HISTORY')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Moderation history for Training Planner' }));
    expect(await screen.findByText('Suspended by Ana Admin')).toBeTruthy();
    expect(screen.getByText(/· Phishing reports$/)).toBeTruthy();
    expect(screen.getByText('Limits changed by admin: 25 → 5 active, 20 → 2 new per 24 hours')).toBeTruthy();
    expect(requestsFor('HISTORY')).toEqual([{ clientId: 'app-example' }]);

    fireEvent.click(screen.getByRole('button', { name: 'Suspend app' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: 'Phishing reports' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend app' }));
    await waitFor(() => expect(requestsFor('HISTORY')).toHaveLength(2));
  });
});

describe("vouching for a developer's email", () => {
  const unverifiedApp: AdminPartnerApp = { ...app, ownerEmailVerified: false };
  const unverifiedOther: AdminPartnerApp = { ...unverifiedApp, clientId: 'app-other', name: 'Hang Timer' };

  it('shows the proof state, names the address, sends it with the reason, and marks every row of that developer', async () => {
    serve({
      DIRECTORY: () => ({
        adminPartnerApps: { apps: [unverifiedApp, unverifiedOther], totalCount: 2, hasMore: false },
      }),
      VERIFY: () => ({
        verifyPartnerDeveloperEmail: {
          changed: true,
          developerUserId: 'developer',
          apps: [{ ...unverifiedApp, ownerEmailVerified: true }],
        },
      }),
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Hang Timer');
    expect(screen.getAllByText('Email not verified')).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Mark email as verified' })[0]);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText("Mark Developer's email as verified?")).toBeTruthy();
    expect(
      within(dialog).getByText(/^developer@example\.invalid becomes verified for the developer console/),
    ).toBeTruthy();
    expect(within(dialog).getByText(/No email is sent\.$/)).toBeTruthy();
    // Nothing is emailed, so there is no message to the developer.
    expect(within(dialog).queryByLabelText('Message to the developer (optional)')).toBeNull();
    const confirm = within(dialog).getByRole('button', { name: 'Mark as verified' });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: ' Onboarded in person ' } });
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(requestsFor('VERIFY')).toEqual([
        // The address the dialog named, so the server can refuse if it changed since.
        { input: { developerUserId: 'developer', email: 'developer@example.invalid', reason: 'Onboarded in person' } },
      ]),
    );
    expect(await screen.findByText("Developer's email is verified. They can use the developer console.")).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    // The second row was not in the result, and takes the state from the developer id.
    expect(screen.getAllByText('Email verified')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Mark email as verified' })).toBeNull();
  });

  it('says so when the email was verified already', async () => {
    serve({
      DIRECTORY: () => ({ adminPartnerApps: { apps: [unverifiedApp], totalCount: 1, hasMore: false } }),
      VERIFY: () => ({
        verifyPartnerDeveloperEmail: {
          changed: false,
          developerUserId: 'developer',
          apps: [{ ...unverifiedApp, ownerEmailVerified: true }],
        },
      }),
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    fireEvent.click(screen.getByRole('button', { name: 'Mark email as verified' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: 'Onboarded in person' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as verified' }));
    expect(await screen.findByText("Developer's email was already verified. Nothing changed.")).toBeTruthy();
    expect(screen.getByText('Email verified')).toBeTruthy();
  });

  it('offers no vouch for a banned developer, and explains the refusals the server can still give', async () => {
    const bannedRow = { ...unverifiedApp, clientId: 'app-banned', name: 'Spam App', ownerBan: ban };
    let refusalReason = 'DEVELOPER_BANNED';
    serve({
      DIRECTORY: () => ({ adminPartnerApps: { apps: [bannedRow, unverifiedOther], totalCount: 2, hasMore: false } }),
      VERIFY: () => {
        throw refusal(refusalReason === 'DEVELOPER_BANNED' ? 'CONFLICT' : 'BAD_USER_INPUT', refusalReason);
      },
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Spam App');
    // One button: the banned row has none.
    expect(screen.getAllByRole('button', { name: 'Mark email as verified' })).toHaveLength(1);

    // Banned in the meantime, in another tab.
    fireEvent.click(screen.getByRole('button', { name: 'Mark email as verified' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: 'Onboarded in person' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as verified' }));
    expect(
      await within(dialog).findByText('The developer is banned. Unban them before you verify their email.'),
    ).toBeTruthy();

    refusalReason = 'EMAIL_UNDELIVERABLE';
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as verified' }));
    expect(
      await within(dialog).findByText("This account's email can't receive mail, so it can't be verified."),
    ).toBeTruthy();

    // The developer changed address after the page loaded.
    refusalReason = 'EMAIL_CHANGED';
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as verified' }));
    expect(
      await within(dialog).findByText(
        "This developer's email changed since the page loaded. Reload the page and check the new address before you verify it.",
      ),
    ).toBeTruthy();
    expect(screen.getAllByText('Email not verified')).toHaveLength(2);
  });

  it('turns the action off when no address is listed, so a user id is never shown as one', async () => {
    serve({
      DIRECTORY: () => ({
        adminPartnerApps: { apps: [{ ...unverifiedApp, ownerEmail: null }], totalCount: 1, hasMore: false },
      }),
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    const action = screen.getByRole('button', { name: 'Mark email as verified' });
    expect(action.hasAttribute('disabled')).toBe(true);
    fireEvent.click(action);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(requestsFor('VERIFY')).toEqual([]);
  });

  it('sends the admin through sign-in and back when the sign-in is too old', async () => {
    serve({
      DIRECTORY: () => ({ adminPartnerApps: { apps: [unverifiedApp], totalCount: 1, hasMore: false } }),
      VERIFY: () => {
        throw refusal('FORBIDDEN', PARTNER_CONSOLE_RECENT_SIGN_IN_REQUIRED);
      },
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    fireEvent.click(screen.getByRole('button', { name: 'Mark email as verified' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: 'Onboarded in person' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as verified' }));

    const signIn = await screen.findByRole('dialog', { name: 'Sign in again to make this change' });
    expect(within(signIn).getByText(/verifying a developer's email needs a sign-in/)).toBeTruthy();
    expect(within(signIn).getByRole('link', { name: 'Sign in again' })).toBeTruthy();
    expect(screen.queryByText("Mark Developer's email as verified?")).toBeNull();
    expect(screen.getByText('Email not verified')).toBeTruthy();
  });

  it('lists a vouch in the history', async () => {
    serve({
      DIRECTORY: () => directory,
      HISTORY: () => ({
        adminPartnerAppHistory: [
          {
            id: 'email:1',
            action: 'DEVELOPER_EMAIL_VERIFIED',
            actorUserId: 'admin',
            actorName: 'Ana Admin',
            reason: 'Onboarded in person',
            createdAt: '2026-12-07T08:00:00.000Z',
            previousMaxActiveConnections: null,
            previousMaxNewConnectionsPerDay: null,
            maxActiveConnections: null,
            maxNewConnectionsPerDay: null,
          } satisfies AdminPartnerAppHistoryEntry,
        ],
      }),
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    fireEvent.click(screen.getByRole('button', { name: 'Moderation history for Training Planner' }));
    expect(await screen.findByText('Developer email verified by Ana Admin')).toBeTruthy();
    expect(screen.getByText(/· Onboarded in person$/)).toBeTruthy();
  });
});

describe('Boardsesh apps, fresh sign-ins and other refusals', () => {
  it("labels an admin-owned app, offers no ban, and asks for the app's name before suspending it", async () => {
    const ownApp = { ...app, clientId: 'boardsesh-training', name: 'Boardsesh Training', ownerIsAdmin: true };
    serve({
      DIRECTORY: () => ({ adminPartnerApps: { apps: [ownApp], totalCount: 1, hasMore: false } }),
      SUSPEND: () => ({ suspendPartnerApp: { changed: true, app: { ...suspendedApp, ...ownApp, disabled: true } } }),
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Boardsesh Training');
    expect(screen.getByText('Boardsesh app')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ban developer' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Suspend app' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Suspend app' });
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: 'Leaking tokens' } });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    const typed = within(dialog).getByLabelText(/^Type Boardsesh Training to confirm/);
    fireEvent.change(typed, { target: { value: 'Boardsesh Trainin' } });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(typed, { target: { value: 'Boardsesh Training' } });
    expect(confirm.hasAttribute('disabled')).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(requestsFor('SUSPEND')).toHaveLength(1));
  });

  it('sends the admin through sign-in and back to this page when the sign-in is too old', async () => {
    serve({
      DIRECTORY: () => directory,
      SUSPEND: () => {
        throw refusal('FORBIDDEN', PARTNER_CONSOLE_RECENT_SIGN_IN_REQUIRED);
      },
    });
    render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    fireEvent.click(screen.getByRole('button', { name: 'Suspend app' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: 'Phishing reports' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend app' }));

    const signIn = await screen.findByRole('dialog', { name: 'Sign in again to make this change' });
    expect(within(signIn).getByText(/^Suspending an app, banning a developer or verifying/)).toBeTruthy();
    const link = within(signIn).getByRole('link', { name: 'Sign in again' });
    const callback = new URL(link.getAttribute('href') ?? '', 'https://www.example.test').searchParams.get(
      'callbackUrl',
    );
    expect(new URL(callback ?? '', 'https://www.example.test').searchParams.get('callbackUrl')).toBe(
      '/admin/partner-apps',
    );
    expect(screen.queryByText('Suspend Training Planner?')).toBeNull();
  });

  it('says to wait when rate limited, and shows an error if the sign-in went away mid-dialog', async () => {
    serve({
      DIRECTORY: () => directory,
      SUSPEND: () => {
        throw refusal('RATE_LIMITED');
      },
    });
    const { rerender } = render(<PartnerAppsPanel />);
    await screen.findByText('Training Planner');
    fireEvent.click(screen.getByRole('button', { name: 'Suspend app' }));
    const dialog = await screen.findByRole('dialog');
    const reason = within(dialog).getByLabelText(/^Reason/);
    expect(document.activeElement).toBe(reason);
    fireEvent.change(reason, { target: { value: 'Phishing reports' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend app' }));
    expect(await within(dialog).findByText('Too many changes in a row. Wait a minute, then try again.')).toBeTruthy();

    tokenHolder.token = null;
    rerender(<PartnerAppsPanel />);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suspend app' }));
    expect(await within(dialog).findByText("Couldn't save that. Try again.")).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Suspend app' }).hasAttribute('disabled')).toBe(false);
    expect(requestsFor('SUSPEND')).toHaveLength(1);
  });
});
