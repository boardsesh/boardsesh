// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Archive } from '../../../lib/attempts/use-archive';
import { useVideoReview } from '../use-video-review';

const phone = vi.hoisted(() => {
  const project = (tickUuid: string | null) => ({
    boardName: 'kilter',
    layoutId: 1,
    climbUuid: 'river',
    angle: 40,
    isMirror: false,
    tickUuid,
  });
  const clip = (id: string, tickUuid: string | null, outcome: 'try' | null) => ({
    id,
    filmedMs: 1,
    durationMs: 1000,
    project: project(tickUuid),
    outcome,
  });
  return { counted: vi.fn(), clips: [clip('a', 'tick', 'try'), clip('b', null, 'try'), clip('c', null, null)] };
});
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: phone.counted }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {}, hapticSuccess: () => {} }));
vi.mock('../../../lib/attempts/use-ending-scan', () => ({ canCheckEndings: () => false, useEndingScan: () => null }));
vi.mock('../../../lib/attempts/import-job-state', () => ({ importJob: () => null, isImporting: () => false }));
vi.mock('../../../lib/attempts/use-review-matches', () => {
  const found = { matches: new Map(), outcomes: new Map(), logs: new Map(), sends: [], loading: false, recent: [] };
  return { useReviewMatches: () => found };
});
vi.mock('../use-arrival', () => ({ useArrival: () => ({ moment: null, isReading: false }) }));
vi.mock('../use-review-clips', () => ({
  useReviewClips: () => ({
    clips: phone.clips,
    setClips: () => {},
    loaded: true,
    gate: { step: null },
    before: new Set(),
    job: null,
    run: (work: () => Promise<void>) => work(),
    active: () => true,
    isLocked: () => false,
    clearError: () => {},
  }),
}));
afterEach(cleanup);

it('counts a saved sorting list in buckets, with what is left and how much was on a log', async () => {
  const archive = { current: () => true, finishReview: async () => {} } as unknown as Archive;
  const { result } = renderHook(() => useVideoReview({ archive, mode: 'resume', surface: 'logbook' }, true, () => {}));
  await act(async () => result.current.finish());
  expect(phone.counted.mock.calls).toEqual([
    [
      {
        name: 'Video Sort Saved',
        properties: { saved_bucket: '2-5', left_bucket: '1', matched_share_bucket: '>=50' },
      },
    ],
  ]);
});
