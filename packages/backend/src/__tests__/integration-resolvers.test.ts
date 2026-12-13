import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import type { ConnectionContext } from '@boardsesh/shared-schema';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  enqueue: vi.fn(),
  finalize: vi.fn(),
  status: vi.fn(),
  availability: vi.fn(),
  admission: vi.fn(),
  assertAvailable: vi.fn(),
  disconnect: vi.fn(),
  setAutoSync: vi.fn(),
  select: vi.fn(),
  render: vi.fn(),
  parseSnapshot: vi.fn(),
}));
vi.mock('../db/client', () => ({ db: { select: mocks.select } }));
vi.mock('../integrations/personal-session-export', () => ({
  requirePersonalSessionExportAccess: mocks.access,
  renderPersonalSessionCard: mocks.render,
  parsePersonalSessionExportSnapshot: mocks.parseSnapshot,
  loadPersonalSessionExport: vi.fn(),
  PersonalSessionExportError: class extends Error {
    constructor(
      message: string,
      readonly retryable = false,
    ) {
      super(message);
    }
  },
}));
vi.mock('../integrations/export-service', () => ({
  syncPartySessionForUser: mocks.enqueue,
  autoSyncSessionForUser: mocks.finalize,
  getSessionIntegrationExport: mocks.status,
}));
vi.mock('../integrations/availability', () => ({
  getIntegrationAvailability: mocks.availability,
  getIntegrationAdmission: mocks.admission,
  assertIntegrationAvailable: mocks.assertAvailable,
}));
vi.mock('../integrations/credentials', () => ({ disconnect: mocks.disconnect, setAutoSync: mocks.setAutoSync }));
vi.mock('../graphql/resolvers/shared/helpers', async (original) => ({
  ...(await original<typeof import('../graphql/resolvers/shared/helpers')>()),
  applyRateLimit: vi.fn(),
}));
import { integrationQueries } from '../graphql/resolvers/integrations/queries';
import { integrationMutations } from '../graphql/resolvers/integrations/mutations';
import { verifyIntegrationHandoff } from '../integrations/state';
import { PersonalSessionExportError } from '../integrations/personal-session-export';
import { SessionCardBusyError } from '../integrations/session-card';

const ctx = { isAuthenticated: true, userId: 'user-1', connectionId: 'conn-1' } as ConnectionContext;
const args = { provider: 'STRAVA' as const, sessionId: 'session-1' };
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXTAUTH_SECRET', 'test-secret-for-integration-resolvers');
  mocks.availability.mockReturnValue({ available: true, unavailableReason: null });
  mocks.admission.mockResolvedValue({ available: true, unavailableReason: null, remainingSlots: 4 });
});

it.each(['integrations', 'sessionIntegrationExport', 'integrationSessionPreview'] as const)(
  '%s requires a signed-in caller',
  async (name) => {
    const invoke = integrationQueries[name] as (
      root: unknown,
      input: typeof args,
      context: ConnectionContext,
    ) => Promise<unknown>;
    await expect(invoke(null, args, { ...ctx, isAuthenticated: false, userId: undefined })).rejects.toThrow(
      'Authentication required',
    );
  },
);
describe('integrationSessionPreview', () => {
  const snapshot = { activity: { name: 'Kilter session', description: '' } };
  beforeEach(() => {
    const limit = vi.fn().mockResolvedValue([{ snapshot }]);
    mocks.select.mockReturnValue({ from: () => ({ where: () => ({ limit }) }) });
    mocks.parseSnapshot.mockReturnValue(snapshot);
    mocks.render.mockResolvedValue('data:image/png;base64,card');
  });

  it.each([
    [undefined, 'square'],
    [null, 'square'],
    ['SQUARE', 'square'],
    ['STORY', 'story'],
  ] as const)('draws format %s as the %s card', async (format, drawn) => {
    await integrationQueries.integrationSessionPreview(null, { sessionId: 'session-1', format }, ctx);
    expect(mocks.render).toHaveBeenCalledWith(snapshot, drawn);
  });

  it('tells the app the renderer is busy with a code, not the session-saving message', async () => {
    mocks.render.mockRejectedValue(new SessionCardBusyError());
    await expect(
      integrationQueries.integrationSessionPreview(null, { sessionId: 'session-1', format: 'STORY' }, ctx),
    ).rejects.toMatchObject({ extensions: { code: 'SESSION_CARD_BUSY' } });
  });

  it('rejects an unknown format before reading the session', async () => {
    await expect(
      integrationQueries.integrationSessionPreview(
        null,
        { sessionId: 'session-1', format: 'POSTER' as unknown as 'STORY' },
        ctx,
      ),
    ).rejects.toThrow();
    expect(mocks.access).not.toHaveBeenCalled();
  });
});

it.each([
  'createIntegrationOAuthHandoff',
  'disconnectIntegration',
  'setIntegrationAutoSync',
  'syncSessionToIntegration',
  'finalizeIntegrationSession',
] as const)('%s requires a signed-in caller', async (name) => {
  const invoke = integrationMutations[name] as (
    root: unknown,
    input: typeof args,
    context: ConnectionContext,
  ) => Promise<unknown>;
  await expect(invoke(null, args, { ...ctx, isAuthenticated: false, userId: undefined })).rejects.toThrow(
    'Authentication required',
  );
});

describe('connection availability', () => {
  it('returns a purpose-bound handoff only after checking eligibility', async () => {
    const handoff = await integrationMutations.createIntegrationOAuthHandoff(null, args, ctx);
    expect(mocks.admission).toHaveBeenCalledWith('user-1', 'strava');
    expect(verifyIntegrationHandoff(handoff)).toMatchObject({
      userId: 'user-1',
      provider: 'strava',
      autoSyncOnConnect: false,
    });
  });
  it('signs the auto-upload disclosure into the handoff only when the client sends it', async () => {
    const handoff = await integrationMutations.createIntegrationOAuthHandoff(
      null,
      { provider: 'STRAVA', autoSyncOnConnect: true },
      ctx,
    );
    expect(verifyIntegrationHandoff(handoff)).toMatchObject({ autoSyncOnConnect: true });
  });
  it('refuses a handoff when the backend gate is closed', async () => {
    mocks.admission.mockResolvedValue({ available: false, unavailableReason: 'not_enabled', remainingSlots: null });
    await expect(integrationMutations.createIntegrationOAuthHandoff(null, args, ctx)).rejects.toThrow('not available');
  });
  it('refuses a handoff with a code the app can read once every slot is taken', async () => {
    mocks.admission.mockResolvedValue({ available: false, unavailableReason: 'full', remainingSlots: 0 });
    await expect(integrationMutations.createIntegrationOAuthHandoff(null, args, ctx)).rejects.toMatchObject({
      extensions: { code: 'INTEGRATION_FULL' },
    });
  });
  it('defaults to manual exports when no account has been connected', async () => {
    mocks.select.mockReturnValue({ from: () => ({ where: async () => [] }) });
    expect(await integrationQueries.integrations(null, {}, ctx)).toEqual([
      {
        provider: 'STRAVA',
        available: true,
        unavailableReason: null,
        remainingSlots: 4,
        connected: false,
        externalAccountName: null,
        autoSyncEnabled: false,
        status: null,
        lastSyncAt: null,
        lastError: null,
      },
    ]);
  });
  it.each(['revoked', 'disconnecting'])(
    'a %s tombstone signals clients to purge cached Strava details',
    async (status) => {
      mocks.select.mockReturnValue({
        from: () => ({ where: async () => [{ provider: 'strava', status, encryptedAccessToken: null }] }),
      });
      expect((await integrationQueries.integrations(null, {}, ctx))[0]).toMatchObject({
        connected: false,
        status: 'revoked',
        externalAccountName: null,
      });
    },
  );
  it('disconnect remains available when new connections are disabled', async () => {
    mocks.disconnect.mockResolvedValue(true);
    expect(await integrationMutations.disconnectIntegration(null, args, ctx)).toBe(true);
    expect(mocks.assertAvailable).not.toHaveBeenCalled();
  });
});

describe('personal export requests', () => {
  it('does not enqueue an unauthorized session', async () => {
    mocks.access.mockRejectedValue(new Error('Session not found'));
    await expect(integrationMutations.syncSessionToIntegration(null, args, ctx)).rejects.toThrow('Session not found');
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it('returns QUEUED without claiming remote success', async () => {
    mocks.enqueue.mockResolvedValue({
      ...args,
      state: 'QUEUED',
      externalActivityId: null,
      syncedAt: null,
      error: null,
    });
    expect(await integrationMutations.syncSessionToIntegration(null, args, ctx)).toMatchObject({
      state: 'QUEUED',
      externalActivityId: null,
      syncedAt: null,
    });
    expect(mocks.enqueue).toHaveBeenCalledWith('strava', 'user-1', 'session-1');
  });
  it('does not expose internal enqueue errors', async () => {
    mocks.enqueue.mockRejectedValue(new Error('postgres credentials at secret internal endpoint'));
    expect(await integrationMutations.syncSessionToIntegration(null, args, ctx)).toMatchObject({
      state: 'FAILED',
      error: 'Export failed',
    });
  });
  it('queries only the signed-in user’s durable export', async () => {
    mocks.status.mockResolvedValue(null);
    expect(await integrationQueries.sessionIntegrationExport(null, args, ctx)).toBeNull();
    expect(mocks.status).toHaveBeenCalledWith('user-1', 'strava', 'session-1');
  });
  it('finalizes only the current climber after checking access', async () => {
    expect(await integrationMutations.finalizeIntegrationSession(null, args, ctx)).toBe(true);
    expect(mocks.access).toHaveBeenCalledWith('session-1', 'user-1');
    expect(mocks.finalize).toHaveBeenCalledWith('session-1', 'user-1');
  });
  it('propagates finalization failure so the client does not mark it complete', async () => {
    mocks.finalize.mockRejectedValue(new Error('queue unavailable'));
    await expect(integrationMutations.finalizeIntegrationSession(null, args, ctx)).rejects.toThrow('queue unavailable');
  });
  it('acknowledges permanently ineligible session ends without queueing', async () => {
    mocks.access.mockRejectedValue(new PersonalSessionExportError('Session not found or access denied'));
    expect(await integrationMutations.finalizeIntegrationSession(null, args, ctx)).toBe(false);
    expect(mocks.finalize).not.toHaveBeenCalled();
  });
  it('acknowledges sessions with no personal exportable climbs', async () => {
    mocks.finalize.mockRejectedValue(new PersonalSessionExportError('No exportable climbs in this session'));
    expect(await integrationMutations.finalizeIntegrationSession(null, args, ctx)).toBe(false);
  });
  it('retains finalization intent when session end has not been committed', async () => {
    mocks.access.mockRejectedValue(new PersonalSessionExportError('Session has not ended yet', true));
    await expect(integrationMutations.finalizeIntegrationSession(null, args, ctx)).rejects.toThrow('not ended yet');
  });
});
