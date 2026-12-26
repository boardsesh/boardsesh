import { describe, expect, it } from 'vitest';
import { isAnswered, selectedVideos, type SortedVideo, type VideoToSort } from '../your-video';

const climb = { name: 'Left Hand First', boardName: 'kilter', difficulty: '7a/V6', angle: 40 };
const toSort: VideoToSort = {
  id: 'one',
  climb,
  isClimbGuessed: false,
  when: '3:51 PM',
  seconds: 20,
  guess: 'send',
  answer: null,
};
const sorted = (id: string, more: Partial<SortedVideo> = {}): SortedVideo => ({
  id,
  climb,
  outcome: 'send',
  when: '3:51 PM',
  seconds: 20,
  state: null,
  ...more,
});

describe('isAnswered', () => {
  it('never counts a guess as an answer', () => expect(isAnswered(toSort)).toBe(false));
  it('counts what the climber tapped', () => expect(isAnswered({ ...toSort, answer: 'try' })).toBe(true));
  it('waits for a climb', () => expect(isAnswered({ ...toSort, answer: 'send', climb: null })).toBe(false));
  it('waits for a yes to a guessed climb', () =>
    expect(isAnswered({ ...toSort, answer: 'send', isClimbGuessed: true })).toBe(false));
});

describe('selectedVideos', () => {
  const days = [
    { key: 'tuesday', title: 'Tue', videos: [sorted('send'), sorted('try', { outcome: 'try' })] },
    { key: 'saturday', title: 'Sat', videos: [sorted('posted', { state: 'posted' }), sorted('other')] },
  ];
  it('posts sends only, and not the ones that are up already', () =>
    expect(selectedVideos(days, ['send', 'try', 'posted'])).toEqual({
      number: 3,
      postable: 1,
      attempts: 1,
      posted: 1,
    }));
  it('ignores one that is gone', () =>
    expect(selectedVideos(days, ['deleted'])).toEqual({ number: 0, postable: 0, attempts: 0, posted: 0 }));
});
