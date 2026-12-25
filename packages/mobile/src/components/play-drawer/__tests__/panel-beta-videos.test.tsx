// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Climb } from '@boardsesh/shared-schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VideoPostTarget } from '../../video-post/video-post-target';

// Null for whoever can't post a video here.
const posting = vi.hoisted(() => ({
  now: null as { pick: (target: VideoPostTarget) => void; picking: boolean; takesLong?: boolean } | null,
  /** The climber's own video on this climb. */
  theirs: null as unknown,
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { primary: '#123456' } }),
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => <span>busy</span> }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../PressableSurface', async () => {
  const { controls } = await import('../../video-post/__tests__/fake-native');
  return controls.PressableSurface;
});
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../video-post/video-posting', () => ({ useVideoPosting: () => posting.now }));
vi.mock('../../climb-videos/use-beta-videos', () => ({
  useBetaVideos: () => ({ items: [], inTheLine: posting.theirs }),
}));
vi.mock('../BetaVideosSection', () => ({
  BetaVideosSection: ({ leaveClimb }: { leaveClimb: () => void }) => <div onClick={leaveClimb}>the cards</div>,
}));

import { post, UPLOADING } from '../../../lib/climb-videos/__tests__/fixture';
import { shownPost } from '../../../lib/climb-videos/shown-video';
import { native, resetNative } from '../../video-post/__tests__/fake-native';
import { PanelBetaVideos } from '../PanelBetaVideos';

const climb = { uuid: 'climb-1', name: 'Floats Your Boat', difficulty: '6a/V3' } as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const logbookCardActions = { onWriteNote: () => {}, onNotePromptSeen: () => {}, onLogTry: () => {} };
const displayed = { ...board, climb, isMirrored: true, onOpenFullLogbook: () => {}, logbookCardActions };
const leaveClimb = vi.fn();
const panel = () => <PanelBetaVideos displayed={displayed} leaveClimb={leaveClimb} />;
const show = () => render(panel());
const add = () => screen.queryByRole<HTMLButtonElement>('button', { name: 'Add video' });

afterEach(() => {
  cleanup();
  Object.assign(posting, { now: null, theirs: null });
  resetNative();
});

describe('the Beta segment beside the board', () => {
  it('is as it was for whoever can’t post here', () => {
    show();
    expect(add()).toBeNull();
    expect(screen.getByText('the cards')).toBeTruthy();
  });

  it('lets a video close the player beside it before it goes anywhere', () => {
    show();
    fireEvent.click(screen.getByText('the cards'));
    expect(leaveClimb).toHaveBeenCalledTimes(1);
  });

  it('has a + that goes to the picker, for the climb as it hangs beside it', () => {
    const pick = vi.fn<(target: VideoPostTarget) => void>();
    posting.now = { pick, picking: false };
    show();
    fireEvent.click(add()!);
    expect(pick.mock.calls[0]?.[0].climb).toMatchObject({ uuid: 'climb-1', angle: 40, isMirror: true });
    posting.now = { pick, picking: true };
    cleanup();
    show();
    expect(screen.getByText('busy')).toBeTruthy();
    // Where a screen reader comes back to when the picker closes.
    const busy = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name })?.disabled;
    expect(busy('Getting your video from Photos')).toBe(true);
    posting.now = { pick, picking: true, takesLong: true };
    cleanup();
    show();
    expect(busy('Getting your video from Photos. A long video can take a minute. One in iCloud downloads first.')).toBe(
      true,
    );
  });

  it('reads out how their own video is doing', () => {
    posting.theirs = shownPost(post({ status: UPLOADING }));
    const { rerender } = show();
    expect(native.said).toEqual([]);
    posting.theirs = shownPost(post({ status: { kind: 'almost-live' } }));
    rerender(panel());
    expect(native.said).toEqual(['Almost live. You can close Boardsesh.']);
  });
});
