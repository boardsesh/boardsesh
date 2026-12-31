// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeOpenings } from '../../../lib/attempts/__tests__/fake-opening';
import { film } from '../../../lib/attempts/check-questions/__tests__/import';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Archive } from '../../../lib/attempts/use-archive';

// The video of a question and of the split editor (`CheckPlayer`, `ReviewTurns`): what plays, what is said when it
// doesn't, and that nothing comes over the network before they ask.

const phone = vi.hoisted(() => ({
  network: { type: 'wifi', details: null } as { type: string; details: null },
  fetchNetwork: vi.fn<() => Promise<object>>(),
  asked: [] as object[],
  /** What they say to the next questions, or will say. Without one, yes. */
  answers: [] as (boolean | Promise<boolean>)[],
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: phone.fetchNetwork,
    refresh: async () => phone.network,
    addEventListener: (hear: (network: object) => void) => {
      hear(phone.network);
      return () => {};
    },
  },
}));
vi.mock('../../../providers/dialog-provider', () => {
  const confirm = async (question: object) => {
    phone.asked.push(question);
    return phone.answers.shift() ?? true;
  };
  return { useConfirm: () => confirm };
});
vi.mock('../../attempts/use-attempt-picture', () => ({ useAttemptPicture: () => ({ source: null, key: 'still' }) }));
vi.mock('../../attempts/use-photo-access', () => {
  const access = { access: 'all', refresh: async () => 'all' };
  return { usePhotoAccess: () => access };
});
vi.mock('../../attempts/find-videos', () => ({ askForPhotos: async () => 'all', findVideo: async () => 'done' }));

import { cloudDownloads, closeCloudDownloads } from '../../../lib/attempts/cloud-downloads';
import { useSortingSource } from '../../your-videos/use-sorting-source';

const linked = (id: string, over: Partial<ReviewClip> = {}) =>
  film(id, 0, { link: 'here', version: 'first', sourceRevision: 1, durationMs: 12_000, ...over });
let phoneLibrary: { archive: Archive } & ReturnType<typeof fakeOpenings>;
const calls = () => phoneLibrary.asked.map(({ id, network }) => `${id} ${network}`);
const settled = () => act(async () => {});

beforeEach(() => {
  Object.assign(phone, { network: { type: 'wifi', details: null }, asked: [], answers: [] });
  phone.fetchNetwork.mockReset().mockImplementation(async () => phone.network);
  const { asked, openVideo } = fakeOpenings();
  const archive = { owner: 'me', current: () => true, uri: () => null, openVideo } as unknown as Archive;
  phoneLibrary = { archive, asked, openVideo };
});
afterEach(() => {
  cleanup();
  closeCloudDownloads(phoneLibrary.archive);
});

type Page = { clip?: ReviewClip; isWanted?: boolean; playbackMs?: number; splitRetry?: 'scan' | 'preview' };
async function open(first: Page = {}) {
  const hook = renderHook(
    ({ clip = linked('one'), isWanted = true, ...options }: Page) =>
      useSortingSource(phoneLibrary.archive, clip, { isWanted, kept: null, ...options }),
    { initialProps: first },
  );
  await settled();
  const notice = () => {
    const now = hook.result.current.notice;
    if (!now || now === 'loading') {
      throw new Error(`Nothing is said: ${now}`);
    }
    return now;
  };
  return {
    now: () => hook.result.current,
    notice,
    /** The button beside what is said. */
    press: async (action: string) => {
      expect(notice().action).toBe(action);
      await act(async () => notice().tryAgain?.());
    },
    show: async (page: Page) => {
      hook.rerender(page);
      await settled();
    },
    close: hook.unmount,
  };
}

describe('a video whose length is not the one that was read', () => {
  const opens = (durationMs: number, slowMotionDurationMs?: number) => {
    const release = vi.fn();
    phoneLibrary.openVideo.mockReturnValueOnce({
      opened: Promise.resolve({ uri: 'file:///movie.mp4', isCopy: false, durationMs, slowMotionDurationMs }),
      onProgress: () => {},
      release,
    });
    return release;
  };

  it.each([
    [12_000, undefined],
    [9000, undefined],
    [9000, 12_001],
    [9001, 12_000],
  ])('does not play, and can be opened again (%i, %s)', async (durationMs, listedMs) => {
    const release = opens(durationMs, listedMs);
    const { now, notice } = await open({ playbackMs: 9000, splitRetry: 'preview' });
    expect(now().watchable).toBeNull();
    expect(notice().words).toBe('Length differs');
    opens(9000, 12_000);
    await act(async () => notice().tryAgain?.());
    expect(release).toHaveBeenCalledOnce();
    expect(now().watchable).toMatchObject({ source: 'file:///movie.mp4', seconds: 9 });
  });

  it('plays to its end where Photos rounds down', async () => {
    opens(12_050);
    expect((await open({ playbackMs: 12_050 })).now().watchable?.seconds).toBe(12.05);
  });

  it('has no button of its own in the split editor, which offers another look', async () => {
    opens(11_998);
    const { now } = await open({ splitRetry: 'scan' });
    expect(now()).toMatchObject({ watchable: null, notice: { words: 'Length differs' } });
    expect(now().notice).toHaveProperty('tryAgain', undefined);
  });
});

describe('a video that is only in iCloud', () => {
  it('comes when they ask, goes on without its page, and plays once it is in', async () => {
    const { asked } = phoneLibrary;
    const page = await open();
    await act(async () => asked[0].fails('cloud'));
    expect(calls()).toEqual(['one false']);
    await page.press('Get it now');
    expect(calls()).toEqual(['one false', 'one true']);
    await page.show({ isWanted: false });
    expect(asked[1].release).not.toHaveBeenCalled();
    act(() => asked[1].progress(0.7));
    await page.show({ isWanted: true });
    await act(async () => asked[2].fails('cloud'));
    expect(page.notice().words).toBe('Getting it from iCloud · 70%');
    await act(async () => asked[1].opens('file:///photos/one.mp4'));
    // From the phone now, and nobody pressed anything.
    expect(calls()).toEqual(['one false', 'one true', 'one false', 'one false']);
    await act(async () => asked[3].opens('file:///photos/one.mp4'));
    expect(page.now().watchable?.source).toBe('file:///photos/one.mp4');
    page.close();
    expect(asked[3].release).toHaveBeenCalled();
  });

  it('keeps a Wi-Fi request when the card closes in the same turn as the tap', async () => {
    const page = await open();
    await act(async () => phoneLibrary.asked[0].fails('cloud'));
    act(() => {
      page.notice().tryAgain?.();
      page.close();
    });
    await settled();
    expect(calls()).toEqual(['one false', 'one true']);
  });

  it('queues the tapped video when Wi-Fi is confirmed after advancing to another card', async () => {
    const network = Promise.withResolvers<object>();
    phone.fetchNetwork.mockReturnValueOnce(network.promise);
    const page = await open();
    await act(async () => phoneLibrary.asked[0].fails('cloud'));
    await page.press('Get it now');
    await page.show({ clip: linked('two') });
    await act(async () => network.resolve(phone.network));
    expect(calls()).toEqual(['one false', 'two false', 'one true']);
    expect(phone.asked).toEqual([]);
  });

  it('never grants mobile data when the Wi-Fi answer arrives after a network change', async () => {
    const network = Promise.withResolvers<object>();
    phone.fetchNetwork.mockReturnValueOnce(network.promise);
    const page = await open();
    await act(async () => phoneLibrary.asked[0].fails('cloud'));
    await page.press('Get it now');
    page.close();
    phone.network = { type: 'cellular', details: null };
    await act(async () => network.resolve({ type: 'wifi', details: null }));
    const { queue } = cloudDownloads(phoneLibrary.archive);
    expect(queue.current().items.get('one')).toEqual({ state: 'waiting', hold: 'data' });
    expect(calls()).toEqual(['one false']);
    expect(phone.asked).toEqual([]);
  });

  it.each(['cellular', 'signed out'])('drops a late request after leaving the card (%s)', async (reason) => {
    const network = Promise.withResolvers<object>();
    phone.fetchNetwork.mockReturnValueOnce(network.promise);
    const page = await open();
    await act(async () => phoneLibrary.asked[0].fails('cloud'));
    await page.press('Get it now');
    page.close();
    if (reason === 'signed out') {
      vi.spyOn(phoneLibrary.archive, 'current').mockReturnValue(false);
    } else {
      phone.network = { type: 'cellular', details: null };
    }
    await act(async () => network.resolve(phone.network));
    expect(cloudDownloads(phoneLibrary.archive).queue.current().items.size).toBe(0);
    expect(calls()).toEqual(['one false']);
    expect(phone.asked).toEqual([]);
  });

  it('goes before the others that wait in the queue', async () => {
    const { archive, asked } = phoneLibrary;
    cloudDownloads(archive).add(['x', 'y', 'z', 'one']);
    await settled();
    const page = await open();
    expect(calls()).toEqual(['x true', 'y true', 'one false']);
    await act(async () => asked[2].fails('cloud'));
    expect([...cloudDownloads(archive).queue.current().items.keys()]).toEqual(['one', 'x', 'y', 'z']);
    expect(page.notice().words).toBe('Next in line from iCloud');
    await act(async () => asked[0].opens('file:///photos/x.mp4'));
    expect(calls().at(-1)).toBe('one true');
  });

  it('gets a yes to mobile data for itself only', async () => {
    const { archive, asked } = phoneLibrary;
    phone.network = { type: 'cellular', details: null };
    cloudDownloads(archive).add(['x']);
    await settled();
    const page = await open();
    await act(async () => asked[0].fails('cloud'));
    await page.press('Get it now');
    expect(phone.asked).toHaveLength(1);
    expect(calls()).toEqual(['one false', 'one true']);
    expect(cloudDownloads(archive).queue.current().items.get('x')).toEqual({ state: 'waiting', hold: 'data' });
  });

  it('is fetched once more when the phone did not keep it, and then says so', async () => {
    const { asked } = phoneLibrary;
    const page = await open();
    await act(async () => asked[0].fails('cloud'));
    await page.press('Get it now');
    await act(async () => asked[1].opens('file:///photos/one.mp4'));
    await act(async () => asked[2].fails('cloud'));
    expect(asked[3].network).toBe(true);
    await act(async () => asked[3].fails('cloud'));
    expect(calls()).toEqual(['one false', 'one true', 'one false', 'one true']);
    expect(page.notice().words).toBe('This video is in iCloud.');
  });

  it('asks the queue again, and not the phone, when iCloud did not bring it', async () => {
    const { asked } = phoneLibrary;
    const page = await open();
    await act(async () => asked[0].fails('cloud'));
    await page.press('Get it now');
    await act(async () => asked[1].fails('full'));
    await page.press('Try again');
    expect(calls()).toEqual(['one false', 'one true', 'one true']);
  });

  it('does nothing with a yes that comes after they left', async () => {
    phone.network = { type: 'cellular', details: null };
    const { promise, resolve } = Promise.withResolvers<boolean>();
    phone.answers = [promise];
    const page = await open();
    await act(async () => phoneLibrary.asked[0].fails('cloud'));
    await page.press('Get it now');
    expect(phone.asked).toHaveLength(1);
    await page.show({ isWanted: false });
    await act(async () => resolve(true));
    await page.show({ isWanted: true });
    expect(phoneLibrary.asked.map(({ network }) => network)).toEqual([false, false]);
  });
});
