// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../providers/queue/queue-contexts', () => ({ QueueSessionIdContext: null }));
vi.mock('../../../lib/attempts/log-clips', () => ({ logClips: {} }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => null }));
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost: vi.fn() }));
vi.mock('../../../lib/video-post/video-posts', () => ({
  videoPosts: { subscribe: () => () => {} },
  postViews: { byId: () => null },
}));
vi.mock('../open-attempts', () => ({ openAttempts: vi.fn() }));
vi.mock('../AttemptStill', () => ({ AttemptStill: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import type { Archive } from '../../../lib/attempts/use-archive';
import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import { postFates } from '../../../lib/climb-videos/post-fates';
import { AttemptRow } from '../AttemptRow';

const show = (postId: string | null) =>
  render(
    <AttemptRow
      archive={{} as Archive}
      attempt={saved('clip', { postId })}
      checked={false}
      onToggle={vi.fn()}
      onWatch={vi.fn()}
    />,
  );

afterEach(() => {
  cleanup();
  postFates.clear();
});

// My attempts says "Only you see these, except those marked Posted".
it('marks an attempt as posted only until its post is gone', () => {
  show('send');
  expect(screen.queryAllByText(/Posted/)).not.toHaveLength(0);
  act(() => postFates.hear([myRow({ id: 'send', state: 'REMOVED' })]));
  expect(screen.queryAllByText(/Posted/)).toHaveLength(0);
});

it('never marks one that was not posted', () => {
  show(null);
  expect(screen.queryAllByText(/Posted/)).toHaveLength(0);
});
