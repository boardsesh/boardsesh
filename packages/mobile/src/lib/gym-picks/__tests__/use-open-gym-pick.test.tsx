// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { UserBoard } from '@boardsesh/shared-schema';

const router = vi.hoisted(() => ({ push: vi.fn(), dismissTo: vi.fn() }));
vi.mock('expo-router', () => ({ useRouter: () => router }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../analytics', () => ({ track: vi.fn() }));
vi.mock('../../haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: { uuid: 'wall-1' } }) }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
// Binding saves the board, then leaves through `navigate`.
vi.mock('../../boards/use-activate-board', () => ({
  useActivateBoard:
    ({ navigate }: { navigate: () => void }) =>
    async () =>
      navigate(),
}));

import { useOpenGymPick, type UseOpenGymPickOptions } from '../use-open-gym-pick';

const LIST = { pathname: '/(tabs)/discover/[playlist_uuid]', params: { playlist_uuid: 'list-1' } };
const open = (options: UseOpenGymPickOptions, boardUuid = 'wall-1') =>
  renderHook(() => useOpenGymPick(options)).result.current(
    { board: { uuid: boardUuid } as UserBoard, playlistUuid: 'list-1' },
    0,
  );

beforeEach(() => vi.clearAllMocks());

describe('the list a gym pick opens', () => {
  it.each(['wall-1', 'wall-2'])('has Discover under it from Home, for a pick on %s', (boardUuid) => {
    open({ surface: 'home', stack: 'root' }, boardUuid);
    expect(router.push.mock.calls).toEqual([[LIST, { withAnchor: true }]]);
  });

  it('is a plain push from Climbs, and closes a sheet it was opened in', () => {
    open({ surface: 'climbs', stack: 'root' });
    expect(router.push.mock.calls).toEqual([[LIST]]);
    open({ surface: 'gym_page', stack: 'boards' });
    expect(router.dismissTo.mock.calls).toEqual([[LIST]]);
  });
});
