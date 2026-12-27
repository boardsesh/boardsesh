// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  archive,
  closed,
  fails,
  fileOf,
  has,
  hasRead,
  known,
  openPlayer,
  releases,
  starts,
  startLibrary,
} from './attempt-harness';
import { app } from './fake-app';
import { library } from './fake-library';
import { list } from './fake-list';
import { again, enabled, files, isLoading, menu, on, picks, taps, words } from './tapping';
import { has as hasButton, mostWhile, press, settled } from './watching';

import { climbLog } from '../../../dev/fixtures/climb-logs';
import type { Attempt } from '../../../lib/attempts/types';
import { newest, reports } from '../../video-compare/__tests__/fake-video';
import { native } from '../../video-post/__tests__/fake-native';

// What Your videos can do with a video, from its page in the player: another climb or log, and where it is kept.
// Compare is in `attempt-compare.test.tsx`.

const LINKED = { link: 'here', version: undefined, local: false } as const;
const IN_STORAGE = { cloud: true, local: false } as const;
const NOT_SAVED = 'Couldn’t save every change. Check your videos and try again.';

beforeEach(startLibrary);
afterEach(cleanup);

describe('what is in ⋯', () => {
  const about = ['Change log', 'Change climb', 'Mark as send'];
  const first = ['Trim and crop', 'Compare', 'Share to Instagram', 'All your videos', ...about];
  const withoutFile = ['All your videos', ...about];
  const kept = { ...LINKED, isKept: true, local: true } as const;
  it.each<[string, Partial<Attempt>, string[]]>([
    ['filmed here', {}, [...first, 'Export original', 'Remove']],
    ['in their photos', LINKED, [...first, 'Keep a copy in Boardsesh', 'Remove']],
    ['with a copy', kept, [...first, 'Remove the copy', 'Export original', 'Remove']],
    [
      'with an old copy',
      { ...kept, isCopyOld: true },
      [...first, 'Update the copy', 'Remove the copy', 'Export original', 'Remove'],
    ],
    // Nothing can get it from there until they connect their storage again.
    ['only in a storage that is not connected', IN_STORAGE, withoutFile],
  ])('is only what this phone can do with one %s', async (_which, changes, rows) => {
    await openPlayer([has('one', changes)]);
    expect(menu()).toEqual(rows);
  });

  it('has nothing on the page that needs a video this phone can’t get', async () => {
    await openPlayer([has('one', { ...IN_STORAGE, outcome: 'send' })]);
    expect(['Trim and crop', 'Post'].map(hasButton)).toEqual([false, false]);
    cleanup();
    Object.assign(archive(), { sync: { enabled: true } });
    await openPlayer([has('one', { ...IN_STORAGE, outcome: 'send' })]);
    // Trim and crop is in ⋯ and on the rail.
    expect([on(0).getAllByRole('button', { name: 'Trim and crop' }).length, hasButton('Post')]).toEqual([2, true]);
    expect(menu()).toContain('Share to Instagram');
  });

  it('says which storage to connect instead of Get it now, and has that once it is', async () => {
    await openPlayer([has('one', IN_STORAGE)]);
    await fails('one', 'cloud');
    on(0).getByText('This video is in your personal storage. Reconnect it in Settings › Videos › Storage to watch.');
    expect(['Get it now', 'Try again'].map(hasButton)).toEqual([false, false]);
    cleanup();
    Object.assign(archive(), { sync: { enabled: true } });
    await openPlayer([has('one', IN_STORAGE)]);
    await fails('one', 'cloud');
    expect(hasButton('Get it now')).toBe(true);
  });

  it('has their personal storage once that is connected', async () => {
    Object.assign(archive(), { sync: { enabled: true } });
    await openPlayer([has('far', IN_STORAGE)]);
    expect(menu().slice(first.length)).toEqual(['Export original']);
    cleanup();
    await openPlayer([has('near', { cloud: true, canEvict: true })]);
    expect(menu().slice(first.length)).toEqual(['Export original', 'Free device space', 'Delete provider copy']);
  });

  it('keeps a posted one on its climb, so only the log is up for a change', async () => {
    await openPlayer([has('one', { postId: 'video-9' })]);
    expect(menu()).toContain('Change log');
    expect(menu()).not.toContain('Change climb');
  });

  it('has Compare only with something to put next to it, on a phone that can', async () => {
    app.canWatch = false;
    await openPlayer([has('one')]);
    expect(menu()).not.toContain('Compare');
    cleanup();
    has('elsewhere', { climbUuid: 'climb-9' });
    has('lost', { local: false });
    has('far', IN_STORAGE);
    await openPlayer([has('one')]);
    expect(menu()).not.toContain('Compare');
    cleanup();
    Object.assign(archive(), { sync: { enabled: true } });
    await openPlayer([has('one')]);
    expect(menu()).toContain('Compare');
    cleanup();
    Object.assign(archive(), { sync: { enabled: false } });
    has('two');
    await openPlayer([has('one')]);
    expect(menu()).toContain('Compare');
    cleanup();
    library.canCompare = false;
    await openPlayer([has('one')]);
    expect(menu()).not.toContain('Compare');
  });
});

describe('another log', () => {
  it('is for the video on the page and no other, and they stay on it', async () => {
    library.logs = [climbLog('log-2', 2, { climb_uuid: 'climb-1' })];
    const view = await openPlayer([has('one'), has('two'), has('three')]);
    await starts('one');
    await list.dragsTo(1);
    await starts('two');
    reports(fileOf('two'), 6);
    await taps('Change log');
    // The player let go of the video, and the pages stay where they are.
    expect(files()).toEqual([]);
    await list.dragsTo(2);
    expect(screen.getByTestId('pages').dataset.offset).toBe('800');
    await picks('Sent in 4 · 40°');
    await view.again();
    expect(library.attached).toEqual([{ ids: ['two'], log: 'log-2' }]);
    expect([known.get('one')?.tickUuid, known.get('three')?.tickUuid]).toEqual(['log-1', 'log-1']);
    expect([screen.queryByRole('dialog'), list.count(), words(1).includes('Climb two')]).toEqual([null, 4, true]);
    await starts('two');
    expect(newest(fileOf('two')).currentTime).toBe(6);
  });

  it('can be a new one', async () => {
    await openPlayer([has('one'), has('two')]);
    await taps('Change log');
    await picks('New log');
    await taps('Save the log');
    expect(library.attached).toEqual([{ ids: ['one'], log: 'new-log' }]);
  });

  it('leaves nothing else to do with the video while the sheet for a new one is on its way', async () => {
    const climb = Promise.withResolvers<void>();
    library.climb = climb.promise;
    await openPlayer([has('one', { outcome: 'send' }), has('two')]);
    await starts('one');
    await taps('Change log');
    await picks('New log');
    // There is no sheet to see yet, so the page says that something is coming.
    expect([hasButton('Save the log'), isLoading()]).toEqual([false, true]);
    press('Post');
    for (const edit of on(0).getAllByRole('button', { name: 'Trim and crop' })) {
      fireEvent.click(edit);
    }
    await settled();
    expect(library.reviewed).toEqual([]);
    expect(enabled()).toEqual(['All your videos']);
    await act(async () => climb.resolve());
    await settled();
    expect([hasButton('Save the log'), isLoading()]).toEqual([true, false]);
    await taps('Save the log');
    await starts('one');
    expect(library.attached).toEqual([{ ids: ['one'], log: 'new-log' }]);
    // Nothing of what they tapped comes after all, and by now all of it can.
    expect([library.reviewed.length, screen.queryByTestId('editor')]).toEqual([0, null]);
    press('Post');
    await settled();
    expect(library.reviewed).toHaveLength(1);
  });

  it('says that it is loading for the second new one on the same page too', async () => {
    await openPlayer([has('one')]);
    await taps('Change log');
    await picks('New log');
    await taps('Save the log');
    const climb = Promise.withResolvers<void>();
    library.climb = climb.promise;
    await taps('Change log');
    await picks('New log');
    expect([hasButton('Save the log'), isLoading()]).toEqual([false, true]);
    await act(async () => climb.resolve());
    await settled();
    expect([hasButton('Save the log'), isLoading()]).toEqual([true, false]);
  });

  it('says on the sheet that it was not saved, and not once more after it', async () => {
    library.logs = [climbLog('log-2', 2, { climb_uuid: 'climb-1' })];
    Object.assign(archive(), { attach: async () => Promise.reject(new Error('disk full')) });
    await openPlayer([has('one')]);
    await taps('Change log');
    await picks('Sent in 4 · 40°');
    expect(screen.getByRole('alert').textContent).toBe(NOT_SAVED);
    fireEvent.click(screen.getByTestId('sheet-top-bar-leading'));
    await settled();
    expect([screen.queryByRole('dialog'), app.told]).toEqual([null, []]);
  });
});

describe('another climb', () => {
  const moves = async () => {
    await taps('Change climb');
    await taps('The other climb');
  };

  it('is for the video on the page and no other, and they stay on it', async () => {
    const view = await openPlayer([has('one'), has('two'), has('three')]);
    await starts('one');
    await list.dragsTo(1);
    await starts('two');
    await moves();
    await view.again();
    expect(library.moved.map(({ ids }) => ids)).toEqual([['two']]);
    expect(['one', 'three'].map((id) => known.get(id)?.climbUuid)).toEqual(['climb-1', 'climb-1']);
    expect([list.count(), screen.getByTestId('pages').dataset.offset]).toEqual([4, '800']);
    expect(words(1)).toContain('The other one');
    expect(native.said.at(-1)).toBe('1 video moved to The other one');
    await starts('two');
    // It stands where they left it, as after every other sheet.
    expect(newest(fileOf('two')).playing).toBe(false);
    // Also for whoever swipes on and comes back.
    await list.dragsTo(0);
    expect(words(0)).toContain('Climb one');
    await list.dragsTo(2);
    expect(words(2)).toContain('Climb three');
    await list.dragsTo(1);
    expect(words(1)).toContain('The other one');
  });

  it('has All your videos open on the climb it is on now', async () => {
    const seeAttempts = vi.fn();
    const view = await openPlayer([has('one')], { seeAttempts });
    await moves();
    await view.again();
    await taps('All your videos');
    expect(seeAttempts).not.toHaveBeenCalled();
    const { readVisit } = await import('../../attempts/open-attempts');
    const { params } = app.pushed.at(-1) as { params: { id: string } };
    expect(readVisit(params.id)?.project).toMatchObject({ climbUuid: 'climb-2', angle: 45 });
  });

  it('goes back to Your videos when the player lies on it, wherever the video is by now', async () => {
    const view = await openPlayer([has('one'), has('two')]);
    await moves();
    await view.again();
    const { length } = app.pushed;
    await taps('All your videos');
    expect([closed.mock.calls.length, app.pushed.length]).toEqual([1, length]);
  });

  it('stays where it was when it could not be saved, and says so once', async () => {
    library.move = async () => Promise.reject(new Error('disk full'));
    const view = await openPlayer([has('one')]);
    await moves();
    await view.again();
    expect(app.told).toEqual([NOT_SAVED]);
    expect(words(0)).toContain('Climb one');
    expect(screen.queryByTestId('which climb')).toBeNull();
  });

  it('is nothing at all when they go back', async () => {
    await openPlayer([has('one')]);
    await taps('Change climb');
    await taps('Back from the climbs');
    expect([library.moved, hasButton('Change climb')]).toEqual([[], true]);
  });

  it('only shows its pictures once the players before it are gone', async () => {
    await openPlayer([has('one'), has('two')]);
    await starts('one');
    await hasRead('one');
    await starts('two');
    expect(files()).toEqual(['one.mp4', 'two.mp4']);
    const most = await mostWhile(async () => {
      await taps('Change climb');
    });
    expect([most, files()]).toEqual([1, ['still-one']]);
    await taps('Back from the climbs');
    await again();
    // By now it is loaded, so nothing but its turn keeps it from being up with the players.
    press('Change climb');
    expect([screen.queryByTestId('which climb'), files()]).toEqual([null, ['one.mp4', 'two.mp4']]);
    await settled();
    expect(files()).toEqual(['still-one']);
  });
});

describe('a copy in Boardsesh', () => {
  it('says how far it is, and can be stopped', async () => {
    const waits = Promise.withResolvers<void>();
    let stopped: AbortSignal | undefined;
    library.copy = async (_id, { signal, onProgress }) => {
      stopped = signal;
      onProgress(0.4);
      await waits.promise;
    };
    app.answers = [true];
    await openPlayer([has('one', LINKED)]);
    await starts('one');
    press('Keep a copy in Boardsesh');
    await settled();
    expect(screen.getByText('Getting it from iCloud · 40%')).toBeTruthy();
    // The file is not open while it is being copied.
    expect(releases('one')).toEqual([1]);
    // The rest waits, but for the way out.
    const { disabled } = screen.getByRole<HTMLButtonElement>('button', { name: 'Change log' });
    const allMine = screen.getByRole<HTMLButtonElement>('button', { name: 'All your videos' });
    expect([disabled, allMine.disabled]).toEqual([true, false]);
    press('Cancel');
    expect(stopped?.aborted).toBe(true);
    await act(async () => waits.resolve());
    await starts('one');
    expect(newest(fileOf('one')).playing).toBe(true);
  });

  it('is in ⋯ once it is there', async () => {
    app.answers = [true];
    const view = await openPlayer([has('one', LINKED)]);
    await taps('Keep a copy in Boardsesh');
    await view.again();
    expect(menu()).toContain('Remove the copy');
    expect(menu()).not.toContain('Keep a copy in Boardsesh');
  });
});

describe('the rules before the first post', () => {
  it('leave nothing else to do with the video while they are up', async () => {
    library.rulesAccepted = false;
    await openPlayer([has('one', { outcome: 'send' })]);
    await starts('one');
    press('Post');
    await settled();
    expect(enabled()).toEqual(['All your videos']);
    // Somebody quick, or a screen reader that is still on the page.
    for (const edit of on(0).getAllByRole('button', { name: 'Trim and crop' })) {
      fireEvent.click(edit);
    }
    await settled();
    press('Not now');
    await starts('one');
    expect([screen.queryByTestId('editor'), enabled().includes('Trim and crop')]).toEqual([null, true]);
  });
});

describe('Trim and crop', () => {
  it.each([
    ['Post', 'at once'],
    ['Post', 'a bit later'],
    ['Share to Instagram', 'at once'],
    ['Share to Instagram', 'a bit later'],
  ])('never opens under the screen that %s is on its way to, tapped %s', async (goes, when) => {
    const video = Promise.withResolvers<string>();
    library.download = () => video.promise;
    await openPlayer([has('one', { outcome: 'send' })]);
    await starts('one');
    const edits = on(0).getAllByRole('button', { name: 'Trim and crop' });
    expect(edits).toHaveLength(2);
    press(goes);
    if (when === 'a bit later') {
      await settled();
    }
    for (const edit of edits) {
      fireEvent.click(edit);
    }
    await settled();
    await act(async () => video.resolve('file:///one.mp4'));
    await settled();
    // The page opens its own file again after that, which is what the editor was waiting for.
    await starts('one');
    expect(screen.queryByTestId('editor')).toBeNull();
    expect(goes === 'Post' ? library.reviewed.length : library.shared.length).toBe(1);
  });
});
