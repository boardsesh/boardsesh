import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  __resetPartnerRegistrationFlagForTests,
  isPartnerRegistrationOpen,
  logPartnerRegistrationStateAtBoot,
  PARTNER_REGISTRATION_ACCIDENTAL_PAUSE_LOG_INTERVAL_MS,
  PARTNER_REGISTRATION_FLAG,
  resolvePartnerRegistration,
} from '../services/partner-registration-flag';
import { SYSTEM_SERVER_FLAG_CACHE_MS } from '../services/system-server-flag';
import { logger } from '../utils/logger';

/**
 * The `developer-registration` pause (services/partner-registration-flag.ts):
 * fails closed in `open`, says out loud when a pause nobody chose happens, and
 * is never asked in `allowlist`.
 */

const PROJECT_KEY = 'phc_registration_flag_test';
const environment = { POSTHOG_PROJECT_KEY: PROJECT_KEY };

function flagsAnswer(flags: Record<string, { enabled: boolean }>): Response {
  return new Response(JSON.stringify({ flags, errorsWhileComputingFlags: false }), { status: 200 });
}

const fetchMock = vi.fn<(input: unknown, init?: RequestInit) => Promise<Response>>();
/** What the code under test logged, as (message, fields). */
const errorLines: Array<[string, unknown]> = [];
const infoLines: string[] = [];

beforeEach(() => {
  __resetPartnerRegistrationFlagForTests();
  fetchMock.mockReset();
  errorLines.length = 0;
  infoLines.length = 0;
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(logger, 'error').mockImplementation(((message: unknown, fields?: unknown) => {
    errorLines.push([String(message), fields]);
    return logger;
  }) as unknown as typeof logger.error);
  vi.spyOn(logger, 'info').mockImplementation(((message: unknown) => {
    infoLines.push(String(message));
    return logger;
  }) as unknown as typeof logger.info);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  __resetPartnerRegistrationFlagForTests();
});

function pauseErrors(): Array<[string, unknown]> {
  return errorLines.filter(([message]) => message.includes('reads as paused'));
}

describe('in open mode', () => {
  it('opens on PostHog yes, and a deliberate PostHog no pauses without an error', async () => {
    fetchMock.mockResolvedValueOnce(flagsAnswer({ [PARTNER_REGISTRATION_FLAG]: { enabled: true } }));
    expect(await resolvePartnerRegistration('open', environment)).toEqual({ enabled: true, source: 'posthog' });
    const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as Record<string, unknown>;
    expect(request).toMatchObject({ distinct_id: `system:${PARTNER_REGISTRATION_FLAG}` });

    __resetPartnerRegistrationFlagForTests();
    fetchMock.mockResolvedValueOnce(flagsAnswer({ [PARTNER_REGISTRATION_FLAG]: { enabled: false } }));
    expect(await isPartnerRegistrationOpen('open', environment)).toBe(false);
    expect(pauseErrors()).toEqual([]);
  });

  it.each([
    [
      'flag-missing',
      (): void => {
        fetchMock.mockResolvedValue(flagsAnswer({}));
      },
      environment,
      /has no developer-registration flag/,
    ],
    [
      'no-answer',
      (): void => {
        fetchMock.mockResolvedValue(new Response('', { status: 503 }));
      },
      environment,
      /did not answer/,
    ],
    ['no-api-key', (): void => undefined, {}, /no PostHog project key \(POSTHOG_PROJECT_KEY\)/],
    [
      'invalid-host',
      (): void => undefined,
      { ...environment, POSTHOG_HOST: 'http://flags.example.test' },
      /POSTHOG_HOST is not an https URL/,
    ],
  ] as const)(
    'reads %s as paused and logs one error that names the cause',
    async (source, arrange, flagEnvironment, cause) => {
      arrange();
      expect(await resolvePartnerRegistration('open', flagEnvironment)).toEqual({ enabled: false, source });
      expect(await isPartnerRegistrationOpen('open', flagEnvironment)).toBe(false);
      expect(pauseErrors()).toHaveLength(1);
      const [message, fields] = pauseErrors()[0];
      expect(message).toMatch(cause);
      // The Error is what the Sentry transport forwards.
      expect(fields).toEqual({ source, error: expect.any(Error) });
      // Never a key or a host in the line.
      expect(JSON.stringify(pauseErrors())).not.toContain(PROJECT_KEY);
      expect(String((fields as { error: Error }).error.message)).not.toContain(PROJECT_KEY);
    },
  );

  it('logs an accidental pause at most once an hour per replica', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-02T10:00:00Z'));
    fetchMock.mockResolvedValue(flagsAnswer({}));
    for (let call = 0; call < 3; call += 1) {
      await isPartnerRegistrationOpen('open', environment);
    }
    vi.setSystemTime(Date.now() + SYSTEM_SERVER_FLAG_CACHE_MS + 1);
    await isPartnerRegistrationOpen('open', environment);
    expect(pauseErrors()).toHaveLength(1);
    vi.setSystemTime(Date.now() + PARTNER_REGISTRATION_ACCIDENTAL_PAUSE_LOG_INTERVAL_MS);
    await isPartnerRegistrationOpen('open', environment);
    expect(pauseErrors()).toHaveLength(2);
  });

  it('lets the environment decide first, in either direction, without asking PostHog', async () => {
    expect(
      await isPartnerRegistrationOpen('open', {
        ...environment,
        FEATURE_FLAG_OVERRIDES: `${PARTNER_REGISTRATION_FLAG}=false`,
      }),
    ).toBe(false);
    expect(await isPartnerRegistrationOpen('open', { FEATURE_FLAG_OVERRIDES: PARTNER_REGISTRATION_FLAG })).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(pauseErrors()).toEqual([]);
  });
});

describe('in allowlist mode', () => {
  it('never asks PostHog, and only an explicit override pauses', async () => {
    expect(await isPartnerRegistrationOpen('allowlist', environment)).toBe(true);
    expect(
      await isPartnerRegistrationOpen('allowlist', {
        ...environment,
        FEATURE_FLAG_OVERRIDES: `${PARTNER_REGISTRATION_FLAG}=false`,
      }),
    ).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(pauseErrors()).toEqual([]);
  });
});

describe('at boot', () => {
  it('logs the state registration starts in, and an error when the pause is accidental', async () => {
    fetchMock.mockResolvedValue(flagsAnswer({}));
    await logPartnerRegistrationStateAtBoot({ ...environment, PARTNER_OAUTH_MODE: 'open' });
    expect(infoLines).toContain(
      '[PartnerRegistration] At boot, new app registration is paused (mode open, from flag-missing)',
    );
    expect(pauseErrors()).toHaveLength(1);
  });

  it('says open in allowlist without asking PostHog, and says nothing while partner OAuth is off', async () => {
    await logPartnerRegistrationStateAtBoot({ ...environment, PARTNER_OAUTH_MODE: 'allowlist' });
    expect(infoLines).toEqual([
      '[PartnerRegistration] At boot, new app registration is open (mode allowlist, from the invite list and overrides)',
    ]);
    await logPartnerRegistrationStateAtBoot({ ...environment, PARTNER_OAUTH_MODE: 'off' });
    expect(infoLines).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
