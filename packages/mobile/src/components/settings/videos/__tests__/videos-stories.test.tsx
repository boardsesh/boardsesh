// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MoreFormModel } from '../../../MoreForm.types';

const { drawn } = vi.hoisted(() => ({ drawn: { model: null as MoreFormModel | null } }));
vi.mock('react-i18next', async () => (await import('../../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../MoreForm', () => ({
  MoreForm: ({ model }: { model: MoreFormModel }) => {
    drawn.model = model;
    return null;
  },
}));
vi.mock('../../../../lib/video-compare/comparison-store', () => ({ KEPT_WITH_VIDEOS: 5 }));

import { buildStoryRegistry } from '../../../../dev/stories/registry-core';
import videos from '../VideosSettings.stories';

const registry = buildStoryRegistry([{ path: 'settings/videos/VideosSettings.stories.tsx', module: videos }]);

/** The rows about what they watched, and the line under them. */
function draw(id: string) {
  const found = registry.find((story) => story.id === id);
  render(<>{found?.story.render({ onReady: () => {}, onError: () => {} })}</>);
  const watching = drawn.model?.sections.find(({ key }) => key === 'watching');
  return { rows: watching?.rows.map(({ key }) => key), footer: watching?.footer ?? '' };
}

afterEach(cleanup);

describe('the Settings › Videos stories', () => {
  it('has every state of what they watched', () => {
    expect(registry.map(({ id }) => id)).toEqual([
      'videos-settings--album',
      'videos-settings--album-paused',
      'videos-settings--clearing',
      'videos-settings--failed',
      'videos-settings--loading',
      'videos-settings--never-answered',
      'videos-settings--no-signal',
      'videos-settings--off',
      'videos-settings--on',
      'videos-settings--on-with-detail',
      'videos-settings--watcher-only',
    ]);
    expect(draw('videos-settings--on')).toEqual({
      rows: ['watchHistory', 'clearWatched'],
      footer: expect.stringContaining('We don’t keep how you watched them.'),
    });
    expect(draw('videos-settings--on-with-detail').footer).toContain('We also keep how you watched');
    expect(draw('videos-settings--off').rows).toEqual(['watchHistory']);
    expect(draw('videos-settings--failed').rows).toEqual(['watchHistoryFailed', 'watchHistoryRetry']);
  });

  it('has nothing but watching for somebody who can only watch', () => {
    draw('videos-settings--watcher-only');
    expect(drawn.model?.sections.map(({ key }) => key)).toEqual(['watching']);
  });
});
