// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { PlaceToPost } from '../use-place-to-post';

// Whether a ticked send can go up without its page, for everything the log, the board and the phone can say.

const { phone } = vi.hoisted(() => ({ phone: { place: {} as unknown, draft: null as unknown } }));
const titles = vi.hoisted(() => ({
  postTitleReader: vi.fn(),
  checkSavedTitle: vi.fn<() => Promise<boolean>>(),
}));
vi.mock('../../../lib/video-post/read-post-title', () => titles);
vi.mock('../use-place-to-post', () => ({
  usePlaceToPost: (draft: unknown) => {
    phone.draft = draft;
    return phone.place;
  },
}));

import { climbLog } from '../../../dev/fixtures/climb-logs';
import { NAMED_BOARD } from '../../../dev/fixtures/videos';
import { SendCheck, type Checked } from '../SendCheck';

const NEWEST = climbLog('newest');
const OLDER = climbLog('older', 20);
const HOUR = 60 * 60_000;
const clip = {
  id: 'one',
  climbName: 'Floats Your Boat',
  climbUuid: 'abc',
  boardName: 'kilter',
  angle: 40,
  isMirror: false,
  tickUuid: 'newest',
  recordedAt: Date.parse(NEWEST.climbed_at),
  width: 1080,
  height: 1920,
  startMs: 0,
  endMs: 20_000,
} as Attempt;
type Changes = Partial<Omit<PlaceToPost, 'log'>> & { log?: object };
const at = ({ log, ...changes }: Changes = {}) => ({
  target: { climb: { uuid: 'abc' } },
  board: NAMED_BOARD,
  boardList: 'ready',
  isReady: true,
  problem: null,
  log: {
    on: { kind: 'log', log: NEWEST },
    choices: { list: 'ready', logs: [NEWEST, OLDER] },
    isWaiting: false,
    audience: 'public',
    approve: () => ({ uuid: 'newest' }),
    ...log,
  },
  ...changes,
});
const isSame = vi.fn<() => Promise<boolean>>();
const archive = { links: { isSame } } as unknown as Archive;
const onChecked = vi.fn<(clip: Attempt, checked: Checked) => void>();

async function check(changes: Changes = {}, patch: Partial<Attempt> = {}) {
  phone.place = at(changes);
  const element = () => <SendCheck archive={archive} clip={{ ...clip, ...patch }} onChecked={onChecked} />;
  const view = render(element());
  await act(async () => {});
  return {
    now: async (next: Changes) => {
      phone.place = at(next);
      view.rerender(element());
      await act(async () => {});
    },
  };
}
const answer = () => onChecked.mock.lastCall?.[1] ?? null;
const GETTING = { kind: 'getting', hasFailed: false };

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  isSame.mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a ticked send', () => {
  it('opens the normal page for a local send with a visible title', async () => {
    titles.postTitleReader.mockReturnValue(vi.fn());
    titles.checkSavedTitle.mockResolvedValue(true);
    await check({}, { local: true });
    expect(titles.postTitleReader).toHaveBeenCalledWith(clip.climbName);
    expect(answer()).toEqual({ reasons: ['caption'] });
    expect(onChecked).toHaveBeenCalledOnce();
  });

  it('keeps the usual decision when a title arrives after the time limit', async () => {
    const late = Promise.withResolvers<boolean>();
    titles.postTitleReader.mockReturnValue(vi.fn());
    titles.checkSavedTitle.mockReturnValue(late.promise);
    await check({}, { local: true });
    expect(answer()).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(answer()).toMatchObject({ place: {} });
    await act(async () => late.resolve(true));
    expect(onChecked).toHaveBeenCalledOnce();
  });

  it('skips offloaded video, older builds and sends with an existing review step', async () => {
    await check({}, { local: true });
    expect(answer()).toMatchObject({ place: {} });
    cleanup();
    titles.postTitleReader.mockReturnValue(vi.fn());
    await check({}, { local: false });
    expect(answer()).toMatchObject({ place: {} });
    cleanup();
    await check({}, { local: true, checkFinishBeforePost: true });
    expect(answer()).toEqual({ reasons: ['finish'] });
    expect(titles.checkSavedTitle).not.toHaveBeenCalled();
  });

  it('goes up with the log it is filed under and the board of that', async () => {
    await check();
    expect(answer()).toMatchObject({ place: { log: { uuid: 'newest' }, board: NAMED_BOARD } });
    expect(onChecked).toHaveBeenCalledOnce();
  });

  it('goes up without a board when the server says there is none', async () => {
    await check({ board: null });
    expect(answer()).toMatchObject({ place: { board: null } });
  });

  it.each<[string, Changes, Partial<Attempt>, string[]]>([
    ['logs that didn’t load', { log: { choices: { list: 'failed', logs: [] }, on: GETTING } }, {}, ['unsure']],
    ['boards that didn’t load', { board: null, boardList: 'failed' }, {}, ['unsure']],
    ['a log that would be a new one', { log: { on: { kind: 'new' } } }, {}, ['log']],
    ['the board of a newer log', { log: { on: { kind: 'log', log: OLDER } } }, { tickUuid: 'older' }, ['unsure']],
    ['a second send of that day', {}, { tickUuid: null, recordedAt: Date.parse(OLDER.climbed_at) + 8 * HOUR }, ['log']],
    ['something they have to do first', { isReady: false, problem: 'Pick a grade' }, {}, ['unsure']],
    ['a log without a name', { log: { approve: () => null } }, {}, ['unsure']],
    ['a video that lies on its side', {}, { width: 1920, height: 1080 }, ['crop']],
    ['a copy of a video that is another one by now', {}, { isCopyOld: true, isKept: true, link: 'here' }, ['changed']],
  ])('needs a look for %s', async (_what, changes, patch, reasons) => {
    await check(changes, patch);
    expect(answer()).toEqual({ reasons });
  });

  it('without a filming time goes on no log by itself, not even on the one of the day it came in', async () => {
    const undated = { sessionId: 'evening' };
    await check({ log: { on: { kind: 'which' }, isWaiting: true } }, { tickUuid: null, undated });
    expect(phone.draft).toMatchObject({ filmedMs: null, undated });
    expect(answer()).toEqual({ reasons: ['log'] });
    cleanup();
    await check({}, { tickUuid: null, undated });
    expect(answer()).toEqual({ reasons: ['log'] });
    cleanup();
    // The one it is on is no guess.
    await check({}, { undated });
    expect(answer()).toMatchObject({ place: { log: { uuid: 'newest' } } });
  });

  it.each([
    ['changed', async () => false],
    ['unsure', async () => Promise.reject(new Error('no access'))],
  ])('asks Photos about a linked one: %s', async (reason, says) => {
    isSame.mockImplementation(says);
    await check({}, { link: 'here' });
    expect(answer()).toEqual({ reasons: [reason] });
  });

  it('says nothing any more once they left', async () => {
    const photos = Promise.withResolvers<boolean>();
    isSame.mockReturnValue(photos.promise);
    await check({}, { link: 'here' });
    cleanup();
    await act(async () => {
      photos.resolve(true);
      vi.advanceTimersByTime(60_000);
    });
    expect(onChecked).not.toHaveBeenCalled();
  });

  it.each<[string, Changes]>([
    ['the logbook', { log: { on: GETTING, choices: { list: 'loading', logs: [] } } }],
    ['the board', { board: null, boardList: 'loading' }],
    ['who can see the log', { log: { audience: 'unknown' } }],
  ])('waits for %s, but not for long', async (_what, changes) => {
    const { now } = await check(changes);
    expect(answer()).toBeNull();
    await now({});
    expect(answer()).toMatchObject({ place: {} });
    cleanup();
    onChecked.mockClear();
    await check(changes);
    await act(async () => {
      vi.advanceTimersByTime(6_000);
    });
    expect(answer()).toEqual({ reasons: ['unsure'] });
  });
});
