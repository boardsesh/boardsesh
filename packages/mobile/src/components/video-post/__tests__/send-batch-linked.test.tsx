// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import { approvedLog, archive, clip, phone, Saved, tap } from './send-batch-harness';
import { fakeOpenings } from '../../../lib/attempts/__tests__/fake-opening';
import { versionText } from '../../../lib/attempts/__tests__/linked-phone';
import { LibraryItem } from '../../../lib/attempts/link-version';
import { pressBack } from './fake-native';

describe('a send that stays in their own photos', () => {
  const linked = clip('far', {
    bytes: 1,
    link: 'here',
    version: versionText(),
    libraryItem: new LibraryItem('original'),
  });
  const setUp = () => {
    const { asked, openVideo } = fakeOpenings();
    Object.assign(archive, {
      uri: () => null,
      openVideo,
      links: { latest: async () => ({ ...linked, version: undefined, endMs: 9000 }), isSame: async () => true },
      run: (work: () => unknown) => work(),
      catalog: { byIds: async () => [linked] },
    });
    const view = render(<Saved clips={[linked]} />);
    tap('Choose sends to post');
    tap('Review send for beta');
    return Object.assign(asked, { view });
  };

  it('redraws the cover only when the linked file changes on a fresh archive read', () => {
    const view = render(<Saved clips={[linked]} />);
    tap('Choose sends to post');
    expect(screen.getByText('far cover 0')).toBeTruthy();
    phone.still.mockClear();
    view.rerender(<Saved clips={[{ ...linked, libraryItem: new LibraryItem('original') }]} />);
    expect(phone.still).not.toHaveBeenCalled();
    view.rerender(<Saved clips={[{ ...linked, libraryItem: new LibraryItem('replacement') }]} />);
    expect(phone.still.mock.calls).toEqual([['far']]);
  });

  it('opens the editor once it is here, on the video the way it is now', async () => {
    const [video] = setUp();
    act(() => video.progress(0.3));
    expect(screen.getByText('iCloud 0.3')).toBeTruthy();
    expect(phone.editor).not.toHaveBeenCalled();
    await act(async () => video.opens('file:///photos/far.mov'));
    expect(screen.queryByText('iCloud 0.3')).toBeNull();
    expect(phone.editor.mock.lastCall?.[0]).toMatchObject({
      bytes: 48_000_000,
      video: { uri: 'file:///photos/far.mov' },
      archive: {
        batch: { kind: 'select' },
        edit: { trim: { endMs: 9000 } },
        savedTrim: { startMs: 1000, endMs: 9000 },
      },
    });
    expect(video.release).not.toHaveBeenCalled();
  });

  it('stops with Back, and says when it can not be opened', async () => {
    const asked = setUp();
    act(() => asked[0].progress(0.3));
    await act(async () => pressBack());
    expect(asked[0].release).toHaveBeenCalled();
    expect(screen.queryByText(/Couldn’t open this send/)).toBeNull();
    tap('Review send for beta');
    await act(async () => asked[1].fails('offline'));
    expect(screen.getByText(/Connect to get it/)).toBeTruthy();
    tap('Review send for beta');
    await act(async () => asked[2].fails('unreadable'));
    expect(screen.getByText(/Couldn’t open this send/)).toBeTruthy();
    expect(phone.editor).not.toHaveBeenCalled();
  });

  it('asks before it is fetched over mobile data, and a no is no failure', async () => {
    const asked = setUp();
    phone.mayFetch.mockResolvedValue(false);
    await act(async () => asked[0].fails('cloud'));
    expect(phone.mayFetch).toHaveBeenCalledOnce();
    expect(asked.map(({ network }) => network)).toEqual([false]);
    expect(phone.editor).not.toHaveBeenCalled();
    expect(screen.queryByText(/Couldn’t open this send/)).toBeNull();
    expect(screen.getByText('Review send for beta')).toBeTruthy();
  });

  const approve = async (asked: ReturnType<typeof setUp>) => {
    Object.assign(archive.links, { latest: async () => linked });
    await act(async () => asked[0].opens('file:///photos/far.mov'));
    const { batch, edit } = phone.editor.mock.lastCall?.[0].archive ?? {};
    act(() => {
      if (batch?.kind === 'select' && edit) {
        batch.add(edit, approvedLog('far'));
      }
    });
  };

  it('says why an approved one left the selection after an edit in their photos', async () => {
    const asked = setUp();
    await approve(asked);
    expect(screen.getByText('Post selected (1)')).toBeTruthy();
    asked.view.rerender(<Saved clips={[{ ...linked, endMs: 9000, version: versionText({ edited: true }) }]} />);
    expect(screen.getByText('Post selected (0)')).toBeTruthy();
    expect(screen.getByText(/changed in your photos/)).toBeTruthy();
  });

  it('requires fresh approval when a different Photos item has identical metadata', async () => {
    const asked = setUp();
    await approve(asked);
    expect(screen.getByText('Post selected (1)')).toBeTruthy();
    asked.view.rerender(<Saved clips={[{ ...linked, libraryItem: new LibraryItem('replacement') }]} />);
    expect(screen.getByText('Post selected (0)')).toBeTruthy();
    expect(screen.getByText(/changed in your photos/)).toBeTruthy();
    expect(phone.queue).not.toHaveBeenCalled();
  });

  it('keeps asking about the log, and has a place for the answer, when the video leaves during the cut', async () => {
    const asked = setUp();
    await approve(asked);
    let batch: Parameters<typeof phone.queue>[0] | undefined;
    const cutting = Promise.withResolvers<void>();
    phone.queue.mockImplementation((started) => {
      batch = started;
      return cutting.promise;
    });
    await act(async () => tap('Post selected (1)'));
    const isLogGood = () => batch?.isLogGood(batch.selected[0]);
    expect(isLogGood()).toBe(true);
    const without: Attempt[] = [{ ...linked, link: 'gone', local: false }];
    asked.view.rerender(<Saved clips={without} />);
    expect(isLogGood()).toBe(true);
    // Whatever else goes wrong then isn't about its log.
    act(() => batch?.onSkipped('far', 'other'));
    expect(screen.getByText(/^Skipped\. Check/)).toBeTruthy();
    phone.gone = ['log-far'];
    asked.view.rerender(<Saved clips={without} />);
    expect(isLogGood()).toBe(false);
    act(() => batch?.onSkipped('far', { words: 'The log is full' }));
    expect(screen.getByText('The log is full')).toBeTruthy();
    await act(async () => cutting.resolve());
    expect(screen.getByText('The log is full')).toBeTruthy();
  });

  it('asks about mobile data while posting as well, when it went to iCloud since', async () => {
    const asked = setUp();
    await approve(asked);
    await act(async () => tap('Post selected (1)'));
    const [{ mayFetch }] = phone.queue.mock.calls[0];
    phone.mayFetch.mockResolvedValue(false);
    expect(await mayFetch()).toBe(false);
  });

  it('is not posted on a log that nothing is known about', async () => {
    const asked = setUp();
    await approve(asked);
    await act(async () => tap('Post selected (1)'));
    const [{ selected, isLogGood, onQueued }] = phone.queue.mock.calls[0];
    expect(isLogGood(selected[0])).toBe(true);
    const on = await selected[0].log.settle();
    // Added to the queue, so its log is not followed any more.
    act(() => onQueued({ ...selected[0], on, postId: 'sent', queueUri: 'kept' }));
    expect(isLogGood(selected[0])).toBe(false);
  });

  it('takes an approved one off the screen when its video is gone before anything was posted', async () => {
    const asked = setUp();
    await approve(asked);
    expect(screen.getByText('Post selected (1)')).toBeTruthy();
    asked.view.rerender(<Saved clips={[{ ...linked, link: 'gone', local: false }]} />);
    expect(screen.queryByText('Post selected (1)')).toBeNull();
    expect(screen.queryByText('Review send for beta')).toBeNull();
  });

  it.each(['before', 'after'])('shares the queued cut %s the list shows a kept replacement', async (when) => {
    const asked = setUp();
    await approve(asked);
    phone.queue.mockImplementation(async ({ selected, onQueued }) =>
      onQueued({ ...selected[0], on: await selected[0].log.settle(), postId: 'sent', queueUri: 'kept' }),
    );
    phone.posts = [{ id: 'sent', uri: 'kept' }];
    await act(async () => tap('Post selected (1)'));
    Object.assign(archive, { uri: () => 'file:///replacement.mp4' });
    const replacement: Attempt = { ...linked, isKept: true, libraryItem: new LibraryItem(2) };
    Object.assign(archive.links, { latest: async () => replacement });
    if (when === 'after') {
      expect(screen.getByText(/far cover/)).toBeTruthy();
      phone.still.mockClear();
      asked.view.rerender(<Saved clips={[replacement]} />);
      expect(screen.queryByText(/far cover/)).toBeNull();
      expect(phone.still).not.toHaveBeenCalled();
    }
    tap('View post and sharing options');
    if (when === 'before') {
      expect(phone.editor).toHaveBeenCalledTimes(1);
      await act(async () => asked[1].opens('file:///replacement.mp4'));
      await act(async () => asked[2].opens('file:///replacement.mp4'));
      expect(asked[2].release).toHaveBeenCalled();
    }
    expect(phone.editor.mock.lastCall?.[0]).toMatchObject({
      video: { uri: '' },
      archive: { batch: { kind: 'queued', id: 'sent' } },
    });
  });

  it.each(['deleted', 'edited'])('still shows a post after its video was %s in their photos', async (what) => {
    const asked = setUp();
    await approve(asked);
    phone.queue.mockImplementation(async ({ selected, onQueued }) =>
      onQueued({ ...selected[0], on: await selected[0].log.settle(), postId: 'sent', queueUri: 'kept' }),
    );
    phone.posts = [{ id: 'sent', uri: 'kept' }];
    await act(async () => tap('Post selected (1)'));
    tap('View post and sharing options');
    if (what === 'edited') {
      Object.assign(archive.links, { latest: async () => ({ ...linked, version: versionText({ edited: true }) }) });
      // The list hears about the edit as well.
      asked.view.rerender(
        <Saved clips={[{ ...linked, postId: 'sent', endMs: 9000, version: versionText({ edited: true }) }]} />,
      );
      expect(screen.getByText('View post and sharing options')).toBeTruthy();
      await act(async () => asked[1].opens('file:///photos/before.mov'));
      await act(async () => asked[2].opens('file:///photos/far.mov'));
      expect(asked[2].release).toHaveBeenCalled();
    } else {
      await act(async () => asked[1].fails('gone'));
    }
    expect(phone.editor.mock.lastCall?.[0]).toMatchObject({
      video: { uri: '' },
      archive: { batch: { kind: 'queued', id: 'sent' }, edit: { trim: { endMs: 11000 } } },
    });
    expect(screen.queryByText(/Couldn’t open this send/)).toBeNull();
  });
});
