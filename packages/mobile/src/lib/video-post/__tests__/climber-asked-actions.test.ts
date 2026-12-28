import { beforeEach, describe, expect, it, vi } from 'vitest';

const posts = vi.hoisted(() => ({
  add: vi.fn(),
  post: vi.fn(async () => 'post-1'),
  tryAgain: vi.fn(() => 'post-2'),
  discard: vi.fn(),
  chooseData: vi.fn(),
  subscribe: vi.fn(),
}));

vi.mock('../video-posts', () => ({ videoPosts: posts, postViews: {} }));

import { onClimberAsked } from '../climber-asked';
import { videoPostActions } from '../use-video-posts';

describe('what counts as the climber asking', () => {
  const asked = vi.fn();

  beforeEach(() => {
    asked.mockClear();
    return onClimberAsked(asked);
  });

  it('counts Post, Try again and yes to mobile data', () => {
    videoPostActions.add([]);
    videoPostActions.tryAgain('post-1');
    videoPostActions.allowMobileData('post-1');
    expect(asked).toHaveBeenCalledTimes(3);
  });

  it('does not count a job that hands its video over, as one does by itself after a restart', async () => {
    await videoPostActions.post({} as unknown as Parameters<typeof videoPostActions.post>[0]);
    expect(posts.post).toHaveBeenCalledTimes(1);
    expect(asked).not.toHaveBeenCalled();
  });

  it('does not count stopping one or waiting for Wi-Fi', () => {
    videoPostActions.discard('post-1');
    videoPostActions.waitForWifi('post-1');
    expect(asked).not.toHaveBeenCalled();
  });
});
