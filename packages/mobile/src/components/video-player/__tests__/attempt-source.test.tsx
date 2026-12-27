// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { archive, fails, has, known, openings, startLibrary } from './attempt-harness';
import { app } from './fake-app';
import { library } from './fake-library';
import { settled } from './watching';

import { cloudDownloads } from '../../../lib/attempts/cloud-downloads';
import { versionText } from '../../../lib/attempts/__tests__/linked-phone';
import type { Attempt } from '../../../lib/attempts/types';
import { appGoes } from '../../video-post/__tests__/fake-native';
import { useAttemptNow, useAttemptSource } from '../use-attempt-source';

// The file of a private attempt, on its way to the player: out of iCloud, edited meanwhile, or not to be found.

const edited = versionText({ edited: true });
const linked = (changes: Partial<Attempt> = {}) => has('one', { link: 'here', version: versionText(), ...changes });
const onNow = vi.fn();

function start(attempt: Attempt, isWanted = true) {
  const initialProps: { isWanted: boolean; isEditing: boolean; isActive?: boolean } = { isWanted, isEditing: false };
  const view = renderHook(
    (props: typeof initialProps) => useAttemptSource(archive(), attempt, { isActive: true, ...props, onNow }),
    { initialProps },
  );
  const told = () => view.result.current.told;
  const asks = async () => {
    act(() => view.result.current.again(true));
    await settled();
  };
  return { ...view, told, asks };
}
const opens = async (index: number, uri = 'file:///photos/one.mov') => {
  await act(async () => openings.asked[index].opens(uri));
  await settled();
};
const released = () => openings.asked.map(({ release }) => release.mock.calls.length);

beforeEach(() => {
  startLibrary();
  onNow.mockClear();
});
afterEach(cleanup);

describe('the file of an attempt', () => {
  it('stays closed until its page wants it, and is let go of once after that', async () => {
    const { rerender, told, unmount } = start(linked(), false);
    expect([told().kind, openings.asked.length]).toEqual(['closed', 0]);
    rerender({ isWanted: true, isEditing: false });
    await opens(0);
    expect(told()).toMatchObject({ kind: 'open', uri: 'file:///photos/one.mov' });
    rerender({ isWanted: false, isEditing: false });
    expect([told().kind, released()]).toEqual(['closed', [1]]);
    unmount();
    expect(released()).toEqual([1]);
  });

  it('only comes over the network once they ask, and says how far it is', async () => {
    const { told, asks } = start(linked());
    expect(openings.asked[0].network).toBe(false);
    await fails('one', 'cloud');
    expect([told(), openings.asked.length]).toEqual([{ kind: 'stuck', code: 'cloud' }, 1]);

    await asks();
    await fails('one', 'cloud');
    expect(openings.asked.at(-1)?.network).toBe(true);
    act(() => openings.asked.at(-1)?.progress(0.4));
    expect(told()).toMatchObject({ kind: 'coming', fraction: 0.4, stop: expect.any(Function) });
    await opens(2);
    expect(openings.asked.at(-1)?.network).toBe(false);
    await opens(3);
    expect(told().kind).toBe('open');
  });

  it('is where it was when they stop the download, and lets go of it', async () => {
    const { told, asks } = start(linked());
    await fails('one', 'cloud');
    await asks();
    await fails('one', 'cloud');
    act(() => openings.asked[2].progress(0.1));
    const now = told();
    await act(async () => (now.kind === 'coming' ? now.stop() : undefined));
    await settled();
    expect(told()).toEqual({ kind: 'stuck', code: 'cloud' });
    expect(released()).toEqual([1, 1, 1]);
  });

  it('asks before it uses mobile data, and stays put after a no', async () => {
    library.network = { type: 'cellular', details: null };
    app.answers = [false, true];
    const { told, asks } = start(linked());
    await fails('one', 'cloud');
    expect(app.asked).toHaveLength(0);
    await asks();
    await fails('one', 'cloud');
    expect([app.asked.length, told(), openings.asked.length]).toEqual([1, { kind: 'stuck', code: 'cloud' }, 2]);
    await asks();
    await fails('one', 'cloud');
    expect([app.asked.length, openings.asked.length, openings.asked[3].network]).toEqual([2, 4, true]);
  });

  it('gets a file of theirs from personal storage without a question', async () => {
    library.network = { type: 'cellular', details: null };
    const { told, asks } = start(has('one', { local: false, cloud: true }));
    await fails('one', 'cloud');
    await asks();
    await fails('one', 'cloud');
    await opens(2, 'file:///private/one.mp4');
    expect(app.asked).toEqual([]);
    expect(told()).toMatchObject({ kind: 'open', uri: 'file:///private/one.mp4' });
  });

  it('opens it again when they edited it in their photos meanwhile, and passes on how it is now', async () => {
    const { told } = start(linked());
    const now = linked({ version: edited, endMs: 9_000 });
    await opens(0, 'file:///photos/before.mov');
    expect([openings.asked.length, released()]).toEqual([2, [1, 0]]);
    await opens(1);
    expect(told()).toMatchObject({ kind: 'open', uri: 'file:///photos/one.mov' });
    expect(onNow).toHaveBeenLastCalledWith(now);
  });

  it('says what the phone knows now about one that is out of reach, until it opens', async () => {
    const { told, asks } = start(linked());
    const gone = linked({ link: 'gone', local: false });
    await fails('one', 'gone');
    expect(told()).toEqual({ kind: 'stuck', code: 'gone' });
    expect(onNow).toHaveBeenLastCalledWith(gone);
    linked();
    await asks();
    await opens(1);
    expect(told().kind).toBe('open');
  });

  it('does not play one that was removed while it opened', async () => {
    const { told } = start(linked());
    known.clear();
    await opens(0);
    expect(told().kind).toBe('stuck');
    expect(released()).toEqual([1]);
  });

  it('lets go of one that opens too late', async () => {
    const { rerender, told } = start(linked());
    rerender({ isWanted: false, isEditing: false });
    await opens(0);
    expect([told().kind, released()]).toEqual(['closed', [1]]);
  });

  it('goes on with a download while they are in another app', async () => {
    const { told, asks } = start(linked());
    await fails('one', 'cloud');
    await asks();
    await fails('one', 'cloud');
    act(() => openings.asked[2].progress(0.1));
    appGoes('background');
    expect(told().kind).toBe('coming');
    expect(released()[2]).toBe(0);
    appGoes('active');
    await opens(2);
    await opens(3);
    expect(told().kind).toBe('open');
  });
});

describe('in another app', () => {
  it('lets go of one that opens while they are away, and opens it when they are back', async () => {
    const { told } = start(linked());
    appGoes('background');
    await opens(0);
    expect([told().kind, released()]).toEqual(['closed', [1]]);
    appGoes('active');
    expect(openings.asked.map(({ network }) => network)).toEqual([false, false]);
    await opens(1);
    expect([told().kind, released()]).toEqual(['open', [1, 0]]);
  });

  it('finishes the download they asked for, and may still fetch it when the phone did not keep it', async () => {
    const { told, asks } = start(linked());
    await fails('one', 'cloud');
    await asks();
    await fails('one', 'cloud');
    appGoes('background');
    expect(released()[2]).toBe(0);
    await opens(2);
    await opens(3);
    expect([told().kind, released()[2], released()[3]]).toEqual(['closed', 1, 1]);
    appGoes('active');
    await fails('one', 'cloud');
    expect(openings.asked.at(-1)?.network).toBe(true);
  });
});

describe('a download that they swipe away from', () => {
  it('goes on, and shows how far it is when they come back', async () => {
    const { rerender, told, asks } = start(linked());
    await fails('one', 'cloud');
    await asks();
    await fails('one', 'cloud');
    rerender({ isWanted: false, isEditing: false });
    expect([told().kind, released()[2]]).toEqual(['closed', 0]);
    act(() => openings.asked[2].progress(0.6));
    rerender({ isWanted: true, isEditing: false });
    await fails('one', 'cloud');
    expect(told()).toMatchObject({ kind: 'coming', fraction: 0.6 });
  });

  it('plays when it came in while they were away', async () => {
    const { rerender, told, asks, unmount } = start(linked());
    await fails('one', 'cloud');
    await asks();
    await fails('one', 'cloud');
    rerender({ isWanted: false, isEditing: false });
    await opens(2);
    rerender({ isWanted: true, isEditing: false });
    await opens(3);
    expect(told().kind).toBe('open');
    expect(openings.asked.map(({ network }) => network)).toEqual([false, false, true, false]);
    unmount();
    expect(released()).toEqual([1, 1, 1, 1]);
  });

  it('goes before the others once they look at it, and not while its page only gets ready', async () => {
    const { queue } = cloudDownloads(archive());
    cloudDownloads(archive()).add(['x', 'y', 'z', 'one']);
    const { rerender } = start(linked(), false);
    rerender({ isWanted: true, isEditing: false, isActive: false });
    await fails('one', 'cloud');
    expect([...queue.current().items.keys()]).toEqual(['x', 'y', 'z', 'one']);
    rerender({ isWanted: true, isEditing: false, isActive: true });
    expect([...queue.current().items.keys()]).toEqual(['one', 'x', 'y', 'z']);
  });

  it('plays when the queue was done before the phone said that it is in iCloud', async () => {
    const { told } = start(linked());
    act(() => cloudDownloads(archive()).add(['one']));
    await opens(1);
    await act(async () => openings.asked[0].fails('cloud'));
    await settled();
    await opens(2);
    expect(told().kind).toBe('open');
  });

  it('says why it did not come, and tries again', async () => {
    const { told, asks } = start(linked());
    await fails('one', 'cloud');
    await asks();
    await fails('one', 'cloud');
    await fails('one', 'full');
    expect(told()).toEqual({ kind: 'stuck', code: 'full' });
    await asks();
    await fails('one', 'cloud');
    expect([told().kind, openings.asked.at(-1)?.network]).toEqual(['coming', true]);
  });
});

it('asks nothing about mobile data once they left the page', async () => {
  const network = Promise.withResolvers<object>();
  library.fetchNetwork = () => network.promise;
  const { rerender, asks } = start(linked());
  await fails('one', 'cloud');
  await asks();
  await fails('one', 'cloud');
  rerender({ isWanted: false, isEditing: false });
  await act(async () => network.resolve({ type: 'cellular', details: null }));
  await settled();
  expect(app.asked).toEqual([]);
  expect(openings.asked).toHaveLength(2);
});

describe('the attempt behind it', () => {
  it('follows the library, and stays what it was when it is not in there any more', async () => {
    const listed = has('one');
    const { result, rerender } = renderHook(() => useAttemptNow(archive(), listed)[0]);
    const now = has('one', { postId: 'video-9' });
    library.revision += 1;
    rerender();
    await settled();
    expect(result.current).toBe(now);
    known.clear();
    library.revision += 1;
    rerender();
    await settled();
    expect(result.current).toBe(now);
  });
});
