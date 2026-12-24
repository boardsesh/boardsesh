import { GHOST_AT_REST } from '@boardsesh/video-compare';
import { CENTRED_CROP, type Comparison } from '../comparison';

export function comparison(changes: Partial<Comparison> = {}): Comparison {
  const video = { seconds: 20, width: 1080, height: 1920, bytes: 40_000_000, flipped: false, crop: CENTRED_CROP };
  return {
    version: 1,
    id: 'one',
    owner: 'me',
    other: { kind: 'climber', name: '@samclimbs', reel: 'https://www.instagram.com/reel/aaa/' },
    climb: { boardName: 'kilter', uuid: 'abc', name: 'Proud Mary', difficulty: '6c/V5', angle: 40 },
    mode: 'split',
    videos: { a: { ...video, file: 'mine.mov' }, b: { ...video, file: 'theirs.mp4' } },
    moves: [{ id: 'hold', at: { a: 5, b: 7 }, ghost: GHOST_AT_REST }],
    savedAt: 1000,
    ...changes,
  };
}
