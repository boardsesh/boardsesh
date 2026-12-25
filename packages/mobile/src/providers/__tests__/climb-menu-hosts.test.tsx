// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ canPost: true, picked: [] as unknown[] }));
vi.mock('../../components/video-post/use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canPost: phone.canPost }),
}));
vi.mock('../../components/video-post/use-pick-video-to-post', () => ({
  usePickVideoToPost: () => ({ picking: false, pick }),
}));
vi.mock('../../components/video-post/use-video-rules', () => ({
  useVideoRules: () => ({ rulesAccepted: true, ask: () => {}, sheet: null, isOpen: false }),
}));
vi.mock('../../components/video-post/use-reel-link-sheet', () => ({
  useReelLinkSheet: () => ({ open: () => {}, sheet: null, isOpen: false }),
}));
vi.mock('../../components/play-drawer/route-player-handoff', () => ({ useReportRoutePlayerBusy: () => {} }));
// The real one draws the climb menus beside the app, not inside it.
vi.mock('../drawer-host-provider', () => ({
  DrawerHostProvider: ({ children }: { children: ReactNode }) => (
    <>
      <Menu />
      {children}
    </>
  ),
}));

import { useVideoPosting } from '../../components/video-post/video-posting';
import { ClimbMenuHosts } from '../climb-menu-hosts';

const pick = (target: unknown) => void phone.picked.push(target);
function Menu() {
  const posting = useVideoPosting();
  return (
    <button onClick={() => posting?.pick('this climb' as never)}>{posting ? 'pick a video' : 'open the sheet'}</button>
  );
}

afterEach(cleanup);

describe('the hosts of the climb menus', () => {
  it('give a menu from anywhere in the app the picker, and only to whoever can post', () => {
    const { rerender } = render(<ClimbMenuHosts>the app</ClimbMenuHosts>);
    fireEvent.click(screen.getByRole('button', { name: 'pick a video' }));
    expect(phone.picked).toEqual(['this climb']);
    phone.canPost = false;
    rerender(<ClimbMenuHosts>the app again</ClimbMenuHosts>);
    expect(screen.getByRole('button', { name: 'open the sheet' })).toBeTruthy();
  });
});
