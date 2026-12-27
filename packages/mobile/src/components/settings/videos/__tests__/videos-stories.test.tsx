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
vi.mock('../../../../providers/dialog-provider', () => ({ useConfirm: () => async () => false }));
vi.mock('../../../../lib/video-compare/comparison-store', () => ({ KEPT_WITH_VIDEOS: 5 }));

import { buildStoryRegistry } from '../../../../dev/stories/registry-core';
import storage from '../VideoStorage.stories';
import videos from '../VideosSettings.stories';

const registry = buildStoryRegistry([
  { path: 'settings/videos/VideosSettings.stories.tsx', module: videos },
  { path: 'settings/videos/VideoStorage.stories.tsx', module: storage },
]);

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
    expect(registry.map(({ id }) => id).filter((id) => id.startsWith('videos-settings--'))).toEqual([
      'videos-settings--album-paused',
      'videos-settings--clearing',
      'videos-settings--failed',
      'videos-settings--never-answered',
      'videos-settings--no-signal',
      'videos-settings--off',
      'videos-settings--on',
      'videos-settings--on-with-detail',
      'videos-settings--opening',
      'videos-settings--storage-trouble',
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

  it('has only watching, the buttons and notices for somebody who can only watch', () => {
    draw('videos-settings--watcher-only');
    expect(drawn.model?.sections.map(({ key }) => key)).toEqual(['buttons', 'watching', 'videoNotices']);
  });

  it('opens with every row but the notices, so nothing moves when the rest comes in', () => {
    const rows = () => drawn.model?.sections.flatMap((section) => section.rows.slice(0, 1).map(() => section.key));
    draw('videos-settings--opening');
    const first = rows();
    draw('videos-settings--on');
    expect(rows()).toEqual([...(first ?? []), 'videoNotices']);
  });

  it('has what is wrong with personal storage on the Storage row', () => {
    draw('videos-settings--storage-trouble');
    expect(drawn.model?.sections[0].rows[1]).toMatchObject({
      key: 'storage',
      subtitle: expect.stringContaining('Access lost'),
    });
  });

  it('draws no more than twenty of 300 climbs at first', () => {
    draw('video-storage--many');
    expect(drawn.model?.sections.map(({ key }) => key)).toEqual(['total', 'climbs', 'personal', 'compared']);
    expect(drawn.model?.sections[1].rows).toHaveLength(21);
  });
});
