// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';

const { phone, openVideo } = vi.hoisted(() => ({
  phone: { rows: [] as ClimbVideo[], saved: null as ReadonlySet<string> | null },
  openVideo: vi.fn(),
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/attempts/log-clips', () => ({
  logClips: { subscribe: () => () => {}, postIds: () => phone.saved },
}));
vi.mock('../../climb-videos/use-hosted-on-climb', () => ({ useHostedOnClimb: () => ({ rows: phone.rows }) }));
vi.mock('../../climb-videos/LogVideoPicture', () => ({ PosterCard: () => null }));
vi.mock('../../video-player/open-video', () => ({ openVideo }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import type { AttemptFilters } from '../attempt-view';
import { PostedRows } from '../PostedRows';

const { id: _id, ...project } = saved('any', { tickUuid: 'log-1' });
const show = (filters: AttemptFilters = {}) => render(<PostedRows project={project} filters={filters} />);
const rows = () => screen.queryAllByRole('button');

beforeEach(() => {
  openVideo.mockClear();
  phone.saved = new Set();
  phone.rows = [myRow({ id: 'here' }), myRow({ id: 'away', logUuid: 'log-1' }), row({ id: 'kims' })];
});
afterEach(() => {
  cleanup();
  goneVideos.clear();
});

describe('posted videos in My attempts', () => {
  it('are the ones this phone has no copy of, and never those of somebody else', () => {
    phone.saved = new Set(['here']);
    show();
    expect(rows()).toHaveLength(1);
    expect(rows()[0].getAttribute('aria-label')).toMatch(
      /^Watch Posted · 40°, .* 2026.*, 0:12 · Posted, not on this phone$/,
    );
  });

  it('wait for the library, so none shows up twice for a moment', () => {
    phone.saved = null;
    show();
    expect(rows()).toHaveLength(0);
  });

  it('follow the filters, as far as anybody knows about them', () => {
    show({ thisLog: true });
    expect(rows()).toHaveLength(1);
    cleanup();
    show({ angle: 25 });
    expect(rows()).toHaveLength(0);
    cleanup();
    show({ onlySends: true });
    expect(rows()).toHaveLength(0);
  });

  it('open in the player for posted videos, with the others after them', () => {
    show();
    fireEvent.click(rows()[1]);
    expect(openVideo).toHaveBeenCalledWith({
      video: expect.objectContaining({ id: 'away' }),
      list: {
        videos: [expect.objectContaining({ id: 'here' }), expect.objectContaining({ id: 'away' })],
        from: { kind: 'climb', boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat' },
      },
    });
  });

  it('are gone as soon as they are deleted', () => {
    goneVideos.hide(['here', 'away']);
    show();
    expect(rows()).toHaveLength(0);
  });
});
