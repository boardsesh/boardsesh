import { describe, expect, it } from 'vitest';
import { reactI18next } from '../../../components/video-post/__tests__/english';
import { sizedWall, spokenSize, videoPlace, whatOthersSee } from '../video-place';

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

describe('sizedWall', () => {
  it.each([
    ['kilter', 8, '10×12 · Full Ride', 'Kilter Homewall · 10×12 · Full Ride'],
    ['kilter', 1, '12×14', 'Kilter Original · 12×14'],
    ['tension', 10, '12×12', 'Tension Mirror · 12×12'],
  ])('names the layout of %s %i and the size', (boardName, layoutId, label, words) =>
    expect(sizedWall(boardName, layoutId, { id: 1, label })).toBe(words),
  );
});

describe('spokenSize', () => {
  it.each([
    ['10×12 · Full Ride', '10 by 12 · Full Ride'],
    ['7x10', '7 by 10'],
    ['Climbers see Kilter Original · 12×12 with kickboard', 'Climbers see Kilter Original · 12 by 12 with kickboard'],
    ['Short & Narrow', 'Short & Narrow'],
    ['Garage 40', 'Garage 40'],
  ])('says %s as words', (label, words) => expect(spokenSize(label, t)).toBe(words));
});
