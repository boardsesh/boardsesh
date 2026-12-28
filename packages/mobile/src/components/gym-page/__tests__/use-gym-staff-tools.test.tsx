// @vitest-environment jsdom
//
// Where each staff row leads: "Get climbers here" (share, poster, guide) and
// "Run your gym" (details, analytics, boards and TVs on the website).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useGymStaffTools } from '../use-gym-staff-tools';

const routerMock = vi.hoisted(() => ({ push: vi.fn() }));
const shareGymMock = vi.hoisted(() => vi.fn());
const shareCtrl = vi.hoisted(() => ({ shareable: true }));

vi.mock('expo-router', () => ({ useRouter: () => routerMock }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en-US' } }) }));
vi.mock('../../../hooks/use-gym-share-action', () => ({
  useGymShareAction: () => (shareCtrl.shareable ? shareGymMock : null),
}));
vi.mock('../../../lib/env', () => ({ WEB_BASE_URL: 'https://www.boardsesh.com' }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));

const GYM = { uuid: 'gym-uuid-1', name: 'Crux', slug: 'crux', isPublic: true };

function setup(gym = GYM) {
  const openExternal = vi.fn().mockResolvedValue(undefined);
  const editGym = vi.fn();
  const { result } = renderHook(() => useGymStaffTools({ gym, stack: 'root', openExternal, editGym }));
  return { ...result.current, openExternal, editGym };
}

describe('useGymStaffTools', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    shareCtrl.shareable = true;
  });

  it('shares the page, opens the poster on the website and the guide in the docs', () => {
    const { onStaffTool, openExternal } = setup();
    onStaffTool('share');
    expect(shareGymMock).toHaveBeenCalledTimes(1);

    onStaffTool('poster');
    const [posterUrl, isWebUrl] = openExternal.mock.lastCall ?? [];
    expect(posterUrl).toBe('https://www.boardsesh.com/gym/crux/poster');
    expect(isWebUrl('https://www.boardsesh.com/gym/crux/poster')).toBe(true);
    expect(isWebUrl('https://example.com/poster')).toBe(false);

    onStaffTool('guide');
    expect(openExternal.mock.lastCall?.[0]).toBe('https://docs.boardsesh.com/en/help/share-your-gym');
  });

  it('opens nothing for a gym nobody else can open', () => {
    shareCtrl.shareable = false;
    const { onStaffTool, openExternal } = setup({ ...GYM, isPublic: false });
    expect(() => onStaffTool('share')).not.toThrow();
    onStaffTool('poster');
    expect(openExternal).toHaveBeenLastCalledWith(null, expect.any(Function));
  });

  it('edits details and opens analytics in the app, boards and TVs on the website', () => {
    const { onStaffTool, openExternal, editGym } = setup();
    onStaffTool('editDetails');
    expect(editGym).toHaveBeenCalledTimes(1);

    onStaffTool('insights');
    expect(routerMock.push).toHaveBeenLastCalledWith({
      pathname: '/gyms/analytics',
      params: { gymUuid: 'gym-uuid-1' },
    });
    expect(openExternal).not.toHaveBeenCalled();

    onStaffTool('kiosks');
    expect(openExternal).toHaveBeenLastCalledWith(
      'https://www.boardsesh.com/gym/crux/manage?tab=kiosks',
      expect.any(Function),
    );
    onStaffTool('nearbyBoards');
    expect(openExternal).toHaveBeenLastCalledWith(
      'https://www.boardsesh.com/gym/crux/manage?tab=boards',
      expect.any(Function),
    );
  });
});
