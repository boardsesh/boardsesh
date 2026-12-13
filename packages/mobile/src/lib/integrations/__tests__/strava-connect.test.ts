import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SHARED_EVENTS } from '@boardsesh/analytics';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  openAuthSessionAsync: vi.fn(),
  track: vi.fn(),
  reportHandledError: vi.fn(),
}));

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-web-browser', () => ({ openAuthSessionAsync: mocks.openAuthSessionAsync }));
vi.mock('../../analytics', () => ({ track: mocks.track }));
vi.mock('../../error-reporting', () => ({ reportHandledError: mocks.reportHandledError }));
vi.mock('../../env', () => ({ BACKEND_URL: 'https://api.example.test' }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));

import { connectStrava, isIntegrationFullError, readConnectRedirect } from '../strava';

const REDIRECT = 'com.boardsesh.app://integrations/strava';

/** The shape graphql-request throws for a coded GraphQL error. */
function clientError(code: string) {
  return Object.assign(new Error('Integration beta is full'), {
    response: { errors: [{ message: 'Integration beta is full', extensions: { code } }] },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockResolvedValue({ createIntegrationOAuthHandoff: 'handoff-1' });
});

describe('readConnectRedirect', () => {
  it('reads a landed connection', () => {
    expect(readConnectRedirect(`${REDIRECT}?status=connected`)).toBe('connected');
  });

  it('reads the capacity refusal as full', () => {
    expect(readConnectRedirect(`${REDIRECT}?status=error&reason=capacity_full`)).toBe('full');
  });

  it('reads any other error as an error', () => {
    expect(readConnectRedirect(`${REDIRECT}?status=error&reason=exchange_failed`)).toBe('error');
    expect(readConnectRedirect(`${REDIRECT}?status=error&reason=persist_failed`)).toBe('error');
    expect(readConnectRedirect('not a url')).toBe('error');
  });
});

describe('isIntegrationFullError', () => {
  it('reads the code off a raw graphql-request error', () => {
    expect(isIntegrationFullError(clientError('INTEGRATION_FULL'))).toBe(true);
  });

  it('reads the code a GraphQLOperationError lifted onto itself', () => {
    expect(isIntegrationFullError({ extensions: { code: 'INTEGRATION_FULL' } })).toBe(true);
  });

  it('ignores other codes and non-errors', () => {
    expect(isIntegrationFullError(clientError('UNAUTHENTICATED'))).toBe(false);
    expect(isIntegrationFullError(new Error('offline'))).toBe(false);
    expect(isIntegrationFullError(null)).toBe(false);
  });
});

describe('connectStrava', () => {
  it('returns connected and tracks where the climber connected from', async () => {
    mocks.openAuthSessionAsync.mockResolvedValue({ type: 'success', url: `${REDIRECT}?status=connected` });
    await expect(connectStrava('session_summary')).resolves.toBe('connected');
    expect(mocks.track).toHaveBeenCalledWith(SHARED_EVENTS.IntegrationConnected, {
      integration: 'strava',
      source: 'session_summary',
    });
    expect(mocks.openAuthSessionAsync).toHaveBeenCalledWith(
      'https://api.example.test/integrations/strava/start?handoff=handoff-1',
      REDIRECT,
    );
  });

  it('asks the server to turn automatic uploads on, because every connect surface says so', async () => {
    mocks.openAuthSessionAsync.mockResolvedValue({ type: 'success', url: `${REDIRECT}?status=connected` });
    await connectStrava('settings');
    expect(mocks.request).toHaveBeenCalledWith(expect.anything(), { provider: 'STRAVA', autoSyncOnConnect: true });
  });

  it('maps the handoff refusal INTEGRATION_FULL to full without reporting it', async () => {
    mocks.request.mockRejectedValue(clientError('INTEGRATION_FULL'));
    await expect(connectStrava('settings')).resolves.toBe('full');
    expect(mocks.openAuthSessionAsync).not.toHaveBeenCalled();
    expect(mocks.reportHandledError).not.toHaveBeenCalled();
    expect(mocks.track).toHaveBeenCalledWith(SHARED_EVENTS.IntegrationConnectFailed, {
      integration: 'strava',
      source: 'settings',
      reason: 'full',
    });
  });

  it('maps the capacity_full redirect to full without reporting it', async () => {
    mocks.openAuthSessionAsync.mockResolvedValue({
      type: 'success',
      url: `${REDIRECT}?status=error&reason=capacity_full`,
    });
    await expect(connectStrava('session_summary')).resolves.toBe('full');
    expect(mocks.reportHandledError).not.toHaveBeenCalled();
  });

  it('reports a handoff that failed for any other reason', async () => {
    mocks.request.mockRejectedValue(new Error('offline'));
    await expect(connectStrava('session_summary')).resolves.toBe('error');
    expect(mocks.reportHandledError).toHaveBeenCalledTimes(1);
  });

  it('returns cancelled when the climber closes the browser', async () => {
    mocks.openAuthSessionAsync.mockResolvedValue({ type: 'cancel' });
    await expect(connectStrava('session_summary')).resolves.toBe('cancelled');
    expect(mocks.track).toHaveBeenCalledWith(SHARED_EVENTS.IntegrationConnectFailed, {
      integration: 'strava',
      source: 'session_summary',
      reason: 'cancelled',
    });
  });
});
