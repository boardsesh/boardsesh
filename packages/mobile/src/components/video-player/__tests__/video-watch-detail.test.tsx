// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONSENT_COPY_VERSION,
  createRegionDefaultConsent,
  WATCH_DETAIL_COPY_VERSION,
  type ConsentRecord,
} from '@boardsesh/consent';
import type { Look } from '../../../lib/video-watches/watch-look';

// From the consent text to what the server gets: the real coordinator, look, queue and requests, with a pretend
// server that has the accounts' answers and the text each of them was given to.

type Answer = ConsentRecord & { copyVersion?: number };
const { phone, server } = vi.hoisted(() => ({
  phone: {
    account: 'alex',
    generation: 1,
    kept: new Map<string, string>(),
    appState: new Set<(next: string) => void>(),
  },
  server: {
    answers: new Map<string, Answer>(),
    /** What it can't do right now, by the names in the documents. */
    fails: new Set<string>(),
    /** Holds the answers of one request back until the test lets them go. The server decides before that. */
    holds: null as { name: string; until: Promise<void> } | null,
    asked: [] as string[],
    got: [] as { from: string; looks: Look[] }[],
  },
}));
vi.mock('react-native', () => ({
  AppState: {
    addEventListener: (_name: string, listener: (next: string) => void) => {
      phone.appState.add(listener);
      return { remove: () => phone.appState.delete(listener) };
    },
  },
}));
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => phone.kept.get(key),
    set: (key: string, text: string) => void phone.kept.set(key, text),
    remove: (key: string) => phone.kept.delete(key),
  }),
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => phone.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
  getAuthToken: async () => `header.${btoa(JSON.stringify({ sub: phone.account }))}.signature`,
}));
vi.mock('../../../lib/consent-auth-invalidation', () => ({}));
vi.mock('../../../lib/preference-store', () => ({
  getPreference: async () => null,
  setPreference: async () => {},
  removePreference: async () => {},
}));
vi.mock('../../../lib/posthog-client', () => ({
  initializePosthogClient: async () => {},
  applyPosthogConsent: async () => {},
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => phone.generation }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: phone.account }) }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../video-post/use-climb-video-access', () => ({ useClimbVideoAccess: () => ({ canWatch: true }) }));
vi.mock('../../../lib/connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: false }),
  subscribeConnectivity: () => () => {},
}));
vi.mock('../../../lib/graphql/client', () => {
  function decide(name: string, from: string, sent: Record<string, unknown>) {
    const answer = server.answers.get(from) ?? null;
    switch (name) {
      case 'GetMyAnalyticsConsent':
        return { myAnalyticsConsent: answer };
      case 'SetAnalyticsConsent': {
        const input = sent.input as Answer;
        const saved = { ...input, decidedAt: `2026-12-25T12:00:0${server.asked.length % 10}.500Z` };
        server.answers.set(from, saved);
        return { setAnalyticsConsent: saved };
      }
      case 'VideoWatchHistory':
        return {
          videoWatchHistory: true,
          videoWatchDetail: answer?.analytics === 'granted' && (answer.copyVersion ?? 0) >= WATCH_DETAIL_COPY_VERSION,
        };
      default:
        server.got.push({ from, looks: sent.watches as Look[] });
        return {};
    }
  }
  const request = async (first: string | { document: string; variables?: Record<string, unknown> }) => {
    const { document, variables = {} } = typeof first === 'string' ? { document: first } : first;
    const name = /(?:query|mutation) (\w+)/.exec(document)?.[1] ?? '';
    server.asked.push(name);
    if (server.fails.has(name)) {
      throw new Error('Network request failed');
    }
    const answer = decide(name, phone.account, variables);
    if (server.holds?.name === name) {
      await server.holds.until;
    }
    return answer;
  };
  return { getHttpClient: () => ({ request }) };
});

import { getConsentSnapshot, invalidateConsentAccount, updateConsentState } from '../../../lib/consent-state';
import { createWatchLook, videoWatches } from '../../../lib/video-watches/video-watches';
import { decideAnalyticsConsent, getConsentCoordinator, initializeConsent } from '../../../providers/consent-provider';
import { VideoWatchRuntime } from '../VideoWatchRuntime';

const allow = (copyVersion?: number): Answer => ({
  analytics: 'granted',
  version: 1,
  // The same moment for everybody: that alone may not tell two accounts apart.
  decidedAt: '2026-10-08T12:00:00.123Z',
  source: 'ios',
  ...(copyVersion ? { copyVersion } : {}),
});
const settled = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));

let app: ReturnType<typeof render>;
/** What `ConsentGate` does when an account signs in. */
async function signsIn(account: string) {
  act(() => {
    Object.assign(phone, { account, generation: phone.generation + 1 });
    videoWatches.forget();
    invalidateConsentAccount();
    updateConsentState({ authSettled: true, accountId: account, flagsResolved: true });
    getConsentCoordinator()?.setAccount(account);
    app.rerender(<VideoWatchRuntime />);
  });
  await act(async () => getConsentCoordinator()?.sync());
  act(() => updateConsentState({ settled: true }));
  await settled();
}
/** They come back to the app, which has it ask for their answer again. */
const comesBack = () =>
  act(async () => {
    phone.appState.forEach((listener) => listener('active'));
    await getConsentCoordinator()?.sync();
  });
/** Holds the answers to one request back, also those that are asked for later. */
function holds(name: string) {
  let letGo = () => {};
  server.holds = { name, until: new Promise((resolve) => (letGo = () => resolve())) };
  return async () => {
    letGo();
    await settled();
  };
}
/** They watch two seconds of a video. */
async function watches(id: string, during: () => Promise<void> | void = () => {}) {
  const look = createWatchLook();
  look.arm(id, phone.generation);
  for (let at = 0; at <= 40; at += 1) {
    look.hear(at / 20, true, 1);
  }
  await during();
  look.did('putOnBoard');
  look.end();
}
/** What it kept of their looks before it sent them, and what the server then got. */
async function told() {
  const kept = phone.kept.get('looks') ?? '';
  videoWatches.flush();
  await settled();
  return {
    kept: kept.includes('watchedMs'),
    sent: server.got.flatMap(({ looks }) => looks.map((look) => look.watchedMs)),
  };
}
const NOTHING = { kept: false, sent: [undefined] };
const HOW = { kept: true, sent: [2000] };

beforeEach(async () => {
  phone.kept.clear();
  server.answers.clear();
  server.fails.clear();
  Object.assign(server, { holds: null, asked: [], got: [] });
  await initializeConsent();
  act(() => getConsentCoordinator()?.replaceLocalRecord(null));
  app = render(<VideoWatchRuntime />);
});
afterEach(() => {
  cleanup();
  updateConsentState({ regionConfirmed: false });
});

describe('how they watched stays off the phone and is never sent', () => {
  it('when they allowed a text that did not name it', async () => {
    server.answers.set('alex', allow());
    await signsIn('alex');
    expect(server.asked).toContain('VideoWatchHistory');
    await watches('one');
    expect(await told()).toEqual(NOTHING);
  });

  it('when analytics is only on because their region does not ask', async () => {
    await signsIn('alex');
    act(() => {
      getConsentCoordinator()?.replaceLocalRecord(createRegionDefaultConsent('ios'));
      updateConsentState({ settled: true, regionConfirmed: true });
    });
    await settled();
    // Another phone of theirs allows it, and this one hasn't heard: what the server says is not about this phone.
    server.answers.set('alex', allow(CONSENT_COPY_VERSION));
    act(() => phone.appState.forEach((listener) => listener('active')));
    await settled();
    expect(getConsentSnapshot().record?.basis).toBe('region_default');
    expect(server.asked).not.toContain('VideoWatchHistory');
    await watches('one');
    expect(await told()).toEqual(NOTHING);
  });

  it('when the server did not say, for want of a signal or because it is too old, until it does', async () => {
    server.answers.set('alex', allow(CONSENT_COPY_VERSION));
    server.fails.add('VideoWatchHistory');
    await signsIn('alex');
    await watches('one');
    expect(await told()).toEqual(NOTHING);
    server.fails.clear();
    await comesBack();
    await settled();
    server.got = [];
    await watches('two');
    expect(await told()).toEqual(HOW);
  });

  it('when what the server says is about the account before', async () => {
    server.answers.set('alex', allow(CONSENT_COPY_VERSION));
    server.answers.set('blake', allow());
    const letGo = holds('VideoWatchHistory');
    await signsIn('alex');
    server.holds = null;
    server.fails.add('VideoWatchHistory');
    await signsIn('blake');
    await letGo();
    await watches('one');
    expect(await told()).toEqual(NOTHING);
    expect(server.got.map(({ from }) => from)).toEqual(['blake']);
  });

  it('when what the server says is about an Allow from before a No', async () => {
    server.answers.set('alex', allow(CONSENT_COPY_VERSION));
    const letGo = holds('VideoWatchHistory');
    await signsIn('alex');
    await act(async () => decideAnalyticsConsent('denied', 'ios', CONSENT_COPY_VERSION));
    await letGo();
    await watches('one');
    expect(await told()).toEqual(NOTHING);
    // They allow it again next to a text without a number, and nobody can say anything about that one yet.
    server.fails.add('VideoWatchHistory');
    await act(async () => decideAnalyticsConsent('granted', 'ios'));
    await settled();
    server.got = [];
    await watches('two');
    expect(await told()).toEqual(NOTHING);
  });
});

describe('how they watched goes along', () => {
  it('when they allowed a text that named it, on any phone', async () => {
    server.answers.set('alex', allow(CONSENT_COPY_VERSION));
    await signsIn('alex');
    expect(server.asked.filter((name) => name === 'VideoWatchHistory')).toHaveLength(1);
    await watches('one');
    expect(await told()).toEqual(HOW);
  });

  it('from the moment they allow the new text on this phone, without another start', async () => {
    server.answers.set('alex', allow());
    await signsIn('alex');
    await act(async () => decideAnalyticsConsent('granted', 'ios', CONSENT_COPY_VERSION));
    await settled();
    await watches('one');
    expect(await told()).toEqual(HOW);
  });

  it('also while that Allow still waits for a signal', async () => {
    await signsIn('alex');
    server.fails.add('SetAnalyticsConsent').add('VideoWatchHistory');
    await act(async () => decideAnalyticsConsent('granted', 'ios', CONSENT_COPY_VERSION));
    await settled();
    await watches('one');
    expect(phone.kept.get('looks')).toContain('watchedMs');
  });

  it('after a glance at something else, though it is not known for a moment what they allow', async () => {
    server.answers.set('alex', allow(CONSENT_COPY_VERSION));
    await signsIn('alex');
    const seen: boolean[] = [];
    await watches('one', async () => {
      const letGo = holds('GetMyAnalyticsConsent');
      const isBack = comesBack();
      await settled();
      seen.push(getConsentSnapshot().accountResolved);
      await letGo();
      await isBack;
      seen.push(getConsentSnapshot().accountResolved);
    });
    expect(seen).toEqual([false, true]);
    expect(await told()).toEqual(HOW);
  });

  it('but not when the look ends in that moment', async () => {
    server.answers.set('alex', allow(CONSENT_COPY_VERSION));
    await signsIn('alex');
    const letGo = holds('GetMyAnalyticsConsent');
    let isBack: Promise<void> = Promise.resolve();
    await watches('one', async () => {
      isBack = comesBack();
      await settled();
    });
    await letGo();
    await isBack;
    expect(await told()).toEqual(NOTHING);
  });

  it('but not when another phone said no meanwhile', async () => {
    server.answers.set('alex', allow(CONSENT_COPY_VERSION));
    await signsIn('alex');
    await watches('one', async () => {
      server.answers.set('alex', { ...allow(), analytics: 'denied', decidedAt: '2026-12-25T11:00:00.000Z' });
      await comesBack();
      server.answers.set('alex', { ...allow(CONSENT_COPY_VERSION), decidedAt: '2026-12-25T11:30:00.000Z' });
      await comesBack();
      await settled();
    });
    expect(await told()).toEqual(NOTHING);
  });
});
