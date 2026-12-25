// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { app } from './fake-app';
import { lose, resetSaves, saves } from './fake-climb-later';
import { list } from './fake-list';
import { AWAY, plays, press, settled, startOver, watch, words } from './watching';

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { NO_PAGES, withFeedPage } from '../../../lib/climb-videos/feed-pages';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { videoRailStore } from '../../../lib/video-rail';
import { native } from '../../video-post/__tests__/fake-native';
import { openVideo } from '../open-video';
import { VideoScreen } from '../VideoScreen';

// Climb later where videos of many climbs come one after the other. What it does on one of them has its own test.

const SAVED_TO = 'Saved to Climb later';
const REMOVED = 'Removed from Climb later';
const FAILED = "That didn't save. Try again.";
const SAVE = 'Save to Climb later';
const REMOVE = 'Remove from Climb later';

/** Three videos of the feed, of these climbs. */
async function open(climbs: readonly string[] = ['one', 'two', 'three'], leaveClimb?: (push: () => void) => void) {
  const items = climbs.map((uuid, index) => ({
    reason: 'TRIED' as const,
    video: row({ id: `video-${index + 1}`, climbUuid: uuid, climbName: `Climb ${uuid}` }),
  }));
  const first = { items, endCursor: null, hasMore: false, openForHome: true };
  const { videos, ...feed } = withFeedPage(NO_PAGES, first, goneVideos.get());
  const board = { boardName: 'kilter', layoutId: 1, angle: 40 };
  openVideo({ video: videos[0], list: { videos, from: { kind: 'feed', feed: { ...feed, board } } }, leaveClimb });
  render(<VideoScreen id="video-1" onClose={() => {}} />);
  await settled();
}
const on = (index: number) => within(screen.getByTestId(`page ${index}`));
/** Also on a page that a screen reader does not find. */
const button = (index: number) => on(index).getByRole('button', { name: 'Climb later', hidden: true });
const tap = (index: number) => act(() => button(index).click());
const isSaved = (index: number) => button(index).getAttribute('aria-selected') === 'true';
const text = (index: number) => screen.getByTestId(`page ${index}`).textContent ?? '';

beforeEach(() => {
  startOver();
  resetSaves();
  goneVideos.clear();
  videoRailStore.restoreDefaults();
  app.commentsOpen = true;
  // The line stays for a screen reader, so that nothing here is gone because its time is up.
  app.screenReader = true;
});
afterEach(cleanup);

describe('the line of a save', () => {
  it('is on the page in front only, and read out once', async () => {
    await open();
    tap(0);
    expect([text(0).includes(SAVED_TO), text(1).includes(SAVED_TO)]).toEqual([true, false]);
    expect(native.said).toEqual([SAVED_TO]);
  });

  it('goes with its page, and is not there when they come back', async () => {
    await open();
    tap(0);
    await list.dragsTo(1);
    expect(document.body.textContent).not.toContain(SAVED_TO);
    await list.dragsTo(0);
    expect([text(0).includes(SAVED_TO), isSaved(0)]).toEqual([false, true]);
    expect(native.said.filter((said) => said === SAVED_TO)).toHaveLength(1);
  });

  it('is not on the next video of the same climb, whose button says Saved all the same', async () => {
    await open(['one', 'one']);
    tap(0);
    await list.dragsTo(1);
    expect([isSaved(1), text(1).includes(SAVED_TO)]).toEqual([true, false]);
  });
});

describe('a save that fails', () => {
  it('after they went on is told by itself, with the name of that climb', async () => {
    await open();
    tap(0);
    await list.dragsTo(1);
    tap(1);
    const said = [...native.said];
    lose('failed', 0);
    await settled();
    expect([app.told, app.toldAbout, native.said]).toEqual([[FAILED], ['Climb one'], said]);
    expect([text(1).includes(SAVED_TO), text(1).includes(FAILED), isSaved(1)]).toEqual([true, false, true]);
    expect([text(0).includes(FAILED), isSaved(0)]).toEqual([false, false]);
  });

  it('after its page is thrown away is told as well', async () => {
    await open();
    tap(0);
    await list.dragsTo(1);
    await list.dragsTo(2);
    expect(screen.queryByTestId('page 0')).toBeNull();
    lose('full');
    await settled();
    expect(app.toldAbout).toEqual(['Climb one']);
  });

  it('after they went on to another video of that climb is told, and not on that page', async () => {
    await open(['one', 'one']);
    tap(0);
    await list.dragsTo(1);
    lose('failed');
    await settled();
    expect([app.toldAbout, text(1).includes(FAILED), isSaved(1)]).toEqual([['Climb one'], false, false]);
  });

  it('once they are back on it is on the line', async () => {
    await open();
    tap(0);
    await list.dragsTo(1);
    await list.dragsTo(0);
    lose('failed');
    expect([app.told, text(0).includes(FAILED), native.said.at(-1)]).toEqual([[], true, FAILED]);
  });

  it('is told when the line is away with the names, in slow motion and under the comments', async () => {
    app.screenReader = false;
    await watch();
    await plays();
    press('Climb later');
    press('Half speed');
    expect(words()).toEqual(AWAY);
    lose('failed');
    press('Normal speed');
    expect([app.told, text(0).includes(FAILED)]).toEqual([[FAILED], false]);

    press('Climb later');
    press('Comments');
    lose('failed');
    expect(app.told).toEqual([FAILED, FAILED]);
  });
});

describe('hidden in Settings › Videos', () => {
  beforeEach(() => videoRailStore.setVisible('climbLater', false));

  it('is in ⋯ under the name of what it does, and the line says what came of it', async () => {
    await open();
    expect(on(0).queryByRole('button', { name: 'Climb later' })).toBeNull();
    act(() => on(0).getByRole('button', { name: SAVE }).click());
    expect(text(0)).toContain(`${SAVED_TO}See list`);
    act(() => on(0).getByRole('button', { name: REMOVE }).click());
    // There is no button that changes, so this is said too.
    expect(text(0)).toContain(REMOVED);
    expect([text(0).includes('See list'), native.said]).toEqual([false, [SAVED_TO, REMOVED]]);
  });

  it('does nothing for a tap that comes in after its page went', async () => {
    await open();
    const oldRow = on(0).getByRole('button', { name: SAVE });
    await list.dragsTo(1);
    act(() => oldRow.click());
    expect([saves.taps, app.told]).toEqual([[], []]);
  });
});

it('draws and reads only the page of that climb again for a save', async () => {
  await open();
  await list.dragsTo(1);
  [app.drawn, saves.reads] = [[], 0];
  tap(1);
  expect([...new Set(app.drawn)]).toEqual(['video-2']);
  // One read each time it is drawn.
  expect(saves.reads).toBe(app.drawn.length);
});

it('leaves the way the feed was opened, from any of its pages', async () => {
  const leaveClimb = (push: () => void) => push();
  await open(undefined, leaveClimb);
  await list.dragsTo(1);
  tap(1);
  act(() => on(1).getByRole('button', { name: 'See list' }).click());
  expect([saves.listOpened, saves.leaveClimb]).toEqual([1, leaveClimb]);
});
