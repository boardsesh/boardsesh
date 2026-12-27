// @vitest-environment jsdom
import { act, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import {
  archive,
  barTitle,
  batch,
  clip,
  holdQueue,
  onClose,
  onward,
  open,
  page,
  phone,
  problem,
  result,
  savedTrim,
  step,
  tap,
  trim,
} from './post-several-harness';
import { fakeOpenings } from '../../../lib/attempts/__tests__/fake-opening';
import { native, pressBack } from './fake-native';
import { versionText } from '../../../lib/attempts/__tests__/linked-phone';
import { LibraryItem } from '../../../lib/attempts/link-version';

describe('a send that stays in their own photos', () => {
  const linked = clip('far', {
    bytes: 1,
    link: 'here',
    version: versionText(),
    libraryItem: new LibraryItem('original'),
  });
  let asked: ReturnType<typeof fakeOpenings>['asked'];
  beforeEach(() => {
    const openings = fakeOpenings();
    ({ asked } = openings);
    Object.assign(archive, {
      uri: () => null,
      openVideo: openings.openVideo,
      links: { latest: async () => linked, isSame: async () => true },
      run: (work: () => unknown) => work(),
      catalog: { byIds: async () => [linked] },
    });
  });
  const opens = (index = 0) => act(async () => asked[index].opens('file:///photos/far.mov'));
  /** On the page of the one from their photos, with another send after it. */
  async function openAndAgree() {
    const view = await open([linked, clip('a')]);
    await opens();
    // The next one is a file of ours.
    Object.assign(archive, { uri: (id: string) => (id === 'a' ? 'private-a' : null) });
    await tap('Next');
    return view;
  }
  const alone = async () => {
    const view = await open([linked]);
    await opens();
    return view;
  };

  it('has its page at once, says how far iCloud is, and opens the way it is now', async () => {
    Object.assign(archive.links, { latest: async () => ({ ...linked, version: undefined, endMs: 9000 }) });
    await open([linked]);
    act(() => asked[0].progress(0.3));
    expect([barTitle(), page(), screen.getByText('iCloud 0.3') !== null]).toEqual(['Mountain far', null, true]);
    await opens();
    expect([page(), trim(), savedTrim()]).toEqual(['Mountain far', '1000-9000', '1000-9000']);
    // Its player reads the file for as long as the page is there.
    expect(asked[0].release).not.toHaveBeenCalled();
  });

  it('says that the climb is unknown while a video without its name opens', async () => {
    await open([{ ...linked, climbName: '' }]);
    expect([barTitle(), page()]).toEqual(['Unknown Climb', null]);
  });

  it('keeps a crop, but not one of a video that they edited in their photos meanwhile', async () => {
    await alone();
    await tap('crop it');
    expect(phone.saveCrop).toHaveBeenCalledTimes(1);
    Object.assign(archive.links, { isSame: async () => false });
    await tap('crop it');
    expect(phone.saveCrop).toHaveBeenCalledTimes(1);
  });

  it('is let go again on the way to another page', async () => {
    await openAndAgree();
    expect(asked[0].release).toHaveBeenCalled();
  });

  it('asks before Android’s Back throws away what they changed on another page, also while a video still opens', async () => {
    native.os = 'android';
    await open([linked, clip('a')]);
    await opens();
    await tap('trim it');
    Object.assign(archive, { uri: (id: string) => (id === 'a' ? 'private-a' : null) });
    await tap('Next');
    await tap('back');
    expect([barTitle(), page()]).toEqual(['Mountain far', null]);
    phone.confirm.mockResolvedValueOnce(false);
    await act(async () => pressBack());
    expect([phone.confirm.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 0]);
    await act(async () => pressBack());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('goes back to the page before it with Android’s Back while it opens', async () => {
    native.os = 'android';
    Object.assign(archive, { uri: (id: string) => (id === 'a' ? 'private-a' : null) });
    await open([clip('a'), linked]);
    await tap('Next');
    expect([barTitle(), page()]).toEqual(['Mountain far', null]);
    await act(async () => pressBack());
    expect([page(), onClose.mock.calls.length, phone.confirm.mock.calls]).toEqual(['Mountain a', 0, []]);
  });

  it('can be stopped, says when it can’t be opened, and never keeps the others from being posted', async () => {
    await open([linked, clip('a')]);
    act(() => asked[0].progress(0.3));
    await tap('iCloud 0.3');
    expect(problem()).toBe('This video is in iCloud.');
    await tap('Try again');
    await act(async () => asked[1].fails('offline'));
    expect(problem()).toBe('This video is in iCloud. Connect to get it.');
    await tap('Try again');
    await act(async () => asked[2].fails('unreadable'));
    expect(problem()).toBeTruthy();
    Object.assign(archive, { uri: () => 'private-a' });
    await tap('Leave this one out');
    expect([page(), step(), onward()]).toEqual(['Mountain a', null, 'Post']);
  });

  it('asks before it is fetched over mobile data, and a no is no failure', async () => {
    phone.mayFetch.mockResolvedValue(false);
    await open([linked]);
    await act(async () => asked[0].fails('cloud'));
    expect(phone.mayFetch).toHaveBeenCalledOnce();
    expect(asked.map(({ network }) => network)).toEqual([false]);
    expect([page(), problem()]).toEqual([null, 'This video is in iCloud.']);
  });

  it.each([
    ['an edit in their photos', { endMs: 9000, version: versionText({ edited: true }) }],
    // The same length, size and day, and another video.
    ['another video in its place', { libraryItem: new LibraryItem('replacement') }],
  ])('needs another yes after %s, and says why', async (_what, changes) => {
    const { now } = await openAndAgree();
    expect(onward()).toBe('Post 2');
    const changed = { ...linked, ...changes };
    Object.assign(archive.links, { latest: async () => changed });
    await now([changed, clip('a')]);
    expect(onward()).toBe('Next');
    await tap('Next');
    await opens(1);
    expect([page(), problem(), phone.queue.mock.calls]).toEqual([
      'Mountain far',
      'This video changed in your photos. Check it again.',
      [],
    ]);
  });

  it('opens again when they change it while its page is up', async () => {
    const { now } = await alone();
    const edited = { ...linked, endMs: 9000, version: versionText({ edited: true }) };
    Object.assign(archive.links, { latest: async () => edited });
    await now([edited]);
    expect(asked[0].release).toHaveBeenCalled();
    await opens(1);
    expect(trim()).toBe('1000-9000');
  });

  it('keeps asking about the log, and has a place for the answer, when the video leaves during the cut', async () => {
    const goesOn = holdQueue();
    const { now } = await alone();
    await tap('Post');
    const { selected, isLogGood, onSkipped } = batch();
    expect(isLogGood(selected[0])).toBe(true);
    const without: Attempt[] = [{ ...linked, link: 'gone', local: false }];
    await now(without);
    expect(isLogGood(selected[0])).toBe(true);
    // Whatever else goes wrong then isn't about its log.
    act(() => onSkipped('far', 'other'));
    expect(result()).toContain('This one didn’t post.');
    phone.gone = ['log-far'];
    await now(without);
    expect(isLogGood(selected[0])).toBe(false);
    act(() => onSkipped('far', { words: 'The log is full' }));
    expect(result()).toContain('The log is full');
    await goesOn();
  });

  it('asks about mobile data while posting as well, when it went to iCloud since', async () => {
    await alone();
    await tap('Post');
    phone.mayFetch.mockResolvedValue(false);
    expect(await batch().mayFetch()).toBe(false);
  });

  it('is not posted on a log that nothing is known about', async () => {
    const goesOn = holdQueue();
    await alone();
    await tap('Post');
    const { selected, isLogGood, onQueued } = batch();
    expect(isLogGood(selected[0])).toBe(true);
    const on = await selected[0].log.settle(null);
    // Added to the queue, so its log is not followed any more.
    act(() => onQueued({ ...selected[0], on, postId: 'sent', queueUri: 'kept' }));
    expect(isLogGood(selected[0])).toBe(false);
    await goesOn();
  });

  it('takes an approved one out when its video is gone before anything was posted', async () => {
    const { now } = await openAndAgree();
    await now([{ ...linked, link: 'gone', local: false }, clip('a')]);
    expect([page(), step(), onward()]).toEqual(['Mountain a', null, 'Post']);
    await now([{ ...linked, link: 'gone', local: false }]);
    expect(result()).toBeNull();
    expect(screen.getByText('This one didn’t post. It may be on the climb already.')).toBeTruthy();
    await tap('close');
    expect(onClose).toHaveBeenCalled();
  });

  it.each([
    ['deleted', { link: 'gone', local: false }, true],
    ['edited', { endMs: 9000, version: versionText({ edited: true }) }, false],
    ['replaced', { isKept: true, libraryItem: new LibraryItem(2) }, false],
  ])('still leads to its post after the video was %s in their photos', async (_what, changes, hasStill) => {
    phone.queue.mockImplementation(async ({ selected, onQueued }) =>
      onQueued({ ...selected[0], on: await selected[0].log.settle(null), postId: 'sent', queueUri: 'kept' }),
    );
    phone.posts = [{ id: 'sent', uri: 'kept' }];
    const { now } = await alone();
    await tap('Post');
    expect(screen.getByTestId('still far')).toBeTruthy();
    await now([{ ...linked, postId: 'sent', ...(changes as Partial<Attempt>) }]);
    // The picture is of their video, so not of one that is another by now.
    expect(screen.queryByTestId('still far') !== null).toBe(hasStill);
    await tap(/^Mountain far, On its way/);
    expect(phone.opened).toMatchObject([{ video: { id: 'sent' } }]);
  });
});
