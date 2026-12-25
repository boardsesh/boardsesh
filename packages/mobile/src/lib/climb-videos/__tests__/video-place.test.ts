import { describe, expect, it } from 'vitest';
import { reactI18next } from '../../../components/video-post/__tests__/english';
import { videoPlace, whatOthersSee } from '../video-place';

const { t } = reactI18next.useTranslation('video');

describe('videoPlace', () => {
  it.each([
    ['the board and its gym', { name: 'Kilter Fullride', gymName: 'Blochaus' }, 'Kilter Fullride · Blochaus'],
    ['a gym that is in the name once', { name: 'BLOCHAUS Kilter', gymName: 'Blochaus' }, 'BLOCHAUS Kilter'],
    ['a board without a gym', { name: 'Garage 40', gymName: null }, 'Garage 40'],
    ['a board without a name', { name: ' ', gymName: 'Blochaus' }, 'Kilter Board · Blochaus'],
    ['no board', null, 'Kilter Board'],
  ])('says %s', (_what, board, place) => expect(videoPlace(board, 'kilter', t)).toBe(place));

  it.each([
    ['spray', 'Spraywall'],
    ['tension', 'Tension Board'],
    ['moonboard', 'MoonBoard'],
    ['quantum', 'Quantum Board'],
  ])('calls %s what climbers call it', (boardName, name) => expect(videoPlace(null, boardName, t)).toBe(name));
});

describe('whatOthersSee', () => {
  it.each([
    ['NOBODY', 'Climbers only see Kilter Board'],
    ['WITH_ACCESS', 'Climbers without access only see Kilter Board'],
    ['EVERYONE', null],
    [null, null],
  ] as const)('says of a board for %s: %s', (seenBy, words) => {
    expect(whatOthersSee({ seenBy }, 'kilter', t)).toBe(words);
  });
});
