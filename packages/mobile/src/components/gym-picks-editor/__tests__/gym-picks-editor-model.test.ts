import { describe, expect, it } from 'vitest';
import type { GymPickOptionForEditor } from '@boardsesh/graphql/operations';
import {
  GYM_PICKS_MAX,
  appendPick,
  gymPicksErrorKind,
  isPicked,
  movePick,
  partialFit,
  pickFromOption,
  pickedKeys,
  removePick,
  toSetGymPicksInput,
} from '../gym-picks-editor-model';

type TestPick = { position: number; board: { uuid: string }; playlist: { uuid: string } };

function pick(boardUuid: string, playlistUuid: string, position = 0): TestPick {
  return { position, board: { uuid: boardUuid }, playlist: { uuid: playlistUuid } };
}

const threePicks = [pick('tb2', 'intro', 0), pick('kilter', 'warmup', 1), pick('tb2', 'spray', 2)];

function order(picks: readonly TestPick[] | null) {
  return picks?.map((entry) => `${entry.position}:${entry.board.uuid}:${entry.playlist.uuid}`) ?? null;
}

describe('movePick', () => {
  it('swaps a row with the one above and renumbers', () => {
    expect(order(movePick(threePicks, 1, 'up'))).toEqual(['0:kilter:warmup', '1:tb2:intro', '2:tb2:spray']);
  });

  it('swaps a row with the one below and renumbers', () => {
    expect(order(movePick(threePicks, 1, 'down'))).toEqual(['0:tb2:intro', '1:tb2:spray', '2:kilter:warmup']);
  });

  it.each([
    [0, 'up'],
    [2, 'down'],
    [-1, 'down'],
    [3, 'up'],
  ] as const)('refuses row %i moving %s', (index, direction) => {
    expect(movePick(threePicks, index, direction)).toBeNull();
  });

  it('leaves the input untouched', () => {
    movePick(threePicks, 0, 'down');
    expect(order(threePicks)).toEqual(['0:tb2:intro', '1:kilter:warmup', '2:tb2:spray']);
  });
});

describe('removePick', () => {
  it('drops the row and closes the gap', () => {
    expect(order(removePick(threePicks, 0))).toEqual(['0:kilter:warmup', '1:tb2:spray']);
  });

  it('empties a one-row list', () => {
    expect(removePick([pick('tb2', 'intro')], 0)).toEqual([]);
  });

  it('refuses an index off the list', () => {
    expect(removePick(threePicks, 3)).toBeNull();
  });
});

describe('appendPick', () => {
  it('adds at the end with the next position', () => {
    expect(order(appendPick(threePicks, pick('kilter', 'intro', 99)))).toEqual([
      '0:tb2:intro',
      '1:kilter:warmup',
      '2:tb2:spray',
      '3:kilter:intro',
    ]);
  });

  it('refuses the same list on the same board', () => {
    expect(appendPick(threePicks, pick('tb2', 'intro'))).toBeNull();
  });

  it('refuses past the cap', () => {
    const full = Array.from({ length: GYM_PICKS_MAX }, (_, index) => pick('tb2', `list-${index}`, index));
    expect(appendPick(full, pick('tb2', 'one-more'))).toBeNull();
  });
});

describe('picked rows', () => {
  it('marks a list picked only on the board it was picked for', () => {
    const picked = pickedKeys(threePicks);
    expect(isPicked(picked, 'tb2', 'intro')).toBe(true);
    expect(isPicked(picked, 'kilter', 'intro')).toBe(false);
    expect(isPicked(picked, 'kilter', 'warmup')).toBe(true);
  });
});

describe('toSetGymPicksInput', () => {
  it('sends board and list per row in order', () => {
    expect(toSetGymPicksInput(threePicks)).toEqual([
      { boardUuid: 'tb2', playlistUuid: 'intro' },
      { boardUuid: 'kilter', playlistUuid: 'warmup' },
      { boardUuid: 'tb2', playlistUuid: 'spray' },
    ]);
  });
});

describe('pickFromOption', () => {
  it('shows an added list as visible with the option fit until the save answers', () => {
    const option: GymPickOptionForEditor = {
      fitCount: 9,
      angle: 40,
      playlist: {
        uuid: 'spray',
        name: 'Spray circuit',
        boardType: 'tension',
        layoutId: 10,
        color: null,
        icon: null,
        climbCount: 12,
        gradeSummary: null,
        creator: { userId: 'u1', displayName: 'jess' },
      },
    };
    const board = { uuid: 'tb2', name: 'TB2', boardType: 'tension', layoutId: 10, sizeId: 1, setIds: '1', angle: 40 };
    expect(pickFromOption(option, board, 3)).toEqual({
      position: 3,
      fitCount: 9,
      angle: 40,
      isVisibleToClimbers: true,
      shownToViewer: true,
      board,
      playlist: option.playlist,
    });
  });
});

describe('partialFit', () => {
  it('reports a list that only partly lights', () => {
    expect(partialFit(9, 12)).toEqual({ fit: 9, total: 12 });
  });

  it.each([
    [12, 12],
    [null, 12],
  ])('says nothing for fit %s of %i', (fitCount, climbCount) => {
    expect(partialFit(fitCount, climbCount)).toBeNull();
  });
});

describe('gymPicksErrorKind', () => {
  it.each([
    ['GYM_PICKS_LIMIT', false, 'limit'],
    ['GYM_PICKS_CLOSED', false, 'closed'],
    ['RATE_LIMITED', false, 'rateLimited'],
    [null, true, 'rateLimited'],
    ['PLAYLIST_NOT_PUBLIC', false, 'notPublic'],
    ['PLAYLIST_DOES_NOT_FIT', false, 'doesNotFit'],
    ['TEMPORARILY_UNAVAILABLE', false, 'generic'],
    [null, false, 'generic'],
  ] as const)('maps %s (rate limited: %s) to %s', (code, rateLimited, kind) => {
    expect(gymPicksErrorKind(code, rateLimited)).toBe(kind);
  });
});
