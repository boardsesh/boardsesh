// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Answer = { isOn: boolean; hasDetail: boolean };
const { app } = vi.hoisted(() => ({
  app: {
    generation: 1,
    isOffline: false,
    server: { isOn: true, hasDetail: false } as Answer,
    isDown: false,
    /** What the climber answers to the question, or what happens meanwhile. */
    onConfirm: (): boolean | Promise<boolean> => true,
    asked: [] as string[],
    toasts: [] as string[],
    /** In the order in which it happened, on the phone and at the server. */
    happened: [] as string[],
    /** How often the marks on the crew rings went. */
    marksForgotten: 0,
    /** Holds the next change back until the test lets it go. */
    gate: null as Promise<void> | null,
  },
}));
const reach = async (what: string) => {
  app.happened.push(`server ${what}`);
  await app.gate;
  if (app.isDown) {
    throw new Error('no answer');
  }
};
vi.mock('react-i18next', async () => (await import('../../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.generation }));
vi.mock('../../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === app.generation,
}));
vi.mock('../../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../../lib/crew-rings-memory', () => ({ forgetCrewRingMarks: () => (app.marksForgotten += 1) }));
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../../lib/video-watches/video-watches', () => ({
  videoWatches: {
    setOff: (isOff: boolean) => app.happened.push(isOff ? 'phone off' : 'phone on'),
    empty: () => app.happened.push('phone empty'),
  },
  askWatchHistory: async () => {
    if (app.isDown) {
      throw new Error('no answer');
    }
    return { ...app.server };
  },
}));
vi.mock('../../../../lib/video-watches/watch-requests', () => ({
  setWatchHistory: async (isOn: boolean) => {
    await reach(isOn ? 'on' : 'off');
    app.server = { ...app.server, isOn };
    return isOn;
  },
  clearWatched: () => reach('clear'),
}));
vi.mock('../../../../providers/dialog-provider', () => ({
  useConfirm: () => async (question: { title: string; message: string }) => {
    app.asked.push(`${question.title} ${question.message}`);
    return app.onConfirm();
  },
}));
vi.mock('../../../../providers/toast-provider', () => ({
  useToast: () => ({ showToast: (message: string) => app.toasts.push(message) }),
}));

import { reactI18next } from '../../../video-post/__tests__/english';
import type { SettingsTranslate } from '../../root/settings-pages';
import { useWatching } from '../use-watching';
import { buildWatchingSection } from '../watching-section';

const { t: english } = reactI18next.useTranslation('common');
const t: SettingsTranslate = (key) => english(key);
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
let client: QueryClient;
let page: { current: ReturnType<typeof useWatching> };

const section = () => buildWatchingSection(t, page.current);
const row = (key: string) => section().rows.find((each) => each.key === key);
function toggle() {
  const found = row('watchHistory');
  if (found?.kind !== 'toggle') {
    throw new Error('no switch');
  }
  return found;
}
function clearButton() {
  const found = row('clearWatched');
  return found?.kind === 'button' ? found : null;
}
/** Opens the page, and waits for the switch unless there will be none. */
async function open(isThere = true) {
  const { result, rerender } = renderHook(() => useWatching(true), { wrapper });
  page = result;
  if (isThere) {
    await waitFor(() => expect(row('watchHistory')).toBeDefined());
  }
  app.happened = [];
  return rerender;
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  Object.assign(app, {
    generation: 1,
    isOffline: false,
    server: { isOn: true, hasDetail: false },
    isDown: false,
    onConfirm: () => true,
    asked: [],
    toasts: [],
    happened: [],
    marksForgotten: 0,
    gate: null,
  });
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe('Settings › Videos, what they watched', () => {
  it('says what is kept, and does not ask for more', async () => {
    await open();
    expect(toggle()).toMatchObject({ label: 'Remember what I watched', value: true, disabled: false });
    expect(section().footer).toBe(
      'So we can show you videos you haven’t seen yet. Nobody else can see what you watched. ' +
        'We keep which videos you watched and when. We don’t keep how you watched them.',
    );
    app.server.hasDetail = true;
    await act(() => client.refetchQueries());
    await waitFor(() => expect(section().footer).toContain('We also keep how you watched'));
    expect(section().footer).not.toContain('We don’t keep');
  });

  it('tells the phone when it is off already, and then has nothing to clear', async () => {
    app.server.isOn = false;
    const { result } = renderHook(() => useWatching(true), { wrapper });
    page = result;
    await waitFor(() => expect(toggle().value).toBe(false));
    expect(app.happened).toEqual(['phone off']);
    expect(clearButton()).toBeNull();
    expect(section().footer).toContain('While this is off, we don’t remember which videos you watch.');
  });

  it('says that off also clears, and changes nothing when they then say no', async () => {
    let answer: (isSure: boolean) => void = () => {};
    app.onConfirm = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await open();
    act(() => toggle().onValueChange(false));
    expect(app.asked).toEqual([
      'Stop remembering what you watched? This also clears what we remember now. You can turn it on again anytime.',
    ]);
    // The native switch has moved already, and comes back only when this does.
    expect(toggle()).toMatchObject({ value: false, disabled: true });
    expect(section().footer).toContain('We keep which videos');
    await act(async () => answer(false));
    expect(toggle()).toMatchObject({ value: true, disabled: false });
    expect(app.happened).toEqual([]);
  });

  it('stops this phone before it asks the server', async () => {
    await open();
    await act(async () => toggle().onValueChange(false));
    await waitFor(() => expect(toggle()).toMatchObject({ value: false, disabled: false }));
    expect(app.happened.slice(0, 2)).toEqual(['phone off', 'server off']);
    expect(app.marksForgotten).toBe(1);
    expect(app.toasts).toEqual([]);
  });

  it('is on again on the phone and on the page when off could not be saved, and says so', async () => {
    await open();
    app.isDown = true;
    await act(async () => toggle().onValueChange(false));
    expect(app.happened).toEqual(['phone off', 'server off', 'phone on']);
    expect(toggle().value).toBe(true);
    expect(app.toasts).toEqual(['That didn’t save. Try again.']);
  });

  it('goes on without a question, and keeps nothing before the server has it on', async () => {
    app.server.isOn = false;
    await open();
    app.isDown = true;
    await act(async () => toggle().onValueChange(true));
    expect(app.happened).toEqual(['server on']);
    expect(toggle().value).toBe(false);
    app.isDown = false;
    await act(async () => toggle().onValueChange(true));
    await waitFor(() => expect(toggle().value).toBe(true));
    expect(app.asked).toEqual([]);
    expect(app.happened.slice(0, 3)).toEqual(['server on', 'server on', 'phone on']);
  });

  it('clears the phone and then the account, once they are sure, and says when it is done', async () => {
    app.onConfirm = () => false;
    await open();
    await act(async () => clearButton()?.onPress());
    expect(app.happened).toEqual([]);

    app.onConfirm = () => true;
    let letGo: () => void = () => {};
    app.gate = new Promise((resolve) => {
      letGo = resolve;
    });
    await act(async () => clearButton()?.onPress());
    expect(app.asked[1]).toBe(
      'Clear what you watched? We forget every video you’ve watched up to now. You can’t undo this.',
    );
    expect(app.happened).toEqual(['phone empty', 'server clear']);
    expect(app.marksForgotten).toBe(1);
    expect(clearButton()).toMatchObject({ loading: true, disabled: true });
    expect(toggle().disabled).toBe(true);
    expect(app.toasts).toEqual([]);
    await act(async () => letGo());
    expect(app.toasts).toEqual(['What you watched is cleared.']);
    expect(clearButton()).toMatchObject({ loading: false, disabled: false });
  });

  it('never says it is cleared when it is not', async () => {
    await open();
    app.isDown = true;
    await act(async () => clearButton()?.onPress());
    expect(app.toasts).toEqual(['That didn’t clear. Try again.']);
  });

  it('changes nothing for the next account when the first one leaves behind the question', async () => {
    app.onConfirm = () => {
      app.generation = 2;
      return true;
    };
    await open();
    // The next account's own answer may arrive meanwhile, and says "phone on".
    const changes = () => app.happened.filter((what) => what !== 'phone on');
    const [off, clear] = [toggle().onValueChange, clearButton()?.onPress];
    await act(async () => off(false));
    expect(changes()).toEqual([]);
    app.generation = 1;
    await act(async () => clear?.());
    expect(changes()).toEqual([]);
    expect(app.asked).toHaveLength(2);
  });

  it('never shows one account’s answer to the next', async () => {
    const rerender = await open();
    app.generation = 2;
    app.isDown = true;
    rerender();
    expect(row('watchHistory')).toBeUndefined();
  });

  it('shows the last answer without a signal, and says why it can not change', async () => {
    const rerender = await open();
    app.isOffline = true;
    rerender();
    expect(toggle()).toMatchObject({ disabled: true, disabledReason: 'Connect to change this.' });
    expect(clearButton()?.disabled).toBe(true);
  });

  it('has a state for asking, for no signal ever and for no answer', async () => {
    expect(buildWatchingSection(t, { kind: 'loading' }).rows).toMatchObject([
      { label: 'Remember what I watched', busy: true },
    ]);
    Object.assign(app, { isDown: true, isOffline: true });
    const rerender = await open(false);
    expect(section().rows).toMatchObject([{ kind: 'value', subtitle: 'Connect to change this.' }]);
    app.isOffline = false;
    rerender();
    await waitFor(() => expect(row('watchHistoryRetry')).toBeDefined());
    expect(row('watchHistoryFailed')).toMatchObject({ subtitle: 'This didn’t load.' });
    app.isDown = false;
    const retry = row('watchHistoryRetry');
    act(() => {
      if (retry?.kind === 'button') {
        retry.onPress();
      }
    });
    await waitFor(() => expect(toggle().value).toBe(true));
  });
});
