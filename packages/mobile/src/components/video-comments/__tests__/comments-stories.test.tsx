// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import './comments-harness';

// The stories draw the real page of the player with the real panel on it, with no account and no server.
vi.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: () => {} }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../climb-videos/VideoBoardSheet', () => ({ default: () => null }));
vi.mock('../../play-drawer/climbers/FollowClimberButtonView', () => ({ FollowClimberButtonView: () => null }));
vi.mock('../../video-compare/ComparePage', () => ({ CompareGetting: () => null }));
vi.mock('../../video-player/ClimbSheet', () => ({ default: () => null }));
vi.mock('../../video-player/LikeBurst', () => ({ LikeBurst: () => null }));
vi.mock('../../video-player/PageTop', () => ({ PageTop: () => null }));
vi.mock('../../video-player/RailClimb', async () => {
  const { useEffect } = await import('react');
  return {
    RailClimb: ({ onArtDisplayed }: { onArtDisplayed: () => void }) => {
      useEffect(onArtDisplayed, [onArtDisplayed]);
      return null;
    },
  };
});
vi.mock('../../video-player/VideoNames', () => ({ VideoNames: () => null }));
vi.mock('../../video-player/use-own-words', () => ({ useOwnWords: () => null }));
vi.mock('../../video-player/use-video-menu', () => ({ useVideoMenu: () => [] }));
vi.mock('../../video-player/use-video-place', () => ({ useVideoPlace: () => null }));
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../video-post/BeforeYouPostSheet', async () => {
  const { useEffect } = await import('react');
  return {
    default: ({ about, onPresented }: { about: string; onPresented: () => void }) => {
      useEffect(onPresented, [onPresented]);
      return <div role="dialog">{`the rules for a ${about}`}</div>;
    },
  };
});

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import { styleOf } from '../../video-post/__tests__/fake-native';
import comments from '../VideoComments.stories';

const registry = buildStoryRegistry([{ path: 'video-comments/VideoComments.stories.tsx', module: comments }]);
const shown: string[] = [];

/** What there is to read once it says it is ready, in the field as well. */
function read(id: string): string {
  shown.push(id);
  const found = registry.find((story) => story.id === id);
  const onReady = vi.fn();
  render(<>{found?.story.render({ onReady, onError: () => {} })}</>);
  expect(onReady).toHaveBeenCalledTimes(1);
  return `${document.body.textContent} ${screen.queryByRole<HTMLTextAreaElement>('textbox')?.value ?? ''}`;
}
afterEach(cleanup);

describe('the stories of the comments', () => {
  it.each([
    ['none', 'No comments yet'],
    ['many', 'Show more'],
    ['replies', 'Hide replies'],
    ['from-notice', 'Thanks! Going up tonight.'],
    ['replies-failed', 'Failed to load replies'],
    ['own', 'Delete'],
    ['on-your-video', 'Remove from your video'],
    ['deleted', 'This comment is gone.'],
    ['typing', 'Add 0:07'],
    ['replying', 'Replying to Robin'],
    ['refused', 'Change the words and try again.'],
    ['comments-off', 'Comments on videos are off right now.'],
    ['stopped', 'You can’t comment on videos right now.'],
    ['offline', 'Post it when you have signal.'],
    ['send-failed', 'Give it another go.'],
    ['rules-needed', 'the rules for a comment'],
    ['failed', 'The comments didn’t load.Try again'],
    ['not-loaded-offline', 'connection'],
    ['tall', 'Kneebar at '],
    ['large-text', 'Replying to Maximiliana Featherstonehaugh-Montgomery'],
    ['report', 'Hate, threats or bullying'],
  ])('%s shows "%s"', (key, words) => expect(read(`video-comments--${key}`)).toContain(words));

  it('loading spins', () => {
    read('video-comments--loading');
    expect(screen.queryByLabelText('Getting the video ready')).not.toBeNull();
  });

  it('stand at their height from the first frame', () => {
    const height = (key: string) => {
      read(`video-comments--${key}`);
      const { height: whole } = styleOf(screen.getByTestId('comments-panel'));
      const { value } = screen.getByTestId('comments-handle').dataset;
      cleanup();
      return [whole, value];
    };
    expect([height('many'), height('tall')]).toEqual([
      [720, 'Half the screen'],
      [720, 'Most of the screen'],
    ]);
  });
});

it('looks at every story in the file', () => {
  expect([...new Set(shown)].sort()).toEqual(registry.map(({ id }) => id).sort());
});
