// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { saved } from '../../../lib/climb-videos/__tests__/saved';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Archive } from '../../../lib/attempts/use-archive';

const { matcher } = vi.hoisted(() => ({ matcher: vi.fn() }));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0 }) }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: { children: object }) => children }));
vi.mock('../../../providers/theme-provider', () => ({ AlwaysDark: ({ children }: { children: object }) => children }));
vi.mock('../../ReadableColumn', () => ({ ReadableColumn: ({ children }: { children: object }) => children }));
vi.mock('../../../lib/attempts/use-review-matches', () => ({
  useReviewMatches: (_archive: Archive, clips: readonly ReviewClip[]) => {
    matcher(clips.map(({ id, filmedMs }) => [id, filmedMs]));
    return { matches: new Map(), logs: [], recent: [], loading: false };
  },
}));
vi.mock('../../climb-videos/use-post-fates', () => ({ isPostGone: () => false }));
vi.mock('../use-climb-name', () => ({ useClimbName: () => (name: string) => name }));
vi.mock('../../../lib/attempts/move-attempts', () => ({ moveAttempts: vi.fn() }));
vi.mock('../ClimbOfRecordings', () => ({ ClimbOfRecordings: () => null }));

import { MoveAttempts } from '../MoveAttempts';
import { useMoveAttempts } from '../use-move-attempts';

afterEach(cleanup);

it('looks for climbs around the time that a video was filmed, and never around the time it came in', () => {
  const clips = [
    saved('dated', { recordedAt: 70 }),
    saved('undated', { recordedAt: 90, undated: { sessionId: 'evening' } }),
  ];
  render(<MoveAttempts archive={{} as Archive} clips={clips} busy={false} onMove={() => {}} onClose={() => {}} />);
  expect(matcher).toHaveBeenLastCalledWith([
    ['dated', 70],
    ['undated', null],
  ]);
});

it('opens on the one that was filmed first, and has those without a time last', () => {
  const asked = { archive: {} as Archive, run: vi.fn(), busy: false, onMoved: vi.fn() };
  const { result } = renderHook(() => useMoveAttempts(asked));
  act(() =>
    result.current.start([
      saved('undated', { recordedAt: 10, undated: { sessionId: null } }),
      saved('late', { recordedAt: 90 }),
      saved('early', { recordedAt: 70 }),
    ]),
  );
  render(<>{result.current.page}</>);
  expect(matcher).toHaveBeenLastCalledWith([
    ['early', 70],
    ['late', 90],
    ['undated', null],
  ]);
});
