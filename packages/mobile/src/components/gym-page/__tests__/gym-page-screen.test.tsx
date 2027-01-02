// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

// An orchestration test of the gym page; the stand-ins and the reasons for them
// are in gym-page-screen-harness.ts.

// The stand-ins first: they mock the page's blocks and I/O before it loads.
import {
  headerCapture,
  kinds,
  openUrlMock,
  routerMock,
  screenOptions,
  scrollToIndex,
  shareGymMock,
  state,
  trackMock,
} from './gym-page-screen-harness';
import GymPageScreen from '../GymPageScreen';
import { GymRouteStackContext } from '../use-gym-route-stack';
import { makeBoard, makeGym } from './gym-page-screen-fixtures';

describe('GymPageScreen', () => {
  it('shows the honest placard when the gym cannot be read, never a spinner', () => {
    state.gymQuery = { ...state.gymQuery, data: undefined, status: 'pending', fetchStatus: 'paused', isPending: true };
    state.offline = { isOffline: true, isBlocked: true, reason: 'offline' };
    render(<GymPageScreen />);
    expect(screen.getByTestId('offline-offline')).toBeTruthy();
    expect(screen.queryByTestId('spinner')).toBeNull();
  });

  it('says the gym is gone, with a way back', () => {
    state.gymQuery = { ...state.gymQuery, data: null };
    render(<GymPageScreen />);
    expect(screen.getByText('mobile.gymPage.notFound')).toBeTruthy();
    fireEvent.click(screen.getByText('mobile.gymEdit.back'));
    expect(routerMock.back).toHaveBeenCalled();
  });

  it("draws a climber's page: who runs it, the boards without the gym's name, then the claim card", () => {
    render(<GymPageScreen />);
    expect(screenOptions.title).toBe('Crux');
    expect(kinds()).toEqual(['block-top', 'block-boards-header', 'board-b1', 'board-b2', 'block-claim-claim']);
    expect(screen.getByTestId('board-b1').textContent).toBe('Kilter');
    expect(screen.getByTestId('board-b1').getAttribute('data-position')).toBe('first');
    expect(screen.getByTestId('block-boards-header').textContent).toBe('2');
    expect(headerCapture.accessory).not.toBeNull();
  });

  it('counts one Gym Page Viewed per gym, with the listing state and the viewer role', () => {
    const { rerender } = render(<GymPageScreen />);
    rerender(<GymPageScreen />);
    expect(trackMock).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenCalledWith('Gym Page Viewed', {
      surface: 'app',
      listingState: 'CLIMBER_LISTED',
      viewerRole: 'climber',
    });
  });

  it('waits for the signed-in viewer to resolve before counting the view', () => {
    state.profileId = undefined;
    render(<GymPageScreen />);
    expect(trackMock).not.toHaveBeenCalled();
  });

  it('holds the view and the log-in card while auth is still restoring', () => {
    state.isAuthenticated = false;
    state.authLoading = true;
    render(<GymPageScreen />);
    expect(trackMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('block-claim-signIn')).toBeNull();
  });

  it('moves a slug-opened page onto the uuid read once the gym resolves', () => {
    state.params = { gym: 'crux-gym' };
    render(<GymPageScreen />);
    expect(routerMock.setParams).toHaveBeenCalledWith({ gym: makeGym().uuid });
  });

  it('opens the claim sheet in this route', () => {
    render(<GymPageScreen />);
    expect(screen.queryByTestId('claim-sheet')).toBeNull();
    fireEvent.click(screen.getByText('claim-inline'));
    expect(screen.getByTestId('claim-sheet')).toBeTruthy();
  });

  it('counts a claim tap in the claim funnel, as the app gym page', () => {
    render(<GymPageScreen />);
    fireEvent.click(screen.getByText('claim-inline'));
    expect(trackMock).toHaveBeenCalledWith('Gym Claim CTA Clicked', {
      placement: 'app-gym-page',
      viewerState: 'signed-in',
      gymUuid: makeGym().uuid,
    });
  });

  it('opens on the denial card, right under the top block, from a denied-claim notice', () => {
    state.params = { gym: 'gym-uuid-1', claim: 'denied' };
    state.gymQuery = { ...state.gymQuery, data: makeGym({ canClaim: true }) };
    render(<GymPageScreen />);
    expect(kinds().slice(0, 2)).toEqual(['block-top', 'block-claim-denied']);
  });

  it('sends a signed-out visitor to log in before a claim', () => {
    state.isAuthenticated = false;
    render(<GymPageScreen />);
    expect(screen.getByTestId('block-claim-signIn')).toBeTruthy();
    fireEvent.click(screen.getByText('sign-in'));
    expect(routerMock.push).toHaveBeenCalledWith('/auth/login');
  });

  it("shows the gym's notice under the top block, and staff the way to post one", () => {
    state.notice = { up: { body: 'New set on Friday.' }, canPost: true };
    state.gymQuery = {
      ...state.gymQuery,
      data: makeGym({ myRole: 'editor', canEdit: true, listingState: 'RUN_BY_GYM' }),
    };
    render(<GymPageScreen />);
    expect(kinds().slice(0, 2)).toEqual(['block-top', 'block-notice']);
    fireEvent.click(screen.getByText('tool-notice'));
    expect(routerMock.push).toHaveBeenLastCalledWith({ pathname: '/gyms/notice', params: { gymUuid: 'gym-uuid-1' } });
  });

  it('opens the guest Wi-Fi form from "Run your gym" and from the section, above the boards', () => {
    state.wifi = { ssid: 'Crux_Guest', canShare: true };
    state.gymQuery = {
      ...state.gymQuery,
      data: makeGym({ myRole: 'editor', canEdit: true, listingState: 'RUN_BY_GYM' }),
    };
    render(<GymPageScreen />);
    expect(kinds()[kinds().indexOf('block-boards-header') - 1]).toBe('block-wifi');
    const form = { pathname: '/gyms/wifi', params: { gymUuid: 'gym-uuid-1' } };
    for (const way of ['tool-guestWifi', 'Crux_Guest']) {
      routerMock.push.mockClear();
      fireEvent.click(screen.getByText(way));
      expect(routerMock.push).toHaveBeenCalledExactlyOnceWith(form);
    }
  });

  it('asks for the Wi-Fi once it knows who is looking', () => {
    state.profileId = undefined;
    const { rerender } = render(<GymPageScreen />);
    expect(state.wifiRead).toHaveBeenLastCalledWith(undefined);
    state.profileId = 'climber-1';
    rerender(<GymPageScreen />);
    expect(state.wifiRead).toHaveBeenLastCalledWith('climber-1');
    expect(kinds()).not.toContain('block-wifi');
  });

  it('reads the notice once it knows who is looking', () => {
    state.profileId = undefined;
    const { rerender } = render(<GymPageScreen />);
    expect(state.noticeRead).toHaveBeenLastCalledWith({ viewerId: undefined, identityResolved: false });
    state.profileId = 'climber-1';
    rerender(<GymPageScreen />);
    expect(state.noticeRead).toHaveBeenLastCalledWith({ viewerId: 'climber-1', identityResolved: true });
  });

  it("gives staff Start here and their tools, and sends the website's jobs to the website", async () => {
    state.gymQuery = {
      ...state.gymQuery,
      data: makeGym({ myRole: 'admin', canEdit: true, canClaim: false, listingState: 'RUN_BY_GYM' }),
    };
    render(<GymPageScreen />);
    expect(kinds()).toEqual(['block-top', 'block-start', 'block-boards-header', 'board-b1', 'board-b2', 'block-staff']);

    fireEvent.click(screen.getByText('tool-editDetails'));
    expect(routerMock.push).toHaveBeenCalledWith({ pathname: '/gyms/edit', params: { gymUuid: 'gym-uuid-1' } });

    fireEvent.click(screen.getByText('tool-insights'));
    expect(routerMock.push).toHaveBeenLastCalledWith({
      pathname: '/gyms/analytics',
      params: { gymUuid: 'gym-uuid-1' },
    });
    expect(openUrlMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('tool-kiosks'));
    await Promise.resolve();
    expect(openUrlMock).toHaveBeenCalledWith(
      'https://www.boardsesh.com/gym/crux/manage?tab=kiosks',
      expect.any(Function),
    );

    fireEvent.click(screen.getByText('tool-nearbyBoards'));
    expect(openUrlMock).toHaveBeenLastCalledWith(
      'https://www.boardsesh.com/gym/crux/manage?tab=boards',
      expect.any(Function),
    );

    fireEvent.click(screen.getByText('tool-poster'));
    expect(openUrlMock).toHaveBeenLastCalledWith('https://www.boardsesh.com/gym/crux/poster', expect.any(Function));
    fireEvent.click(screen.getByText('tool-guide'));
    expect(openUrlMock.mock.lastCall?.[0]).toBe('https://docs.boardsesh.com/en/help/share-your-gym');
    fireEvent.click(screen.getByText('tool-share'));
    expect(shareGymMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('tool-picks'));
    expect(routerMock.push).toHaveBeenLastCalledWith({ pathname: '/gyms/picks', params: { gymUuid: 'gym-uuid-1' } });

    fireEvent.click(screen.getByText('start-boards'));
    expect(scrollToIndex).toHaveBeenCalledWith({ index: 2, animated: true });
  });

  it('offers Report a problem on the gym in the header and at the foot, with the sheet in this route', () => {
    const open = vi.fn();
    state.reportAction = { open, sheet: <div data-testid="gym-report-sheet" /> };
    render(<GymPageScreen />);
    expect(kinds()).toEqual([
      'block-top',
      'block-boards-header',
      'board-b1',
      'board-b2',
      'block-claim-claim',
      'block-report',
    ]);
    expect(screen.getByTestId('gym-report-sheet')).toBeTruthy();
    expect((headerCapture.accessory?.props as { onReport?: () => void }).onReport).toBe(open);
  });

  it('gives staff Edit gym details, never Report a problem, in the header', () => {
    state.reportAction = { open: vi.fn(), sheet: null };
    state.gymQuery = {
      ...state.gymQuery,
      data: makeGym({ myRole: 'admin', canEdit: true, canClaim: false, listingState: 'RUN_BY_GYM' }),
    };
    render(<GymPageScreen />);
    expect((headerCapture.accessory?.props as { onReport?: () => void }).onReport).toBeUndefined();
  });

  it("mounts the board rows' report and review sheets in this route", () => {
    state.boardSheets = <div data-testid="board-report-sheets" />;
    render(<GymPageScreen />);
    expect(screen.getByTestId('board-report-sheets')).toBeTruthy();
  });

  it('puts boards with a waiting report first for staff, and keeps the order for a climber', () => {
    state.boards = {
      ...state.boards,
      data: [makeBoard('b1', 'Crux - Kilter'), { ...makeBoard('b2', 'Crux - Tension'), openReportCount: 1 }],
    };
    const { unmount } = render(<GymPageScreen />);
    expect(kinds().filter((kind) => kind.startsWith('board-'))).toEqual(['board-b1', 'board-b2']);
    unmount();

    state.gymQuery = {
      ...state.gymQuery,
      data: makeGym({ myRole: 'editor', canEdit: true, canClaim: false, listingState: 'RUN_BY_GYM' }),
    };
    render(<GymPageScreen />);
    expect(kinds().filter((kind) => kind.startsWith('board-'))).toEqual(['board-b2', 'board-b1']);
  });

  it('shows a placeholder while the boards load and the empty state when there are none', () => {
    state.boards = { ...state.boards, data: undefined, isPending: true };
    const { unmount } = render(<GymPageScreen />);
    expect(kinds()).toContain('block-boards-loading');
    unmount();

    state.boards = { ...state.boards, data: [], isPending: false };
    render(<GymPageScreen />);
    expect(kinds()).toContain('block-boards-empty');
  });

  it('opens the builder from Set up a board with the wizard off', () => {
    state.boards = { ...state.boards, data: [], isPending: false };
    render(<GymPageScreen />);
    fireEvent.click(screen.getByText('set-up-board'));
    expect(routerMock.push).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/boards/create' }));
  });

  // The gym is already known, so Set up a board opens the add-a-board wizard
  // on its boards (step 1 of 2), where an existing one can be taken before a
  // copy is added.
  it("opens the wizard on the gym's boards from Set up a board with the wizard on", () => {
    state.wizard = true;
    state.boards = { ...state.boards, data: [], isPending: false };
    render(<GymPageScreen />);
    fireEvent.click(screen.getByText('set-up-board'));
    expect(routerMock.push).toHaveBeenCalledWith({
      pathname: '/boards/add/gym-boards',
      params: expect.objectContaining({ gymUuid: 'gym-uuid-1', entry: 'gym_page' }),
    });
    const [[route]] = routerMock.push.mock.calls as [[{ params: Record<string, string> }]];
    expect(route.params.trail).toBeUndefined();
    expect(trackMock).toHaveBeenCalledWith('Board Kind Chosen', {
      kind: 'gym',
      surface: 'gym_page',
      preAnswered: true,
    });
  });
});

// The page is also the board picker's own copy (app/boards/gym/[gym].tsx). From
// there a root route would stack a second sheet on the picker, so what the page
// opens stays in the picker's stack.
describe('GymPageScreen inside the board picker', () => {
  // The stack the page is registered in, not the focused route's segments.
  beforeEach(() => {
    state.segments = ['gyms', '[gym]'];
  });
  const renderInPicker = () =>
    render(
      <GymRouteStackContext.Provider value="boards">
        <GymPageScreen />
      </GymRouteStackContext.Provider>,
    );

  it("opens the staff's editor and insights in the picker's stack", () => {
    state.gymQuery = {
      ...state.gymQuery,
      data: makeGym({ myRole: 'admin', canEdit: true, canClaim: false, listingState: 'RUN_BY_GYM' }),
    };
    renderInPicker();
    fireEvent.click(screen.getByText('tool-editDetails'));
    expect(routerMock.push).toHaveBeenCalledWith({ pathname: '/boards/gyms/edit', params: { gymUuid: 'gym-uuid-1' } });
    fireEvent.click(screen.getByText('tool-insights'));
    expect(routerMock.push).toHaveBeenLastCalledWith({
      pathname: '/boards/gyms/analytics',
      params: { gymUuid: 'gym-uuid-1' },
    });
  });

  it('puts sign-in in place of the picker instead of stacking it on top', () => {
    state.isAuthenticated = false;
    renderInPicker();
    fireEvent.click(screen.getByText('sign-in'));
    expect(routerMock.dismissTo).toHaveBeenCalledWith('/auth/login');
    expect(routerMock.push).not.toHaveBeenCalledWith('/auth/login');
  });
});
