// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { film } from '../../../lib/attempts/check-questions/__tests__/import';
import type { Reading } from '../../../lib/attempts/ending-scan-readings';
import type { Archive } from '../../../lib/attempts/use-archive';

// The player of a question with the real deck behind it: where it opens, what it plays over and over, and what a
// finger or a late reading does to that.

const phone = vi.hoisted(() => ({
  archive: null as unknown,
  readings: new Map<string, object>(),
  listeners: new Set<() => void>(),
  reducesMotion: false,
  canCheck: true,
  stored: vi.fn(),
}));
type LineProps = { loop: unknown; elapsed: number; onGrab: () => void; onSeek: (to: number) => void };
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  useReducedMotion: () => phone.reducesMotion,
}));
vi.mock('expo-video', async () => (await import('../../video-compare/__tests__/fake-video')).expoVideo);
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('posthog-react-native', async () => {
  const { Box } = await import('../../video-post/__tests__/fake-native');
  return { PostHogMaskView: Box };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {} }));
vi.mock('../../../lib/attempts/stored-endings', () => ({ storedReadings: phone.stored }));
vi.mock('../../../lib/attempts/ending-scan-engine', () => ({
  canCheckEndings: () => phone.canCheck,
  endingScan: {
    state: () => phone,
    subscribe: (listener: () => void) => {
      phone.listeners.add(listener);
      return () => phone.listeners.delete(listener);
    },
    guard: () => () => {},
    freeForImport: () => {},
  },
}));
vi.mock('../../your-videos/use-sorting-source', async () => {
  const { useMemo } = await import('react');
  return {
    useSortingSource: (
      _archive: unknown,
      { id, sourceRevision }: typeof clip,
      { isWanted }: { isWanted: boolean },
    ) => ({
      watchable: useMemo(
        () =>
          isWanted
            ? { key: `${id}-${sourceRevision}`, source: `${id}.mp4`, seconds: 20, kept: null, onBroke: () => {} }
            : null,
        [id, sourceRevision, isWanted],
      ),
      notice: null,
      still: null,
      size: null,
    }),
  };
});
// It has the pages of the whole feed in it.
vi.mock('../../video-player/VideoPage', () => ({ useOneAfterAnother: (wanted: string | null) => wanted }));
vi.mock('../../video-player/PageScrubber', () => ({
  PageScrubber: ({ loop, onGrab, onSeek }: LineProps) => (
    <>
      <output>{JSON.stringify(loop)}</output>
      <button
        onClick={() => {
          onGrab();
          onSeek(5);
        }}
      >
        drag to 5
      </button>
      <button onClick={() => onSeek(3)}>step to 3</button>
    </>
  ),
}));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));

import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import { CheckPlayer } from '../CheckPlayer';
import { lookupPatienceMs } from '../use-finish-loop';

const FINISH = 'Replay the finish';
const clip = film('one', 0, { durationMs: 20_000 });
const found: Reading = {
  listedMs: 20_000,
  state: 'checked',
  awaitingRead: false,
  bystander: false,
  hint: { priority: 'check', loop: [14, 19] },
};
let archive: Archive;
const player = () => newest('one.mp4');
const loop = () => screen.getByRole('status').textContent;
const tap = (name: string) => act(async () => void fireEvent.click(screen.getByText(name)));
/** The seek is over. A deck only plays from there. */
const arrives = () => reports('one.mp4', player().currentTime);
const read = (reading: Reading) =>
  act(async () => {
    phone.readings = new Map([['one', reading]]);
    phone.listeners.forEach((listener) => listener());
  });
const page = (over: { opensAtFinish?: boolean; isCovered?: boolean; clip?: typeof clip } = {}) => (
  <CheckPlayer archive={archive} clip={clip} isCovered={false} opensAtFinish label="Video 1" {...over} />
);
async function open(over: Parameters<typeof page>[0] = {}, seconds = 20) {
  const view = render(page(over));
  await act(async () => {});
  becomes('one.mp4', 'readyToPlay', seconds);
  arrives();
  return view;
}

beforeEach(() => {
  players.length = 0;
  archive = { current: () => true } as unknown as Archive;
  Object.assign(phone, { archive, readings: new Map(), reducesMotion: false, canCheck: true });
  phone.stored.mockReset().mockResolvedValue(new Map());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('opens at the finish that the check found, and plays that part over and over', async () => {
  phone.readings.set('one', found);
  await open();
  expect([player().currentTime, player().playing, loop()]).toEqual([14, true, '[14,19]']);
  reports('one.mp4', 14.1, 18.9, 19.02);
  expect(player().currentTime).toBe(14);
  expect(phone.stored).not.toHaveBeenCalled();
});

it.each(['drag to 5', 'step to 3'])('leaves the finish with "%s", and plays on from there', async (move) => {
  phone.readings.set('one', found);
  await open();
  await tap(move);
  expect([player().currentTime, loop()]).toEqual([Number(move.at(-1)), 'null']);
  reports('one.mp4', 14, 19.2);
  expect(player().currentTime).toBe(19.2);
});

it('goes back to the finish with the button, which stays while it plays', async () => {
  phone.readings.set('one', found);
  await open();
  const button = screen.getByText(FINISH);
  await tap('drag to 5');
  await tap(FINISH);
  arrives();
  expect([player().currentTime, player().playing, loop()]).toEqual([14, true, '[14,19]']);
  expect(screen.getByText(FINISH)).toBe(button);
});

it.each([
  ['nothing was found', undefined],
  ['no finish was found', { ...found, hint: undefined }],
  ['another version was read', { ...found, sourceRevision: 7 }],
  ['another length was read', { ...found, listedMs: 21_000 }],
])('plays from the start when %s', async (_why, reading) => {
  if (reading) {
    phone.readings.set('one', reading);
  }
  await open();
  expect([player().currentTime, player().playing, loop()]).toEqual([0, true, 'null']);
  expect(screen.queryByText(FINISH)).toBeNull();
});

it('plays the video of any other question from the start', async () => {
  phone.readings.set('one', found);
  await open({ opensAtFinish: false });
  expect([player().currentTime, loop()]).toEqual([0, 'null']);
  expect(screen.queryByText(FINISH)).toBeNull();
});

it('leaves the video where it is when a reading comes in, and only offers the finish', async () => {
  await open();
  reports('one.mp4', 2);
  await read(found);
  expect([player().currentTime, loop()]).toEqual([2, 'null']);
  await tap(FINISH);
  arrives();
  expect([player().currentTime, loop()]).toEqual([14, '[14,19]']);
});

it('asks the library about a video of an earlier import, before the video opens', async () => {
  phone.stored.mockResolvedValue(new Map([['one', found]]));
  await open();
  expect([player().currentTime, loop()]).toEqual([14, '[14,19]']);
});

it('does not wait for a library that is busy', async () => {
  vi.useFakeTimers();
  let answer = (_stored: Map<string, Reading>) => {};
  phone.stored.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  render(page());
  expect(players).toHaveLength(0);
  await act(async () => vi.advanceTimersByTime(lookupPatienceMs));
  becomes('one.mp4', 'readyToPlay');
  reports('one.mp4', 1);
  await act(async () => answer(new Map([['one', found]])));
  expect([player().currentTime, loop()]).toEqual([1, 'null']);
  expect(screen.getByText(FINISH)).toBeTruthy();
});

it('stands still at the finish with Reduce Motion, until they ask for it', async () => {
  phone.reducesMotion = true;
  phone.readings.set('one', found);
  await open();
  expect([player().currentTime, player().playing]).toEqual([14, false]);
  await tap(FINISH);
  arrives();
  expect(player().playing).toBe(true);
});

it('is still at the finish when they come back from another screen', async () => {
  phone.readings.set('one', found);
  const view = await open();
  view.rerender(page({ isCovered: true }));
  await act(async () => {});
  view.rerender(page());
  await act(async () => {});
  becomes('one.mp4', 'readyToPlay');
  arrives();
  expect([player().currentTime, player().playing, loop()]).toEqual([14, false, '[14,19]']);
});

it.each(['while it is covered', 'after that'])(
  'stays paused when it was covered before the library answers %s',
  async (when) => {
    let answer = (_stored: Map<string, Reading>) => {};
    phone.stored.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const says = () => act(async () => answer(new Map([['one', found]])));
    const view = render(page({ isCovered: true }));
    if (when === 'while it is covered') {
      await says();
    }
    view.rerender(page());
    await says();
    becomes('one.mp4', 'readyToPlay');
    arrives();
    expect([player().currentTime, player().playing, loop()]).toEqual([14, false, '[14,19]']);
  },
);

const edited = { ...clip, sourceRevision: 2 };
it.each([
  ['has not been read', undefined],
  ['has a finish somewhere else', { ...found, sourceRevision: 2, hint: { priority: 'check', loop: [8, 13] } as const }],
])('lets go of the old finish when the video is edited meanwhile and %s', async (_why, reading) => {
  phone.readings.set('one', found);
  const view = await open();
  if (reading) {
    phone.readings = new Map([['one', reading]]);
  }
  view.rerender(page({ clip: edited }));
  await act(async () => {});
  expect(players).toHaveLength(2);
  becomes('one.mp4', 'readyToPlay');
  arrives();
  expect([player().playing, loop()]).toEqual([true, 'null']);
  reports('one.mp4', 14.1, 19.2);
  expect(player().currentTime).toBe(19.2);
  expect(screen.queryByText(FINISH) !== null).toBe(reading !== undefined);
  if (reading) {
    await tap(FINISH);
    arrives();
    expect([player().currentTime, loop()]).toEqual([8, '[8,13]']);
  }
});

it.each([20, 19.97])('plays a finish over and over that ends with the video, of %s seconds', async (seconds) => {
  phone.readings.set('one', { ...found, hint: { priority: 'check', loop: [15, 20] } });
  await open({}, seconds);
  reports('one.mp4', 15.1, seconds - 0.03);
  act(() => {
    player().playing = false;
    player().emit('playToEnd');
  });
  arrives();
  expect([player().currentTime, player().playing]).toEqual([15, true]);
  expect(loop()).toBe(JSON.stringify([15, seconds]));
});
