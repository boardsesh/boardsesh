// @vitest-environment jsdom
//
// What can be done with a private video, on its own: straight to Instagram, or on to the Post screen with others.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { sendSlot } from '../../../lib/video-post/send-selection';
import type { InstagramScreenProps } from '../../video-editor/InstagramScreen';

const { phone } = vi.hoisted(() => ({
  phone: {
    archive: null as Archive | null,
    canDraw: true,
    canCut: true,
    canWatch: true,
    canPost: true,
    page: null as InstagramScreenProps | null,
    pushed: [] as { pathname: string; params: { id: string } }[],
    linked: async (): Promise<unknown> => null,
    release: vi.fn(),
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('expo-crypto', () => ({ randomUUID: () => `draft-${phone.pushed.length + 1}` }));
vi.mock('expo-router', () => ({
  router: { push: (to: (typeof phone.pushed)[number]) => void phone.pushed.push(to) },
}));
vi.mock('../../../../modules/video-cut/src', () => ({ isVideoCutAvailable: () => phone.canCut }));
vi.mock('../../../lib/see-through-screen', () => ({ postScreenOpens: () => {} }));
vi.mock('../../../lib/video-edit/exporter', () => ({ canDrawOnVideo: () => phone.canDraw }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => phone.archive }));
vi.mock('../../../lib/attempts/published-attempt', () => ({ markPublished: async () => {} }));
vi.mock('../../../lib/auth-store', () => ({ captureAuthCredentialGeneration: () => 7 }));
vi.mock('../../../lib/video-post/open-linked-send', () => ({
  wasCancelled: () => false,
  openLinkedSend: () => ({ opened: phone.linked(), release: phone.release }),
}));
vi.mock('../../../lib/video-post/send-batch', () => ({
  eligibleSend: ({ outcome, local, postId }: Attempt) => outcome === 'send' && local && !postId,
  sameVideo: () => true,
}));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({}));
vi.mock('../../attempts/linked-problem', () => ({ linkedProblem: () => null }));
vi.mock('../../attempts/use-may-fetch', () => ({ useMayFetch: () => phone.linked }));
vi.mock('../../attempts/use-photo-access', () => ({ usePhotoAccess: () => ({ access: 'all' }) }));
vi.mock('../use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canWatch: phone.canWatch, canPost: phone.canPost }),
}));
vi.mock('../../video-editor/InstagramScreen', () => ({
  default: (props: InstagramScreenProps) => {
    phone.page = props;
    return <p>Instagram</p>;
  },
}));
vi.mock('../OpeningClip', () => ({
  OpeningClip: ({
    bar,
    opening: { problem, tryAgain },
  }: {
    bar: { trailing?: { onPress: () => void; label: string } };
    opening: { problem: string | null; tryAgain: () => void };
  }) => (
    <>
      {problem ? <button onClick={tryAgain}>{problem}</button> : <p>opening</p>}
      {bar.trailing && <button onClick={bar.trailing.onPress}>{bar.trailing.label}</button>}
    </>
  ),
}));
vi.mock('../../CardActionRow', async () => (await import('./fake-native')).controls.CardActionRow);

import InstagramClip from '../InstagramClip';
import { openPostSends, openSendsForInstagram, openSessionPosts, videoDraft } from '../open-post-video';
import { PostSaved } from '../PostSaved';
import { shareClip } from '../use-share-clip';

const clip: Attempt = {
  id: '1',
  boardName: 'kilter',
  climbName: 'The ridge',
  climbUuid: 'climb',
  angle: 40,
  isMirror: false,
  layoutId: 1,
  tickUuid: 'log',
  sessionId: null,
  outcome: 'send',
  recordedAt: 1_600_000_000_000,
  attemptNumber: 1,
  durationMs: 30_000,
  startMs: 3_000,
  endMs: 24_000,
  coverMs: 8_000,
  bytes: 15_000_000,
  width: 720,
  height: 1280,
  postId: null,
  local: true,
  cloud: false,
};
const update = vi.fn(async (_id: string, _patch: object) => {});
const download = vi.fn(async (_id: string) => 'private.mp4');
const letGo = vi.fn();
const isSame = vi.fn(async () => true);
const known = vi.fn(async (id: string): Promise<Attempt | undefined> => ({ ...clip, id }));
const uri = vi.fn((_id: string): string | null => 'private.mp4');
const makeArchive = (owner = 'alex') =>
  ({
    owner,
    current: () => phone.archive?.owner === owner,
    uri,
    change: async ([id]: string[], apply: (id: string) => Promise<void>) => apply(id),
    catalog: { byIds: async ([id]: string[]) => [await known(id)] },
    edit: update,
    download,
    films: { hold: () => letGo },
    links: { isSame, known },
  }) as unknown as Archive;
const settled = () => act(async () => {});
const open = async (attempt: Attempt = clip) => {
  known.mockImplementation(async () => attempt);
  const archive = phone.archive as Archive;
  const onClose = vi.fn();
  const page = () => <InstagramClip id="draft" clip={{ archive, attempt }} onClose={onClose} />;
  const view = render(page());
  await settled();
  return { ...view, onClose, again: () => view.rerender(page()) };
};
const source = () => (phone.page as InstagramScreenProps).source;
const openSelected = async () => {
  const { params } = phone.pushed[0];
  expect(Object.keys(params)).toEqual(['id']);
  const draft = videoDraft(params.id);
  if (!draft || !('instagram' in draft)) {
    throw new Error('Missing Instagram draft');
  }
  const onClose = vi.fn();
  const page = () => <InstagramClip id={params.id} clip={draft.instagram} onClose={onClose} />;
  const view = render(page());
  await settled();
  return { ...view, id: params.id, onClose, again: () => view.rerender(page()) };
};

beforeEach(() => {
  vi.clearAllMocks();
  known.mockReset();
  uri.mockReset();
  isSame.mockResolvedValue(true);
  Object.assign(phone, { canDraw: true, canCut: true, canWatch: true, canPost: true, page: null, pushed: [] });
  phone.archive = makeArchive();
});
afterEach(cleanup);

describe('a private video on the Instagram screen', () => {
  it('opens with its own trim and crop and without sound, and is not a posted one', async () => {
    const crop = { focusX: 0.2, focusY: 0.5, zoom: 1.5 };
    await open({ ...clip, crop });
    expect(source()).toMatchObject({
      uri: 'private.mp4',
      clipMs: 30_000,
      edit: { trim: { startMs: 3_000, endMs: 24_000 }, layout: { ...crop, fit: 'fill' }, muted: true },
      // The library keeps the file, so Instagram only gets a copy.
      isLent: true,
      isSend: true,
      isPosted: false,
    });
    expect(phone.page?.generation).toBe(7);
  });

  it('knows an attempt from a send', async () => {
    known.mockResolvedValueOnce({ ...clip, outcome: 'try' });
    await open({ ...clip, outcome: 'try' });
    expect(source().isSend).toBe(false);
    expect(await source().isSame?.()).toBe(true);
  });

  it('keeps the trim with the picture in its middle, and the crop, for the next time', async () => {
    await open();
    const crop = { focusX: 0.1, focusY: 0.5, zoom: 2 };
    source().onTrimCrop?.({ trim: { startMs: 4_000, endMs: 14_000 }, layout: { ...crop, fit: 'fill' } });
    await settled();
    expect(update).toHaveBeenCalledWith('1', { startMs: 4_000, endMs: 14_000, coverMs: 9_000, crop });
  });

  it('leaves a long video its whole saved trim, and still keeps the crop', async () => {
    await open({ ...clip, durationMs: 180_000, startMs: 0, endMs: 180_000 });
    // All that Instagram opens with.
    expect(source().edit.trim).toEqual({ startMs: 120_000, endMs: 180_000 });
    expect(source().savedTrim).toEqual({ startMs: 0, endMs: 180_000 });
    source().onTrimCrop?.({ trim: { startMs: 121_000, endMs: 180_000 } });
    await settled();
    expect(update).not.toHaveBeenCalled();
    const crop = { focusX: 0.1, focusY: 0.5, zoom: 2 };
    source().onTrimCrop?.({ trim: { startMs: 121_000, endMs: 180_000 }, layout: { ...crop, fit: 'fill' } });
    await settled();
    expect(update.mock.calls).toStrictEqual([['1', { crop }]]);
  });

  it('keeps nothing when nothing changed, and no bars: those are only for Instagram', async () => {
    await open();
    source().onTrimCrop?.({});
    source().onTrimCrop?.({ layout: { focusX: 0.5, focusY: 0.5, fit: 'fit' } });
    await settled();
    expect(update).not.toHaveBeenCalled();
  });

  it('forgets the crop when they went back to all of the video', async () => {
    await open({ ...clip, crop: { focusX: 0.2, focusY: 0.5, zoom: 1.5 } });
    source().onTrimCrop?.({ layout: null });
    await settled();
    // `toEqual` takes a key without a value for no key at all, and then the old crop would stay.
    expect(update.mock.calls).toStrictEqual([['1', { crop: undefined }]]);
  });

  it('keeps nothing about a video that they edited in their photos meanwhile', async () => {
    phone.linked = async () => ({ attempt: clip, uri: 'photos.mov', bytes: 1, isSame, release: () => {} });
    await open({ ...clip, link: { assetId: 'photo' } as unknown as Attempt['link'] });
    expect(source().uri).toBe('photos.mov');
    isSame.mockResolvedValue(false);
    source().onTrimCrop?.({ trim: { startMs: 4_000, endMs: 14_000 } });
    await settled();
    expect(update).not.toHaveBeenCalled();
  });

  it('says so when it doesn’t come out of their photos, and tries again', async () => {
    phone.linked = async () => Promise.reject(new Error('gone'));
    await open({ ...clip, link: { assetId: 'photo' } as unknown as Attempt['link'] });
    expect(phone.page).toBeNull();
    phone.linked = async () => ({ attempt: clip, uri: 'photos.mov', bytes: 1, isSame, release: () => {} });
    await act(async () => fireEvent.click(screen.getByRole('button')));
    expect(source().uri).toBe('photos.mov');
  });

  it('closes when another account signs in, and lets go of the file', async () => {
    const { onClose, again } = await open();
    phone.archive = makeArchive('robin');
    again();
    expect([onClose.mock.calls.length, screen.queryByText('Instagram')]).toEqual([1, null]);
    cleanup();
    expect(letGo).toHaveBeenCalled();
  });
});

describe('Share to Instagram on a private video', () => {
  const share = (attempt: Attempt, isWanted = true) => shareClip(phone.archive as Archive, attempt, () => isWanted);

  it.each(['send', 'try'] as const)('opens a %s', async (outcome) => {
    await share({ ...clip, outcome });
    expect(videoDraft(phone.pushed[0].params.id)).toMatchObject({ instagram: { attempt: { outcome } } });
  });

  it('gets one from their own storage first, and opens nothing when that fails', async () => {
    download.mockRejectedValueOnce(new Error('offline'));
    await expect(share({ ...clip, local: false, cloud: true })).rejects.toThrow('offline');
    expect(phone.pushed).toEqual([]);
  });

  it('does not open for an account that signed out meanwhile, or once they left', async () => {
    await share(clip, false);
    download.mockImplementationOnce(async () => {
      phone.archive = makeArchive('robin');
      return 'private.mp4';
    });
    await share(clip);
    expect(phone.pushed).toEqual([]);
  });
});

describe('selected sends for Instagram', () => {
  const other = { ...clip, id: '2', postId: 'posted' };
  const last = { ...clip, id: '3', climbUuid: 'another' };
  const start = async (...sends: Attempt[]) => {
    openSendsForInstagram(phone.archive as Archive, sends);
    return openSelected();
  };

  it.each([
    { outcome: 'try' as const },
    { startMs: 7_000 },
    { crop: { focusX: 0.3, focusY: 0.5 } },
    { tickUuid: 'another' },
    { checkFinishBeforePost: true as const },
  ])('requires a fresh preview when a saved send changes after opening (%o)', async (patch) => {
    await start(clip, other);
    expect(await source().isSame?.()).toBe(true);
    known.mockResolvedValueOnce({ ...clip, ...patch });
    expect(await source().isSame?.()).toBe(false);
    await act(async () => phone.page?.sequence?.onNext?.());
    expect(phone.page?.sequence?.position).toBe('Video 2 of 2');
    expect(await source().isSame?.()).toBe(true);
  });

  it('rejects a removed recording and an unavailable original', async () => {
    await start(clip);
    known.mockResolvedValueOnce(undefined);
    expect(await source().isSame?.()).toBe(false);
    uri.mockReturnValueOnce(null);
    expect(await source().isSame?.()).toBe(false);
  });

  it('opens each video in tap order, rereads the trim, and ignores double taps', async () => {
    const { unmount, id } = await start(other, clip, last);
    expect(known.mock.calls).toEqual([['2']]);
    expect(phone.page?.sequence?.position).toBe('Video 1 of 3');
    expect(source().isPosted).toBe(false);
    const next = phone.page?.sequence?.onNext;
    known.mockResolvedValueOnce({ ...clip, startMs: 8000 });
    await act(async () => {
      next?.();
      next?.();
    });
    expect(known.mock.calls).toEqual([['2'], ['1']]);
    expect(source().edit).toMatchObject({ muted: true, trim: { startMs: 8000, endMs: 24000 } });
    expect(source().savedTrim).toEqual({ startMs: 8000, endMs: 24000 });
    expect(phone.page?.sequence?.position).toBe('Video 2 of 3');
    expect(phone.page?.sequence?.isAdvancing).toBe(true);
    expect(phone.page?.sequence?.onNext).toBeUndefined();
    await waitFor(() => expect(phone.page?.sequence?.isAdvancing).toBe(false));
    await act(async () => phone.page?.sequence?.onNext?.());
    expect(phone.page?.sequence?.position).toBe('Video 3 of 3');
    expect(phone.page?.sequence?.onNext).toBeUndefined();
    expect(letGo).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
    expect(phone.pushed).toHaveLength(1);
    unmount();
    expect(videoDraft(id)).toBeNull();
    expect(letGo).toHaveBeenCalledOnce();
  });

  it('only carries the finish reminder on the send that still needs a check', async () => {
    known.mockResolvedValueOnce({ ...clip, checkFinishBeforePost: true }).mockResolvedValueOnce(other);
    await start(clip, other);
    expect(source().checkFinishBeforePost).toBe(true);
    await act(async () => phone.page?.sequence?.onNext?.());
    expect(source().checkFinishBeforePost).toBeUndefined();
    expect(update).not.toHaveBeenCalled();
  });

  it('only downloads the current video and retries a failed download', async () => {
    uri.mockReturnValueOnce(null).mockReturnValueOnce(null);
    download.mockRejectedValueOnce(new Error('offline'));
    await start(clip, other);
    expect(download.mock.calls).toEqual([['1']]);
    expect(phone.page).toBeNull();
    await act(async () => fireEvent.click(screen.getByText(/Try selecting/)));
    expect(download.mock.calls).toEqual([['1'], ['1']]);
    expect(source().uri).toBe('private.mp4');
  });

  it('ignores a late download when they skip it', async () => {
    const loading = Promise.withResolvers<string>();
    uri.mockReturnValueOnce(null);
    download.mockReturnValueOnce(loading.promise);
    await start(clip, other);
    await act(async () => fireEvent.click(screen.getByText('Skip')));
    await act(async () => loading.resolve('old.mp4'));
    expect(known.mock.calls).toEqual([['1'], ['2']]);
    expect(phone.page?.sequence?.position).toBe('Video 2 of 2');
    expect(source().uri).toBe('private.mp4');
  });

  it('releases a Photos file before moving on and refuses a send changed to an attempt', async () => {
    const linked = { ...clip, local: false, link: 'here' as const };
    known.mockResolvedValueOnce(linked).mockResolvedValueOnce({ ...other, outcome: 'try' });
    phone.linked = async () => ({ attempt: linked, uri: 'photos.mov', bytes: 1, isSame, release: phone.release });
    await start(clip, other, last);
    expect(source().uri).toBe('photos.mov');
    await act(async () => phone.page?.sequence?.onNext?.());
    expect(phone.release).toHaveBeenCalledOnce();
    expect(screen.queryByText('Instagram')).toBeNull();
    expect(screen.getByText(/Try selecting/)).toBeTruthy();
    await screen.findByText('Skip');
    await act(async () => fireEvent.click(screen.getByText('Skip')));
    expect(phone.page?.sequence?.position).toBe('Video 3 of 3');
    expect(download).not.toHaveBeenCalled();
  });

  it('cannot open or advance a selection after switching accounts', async () => {
    const { onClose, again } = await start(clip, other);
    const archive = phone.archive as Archive;
    phone.archive = makeArchive('robin');
    await act(async () => phone.page?.sequence?.onNext?.());
    again();
    expect(onClose).toHaveBeenCalledOnce();
    expect(known.mock.calls).toEqual([['1']]);
    openSendsForInstagram(archive, [clip, other]);
    expect(phone.pushed).toHaveLength(1);
  });
});

describe('Post after saving videos', () => {
  it('keeps alternate takes inside the draft and out of the route', () => {
    openPostSends(phone.archive as Archive, [clip], 'library', ['older']);
    const { params } = phone.pushed[0];
    expect(Object.keys(params)).toEqual(['id']);
    expect(videoDraft(params.id)).toMatchObject({
      several: { surface: 'library', ids: [clip.id, 'older'], firstChoices: new Map([[sendSlot(clip), clip]]) },
    });
  });

  it('keeps the archive and session out of the route when reopening saved sends', () => {
    const session = { id: 'before-work', startedAt: 100, endedAt: 500 };
    openSessionPosts(phone.archive as Archive, session);
    const { params } = phone.pushed[0];
    expect(Object.keys(params)).toEqual(['id']);
    expect(videoDraft(params.id)).toMatchObject({ several: { archive: phone.archive, session } });
  });
  const other = { ...clip, id: '2', climbUuid: 'other' };
  const showSaved = (...clips: Attempt[]) => {
    cleanup();
    render(<PostSaved archive={phone.archive as Archive} clips={clips} />);
  };

  it('counts climbs for Boardsesh and includes each playable send for Instagram in filming order', () => {
    const earlier = { ...clip, id: 'first', recordedAt: clip.recordedAt - 1 };
    const posted = { ...clip, id: 'up', postId: 'already', recordedAt: clip.recordedAt + 1 };
    showSaved(clip, posted, { ...other, outcome: 'try' }, earlier, { ...clip, id: 'missing', local: false });
    expect(screen.getByRole('button', { name: 'Post 1 to Boardsesh' })).toBeTruthy();
    expect(phone.pushed).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Review 3 sends for Instagram' }));
    expect(phone.pushed).toHaveLength(1);
    const { params } = phone.pushed[0];
    expect(Object.keys(params)).toEqual(['id']);
    expect(videoDraft(params.id)).toEqual({ instagram: { archive: phone.archive, ids: ['first', '1', 'up'] } });
    expect(download).not.toHaveBeenCalled();
  });

  it('opens the dated send first with its latest trim and finish reminder, leaving the undated one for later', async () => {
    showSaved({ ...other, recordedAt: clip.recordedAt - 1, undated: { sessionId: null } }, clip);
    fireEvent.click(screen.getByRole('button', { name: 'Review 2 sends for Instagram' }));
    expect(known).not.toHaveBeenCalled();
    known.mockResolvedValueOnce({ ...clip, startMs: 8_000, checkFinishBeforePost: true });
    await openSelected();
    expect(known.mock.calls).toEqual([['1']]);
    expect(phone.page?.sequence?.position).toBe('Video 1 of 2');
    expect(source()).toMatchObject({
      checkFinishBeforePost: true,
      savedTrim: { startMs: 8_000, endMs: 24_000 },
      edit: { muted: true, trim: { startMs: 8_000, endMs: 24_000 } },
    });
    expect(download).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('opens the pages for the sends among them, and leaves the attempts out', () => {
    showSaved(clip, other, { ...clip, id: '4', climbUuid: 'third', outcome: 'try' });
    fireEvent.click(screen.getByRole('button', { name: 'Post 2 to Boardsesh' }));
    expect(videoDraft(phone.pushed[0].params.id)).toMatchObject({ several: { ids: ['1', '2'] } });
  });

  it.each(['canWatch', 'canPost', 'canCut'] as const)('keeps Instagram separate when %s is off', (gate) => {
    phone[gate] = false;
    showSaved(clip);
    expect(screen.getByRole('button').textContent).toBe('Review 1 send for Instagram');
  });

  it('keeps the existing Post action when this build cannot make Reels', () => {
    phone.canDraw = false;
    showSaved(clip, { ...clip, id: 'duplicate' });
    expect(screen.getByRole('button').textContent).toBe('Post');
    showSaved(clip, other);
    expect(screen.getByRole('button').textContent).toBe('Post 2');
    showSaved({ ...other, postId: 'up' });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('skips attempts, unavailable recordings and stale accounts', () => {
    showSaved();
    expect(screen.queryByRole('button')).toBeNull();
    showSaved({ ...clip, outcome: 'try' }, { ...other, local: false, cloud: true });
    expect(screen.queryByRole('button')).toBeNull();
    showSaved({ ...clip, link: 'here', local: false });
    const instagram = screen.getByRole('button', { name: 'Review 1 send for Instagram' });
    phone.archive = makeArchive('robin');
    fireEvent.click(instagram);
    expect(phone.pushed).toEqual([]);
  });
});
