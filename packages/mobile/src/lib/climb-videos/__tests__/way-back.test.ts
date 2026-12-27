import { afterEach, describe, expect, it, vi } from 'vitest';

const account = vi.hoisted(() => ({ generation: 1, listeners: new Set<() => void>() }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => account.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === account.generation,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    account.listeners.add(listener);
    return () => account.listeners.delete(listener);
  },
}));
vi.mock('expo-router', () => ({ router: { push: () => {}, replace: () => {} } }));

import {
  openOwnVideos,
  openVideo,
  type OwnToWatch,
  type VideoToWatch,
} from '../../../components/video-player/open-video';
import { endsWayBack, forgetWayBack, keepWayBack, takeWayBack } from '../way-back';

const open = () => {};
const keep = (way = open) => keepWayBack(account.generation, way) ?? '';

afterEach(() => forgetWayBack());

describe('the way back to a video', () => {
  it('is there once, for whoever has its token', () => {
    const token = keep();
    expect(takeWayBack('another')).toBeNull();
    expect(takeWayBack(token)).toBe(open);
    expect(takeWayBack(token)).toBeNull();
  });

  it('is one at most: the last one', () => {
    const [first, second] = [keep(), keep()];
    forgetWayBack(first);
    expect([first === second, takeWayBack(first), takeWayBack(second)]).toEqual([false, null, open]);
  });

  it('goes with the account, and leaves no listener behind', () => {
    const token = keep();
    account.generation += 1;
    account.listeners.forEach((listener) => listener());
    expect([takeWayBack(token), account.listeners.size]).toEqual([null, 0]);
    expect(keepWayBack(account.generation - 1, open)).toBeUndefined();
  });

  it('ends with an action that goes on climbing, which still does what it does', () => {
    const token = keep();
    const queue = endsWayBack((climb: string, at: number) => `${climb} at ${at}`);
    expect(queue('climb-1', 2)).toBe('climb-1 at 2');
    expect(takeWayBack(token)).toBeNull();
  });

  const video = { video: { id: 'video-1' } } as VideoToWatch;
  it.each([
    ['a video they tapped', () => openVideo(video)],
    ['a video in place of Post', () => openVideo(video, { replaces: true })],
    ['their own videos', () => openOwnVideos({ own: {} } as OwnToWatch)],
  ])('ends with %s', (_what, openAnother) => {
    const token = keep();
    openAnother();
    expect(takeWayBack(token)).toBeNull();
  });
});
