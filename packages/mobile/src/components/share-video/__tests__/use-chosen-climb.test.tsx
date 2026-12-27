// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PickedVideo } from '../../../lib/video-compare/new-comparison';
import type { VideoDraft } from '../../video-post/open-post-video';
import type { VideoPostTarget } from '../../video-post/video-post-target';

const { app } = vi.hoisted(() => ({
  app: {
    rulesAccepted: true,
    /** What waits for the climber to agree to the rules. */
    agree: null as (() => void) | null,
    drafts: [] as VideoDraft[],
    link: { isOpen: false, isAdded: false },
    links: [] as unknown[],
    /** What they pick from their own photos to compare with, one after the other. */
    picks: [] as (PickedVideo | null)[],
    onPick: () => {},
    kept: [] as { climb: unknown; picked: unknown; owner: string; stillWanted: () => boolean }[],
    keep: async (): Promise<{ comparison: { id: string; moves: unknown[] }; restored: boolean } | null> => null,
    /** Whether the shared video is still where it was after that went wrong. */
    isStillThere: true,
    again: [] as boolean[],
    opened: [] as unknown[],
    tracked: [] as unknown[],
    discarded: [] as string[],
    used: [] as string[],
    dropped: [] as string[],
    toasts: [] as unknown[],
    generation: 1,
  },
}));
vi.mock('expo-router', async () => (await import('./fake-app')).expoRouter);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'alex' }) }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => app.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === app.generation,
}));
vi.mock('../../../lib/error-reporting', () => ({ reportError: () => {} }));
vi.mock('../../../lib/share-video/receive-video', () => ({
  dropSharedVideo: (id: string) => app.dropped.push(id),
  markVideoUsed: (id: string) => app.used.push(id),
}));
vi.mock('../../../lib/video-compare/comparison-store', () => ({
  discardVideo: (uri: string) => app.discarded.push(uri),
}));
vi.mock('../../../lib/video-compare/keep-pair', () => ({
  keepPair: (pair: (typeof app.kept)[number]) => {
    app.kept.push(pair);
    return app.keep();
  },
}));
vi.mock('../../../lib/video-post/kept-videos', () => ({
  keptVideos: { sizeOf: () => (app.isStillThere ? 42 : null) },
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => async () => app.again.shift() ?? false }));
vi.mock('../../../providers/toast-provider', () => {
  const toast = { showToast: (...said: unknown[]) => void app.toasts.push(said) };
  return { useToast: () => toast };
});
vi.mock('../../video-compare/open-compare', () => ({ openCompare: (...pair: unknown[]) => app.opened.push(pair) }));
vi.mock('../../video-compare/track-opened', () => ({ trackOpened: (...what: unknown[]) => app.tracked.push(what) }));
vi.mock('../../video-compare/use-pick-try', () => ({
  usePickTry: () => async () => {
    const picked = app.picks.shift() ?? null;
    app.onPick();
    return picked;
  },
}));
vi.mock('../../video-post/open-post-video', () => ({ openPostVideo: (draft: VideoDraft) => app.drafts.push(draft) }));
vi.mock('../../video-post/use-reel-link-sheet', () => ({
  useReelLinkSheet: () => ({ ...app.link, open: (to: unknown) => void app.links.push(to), sheet: null }),
}));
vi.mock('../../video-post/use-video-rules', () => ({
  useVideoRules: () => ({
    rulesAccepted: app.rulesAccepted,
    ask: (onAgreed: () => void) => {
      app.agree = onAgreed;
    },
    sheet: null,
  }),
}));

import { forgetSharedVideo, getSharedVideo, putSharedVideo } from '../../../lib/share-video/shared-video-store';
import type { Purpose } from '../share-video-step';
import { useChosenClimb } from '../use-chosen-climb';
import { resetFocus, setFocused } from './fake-app';

const video: PickedVideo = { uri: 'file:///shared.mov', seconds: 24, width: 1080, height: 1920, bytes: null };
const mine: PickedVideo = { ...video, uri: 'file:///mine.mov', bytes: 7 };
const target = {
  climb: { boardName: 'kilter', uuid: 'slab', name: 'Slab', angle: 40, isMirror: false },
  difficulty: '6a/V3',
} as unknown as VideoPostTarget;
const toPlace = { id: 'one', video, bytes: 42, filmedMs: null };
const open = (purpose: Purpose) => renderHook(() => useChosenClimb(toPlace, purpose));
const settled = () => act(async () => {});

beforeEach(() => {
  Object.assign(app, {
    rulesAccepted: true,
    agree: null,
    drafts: [],
    link: { isOpen: false, isAdded: false },
    links: [],
    picks: [mine],
    onPick: () => {},
    kept: [],
    keep: async () => ({ comparison: { id: 'pair', moves: [] }, restored: false }),
    isStillThere: true,
    again: [],
    opened: [],
    tracked: [],
    discarded: [],
    used: [],
    dropped: [],
    toasts: [],
    generation: 1,
  });
  resetFocus();
  putSharedVideo({
    id: 'one',
    arrivedMs: 1,
    stage: { kind: 'ready', uri: video.uri, bytes: 42 },
    isUnclaimed: false,
    isOpened: true,
  });
});
afterEach(() => {
  cleanup();
  forgetSharedVideo('one');
});

describe('to post it', () => {
  it('opens the Post screen with the video and the climb, once for two taps', () => {
    const { result } = open('post');
    act(() => {
      result.current.choose(target);
      result.current.choose(target);
    });
    expect(app.drafts).toMatchObject([{ target, video, bytes: 42 }]);
  });

  it('only lends the file, and lets go of it once it is posted', () => {
    const { result } = open('post');
    act(() => result.current.choose(target));
    expect(app.used).toEqual([]);
    app.drafts[0].lender?.onPosted();
    expect(app.used).toEqual(['one']);
  });

  it('opens it for another climb after they came back', () => {
    const { result } = open('post');
    act(() => result.current.choose(target));
    setFocused(false);
    setFocused(true);
    act(() => result.current.choose(target));
    expect(app.drafts).toHaveLength(2);
  });

  it('asks somebody who has not agreed to the rules first', () => {
    app.rulesAccepted = false;
    const { result } = open('post');
    act(() => result.current.choose(target));
    expect(app.drafts).toEqual([]);
    act(() => app.agree?.());
    expect(app.drafts).toHaveLength(1);
  });
});

describe('to compare it', () => {
  it('puts it next to another try of theirs, and leaves the file to Compare', async () => {
    const { result } = open('compare');
    act(() => result.current.choose(target));
    expect(result.current.isBusy).toBe(true);
    await settled();
    expect(app.kept).toMatchObject([
      {
        owner: 'alex',
        climb: { uuid: 'slab', angle: 40, difficulty: '6a/V3' },
        picked: [{ ...video, bytes: 42 }, mine],
      },
    ]);
    expect([app.used, app.opened, app.discarded]).toEqual([['one'], [['pair', true]], []]);
    expect(app.tracked).toMatchObject([['share', 'new', { id: 'pair' }]]);
    expect(result.current.isBusy).toBe(false);
  });

  it('stays where it is when they go back from their photos', async () => {
    app.picks = [null];
    const { result } = open('compare');
    act(() => result.current.choose(target));
    await settled();
    expect([app.kept, app.used, result.current.isBusy]).toEqual([[], [], false]);
  });

  it.each([
    ['signed out', () => (app.generation = 2)],
    ['shared another video', () => forgetSharedVideo('one')],
  ])('keeps nothing when they %s while their photos were open', async (_what, happens) => {
    app.onPick = happens;
    const { result } = open('compare');
    act(() => result.current.choose(target));
    await settled();
    expect([app.kept, app.discarded, app.opened]).toEqual([[], [mine.uri], []]);
  });

  it.each([
    ['sign out', () => (app.generation = 2)],
    ['share another video', () => forgetSharedVideo('one')],
  ])('keeps nothing when they %s while the two are being saved', async (_what, happens) => {
    const wanted: boolean[] = [];
    app.keep = async () => {
      const [{ stillWanted }] = app.kept;
      wanted.push(stillWanted());
      happens();
      wanted.push(stillWanted());
      return null;
    };
    const { result } = open('compare');
    act(() => result.current.choose(target));
    await settled();
    expect(wanted).toEqual([true, false]);
    expect([app.discarded, app.used, app.opened, app.tracked]).toEqual([[mine.uri], [], [], []]);
  });

  it('lets them try again after it went wrong', async () => {
    const keep = app.keep;
    app.keep = () => {
      app.keep = keep;
      return Promise.reject(new Error('What'));
    };
    app.again = [true];
    app.picks = [mine, mine];
    const { result } = open('compare');
    act(() => result.current.choose(target));
    await settled();
    expect([app.kept.length, app.used, app.opened.length]).toEqual([2, ['one'], 1]);
  });

  it('says that the video is gone when it was lost on the way', async () => {
    app.keep = () => Promise.reject(new Error('What'));
    app.isStillThere = false;
    const { result } = open('compare');
    act(() => result.current.choose(target));
    await settled();
    expect(getSharedVideo('one')?.stage).toEqual({ kind: 'failed', problem: 'unreadable' });
    expect([app.used, app.opened]).toEqual([[], []]);
  });
});

describe('to add a reel link', () => {
  it('opens the sheet for that climb', () => {
    const { result } = open('link');
    act(() => result.current.choose(target));
    expect(app.links).toEqual([{ boardName: 'kilter', climbUuid: 'slab', angle: 40 }]);
  });

  it('keeps the log that they chose, so it is a video of their own', () => {
    const { result } = open('link');
    act(() => result.current.choose({ ...target, logUuids: ['log-1'] }));
    expect(app.links).toEqual([
      { boardName: 'kilter', climbUuid: 'slab', angle: 40, tickUuid: 'log-1', isOwnVideo: true },
    ]);
  });

  it('is done with the video once the link is added and the sheet is gone', () => {
    const { rerender } = open('link');
    app.link = { isOpen: true, isAdded: true };
    rerender();
    expect(app.dropped).toEqual([]);
    app.link = { isOpen: false, isAdded: true };
    rerender();
    expect([app.dropped, app.toasts.length]).toEqual([['one'], 1]);
  });

  it('keeps the video when they close the sheet without a link', () => {
    const { rerender } = open('link');
    app.link = { isOpen: true, isAdded: false };
    rerender();
    app.link = { isOpen: false, isAdded: false };
    rerender();
    expect([app.dropped, app.toasts]).toEqual([[], []]);
  });
});
