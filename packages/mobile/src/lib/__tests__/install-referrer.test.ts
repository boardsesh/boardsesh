import { grantAnalyticsForTest } from '../../../test/consent-fixture';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const preferenceStore = vi.hoisted(() => ({
  values: new Map<string, unknown>(),
}));
const analytics = vi.hoisted(() => ({ track: vi.fn(), setPersonProperties: vi.fn() }));

vi.mock('../preference-store', () => ({
  getPreference: vi.fn(async (key: string) => preferenceStore.values.get(key) ?? null),
  setPreference: vi.fn(async (key: string, value: unknown) => {
    preferenceStore.values.set(key, value);
  }),
}));
vi.mock('../analytics', () => ({ track: analytics.track, setPersonProperties: analytics.setPersonProperties }));
vi.mock('../error-reporting', () => ({ reportError: vi.fn() }));
// Every test drives maybeFetchAndAttachInstallReferrer via its injectable
// `fetchNative` param, so the native module itself is never exercised — but
// install-referrer.ts still imports it at module scope (for the default
// param), and the real module transitively calls expo-modules-core's
// requireOptionalNativeModule, which can't resolve under vitest's node env.
vi.mock('../../../modules/install-referrer/src/index', () => ({ installReferrerNative: null }));

import {
  INSTALL_ATTRIBUTED_EVENT,
  classifyInstallChannel,
  maybeFetchAndAttachInstallReferrer,
  parseInstallReferrer,
  resetInstallReferrerFetchInFlightForTests,
} from '../install-referrer';
import { getPreference, setPreference } from '../preference-store';
import { reportError } from '../error-reporting';

const getPreferenceMock = vi.mocked(getPreference);
const setPreferenceMock = vi.mocked(setPreference);
const reportErrorMock = vi.mocked(reportError);

beforeEach(() => {
  grantAnalyticsForTest();
  preferenceStore.values.clear();
  analytics.track.mockClear();
  analytics.setPersonProperties.mockClear();
  getPreferenceMock.mockClear();
  setPreferenceMock.mockClear();
  reportErrorMock.mockClear();
  resetInstallReferrerFetchInFlightForTests();
});

describe('parseInstallReferrer', () => {
  it('extracts utm_source/medium/campaign and preserves the raw string', () => {
    const parsed = parseInstallReferrer('utm_source=google&utm_medium=cpc&utm_campaign=spring_sale');

    expect(parsed).toEqual({
      raw: 'utm_source=google&utm_medium=cpc&utm_campaign=spring_sale',
      source: 'google',
      medium: 'cpc',
      campaign: 'spring_sale',
    });
  });

  it('resolves missing params to null', () => {
    const parsed = parseInstallReferrer('');

    expect(parsed).toEqual({ raw: '', source: null, medium: null, campaign: null });
  });

  it('round-trips an unrecognized param inside `raw` without dropping it', () => {
    const raw = 'utm_source=google&gclid=abc123';
    const parsed = parseInstallReferrer(raw);

    expect(parsed.raw).toBe(raw);
    expect(parsed.source).toBe('google');
  });

  it('decodes URL-encoded params for the parsed fields but preserves raw verbatim', () => {
    // URLSearchParams treats a literal `+` as a space (application/x-www-form-
    // urlencoded convention) and decodes %XX escapes for the parsed fields —
    // intentional, since that's the correct decoding of a query string. `raw`
    // stays untouched either way, so nothing is lost if that divergence ever
    // matters downstream.
    const raw = 'utm_campaign=spring+sale&utm_source=go%20ogle';
    const parsed = parseInstallReferrer(raw);

    expect(parsed.raw).toBe(raw);
    expect(parsed.campaign).toBe('spring sale');
    expect(parsed.source).toBe('go ogle');
  });
});

describe('classifyInstallChannel', () => {
  it('reads Play organic installs as organic', () => {
    expect(classifyInstallChannel(parseInstallReferrer('utm_source=google-play&utm_medium=organic'))).toBe('organic');
    expect(classifyInstallChannel(parseInstallReferrer('utm_source=google&utm_medium=organic'))).toBe('organic');
  });

  it('reads organic in any letter case', () => {
    expect(classifyInstallChannel(parseInstallReferrer('utm_source=google-play&utm_medium=Organic'))).toBe('organic');
    expect(classifyInstallChannel(parseInstallReferrer('utm_medium=ORGANIC'))).toBe('organic');
  });

  it('reads a tagged link as a campaign', () => {
    expect(classifyInstallChannel(parseInstallReferrer('utm_source=gym&utm_medium=qr&utm_campaign=pilot'))).toBe(
      'campaign',
    );
    expect(classifyInstallChannel(parseInstallReferrer('utm_campaign=pilot'))).toBe('campaign');
  });

  it('reads an empty or Play "(not set)" referrer as unknown', () => {
    expect(classifyInstallChannel(parseInstallReferrer(''))).toBe('unknown');
    expect(classifyInstallChannel(parseInstallReferrer('utm_source=(not%20set)&utm_medium=(not%20set)'))).toBe(
      'unknown',
    );
  });
});

describe('maybeFetchAndAttachInstallReferrer', () => {
  it('fetches once, marks the flag, and attaches parsed referrer data', async () => {
    const fetchNative = vi.fn(async () => ({
      installReferrer: 'utm_source=google&utm_medium=cpc&utm_campaign=spring_sale',
      referrerClickTimestampSeconds: 100,
      installBeginTimestampSeconds: 200,
    }));

    await maybeFetchAndAttachInstallReferrer(fetchNative);

    expect(fetchNative).toHaveBeenCalledTimes(1);
    expect(setPreferenceMock).toHaveBeenCalledWith('installReferrerFetched', true);
    expect(analytics.setPersonProperties).toHaveBeenCalledWith(undefined, {
      install_referrer_raw: 'utm_source=google&utm_medium=cpc&utm_campaign=spring_sale',
      install_source: 'google',
      install_medium: 'cpc',
      install_campaign: 'spring_sale',
      install_click_timestamp: 100,
      install_begin_timestamp: 200,
      install_channel: 'campaign',
    });
    expect(analytics.track).toHaveBeenCalledWith(INSTALL_ATTRIBUTED_EVENT, {
      install_source: 'google',
      install_medium: 'cpc',
      install_campaign: 'spring_sale',
      install_channel: 'campaign',
    });
  });

  it('writes person properties but does NOT fire Install Attributed for an organic install (no utm params)', async () => {
    const fetchNative = vi.fn(async () => ({
      installReferrer: '',
      referrerClickTimestampSeconds: 0,
      installBeginTimestampSeconds: 300,
    }));

    await maybeFetchAndAttachInstallReferrer(fetchNative);

    expect(analytics.setPersonProperties).toHaveBeenCalledWith(undefined, {
      install_referrer_raw: '',
      install_source: null,
      install_medium: null,
      install_campaign: null,
      install_click_timestamp: 0,
      install_begin_timestamp: 300,
      install_channel: 'unknown',
    });
    expect(analytics.track).not.toHaveBeenCalled();
  });

  // #5653: Play stamps organic installs with utm_* too, so Install Attributed
  // fires for them. The event keeps firing (history stays comparable) but
  // must say the install was organic.
  it('labels a Play organic install as organic on both the event and the person', async () => {
    const fetchNative = vi.fn(async () => ({
      installReferrer: 'utm_source=google-play&utm_medium=organic',
      referrerClickTimestampSeconds: 0,
      installBeginTimestampSeconds: 400,
    }));

    await maybeFetchAndAttachInstallReferrer(fetchNative);

    expect(analytics.setPersonProperties).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ install_source: 'google-play', install_channel: 'organic' }),
    );
    expect(analytics.track).toHaveBeenCalledWith(INSTALL_ATTRIBUTED_EVENT, {
      install_source: 'google-play',
      install_medium: 'organic',
      install_campaign: null,
      install_channel: 'organic',
    });
  });

  it('ignores a concurrent overlapping call — only the first invocation reaches fetchNative', async () => {
    let resolveFetch: (() => void) | undefined;
    const fetchNative = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          resolveFetch = () => resolve(null);
        }),
    );

    const first = maybeFetchAndAttachInstallReferrer(fetchNative);
    // Give the first call's getPreference() microtask a chance to resolve and
    // set fetchInFlight before the second call starts, mirroring a real
    // remount racing the first mount's in-flight fetch.
    await Promise.resolve();
    const second = maybeFetchAndAttachInstallReferrer(fetchNative);

    resolveFetch?.();
    await Promise.all([first, second]);

    expect(fetchNative).toHaveBeenCalledTimes(1);
  });

  it('skips the native call entirely once already fetched', async () => {
    preferenceStore.values.set('installReferrerFetched', true);
    const fetchNative = vi.fn(async () => null);

    await maybeFetchAndAttachInstallReferrer(fetchNative);

    expect(fetchNative).not.toHaveBeenCalled();
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('marks the flag fetched but attaches nothing when the native call resolves null', async () => {
    const fetchNative = vi.fn(async () => null);

    await maybeFetchAndAttachInstallReferrer(fetchNative);

    expect(setPreferenceMock).toHaveBeenCalledWith('installReferrerFetched', true);
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('never throws when the native call rejects, reports the error, and leaves the flag unset so the next launch retries', async () => {
    const rejection = new Error('SERVICE_UNAVAILABLE');
    const fetchNative = vi.fn(async () => {
      throw rejection;
    });

    await expect(maybeFetchAndAttachInstallReferrer(fetchNative)).resolves.toBeUndefined();

    expect(setPreferenceMock).not.toHaveBeenCalled();
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
    expect(analytics.track).not.toHaveBeenCalled();
    expect(reportErrorMock).toHaveBeenCalledWith(rejection);

    // The flag was never set, so a second call (the next launch) actually
    // re-invokes fetchNative instead of short-circuiting like the
    // already-fetched case above.
    await maybeFetchAndAttachInstallReferrer(fetchNative);
    expect(fetchNative).toHaveBeenCalledTimes(2);
  });

  it('never throws when setPreference rejects after a successful fetch, reports the error, and leaves the flag unset so the next launch retries', async () => {
    const rejection = new Error('AsyncStorage write failed');
    setPreferenceMock.mockRejectedValueOnce(rejection);
    const fetchNative = vi.fn(async () => ({
      installReferrer: 'utm_source=google',
      referrerClickTimestampSeconds: 100,
      installBeginTimestampSeconds: 200,
    }));

    await expect(maybeFetchAndAttachInstallReferrer(fetchNative)).resolves.toBeUndefined();

    expect(fetchNative).toHaveBeenCalledTimes(1);
    // The flag write itself is what rejected, so the attribution attach steps
    // after it never run — the failed write is the reported error, not a
    // downstream side effect.
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
    expect(analytics.track).not.toHaveBeenCalled();
    expect(reportErrorMock).toHaveBeenCalledWith(rejection);
  });

  it('never throws when getPreference itself rejects, reports the error, and never reaches fetchNative', async () => {
    const rejection = new Error('AsyncStorage unavailable');
    getPreferenceMock.mockRejectedValueOnce(rejection);
    const fetchNative = vi.fn(async () => null);

    await expect(maybeFetchAndAttachInstallReferrer(fetchNative)).resolves.toBeUndefined();

    expect(fetchNative).not.toHaveBeenCalled();
    expect(setPreferenceMock).not.toHaveBeenCalled();
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
    expect(analytics.track).not.toHaveBeenCalled();
    expect(reportErrorMock).toHaveBeenCalledWith(rejection);
  });
});

it('reads nothing from Play before Allow, then reads and publishes once after a grant', async () => {
  const { updateConsentState, getConsentSnapshot } = await import('../consent-state');
  updateConsentState({ record: { ...getConsentSnapshot().record!, analytics: 'denied' } });
  const fetchNative = vi.fn(async () => ({
    installReferrer: 'utm_source=gym&utm_campaign=pilot',
    referrerClickTimestampSeconds: 100,
    installBeginTimestampSeconds: 200,
  }));
  await maybeFetchAndAttachInstallReferrer(fetchNative);
  // ePrivacy Art. 5(3): no read of the device-held referrer without consent.
  expect(fetchNative).not.toHaveBeenCalled();
  expect(getPreferenceMock).not.toHaveBeenCalled();
  expect(analytics.track).not.toHaveBeenCalled();
  expect(analytics.setPersonProperties).not.toHaveBeenCalled();
  expect(preferenceStore.values.has('installReferrerResult')).toBe(false);
  expect(preferenceStore.values.has('installReferrerFetched')).toBe(false);
  grantAnalyticsForTest();
  await maybeFetchAndAttachInstallReferrer(fetchNative);
  await maybeFetchAndAttachInstallReferrer(fetchNative);
  expect(fetchNative).toHaveBeenCalledOnce();
  expect(analytics.track).toHaveBeenCalledOnce();
  expect(analytics.setPersonProperties).toHaveBeenCalledOnce();
});
it('reads nothing from Play on the region default, then reads and publishes after an explicit Allow', async () => {
  const { updateConsentState, getConsentSnapshot } = await import('../consent-state');
  // Analytics is on (outside the prompt regions, confirmed this launch), but not by the climber's own Allow.
  updateConsentState({ record: { ...getConsentSnapshot().record!, basis: 'region_default' }, regionConfirmed: true });
  const fetchNative = vi.fn(async () => ({
    installReferrer: 'utm_source=gym&utm_campaign=pilot',
    referrerClickTimestampSeconds: 100,
    installBeginTimestampSeconds: 200,
  }));
  await maybeFetchAndAttachInstallReferrer(fetchNative);
  // Reading the referrer is attribution access in its own right (ePrivacy Art. 5(3)).
  expect(fetchNative).not.toHaveBeenCalled();
  expect(getPreferenceMock).not.toHaveBeenCalled();
  expect(preferenceStore.values.has('installReferrerFetched')).toBe(false);
  expect(analytics.track).not.toHaveBeenCalled();
  expect(analytics.setPersonProperties).not.toHaveBeenCalled();
  expect(preferenceStore.values.has('installReferrerPublished')).toBe(false);

  grantAnalyticsForTest();
  await maybeFetchAndAttachInstallReferrer(fetchNative);
  expect(analytics.track).toHaveBeenCalledOnce();
  expect(analytics.setPersonProperties).toHaveBeenCalledOnce();
});
it('a native referrer fetch finishing after withdrawal never publishes', async () => {
  let finishFetch:
    | ((result: {
        installReferrer: string;
        referrerClickTimestampSeconds: number;
        installBeginTimestampSeconds: number;
      }) => void)
    | undefined;
  const fetchNative = vi.fn(
    () =>
      new Promise<{
        installReferrer: string;
        referrerClickTimestampSeconds: number;
        installBeginTimestampSeconds: number;
      }>((resolve) => {
        finishFetch = resolve;
      }),
  );
  const fetching = maybeFetchAndAttachInstallReferrer(fetchNative);
  await vi.waitFor(() => expect(fetchNative).toHaveBeenCalledOnce());
  const { updateConsentState, getConsentSnapshot } = await import('../consent-state');
  updateConsentState({ record: { ...getConsentSnapshot().record!, analytics: 'denied' } });
  finishFetch?.({
    installReferrer: 'utm_source=gym',
    referrerClickTimestampSeconds: 100,
    installBeginTimestampSeconds: 200,
  });
  await fetching;
  expect(analytics.track).not.toHaveBeenCalled();
  expect(analytics.setPersonProperties).not.toHaveBeenCalled();
});
it('does not read the referrer when consent is withdrawn during the stored-flag read', async () => {
  const fetchNative = vi.fn(async () => ({
    installReferrer: 'utm_source=gym',
    referrerClickTimestampSeconds: 100,
    installBeginTimestampSeconds: 200,
  }));
  const { updateConsentState, getConsentSnapshot } = await import('../consent-state');
  getPreferenceMock.mockImplementationOnce(async () => {
    updateConsentState({ record: { ...getConsentSnapshot().record!, analytics: 'denied' } });
    return null;
  });
  await maybeFetchAndAttachInstallReferrer(fetchNative);
  expect(fetchNative).not.toHaveBeenCalled();
  expect(preferenceStore.values.has('installReferrerFetched')).toBe(false);
});

it('suggests an explicitly allowed Play invite with analytics offline without leaking names into raw analytics', async () => {
  const { updateConsentState } = await import('../consent-state');
  const { consumePlayInvite, installInvite } = await import('../referrals/play');
  updateConsentState({ sdkReady: false });
  const fetchNative = vi.fn(async () => ({
    installReferrer: 'utm_source=instagram&bse_ref=maya',
    referrerClickTimestampSeconds: 100,
    installBeginTimestampSeconds: Math.floor(Date.now() / 1000),
  }));
  await maybeFetchAndAttachInstallReferrer(fetchNative);
  expect(await installInvite('first')).toBe('maya');
  await consumePlayInvite('first');
  expect(await installInvite('second')).toBeNull();
  expect(analytics.setPersonProperties).not.toHaveBeenCalled();
  expect(analytics.track).not.toHaveBeenCalled();
  updateConsentState({ sdkReady: true });
  await maybeFetchAndAttachInstallReferrer(fetchNative);
  expect(fetchNative).toHaveBeenCalledOnce();
  expect(analytics.setPersonProperties).toHaveBeenCalledWith(
    undefined,
    expect.objectContaining({ install_referrer_raw: 'utm_source=instagram' }),
  );
});
