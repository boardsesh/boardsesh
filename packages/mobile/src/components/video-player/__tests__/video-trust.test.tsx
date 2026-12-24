// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';
import { app, resetApp } from './fake-app';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('expo-router', () => ({
  router: { push: () => {} },
  useIsFocused: () => true,
  useNavigation: () => ({
    addListener: (_event: string, arrived: (event: object) => void) => {
      arrived({ data: { closing: false } });
      return () => {};
    },
  }),
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.account }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V3' }) }));
vi.mock('../../../hooks/use-privacy-scoped-state', async () => {
  const { useState } = await import('react');
  return { usePrivacyScopedState: useState };
});
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({
  useUnsavedSheetGuard: ({ onClose }: { onClose: () => void }) => ({ requestClose: onClose }),
}));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => 'me' }));
vi.mock('../../../lib/auth-store', async () => (await import('./fake-app')).modules.authStore);
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => app.done.push('told Sentry') }));
vi.mock('../../../lib/graphql/hooks', async () => (await import('./fake-app')).modules.boards);
vi.mock('../../../lib/spray/use-spray-wall-archive', async () => (await import('./fake-app')).modules.walls);
vi.mock('../../../lib/user-blocks/user-block-requests', async () => (await import('./fake-app')).modules.blockRequests);
vi.mock('../../../lib/video-post/climb-video-requests', async () => (await import('./fake-app')).modules.requests);
vi.mock(
  '../../../lib/video-post/climb-video-report-requests',
  async () => (await import('./fake-app')).modules.reportRequests,
);
vi.mock('../../../lib/video-post/use-video-posts', async () => (await import('./fake-app')).modules.posts);
vi.mock('../../../providers/dialog-provider', async () => (await import('./fake-app')).modules.dialogs);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../climb-videos/use-get-video', async () => (await import('./fake-app')).modules.getVideo);
vi.mock('../../climb-videos/use-hosted-on-climb', async () => (await import('./fake-app')).modules.hosted);
vi.mock('../../climb-videos/use-own-still', () => ({ useOwnStill: () => null }));
vi.mock('../../create-climb/use-player-dismiss-and-wait', () => ({
  usePlayerDismissAndWait: () => async () => ({ status: app.dismissed }),
}));
vi.mock('../../video-post/use-video-rules', () => ({
  useVideoRules: () => ({ rulesAccepted: true, ask: () => {}, sheet: null, isOpen: false }),
}));
vi.mock('../../video-post/video-post-target', () => ({ videoPostTarget: () => null, targetWithoutClimb: () => null }));
vi.mock('../../video-compare/ComparePage', async () => {
  const { CompareTopBar } = (await import('./fake-app')).modules.topBar;
  return {
    CompareGetting: ({ words, ...bar }: { words: string } & Parameters<typeof CompareTopBar>[0]) => (
      <>
        <CompareTopBar {...bar} />
        {words}
      </>
    ),
  };
});
vi.mock('../../Button', async () => (await import('./fake-sheets')).sheets.Button);
vi.mock(
  '../../InlineSheetError',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InlineSheetError,
);
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../ModalSheet', async () => (await import('./fake-sheets')).sheets.ModalSheet);
vi.mock('../../RadioGroup', async () => (await import('./fake-sheets')).sheets.RadioGroup);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../SwitchRow', async () => (await import('./fake-sheets')).sheets.SwitchRow);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../tick', async () => (await import('./fake-sheets')).sheets.tick);
vi.mock('../IdlePlayer', () => ({ IdlePlayer: () => <i data-testid="stage" /> }));
vi.mock('../ShareReelStep', () => ({ ShareReelStep: () => null }));
vi.mock('../WatchPage', async () => {
  const { CompareTopBar } = (await import('./fake-app')).modules.topBar;
  return {
    WatchPage: ({ children, ...bar }: { children: ReactNode } & Parameters<typeof CompareTopBar>[0]) => (
      <>
        <CompareTopBar {...bar} />
        {children}
      </>
    ),
  };
});
vi.mock('../WatchPlayer', () => ({
  WatchPlayer: ({ children }: { children: ReactNode }) => <div data-testid="stage">{children}</div>,
}));
vi.mock('../WhoseVideo', () => ({
  WhoseVideo: ({ line, action }: { line?: string; action: { title: string; onPress: () => void } | null }) => (
    <>
      {line}
      {action ? <button onClick={action.onPress}>{action.title}</button> : null}
    </>
  ),
}));
vi.mock('../use-compare-video', () => ({ useCompareVideo: () => ({ start: null, isGetting: false }) }));
vi.mock('../use-share-video', () => ({ useShareVideoLink: () => null, saveVideo: async () => {} }));

import { takenDown } from '../../../dev/fixtures/videos';
import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { goneVideos } from '../../../lib/climb-videos/gone-videos';
import { shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { climbVideosKey } from '../../../lib/climb-videos/video-lists';
import { openVideo, type VideoToWatch } from '../open-video';
import { VideoScreen } from '../VideoScreen';

const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };
const sprayBoard = { ...board, boardName: 'spray', layoutId: 7 };
const climb = { uuid: 'climb-1', name: 'Floats Your Boat' } as Climb;
const LIST = climbVideosKey(1, 'kilter', 'climb-1');
const closed = vi.fn();
let client = new QueryClient();

const refused = (code: string) => async () => {
  const errors = [{ message: 'no', extensions: { code } }];
  throw Object.assign(new Error('no'), { response: { status: 200, errors } });
};
/** A request that is on its way until the test lets it end. */
function held() {
  let end = (_result: Promise<unknown>) => {};
  const wait = () => new Promise<unknown>((resolve) => (end = resolve));
  return { wait, end: (result: Promise<unknown> = Promise.resolve(true)) => act(async () => end(result)) };
}
const settled = () => act(async () => await vi.dynamicImportSettled());
const tap = async (name: string, role = 'button') => {
  fireEvent.click(screen.getByRole(role, { name }));
  await settled();
};
const text = () => document.body.textContent ?? '';
const menu = () => screen.getAllByRole('button').map((each) => each.textContent);
const isWatching = () => screen.queryByTestId('stage') !== null;
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

async function open(video: ShownVideo, from: Partial<VideoToWatch> = { climb, board }) {
  openVideo({ video, ...from });
  render(
    <QueryClientProvider client={client}>
      <VideoScreen id="video-1" onClose={closed} />
    </QueryClientProvider>,
  );
  await settled();
}
const theirs = () => shownRow(row());
async function openReport(reason = 'It’s someone else’s video') {
  await open(theirs());
  await tap('Report video');
  await tap(reason, 'radio');
}

beforeEach(() => {
  resetApp();
  goneVideos.clear();
  closed.mockClear();
  client = new QueryClient();
  client.setQueryData(LIST, []);
  app.links = async () => ({ hlsUrl: 'https://videos/one.m3u8', mp4Url: '', posterUrl: '', expiresAt: '' });
});
afterEach(cleanup);

describe('the ⋯ on somebody else’s video', () => {
  it('has Report and Block, and nothing for the owner of a Spraywall', async () => {
    await open(theirs());
    expect(menu()).toEqual(['Close', 'Report video', 'Block Kim']);
  });

  it('has neither on their own', async () => {
    await open(shownRow(myRow()));
    expect(menu().join()).not.toMatch(/Report|Block/);
  });

  it('has neither for an admin who watches it from the queue', async () => {
    await open(theirs(), { climb, board, review: { askForLinks: async () => ({}) as never } });
    expect(menu().join()).not.toMatch(/Report|Block|Take off/);
  });
});

describe('reporting a video', () => {
  it('has the six reasons, and sends once one is picked', async () => {
    await open(theirs());
    await tap('Report video');
    expect(screen.getAllByRole('radio').map((each) => each.textContent)).toEqual([
      'I’m in it and didn’t agree',
      'Nudity, hate or abuse',
      'Shows a child or private details',
      'It’s someone else’s video',
      'Wrong climb, or not climbing',
      'Something else',
    ]);
    expect(text()).toContain('The Boardsesh team checks it. Kim won’t know it was you.');
    expect(button('Send').disabled).toBe(true);
    await tap('It’s someone else’s video', 'radio');
    expect(button('Send').disabled).toBe(false);
  });

  it('wants to know what something else is', async () => {
    await openReport('Something else');
    expect(button('Send').disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' Shows the door code. ' } });
    await tap('Send');
    expect(app.sent).toEqual([['reportClimbVideo', 'video-1', 'OTHER', 'Shows the door code.']]);
  });

  it('waits for a signal, and says so', async () => {
    app.isOffline = true;
    await openReport();
    expect(button('Send').disabled).toBe(true);
    expect(text()).toContain('Connect to the internet to send your report.');
  });

  it('takes the video off every screen before the server has answered', async () => {
    const { wait, end } = held();
    app.server.reportClimbVideo = wait;
    await openReport();
    expect(isWatching()).toBe(true);
    await tap('Send');
    expect([goneVideos.get().has('video-1'), isWatching()]).toEqual([true, false]);
    // Nothing to do with it behind the sheet either.
    expect(menu()).not.toContain('Block Kim');
    await end();
    expect(text()).toContain('Thanks. You won’t see this video again.');
    expect(app.sent).toEqual([['reportClimbVideo', 'video-1', 'NOT_THEIRS', null]]);
    expect(client.getQueryState(LIST)?.isInvalidated).toBe(true);
    expect(closed).not.toHaveBeenCalled();
    await tap('Done');
    expect(closed).toHaveBeenCalledTimes(1);
    expect(goneVideos.get().has('video-1')).toBe(true);
  });

  it('brings it back when the report did not go through, with everything they wrote', async () => {
    app.server.reportClimbVideo = async () => {
      throw new Error('offline');
    };
    await openReport('Something else');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Shows the door code.' } });
    await tap('Send');
    expect([goneVideos.get().size, isWatching(), closed.mock.calls.length]).toEqual([0, true, 0]);
    expect(text()).toContain('Your report didn’t go through. Try again.');
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Shows the door code.');
    app.server = {};
    await tap('Send');
    expect(app.sent).toHaveLength(2);
    expect(text()).toContain('Thanks.');
  });

  it('says when it was too many at once', async () => {
    app.server.reportClimbVideo = refused('RATE_LIMITED');
    await openReport();
    await tap('Send');
    expect(text()).toContain('That’s a lot of reports at once. Try again later.');
    expect([goneVideos.get().size, app.done]).toEqual([0, []]);
  });

  it('keeps one that is gone already away', async () => {
    app.server.reportClimbVideo = refused('CLIMB_VIDEO_UNAVAILABLE');
    await openReport();
    await tap('Send');
    expect(text()).toContain('This video is already gone.');
    expect(goneVideos.get().has('video-1')).toBe(true);
  });

  it('closes the player by itself when another sheet pushed this one away meanwhile', async () => {
    const { wait, end } = held();
    app.server.reportClimbVideo = wait;
    await openReport();
    await tap('Send');
    await tap('another sheet opens');
    expect(closed).not.toHaveBeenCalled();
    await end();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('does nothing for an account that signed out meanwhile', async () => {
    await openReport();
    app.account = 2;
    await tap('Send');
    expect([app.sent, goneVideos.get().size]).toEqual([[], 0]);
  });
});

describe('reporting and blocking at once', () => {
  it('reports first: a blocked climber’s video can’t be reported any more', async () => {
    await openReport();
    await tap('Also block Kim', 'switch');
    await tap('Send');
    expect(app.sent.map(([name, id]) => [name, id])).toEqual([
      ['reportClimbVideo', 'video-1'],
      ['blockUser', 'kim'],
    ]);
    expect(text()).toContain('Kim is blocked. Unblock any time in Settings › Privacy.');
  });

  it('does not block when the report did not go through', async () => {
    app.server.reportClimbVideo = refused('RATE_LIMITED');
    await openReport();
    await tap('Also block Kim', 'switch');
    await tap('Send');
    expect(app.sent).toHaveLength(1);
  });

  it('keeps the report when only the block failed, and offers that again', async () => {
    app.server.blockUser = async () => {
      throw new Error('offline');
    };
    await openReport();
    await tap('Also block Kim', 'switch');
    await tap('Send');
    expect(text()).toContain('Thanks. You won’t see this video again. The block didn’t go through.');
    app.server = {};
    await tap('Block Kim');
    expect(app.sent.map(([name]) => name)).toEqual(['reportClimbVideo', 'blockUser', 'blockUser']);
    expect(text()).toContain('Kim is blocked.');
  });
});

describe('blocking the climber of a video', () => {
  it('asks first, in the words of the issue', async () => {
    await open(theirs());
    await tap('Block Kim');
    expect(app.asked).toEqual([
      expect.objectContaining({
        title: 'Block Kim?',
        message: "You won't see each other's videos, comments or profiles. Kim isn't told.",
        confirmLabel: 'Block',
      }),
    ]);
    expect([app.sent, isWatching()]).toEqual([[], true]);
  });

  it('closes the player and hides everything of theirs', async () => {
    app.answers = [true];
    await open(theirs());
    await tap('Block Kim');
    expect(app.sent).toEqual([['blockUser', 'kim']]);
    expect(goneVideos.get().has('kim')).toBe(true);
    expect([closed.mock.calls.length, app.told]).toEqual([
      1,
      ['Kim is blocked. Unblock any time in Settings › Privacy.'],
    ]);
  });

  it('asks again when it did not work, and leaves the video where it is', async () => {
    app.answers = [true, false];
    app.server.blockUser = async () => {
      throw new Error('offline');
    };
    await open(theirs());
    await tap('Block Kim');
    expect(app.asked.map(({ title }) => title)).toEqual(['Block Kim?', "That didn't work. Try again."]);
    expect([goneVideos.get().size, closed.mock.calls.length, isWatching()]).toEqual([0, 0, true]);
  });
});

describe('Take off my wall', () => {
  beforeEach(() => {
    app.wall = { uuid: 'wall-1', name: 'The Shed', ownerId: 'me' };
  });

  it('is only for the owner of the Spraywall', async () => {
    await open(theirs(), { climb, board: sprayBoard });
    expect(menu()).toContain('Take off my wall');
    cleanup();
    app.wall = { uuid: 'wall-1', name: 'The Shed', ownerId: 'robin' };
    await open(theirs(), { climb, board: sprayBoard });
    expect(menu()).not.toContain('Take off my wall');
    cleanup();
    app.wall = { uuid: 'wall-1', name: 'The Shed', ownerId: 'me' };
    await open(theirs());
    expect(menu()).not.toContain('Take off my wall');
  });

  it('asks first, and then it is gone', async () => {
    app.answers = [true];
    await open(theirs(), { climb, board: sprayBoard });
    await tap('Take off my wall');
    expect(app.asked[0]).toMatchObject({
      title: 'Take this video off The Shed?',
      message: 'We’ll tell Kim. You can’t undo this.',
    });
    expect(app.sent).toEqual([['removeClimbVideoFromWall', 'video-1']]);
    expect([goneVideos.get().has('video-1'), closed.mock.calls.length]).toEqual([true, 1]);
  });

  it('asks again when it did not work', async () => {
    app.answers = [true, false];
    app.server.removeClimbVideoFromWall = async () => {
      throw new Error('offline');
    };
    await open(theirs(), { climb, board: sprayBoard });
    await tap('Take off my wall');
    expect(app.asked.at(-1)?.title).toBe('That didn’t work. Try again?');
    expect([goneVideos.get().size, closed.mock.calls.length]).toEqual([0, 0]);
  });
});

describe('a video of their own that was taken down', () => {
  const down = (...why: Parameters<typeof takenDown>): ShownVideo => ({
    ...shownRow(myRow()),
    stage: takenDown(...why),
  });

  it('says why, never who said so, and takes one appeal', async () => {
    await open(down('DID_NOT_AGREE'));
    await tap('See why');
    expect(text()).toContain('Someone in it didn’t agree.');
    await tap('Ask us to look again');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'She said yes.' } });
    await tap('Send');
    expect(app.sent).toEqual([['appealClimbVideo', 'video-1', 'She said yes.']]);
    expect(text()).toContain('We’re looking at it again.');
    expect(screen.queryByRole('button', { name: 'Ask us to look again' })).toBeNull();
    expect(client.getQueryState(LIST)?.isInvalidated).toBe(true);
  });

  it('keeps what they wrote when it did not send', async () => {
    app.server.appealClimbVideo = async () => {
      throw new Error('offline');
    };
    await open(down('ABUSE'));
    await tap('See why');
    await tap('Ask us to look again');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Only me falling.' } });
    await tap('Send');
    expect(screen.getByRole('alert').textContent).toBe('That didn’t send. Try again.');
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Only me falling.');
  });

  it('does not say which report it is about while we are still checking', async () => {
    await open(down('CHECKING'));
    await tap('See why');
    expect(text()).toContain('We’re checking a report. You’ll hear from us either way.');
    expect(screen.queryByRole('button', { name: 'Ask us to look again' })).toBeNull();
  });

  it('can be deleted from there, once the sheet is gone', async () => {
    app.answers = [true];
    await open(down('OTHER'));
    await tap('See why');
    await tap('Delete now');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(app.asked.map(({ title }) => title)).toEqual(['Delete this video?']);
    expect(app.deleted).toEqual(['video-1']);
  });

  it('opens on the reason when they came from the notice, but not once it is up again', async () => {
    await open(down('ABUSE'), { whyFirst: true });
    expect(screen.getByRole('dialog').textContent).toContain('It shows nudity, hate or abuse.');
    cleanup();
    await open(shownRow(myRow()), { whyFirst: true });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
