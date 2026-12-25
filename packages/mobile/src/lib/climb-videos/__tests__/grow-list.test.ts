import { describe, expect, it } from 'vitest';
import { growList, startList } from '../grow-list';
import { shownPost, shownRow } from '../shown-video';
import { myRow, post, row } from './fixture';

const video = (id: string) => shownRow(row({ id }));
const list = (...ids: string[]) => ids.map(video);
const ids = (videos: readonly { id: string }[]) => videos.map(({ id }) => id).join(' ');

describe('the list they swipe through', () => {
  it('is the one of the page, as it stood there', () => {
    const handed = list('a', 'b', 'c');
    expect(startList(handed[1], handed)).toBe(handed);
  });

  it('starts with the video they tapped when the page does not have it', () => {
    expect(ids(startList(video('x'), list('a', 'b')))).toBe('x a b');
    expect(ids(startList(video('x'), []))).toBe('x');
  });
});

describe('a list that comes in while they watch', () => {
  it.each([
    ['goes on after the last one', 'a b', 'a b c d', 'a b c d'],
    ['keeps one that is gone where it was', 'a b c', 'a c d', 'a b c d'],
    ['keeps going when the last one is gone', 'a b c', 'a b d', 'a b c d'],
    ['does not put a new one in front of them', 'a b', 'new a b c', 'a b c'],
    ['does not follow another order', 'a b c', 'c a b d', 'a b c d'],
    ['adds all of it when it knows none of them', 'x', 'a b', 'x a b'],
    ['waits while it is empty', 'a b', '', 'a b'],
  ])('%s', (_what, known, live, grown) => {
    const split = (words: string) => list(...words.split(' ').filter(Boolean));
    expect(ids(growList(split(known), split(live)))).toBe(grown);
  });

  it('is the same object when nothing is new, so nothing is drawn again', () => {
    const known = list('a', 'b');
    expect(growList(known, list('a', 'b'))).toBe(known);
  });

  it('knows their own by its file, which goes up again under another id', () => {
    const failed = shownPost(post({ id: 'first-try' }), undefined);
    const again = shownPost(post({ id: 'second-try' }), undefined);
    expect(ids(growList([failed], [again, shownRow(myRow({ id: 'older' }))]))).toBe('first-try older');
  });
});
