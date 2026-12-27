// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';

const { phone } = vi.hoisted(() => ({
  phone: { released: [] as string[], jobs: [] as unknown[], dropped: [] as string[] },
}));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
const counted = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: counted }));
vi.mock('../../../lib/temporary-share-image', () => ({ releaseClip: (uri: string) => phone.released.push(uri) }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({
  videoPostActions: { add: (jobs: unknown[]) => phone.jobs.push(...jobs) },
}));
vi.mock('../draft-job', () => ({ draftJob: ({ logUuid }: { logUuid: string }) => ({ logUuid }) }));
vi.mock('../open-post-video', () => ({ dropVideoDraft: (id: string) => phone.dropped.push(id) }));

import type { VideoDraft } from '../open-post-video';
import { usePostDraft } from '../use-post-draft';

const EDIT = defaultEdit(10_000);
function open(more: Partial<VideoDraft> = {}) {
  const onPosted = vi.fn();
  const draft = { video: { uri: 'picked.mp4' }, ...more } as VideoDraft;
  const place = {
    boardUuid: null,
    logUuid: 'log-1',
    approve: () => null,
    begin: () => vi.fn(),
  } as unknown as Parameters<typeof usePostDraft>[2];
  return { onPosted, ...renderHook(() => usePostDraft('draft-1', draft, place, 1, onPosted)) };
}
const confirmed = (surface: string) => ({ name: 'Video Post Confirmed', properties: { count_bucket: '1', surface } });
beforeEach(() => {
  counted.mockClear();
  Object.assign(phone, { released: [], jobs: [], dropped: [] });
});

it('hands the video over once for two quick taps, and leaves its file alone when the screen goes', () => {
  const { result, onPosted, unmount } = open();
  act(() => {
    result.current.post(EDIT);
    result.current.post(EDIT);
  });
  expect(result.current.isPosted).toBe(true);
  expect(phone.jobs).toEqual([{ logUuid: 'log-1' }]);
  expect(onPosted).toHaveBeenCalledTimes(1);
  expect(counted.mock.calls).toEqual([[confirmed('climb')]]);
  unmount();
  expect([phone.released, phone.dropped]).toEqual([[], ['draft-1']]);
});

it('cleans up the file that was picked when they leave without posting', () => {
  open().unmount();
  expect(counted).not.toHaveBeenCalled();
  expect(phone.released).toEqual(['picked.mp4']);
});

it('leaves a lent file with whoever lent it, and tells them once it is posted', () => {
  const lender = { onPosted: vi.fn() } as unknown as NonNullable<VideoDraft['lender']>;
  open({ lender }).unmount();
  expect([phone.released, vi.mocked(lender.onPosted).mock.calls.length]).toEqual([[], 0]);
  const { result } = open({ lender });
  act(() => result.current.post(EDIT));
  expect(lender.onPosted).toHaveBeenCalledTimes(1);
});

it('lets go of a video of the archive only when it was not posted', () => {
  const release = vi.fn();
  const archive = { current: () => true, linked: { release } } as unknown as NonNullable<VideoDraft['archive']>;
  const { result, unmount } = open({ archive });
  act(() => result.current.post(EDIT));
  unmount();
  expect(counted.mock.calls).toEqual([[confirmed('library')]]);
  expect(release).not.toHaveBeenCalled();
  open({ archive }).unmount();
  expect(release).toHaveBeenCalledTimes(1);
  expect(phone.released).toEqual([]);
});
