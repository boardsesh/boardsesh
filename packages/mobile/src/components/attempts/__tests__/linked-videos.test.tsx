// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeOpenings } from '../../../lib/attempts/__tests__/fake-opening';
import { versionText } from '../../../lib/attempts/__tests__/linked-phone';
import { LibraryItem } from '../../../lib/attempts/link-version';
import { VideoChanged } from '../../../lib/attempts/link-version';
import type { Attempt } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';

const phone = vi.hoisted(() => ({
  confirm: vi.fn<(question: { title: string; message: string }) => Promise<boolean>>(),
  keep: vi.fn(),
  drop: vi.fn(),
  sizes: vi.fn(),
  plan: vi.fn(),
  remove: vi.fn(),
  frames: vi.fn(),
  network: { type: 'wifi', details: null } as { type: string; details: null },
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string, fields?: object) => [key, ...Object.values(fields ?? {})].join(' ') };
  return { useTranslation: () => words };
});
vi.mock('expo-image', () => ({
  Image: ({ source }: { source: { uri: string } }) => <img alt="still" src={source.uri} />,
}));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => phone.confirm }));
vi.mock('../../../lib/climb-videos/video-still', () => ({ openForStill: phone.frames }));
vi.mock('../../../lib/attempts/copies', () => ({
  keepCopy: phone.keep,
  dropCopy: phone.drop,
  copySizes: phone.sizes,
}));
vi.mock('../../../lib/attempts/cleanup', () => ({ planRemoval: phone.plan, removeConfirmed: phone.remove }));
vi.mock('../../../lib/format-storage-size', () => ({ formatStorageSize: (bytes: number) => `${bytes}B` }));
vi.mock('../use-photo-access', () => {
  const access = { access: 'all', refresh: async () => 'all' };
  return { usePhotoAccess: () => access };
});
vi.mock('@react-native-community/netinfo', () => ({ default: { fetch: async () => phone.network } }));
vi.mock('../../Icon', () => ({ Icon: () => <i data-testid="placeholder" /> }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children: ReactNode }) => <p>{children}</p> }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));

import { VideoLibraryError } from '../../../../modules/video-intake/src/library-contract';
import { AttemptStill } from '../AttemptStill';
import { ManageAttempts } from '../ManageAttempts';
import { useWatching } from '../use-watching';

const film = (changes: Partial<Attempt> = {}): Attempt => ({
  id: 'one',
  boardName: 'kilter',
  climbName: 'The ridge',
  climbUuid: 'climb',
  angle: 40,
  isMirror: false,
  layoutId: 1,
  tickUuid: null,
  sessionId: null,
  recordedAt: 5,
  attemptNumber: 1,
  outcome: 'try',
  durationMs: 12_000,
  width: 720,
  height: 1280,
  bytes: 1,
  startMs: 0,
  endMs: 12_000,
  coverMs: 0,
  local: true,
  cloud: false,
  postId: null,
  link: 'here',
  version: versionText(),
  ...changes,
});
const edited = versionText({ edited: true });
const press = (title: string) => act(async () => void fireEvent.click(screen.getByText(title)));
const settled = () => act(async () => {});
let openings: ReturnType<typeof fakeOpenings>;
const still = vi.fn<(id: string, coverMs: number) => Promise<string | null>>();
const latest = vi.fn<(id: string) => Promise<Attempt | undefined>>();
let archive: Archive;
let isCurrent = true;
beforeEach(() => {
  vi.resetAllMocks();
  isCurrent = true;
  phone.network = { type: 'wifi', details: null };
  openings = fakeOpenings();
  latest.mockImplementation(async (id) => film({ id }));
  archive = {
    current: () => isCurrent,
    uri: () => null,
    openVideo: openings.openVideo,
    links: { latest, stills: { get: still } },
    run: (work: () => unknown) => work(),
    catalog: { byIds: async (ids: string[]) => Promise.all(ids.map(latest)) },
  } as unknown as Archive;
});
afterEach(cleanup);

describe('the picture of a linked video', () => {
  it('shows the stored one without opening the video, also when that is out of reach', async () => {
    still.mockResolvedValue('file:///stills/one.jpg');
    render(<AttemptStill archive={archive} attempt={film({ link: 'gone', local: false, coverMs: 900 })} />);
    expect(screen.getByTestId('placeholder')).toBeTruthy();
    expect((await screen.findByAltText('still')).getAttribute('src')).toBe('file:///stills/one.jpg');
    expect(still).toHaveBeenCalledWith('one', 900);
    expect(phone.frames).not.toHaveBeenCalled();
  });

  it('asks again after an edit and never shows the picture of the one before for it', async () => {
    still.mockResolvedValueOnce('file:///old.jpg');
    const { rerender } = render(<AttemptStill archive={archive} attempt={film()} />);
    await screen.findByAltText('still');
    const next = Promise.withResolvers<string | null>();
    still.mockReturnValueOnce(next.promise);
    rerender(<AttemptStill archive={archive} attempt={film({ version: edited })} />);
    expect(screen.queryByAltText('still')).toBeNull();
    await act(async () => next.resolve('file:///new.jpg'));
    expect(screen.getByAltText('still').getAttribute('src')).toBe('file:///new.jpg');
  });

  it('asks again once the video is back within reach', async () => {
    still.mockResolvedValue(null);
    const { rerender } = render(<AttemptStill archive={archive} attempt={film({ link: 'gone', local: false })} />);
    await settled();
    rerender(<AttemptStill archive={archive} attempt={film()} />);
    await settled();
    expect(still).toHaveBeenCalledTimes(2);
  });

  it('hides the previous poster when a same-length replacement has no picture', async () => {
    still.mockResolvedValueOnce('file:///old.jpg').mockResolvedValueOnce(null);
    const first = film({ libraryItem: new LibraryItem('one') });
    const second = film({ libraryItem: new LibraryItem('two') });
    const { rerender } = render(<AttemptStill archive={archive} attempt={first} />);
    await screen.findByAltText('still');
    rerender(<AttemptStill archive={archive} attempt={second} />);
    expect(screen.queryByAltText('still')).toBeNull();
    await settled();
    expect(still).toHaveBeenCalledTimes(2);
    expect(screen.queryByAltText('still')).toBeNull();
  });
});

describe('watching a linked video', () => {
  const tell = vi.fn();
  const start = () => renderHook(() => useWatching(archive, tell));

  it('says how far iCloud is, plays it the way it is now and lets go of it at the end', async () => {
    latest.mockResolvedValue(film({ version: edited, endMs: 9_000 }));
    const { result, unmount } = start();
    const watching = act(async () => result.current.watch(film()));
    const [one] = openings.asked;
    expect(one).toMatchObject({ id: 'one', network: false });
    one.progress(0.4);
    expect(tell).toHaveBeenLastCalledWith({ fraction: 0.4, stop: expect.any(Function) });
    // What came from iCloud is the video from before their edit.
    one.opens('file:///photos/before.mov');
    await vi.waitFor(() => expect(openings.asked).toHaveLength(2));
    expect(one.release).toHaveBeenCalled();
    const [, two] = openings.asked;
    two.opens('file:///photos/one.mov');
    await watching;
    expect(tell).toHaveBeenLastCalledWith(null);
    expect(result.current.watching).toMatchObject({
      uri: 'file:///photos/one.mov',
      attempt: { version: edited, endMs: 9_000 },
    });
    expect(two.release).not.toHaveBeenCalled();
    unmount();
    expect(two.release).toHaveBeenCalled();
  });

  it('goes back without an error when they stop it, and passes on any other failure', async () => {
    const { result } = start();
    const watching = act(async () => result.current.watch(film()));
    openings.asked[0].progress(0.1);
    act(() => {
      tell.mock.lastCall?.[0].stop();
    });
    await watching;
    expect(result.current.watching).toBeNull();

    const failing = act(async () => {
      await expect(result.current.watch(film({ link: undefined }))).rejects.toMatchObject({ code: 'offline' });
    });
    openings.asked[1].fails('offline');
    await failing;
    expect(result.current).toMatchObject({ watching: null, stuck: null });
  });

  it('gets a file of theirs from personal storage without a question', async () => {
    phone.network = { type: 'cellular', details: null };
    const file = film({ link: undefined, version: undefined, local: false, cloud: true });
    latest.mockResolvedValue(file);
    const { result } = start();
    const watching = act(async () => result.current.watch(file));
    openings.asked[0].fails('cloud');
    await vi.waitFor(() => expect(openings.asked).toHaveLength(2));
    openings.asked[1].opens('file:///private/one.mp4');
    await watching;
    expect(phone.confirm).not.toHaveBeenCalled();
    expect(result.current.watching).toMatchObject({ uri: 'file:///private/one.mp4', attempt: { cloud: true } });
  });

  it('asks for one that went to their photos while it was in the list', async () => {
    phone.network = { type: 'cellular', details: null };
    phone.confirm.mockResolvedValue(false);
    const { result } = start();
    const watching = act(async () => result.current.watch(film({ link: undefined, version: undefined })));
    openings.asked[0].fails('cloud');
    await watching;
    expect(phone.confirm.mock.calls[0][0].title).toBe('linked.dataTitle');
    expect(openings.asked).toHaveLength(1);
  });

  it('asks before it uses mobile data, and only for a video that is not on the phone', async () => {
    phone.network = { type: 'cellular', details: null };
    phone.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { result } = start();
    const refused = act(async () => result.current.watch(film()));
    openings.asked[0].fails('cloud');
    await refused;
    expect(phone.confirm.mock.calls[0][0].title).toBe('linked.dataTitle');
    expect(openings.asked).toHaveLength(1);
    expect(result.current).toMatchObject({ watching: null, stuck: null });

    const watching = act(async () => result.current.watch(film()));
    openings.asked[1].fails('cloud');
    await vi.waitFor(() => expect(openings.asked).toHaveLength(3));
    expect(openings.asked[2].network).toBe(true);
    openings.asked[2].progress(0.2);
    expect(tell).toHaveBeenLastCalledWith({ fraction: 0.2, stop: expect.any(Function) });
    openings.asked[2].opens('file:///photos/one.mov');
    await watching;
    expect(result.current.watching?.uri).toBe('file:///photos/one.mov');
  });

  it('keeps one that is out of reach on screen, with what the phone says now, until it plays', async () => {
    latest.mockResolvedValue(film({ link: 'gone', local: false }));
    const { result } = start();
    const failing = act(async () => result.current.watch(film()));
    openings.asked[0].fails('gone');
    await failing;
    expect(result.current.stuck).toMatchObject({ code: 'gone', attempt: { link: 'gone' } });

    latest.mockResolvedValue(film());
    const again = act(async () => result.current.watch(film()));
    expect(result.current.stuck).not.toBeNull();
    openings.asked[1].opens('file:///photos/one.mov');
    await again;
    expect(result.current).toMatchObject({ stuck: null, watching: { uri: 'file:///photos/one.mov' } });
    act(() => result.current.close());
    expect(result.current.watching).toBeNull();
  });

  it.each(['signed out', 'removed'])('lets go of a video that opens too late (%s)', async (why) => {
    const { result } = start();
    const watching = act(async () => result.current.watch(film()));
    if (why === 'removed') {
      latest.mockResolvedValue(undefined);
    } else {
      isCurrent = false;
    }
    openings.asked[0].opens('file:///photos/one.mov');
    await watching;
    expect(result.current.watching).toBeNull();
    expect(openings.asked[0].release).toHaveBeenCalled();
  });
});

describe('managing linked videos', () => {
  const tell = vi.fn();
  const clear = vi.fn();
  const failures: string[] = [];
  let leaving = new AbortController();
  const show = (...selected: Attempt[]) => {
    failures.length = 0;
    leaving = new AbortController();
    return render(
      <ManageAttempts
        archive={archive}
        selected={selected}
        displayed={selected}
        run={async (work, message) =>
          work().catch(
            (failure: unknown) => void failures.push(typeof message === 'string' ? message : message(failure)),
          )
        }
        tell={tell}
        begin={() => leaving}
        clear={clear}
      />,
    );
  };

  it('keeps copies only after saying what they take, and shows the way from iCloud', async () => {
    phone.sizes.mockResolvedValue({ bytes: 5000, inCloud: 1 });
    phone.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    show(film(), film({ id: 'two' }), film({ id: 'far', link: 'gone', local: false }));
    await press('copy.keep');
    expect(phone.confirm.mock.calls[0][0].message).toBe('copy.size 5000B copy.inCloud 1 copy.stays');
    expect(phone.keep).not.toHaveBeenCalled();
    phone.keep.mockImplementation(async (_archive, _id, { onProgress }) => onProgress(0.5));
    await press('copy.keep');
    expect(phone.keep.mock.calls.map(([, id]) => id)).toEqual(['one', 'two']);
    expect(tell).toHaveBeenCalledWith({ fraction: 0.5, stop: expect.any(Function) });
    expect(tell).toHaveBeenLastCalledWith(null);
    expect(clear).toHaveBeenCalledOnce();
  });

  it('stops all of them when they cancel, without an error', async () => {
    phone.sizes.mockResolvedValue({ bytes: 5000, inCloud: 0 });
    phone.confirm.mockResolvedValue(true);
    phone.keep.mockImplementation(async (_archive, _id, { signal, onProgress }) => {
      onProgress(0.5);
      tell.mock.lastCall?.[0].stop();
      expect(signal.aborted).toBe(true);
      throw new VideoLibraryError('cancelled');
    });
    show(film(), film({ id: 'two' }));
    await press('copy.keep');
    expect(phone.keep).toHaveBeenCalledOnce();
    expect(failures).toEqual([]);
    expect(clear).not.toHaveBeenCalled();
  });

  it('stops copying when they leave the screen, and then asks nothing over the next one', async () => {
    const sizes = Promise.withResolvers<{ bytes: number; inCloud: number }>();
    phone.sizes.mockReturnValueOnce(sizes.promise).mockResolvedValue({ bytes: 5000, inCloud: 0 });
    phone.confirm.mockResolvedValue(true);
    show(film());
    await press('copy.keep');
    leaving.abort();
    await act(async () => sizes.resolve({ bytes: 5000, inCloud: 0 }));
    expect(phone.confirm).not.toHaveBeenCalled();
    expect(phone.keep).not.toHaveBeenCalled();
    cleanup();

    show(film());
    await press('copy.keep');
    const [, , { signal }] = phone.keep.mock.calls[0];
    expect(signal.aborted).toBe(false);
    leaving.abort();
    expect(signal.aborted).toBe(true);
  });

  it('does not ask to delete anything after they left', async () => {
    const plan = Promise.withResolvers<object[]>();
    phone.plan.mockReturnValue(plan.promise);
    show(film());
    await press('storage.remove');
    leaving.abort();
    await act(async () => plan.resolve([{ id: 'one', revision: 1, bytes: 1, isElsewhere: true, isLastCopy: false }]));
    expect(phone.confirm).not.toHaveBeenCalled();
    expect(phone.remove).not.toHaveBeenCalled();
  });

  it('says why there is no copy when they edited the video meanwhile', async () => {
    phone.sizes.mockResolvedValue({ bytes: 5000, inCloud: 0 });
    phone.confirm.mockResolvedValue(true);
    phone.keep.mockRejectedValueOnce(new VideoChanged()).mockRejectedValueOnce(new VideoLibraryError('full'));
    show(film());
    await press('copy.keep');
    await press('copy.keep');
    expect(failures).toEqual(['copy.changed', 'linked.full']);
  });

  it('offers an update for an old copy, and says when the space can not be given back', async () => {
    phone.confirm.mockResolvedValue(true);
    phone.drop.mockRejectedValue(new VideoLibraryError('gone'));
    show(film({ isKept: true, isCopyOld: true, bytes: 700 }));
    expect(screen.getByText('copy.update')).toBeTruthy();
    expect(screen.queryByText('copy.keep')).toBeNull();
    // The copy is a file of ours, so it can go out like any other.
    expect(screen.getByText('storage.export')).toBeTruthy();
    await press('copy.remove');
    expect(phone.confirm.mock.calls[0][0].message).toBe('copy.removeBody 700B');
    expect(failures).toEqual(['copy.removeFailed']);
  });

  it('never says that a video in their photos is deleted, and still warns about the last copy', async () => {
    phone.confirm.mockResolvedValue(true);
    phone.plan.mockResolvedValue([
      { id: 'one', revision: 1, bytes: 1, isElsewhere: true, isLastCopy: false },
      { id: 'two', revision: 1, bytes: 900, isElsewhere: false, isLastCopy: true },
      { id: 'own', revision: 1, bytes: 300, isElsewhere: false, isLastCopy: false },
    ]);
    show(film({ link: 'gone', local: false }), film({ id: 'two', isKept: true, link: 'gone' }));
    expect(screen.queryByText('storage.export')).toBeNull();
    await press('storage.remove');
    expect(phone.confirm.mock.calls[0][0].message).toBe(
      'storage.removeBody 1 300B storage.removeLast 1 900B storage.removeLinked 1',
    );
    expect(phone.remove).toHaveBeenCalledOnce();
  });
});
