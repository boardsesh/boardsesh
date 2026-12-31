// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { board as openedOn, button, climb, held, isListOld, isPlaying, menu, open, tap } from './trust-harness';
import { app } from './fake-app';
import { list } from './fake-list';
import { CREW_BOARD, HOME_WALL, HOMEWALL_SIZES, NAMED_BOARD, takenDown } from '../../../dev/fixtures/videos';
import { myRow, post, row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownPost, shownRow } from '../../../lib/climb-videos/shown-video';

const PLACE = 'Kilter Fullride · Blochaus';
const where = () => screen.getByTestId('whose').textContent;
const radios = () => screen.getAllByRole('radio').map((each) => each.textContent);
const offers = (...boards: object[]) => {
  app.server.climbVideoBoards = async () => ({ boards, loggedOnUuid: null });
};
const saves = (saved: object | null) => {
  app.server.setClimbVideoBoard = async () => ({ board: saved });
};

describe('where a video was filmed', () => {
  it('stands under the name of its climber', async () => {
    await open(shownRow(row({ board: NAMED_BOARD })));
    expect([where(), menu().includes('Change board')]).toEqual([PLACE, false]);
  });

  it('is only the type of board when the server says no more', async () => {
    await open(shownRow(row({ board: null })));
    expect(where()).toBe('Kilter Board');
  });

  it('says on their own what others see of it', async () => {
    await open(shownRow(myRow({ board: HOME_WALL })));
    expect(where()).toBe('Garage 40 / Climbers only see Kilter Board');
    cleanup();
    await open(shownRow(myRow({ board: CREW_BOARD })));
    expect(where()).toBe('Training room · Blochaus / Climbers without access only see Kilter Board');
  });

  it('says nothing of the board on one that was taken down, which nobody else sees', async () => {
    await open({ ...shownRow(myRow({ board: HOME_WALL })), stage: takenDown('CHECKING') });
    expect(where()).toBe('This video is hidden while we check a report.');
  });

  it('is on one that just went live, while this phone still has it in its queue', async () => {
    app.rows = [myRow({ board: HOME_WALL })];
    app.posts = [post({ status: { kind: 'live' } })];
    await open(shownPost(app.posts[0], app.rows[0]), {});
    expect(where()).toBe('Garage 40 / Climbers only see Kilter Board');
  });

  it('is still on one that went live as they watched, after a swipe so far that its page was gone', async () => {
    app.posts = [post()];
    app.rows = [myRow({ state: 'PROCESSING' })];
    const mine = shownPost(app.posts[0]);
    const others = [2, 3, 4, 5].map((number) => shownRow(row({ id: `video-${number}` })));
    const { again } = await open(mine, {
      list: { videos: [mine, ...others], from: { kind: 'climber', userId: 'kim' } },
    });
    app.posts = [post({ status: { kind: 'live' } })];
    app.rows = [myRow({ board: NAMED_BOARD })];
    await again();
    const first = () => within(screen.getByTestId('page 0')).getByTestId('whose').textContent;
    expect(first()).toBe(PLACE);
    for (const index of [1, 2, 3]) {
      await list.dragsTo(index);
    }
    expect(screen.queryByTestId('page 0')).toBeNull();
    for (const index of [2, 1, 0]) {
      await list.dragsTo(index);
    }
    expect(first()).toBe(PLACE);
  });

  it('is not asked for on somebody else’s, also not on one that was taken down', async () => {
    const review = { askForLinks: async () => null as never };
    await open(
      { ...shownRow(row({ board: NAMED_BOARD })), stage: takenDown('ABUSE') },
      { climb, board: openedOn, review },
    );
    expect(app.askedForRows).not.toContain(true);
  });

  it('waits until the server has described one of theirs', async () => {
    app.posts = [post({ status: { kind: 'live' } })];
    await open(shownPost(app.posts[0]));
    expect(where()).toBe('');
  });
});

describe('Change board', () => {
  it('puts a board on an older video, and shows it at once', async () => {
    offers(NAMED_BOARD, HOME_WALL);
    saves(NAMED_BOARD);
    await open(shownRow(myRow()));
    await tap('Change board');
    expect(isPlaying()).toBe(false);
    expect(radios()).toEqual([PLACE, 'Garage 40', 'Don’t show a board']);
    expect(screen.getByRole('radio', { checked: true }).textContent).toBe('Don’t show a board');
    await tap(PLACE, 'radio');
    expect(app.sent).toEqual([
      ['climbVideoBoards', 'kilter', 'climb-1', [], null],
      ['setClimbVideoBoard', 'video-1', NAMED_BOARD.uuid],
    ]);
    expect([screen.queryByRole('dialog'), where(), isListOld(), isPlaying()]).toEqual([null, PLACE, true, true]);
  });

  it('takes it off, and goes by what the server made of it', async () => {
    offers(NAMED_BOARD, HOME_WALL);
    await open(shownRow(myRow({ board: NAMED_BOARD })));
    saves(null);
    await tap('Change board');
    await tap('Garage 40', 'radio');
    expect(where()).toBe('Kilter Board');
    await tap('Change board');
    expect(screen.getByRole('radio', { checked: true }).textContent).toBe('Don’t show a board');
  });

  it('still has it when they come back to its page, after a swipe so far that the page was gone', async () => {
    offers(NAMED_BOARD, HOME_WALL);
    saves(NAMED_BOARD);
    const mine = shownRow(myRow({ board: HOME_WALL }));
    const others = [2, 3, 4, 5].map((number) => shownRow(row({ id: `video-${number}` })));
    await open(mine, { list: { videos: [mine, ...others], from: { kind: 'climber', userId: 'kim' } } });
    await tap('Change board');
    await tap(PLACE, 'radio');
    for (const index of [1, 2, 3]) {
      await list.dragsTo(index);
    }
    expect(screen.queryByTestId('page 0')).toBeNull();
    for (const index of [2, 1, 0]) {
      await list.dragsTo(index);
    }
    expect(within(screen.getByTestId('page 0')).getByTestId('whose').textContent).toBe(PLACE);
    await tap('Change board');
    expect(screen.getByRole('radio', { checked: true }).textContent).toBe(PLACE);
  });

  it('sends nothing for the one it has already', async () => {
    offers(NAMED_BOARD);
    await open(shownRow(myRow({ board: NAMED_BOARD })));
    await tap('Change board');
    await tap(PLACE, 'radio');
    expect(app.sent.map(([name]) => name)).toEqual(['climbVideoBoards']);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('always sends that no board should show, whatever this phone thinks', async () => {
    offers(NAMED_BOARD);
    saves(null);
    await open(shownRow(myRow({ board: null })));
    await tap('Change board');
    await tap('Don’t show a board', 'radio');
    expect(app.sent).toContainEqual(['setClimbVideoBoard', 'video-1', null]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says when the video names a board they can’t open anymore, until they take it off', async () => {
    const lost = 'This video names a board you can’t open anymore. Others may still see it.';
    offers(NAMED_BOARD);
    saves(null);
    await open(shownRow(myRow({ board: null, namesLostBoard: true })));
    expect(where()).toBe(`Kilter Board / ${lost}`);
    await tap('Change board');
    expect(screen.getByRole('dialog').textContent).toContain(lost);
    expect(screen.queryByRole('radio', { checked: true })).toBeNull();
    await tap('Don’t show a board', 'radio');
    expect(app.sent).toContainEqual(['setClimbVideoBoard', 'video-1', null]);
    expect(where()).toBe('Kilter Board');
    await tap('Change board');
    expect(screen.getByRole('radio', { checked: true }).textContent).toBe('Don’t show a board');
  });

  it('stays open when it did not save, and can be tried again', async () => {
    offers(NAMED_BOARD);
    app.server.setClimbVideoBoard = async () => {
      throw new Error('offline');
    };
    await open(shownRow(myRow()));
    await tap('Change board');
    await tap(PLACE, 'radio');
    expect(screen.getByRole('alert').textContent).toBe('That didn’t save. Try again.');
    saves(NAMED_BOARD);
    await tap(PLACE, 'radio');
    expect([screen.queryByRole('dialog'), where()]).toEqual([null, PLACE]);
  });

  it('takes one answer at a time', async () => {
    offers(NAMED_BOARD, HOME_WALL);
    const saving = held();
    app.server.setClimbVideoBoard = saving.wait;
    await open(shownRow(myRow()));
    await tap('Change board');
    await tap(PLACE, 'radio');
    expect(screen.getAllByRole<HTMLButtonElement>('radio').every(({ disabled }) => disabled)).toBe(true);
    await saving.end(Promise.resolve({ board: NAMED_BOARD }));
    expect(where()).toBe(PLACE);
  });

  it('saves nothing for the next account', async () => {
    offers(NAMED_BOARD);
    await open(shownRow(myRow()));
    await tap('Change board');
    app.account = 2;
    await tap(PLACE, 'radio');
    expect(app.sent.map(([name]) => name)).not.toContain('setClimbVideoBoard');
  });

  it.each([
    ['somebody else’s', () => shownRow(row())],
    ['one that is still going up', () => shownPost((app.posts = [post()])[0])],
    ['one that was taken down', () => ({ ...shownRow(myRow()), stage: takenDown('ABUSE') })],
  ])('is not there on %s', async (_what, video) => {
    await open(video());
    expect(menu()).not.toContain('Change board');
  });

  it('is not there for an admin who looks at a report', async () => {
    await open(shownRow(myRow()), { climb, board: openedOn, review: { askForLinks: async () => null as never } });
    expect(menu()).not.toContain('Change board');
    expect(button('Close')).toBeTruthy();
  });
});

describe('how big the wall was', () => {
  const [size, other] = HOMEWALL_SIZES;
  const onHomewall = (changes: object) => {
    const video = shownRow(myRow({ board: null, ...changes }));
    return { ...video, climb: { ...video.climb, layoutId: 8 } };
  };
  const SIZED = 'Kilter Homewall · 10×12 · Full Ride';
  const offersSizes = (sizes: readonly object[] | null, ...boards: object[]) => {
    app.server.climbVideoBoards = async () => ({ boards, loggedOnUuid: null, wallSizes: sizes });
  };
  const checked = () => screen.queryByRole('radio', { checked: true })?.textContent ?? null;

  it('stands under the name of anybody, without a gym to open', async () => {
    const video = shownRow(row({ board: null, wallSize: size }));
    await open({ ...video, climb: { ...video.climb, layoutId: 8 } });
    expect([where(), menu().includes('Change board')]).toEqual([SIZED, false]);
    expect(within(screen.getByTestId('whose')).queryAllByRole('button')).toEqual([]);
  });

  it('can be said by who has no board, and shows what the server kept', async () => {
    offersSizes(HOMEWALL_SIZES);
    app.server.setClimbVideoWallSize = async () => ({ board: null, wallSize: size });
    await open(onHomewall({}));
    await tap('Change board');
    expect(radios()).toEqual([...HOMEWALL_SIZES.map(({ label }) => label), 'Don’t show a board']);
    await tap(other.label, 'radio');
    expect(app.sent.at(-1)).toEqual(['setClimbVideoWallSize', 'video-1', other.id]);
    expect([screen.queryByRole('dialog'), where(), isListOld()]).toEqual([null, SIZED, true]);
    await tap('Change board');
    expect(checked()).toBe(size.label);
  });

  it('goes when they pick a board, and nothing is sent for the size it has', async () => {
    offersSizes(HOMEWALL_SIZES, NAMED_BOARD);
    app.server.setClimbVideoBoard = async () => ({ board: NAMED_BOARD, wallSize: null });
    await open(onHomewall({ wallSize: size }));
    await tap('Change board');
    expect(checked()).toBe(size.label);
    await tap(size.label, 'radio');
    expect(app.sent.map(([name]) => name)).toEqual(['climbVideoBoards']);
    await tap('Change board');
    await tap(PLACE, 'radio');
    expect([app.sent.at(-1), where()]).toEqual([['setClimbVideoBoard', 'video-1', NAMED_BOARD.uuid], PLACE]);
  });

  it('is on top when it can’t be picked any more, and is never sent again', async () => {
    offersSizes([other]);
    await open(onHomewall({ wallSize: size }));
    await tap('Change board');
    expect([radios(), checked()]).toEqual([[size.label, other.label, 'Don’t show a board'], size.label]);
    await tap(size.label, 'radio');
    expect([app.sent.map(([name]) => name), screen.queryByRole('dialog')]).toEqual([['climbVideoBoards'], null]);
  });

  it('says in the sheet when the climb stopped fitting, and gets the list again', async () => {
    offersSizes([size, other]);
    app.server.setClimbVideoWallSize = async () => {
      throw Object.assign(new Error('no'), {
        response: { errors: [{ message: 'no', extensions: { code: 'CLIMB_VIDEO_SIZE' } }] },
      });
    };
    await open(onHomewall({}));
    await tap('Change board');
    offersSizes([other]);
    await tap(size.label, 'radio');
    expect(screen.getByRole('alert').textContent).toBe('This climb doesn’t fit that size. Pick another one.');
    expect([radios(), checked(), app.toldSentry]).toEqual([
      [other.label, 'Don’t show a board'],
      'Don’t show a board',
      [],
    ]);
  });

  it('says that it did not save after any other refusal', async () => {
    offersSizes([size]);
    app.server.setClimbVideoWallSize = async () => {
      throw new Error('Pick a board or a size, not both.');
    };
    await open(onHomewall({}));
    await tap('Change board');
    await tap(size.label, 'radio');
    expect(screen.getByRole('alert').textContent).toBe('That didn’t save. Try again.');
  });
});
