// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const asked = vi.hoisted(() =>
  vi.fn<(question: { title: string; message: string }) => Promise<boolean>>(async () => false),
);
// The stories draw the real cards and the real player with no account, no queue and no server.
vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  const Image = { getSize: (_uri: string, found: () => void) => found() };
  const { List: FlatList } = await import('./fake-list');
  return { ...reactNative, Image, FlatList };
});
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('../../video-post/__tests__/fake-native')).Box },
  withRepeat: (value: unknown) => value,
  cancelAnimation: () => {},
}));
vi.mock('react-native-svg', () => ({ default: () => <i data-testid="ring" />, Circle: () => null }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
vi.mock('expo-haptics', () => ({ selectionAsync: async () => {} }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('expo-image', () => ({ Image: () => <i data-testid="picture" /> }));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../hooks/use-screen-reader-enabled', () => ({ useScreenReaderEnabled: () => false }));
vi.mock('../../../lib/announce-queued', () => ({
  announceQueued: () => {
    throw new Error('A story has no news to read out');
  },
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../lib/video-post/use-video-posts', () => ({ useVideoPosts: () => [], videoPostActions: {} }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { error: 'red' } }),
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => asked }));
vi.mock('../../climb-videos/use-own-still', () => ({ useOwnStill: () => null }));
vi.mock('../../play-drawer/BetaVideoCard', () => ({ BetaVideoCard: () => null }));
vi.mock('../../you/ProfileBetaShelfView', () => ({
  ProfileBetaShelfView: ({
    items,
    renderItem,
  }: {
    items: unknown[];
    renderItem: (row: { item: unknown }) => ReactNode;
  }) => items.map((item, index) => <div key={index}>{renderItem({ item })}</div>),
}));
vi.mock('../../AppMenu', async () => (await import('./fake-sheets')).sheets.AppMenu);
vi.mock('../../ChromeIconButton', async () => (await import('./fake-app')).modules.chrome);
vi.mock('../../ClimbListThumbnail', async () => {
  const { useEffect } = await import('react');
  return {
    ClimbListThumbnail: ({ onArtDisplayed }: { onArtDisplayed?: () => void }) => {
      useEffect(() => onArtDisplayed?.(), [onArtDisplayed]);
      return <i data-testid="board" />;
    },
  };
});
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../LargeContentViewer', () => ({
  LargeContentViewer: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../ModalSheet', async () => (await import('./fake-sheets')).sheets.ModalSheet);
vi.mock('../../SectionHeader', () => ({ SectionHeader: ({ title }: { title: string }) => <h4>{title}</h4> }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../play-drawer/climbers/FollowClimberButtonView', () => ({
  FollowClimberButtonView: ({ name }: { name: string }) => <button>{`Follow ${name}`}</button>,
}));
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../Button', async () => (await import('./fake-app')).modules.button);
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../RadioGroup', async () => (await import('./fake-sheets')).sheets.RadioGroup);
vi.mock(
  '../../InlineSheetError',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InlineSheetError,
);
vi.mock('../../TextAction', () => ({ TextAction: ({ label }: { label: string }) => <button>{label}</button> }));
vi.mock('../PageScrubber', async () => (await import('./fake-app')).modules.scrubber);
vi.mock('../../video-compare/CompareText', async () => (await import('./fake-app')).modules.compareText);
vi.mock('../../video-compare/CompareTopBar', async () => (await import('./fake-app')).modules.topBar);

import { FLAT_STILL, theirVideo } from '../../../dev/fixtures/videos';
import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import whichBoard from '../../climb-videos/VideoBoardSheet.stories';
import cards from '../../climb-videos/VideoCards.stories';
import feed from '../VideoFeed.stories';
import pager from '../VideoPager.stories';
import player from '../VideoScreen.stories';

const registry = buildStoryRegistry([
  { path: 'climb-videos/VideoCards.stories.tsx', module: cards },
  { path: 'climb-videos/VideoBoardSheet.stories.tsx', module: whichBoard },
  { path: 'video-player/VideoScreen.stories.tsx', module: player },
  { path: 'video-player/VideoPager.stories.tsx', module: pager },
  { path: 'video-player/VideoFeed.stories.tsx', module: feed },
]);
const shown: string[] = [];

/** What there is to read once it says it is ready. */
function read(id: string): string {
  shown.push(id);
  const found = registry.find((story) => story.id === id);
  const onReady = vi.fn();
  const onError = vi.fn();
  render(<>{found?.story.render({ onReady, onError })}</>);
  expect([found?.story.readiness, onReady.mock.calls.length, onError.mock.calls.length]).toEqual(['explicit', 1, 0]);
  return document.body.textContent;
}

afterEach(cleanup);

describe('the stories of the video cards', () => {
  it.each([
    ['visitor', '50°1:11Morgan'],
    ['folded', '1 video0:24Morgan'],
    ['folded-two-angles', '2 videos0:24Morgan50°1:11Morgan'],
    ['not-folded', 'samclimbs'],
    ['folded-taken-down', 'samclimbs'],
    ['no-picture', '0:24Morgan'],
    ['queued', 'Yours is next up.'],
    ['posting', 'Posting yours, 43%'],
    ['paused', 'Paused'],
    ['no-signal', 'Waiting for signal.'],
    ['wifi', 'Post now'],
    ['mobile-data', 'of mobile data?Post now'],
    ['almost-live', 'Almost live. You can close Boardsesh.'],
    ['elsewhere', 'Yours is posting.'],
    ['live', '0:24You'],
    ['failed', 'Yours didn’t post.Try again'],
    ['too-long', 'Yours didn’t post.See why'],
    ['deleted', 'Yours was deleted.Remove this video'],
    ['hidden', 'Yours is hidden while we check it.See why'],
    ['taken-down', 'Yours was taken down.See why'],
    ['shelf', 'Left Hand First'],
    ['grid', 'Posting, 43%'],
  ])('%s shows "%s"', (key, words) => expect(read(`video-cards--${key}`)).toContain(words));

  it.each(['folded', 'folded-two-angles'])('%s has no card for the reel', (key) =>
    expect(read(`video-cards--${key}`)).not.toContain('samclimbs'),
  );
});

describe('the stories of Change board', () => {
  const [mine, sizes] = [
    'Your boardsKilter Fullride · BlochausTraining room · BlochausGarage 40',
    'Another wall10×12 · Full Ride7×10 · Full Ride10×10 · Full Ride',
  ];
  it.each([
    ['boards-and-sizes', `Which board?${mine}${sizes}Don’t show a board`],
    ['sizes-only', `Which board?${sizes}Don’t show a board`],
    // What it says now is on top, in no section, and not among the others.
    ['lost-size', `Which board?10×10 · Full Ride${mine}Another wall10×12 · Full Ride7×10 · Full RideDon’t`],
    ['lost-board', `Which board?Kilter Fullride · Blochaus${sizes}Don’t show a board`],
    ['one-size', `Which board?${mine}Don’t show a board`],
    ['long-names', 'Another wallFull WallHalf KickboardNo KickboardShortShort & NarrowDon’t show a board'],
  ])('%s shows "%s"', (key, words) => {
    expect(read(`video-board-sheet--${key}`)).toContain(words);
    expect(screen.getAllByRole('radio', { checked: true })).toHaveLength(1);
  });

  it('says what others see under the chosen one only', () => {
    read('video-board-sheet--sizes-only');
    const said = () => screen.getAllByRole('radio').map(({ title }) => title);
    expect(said()).toEqual(['Climbers see Kilter Homewall · 10×12 · Full Ride', '', '', '']);
    fireEvent.click(screen.getByRole('radio', { name: 'Don’t show a board' }));
    expect(said()).toEqual(['', '', '', 'Climbers only see Kilter Board']);
  });

  it('has no way back to one that can’t be picked, once they left it', () => {
    read('video-board-sheet--lost-size');
    fireEvent.click(screen.getByRole('radio', { name: '7×10 · Full Ride' }));
    expect(screen.queryByRole('radio', { name: '10×10 · Full Ride' })).toBeNull();
    expect(screen.getByRole('radio', { checked: true }).textContent).toBe('7×10 · Full Ride');
  });
});

describe('the stories of the player', () => {
  it.each([
    ['playing', '7 of 24go to 91×'],
    ['fast', '7 of 24go to 92×'],
    ['first-pause', 'Drag sideways to move through the videoMorgan'],
    ['dragging', '9 of 24'],
    ['holding', '½× · hold'],
    ['all-speeds', '7 of 24go to 92×1×¾½¼'],
    ['playing-on-white', '7 of 24go to 91×'],
    ['paused-on-white', '7 of 24go to 92×1×¾½¼'],
    ['slow', '7 of 24go to 92×1×'],
    ['long-names', 'Maximiliana Featherstonehaugh-Montgomery'],
    ['board-not-known', 'Kilter'],
    ['paused', 'Report videoReport MorganBlock Morgan'],
    ['also-a-reel', 'Share linkOpen on InstagramReport Instagram linkReport video'],
    ['at-gym', '40°Kilter Fullride · BlochausLikeCommentsCompare'],
    ['at-long-gym', 'Kilter Fullride · Boulderhalle am alten Güterbahnhof Berlin-Friedrichshain'],
    ['yours-only-you', '40°Only you'],
    ['yours-no-board', '40°Kilter BoardLikeCommentsCompare'],
    ['yours-board-failed', 'Which board?That didn’t save. Try again.'],
    ['unnamed', '40°Kilter BoardLikeCommentsCompare'],
    ['sized', '40°Kilter Original · 12×12 with kickboardLikeCommentsCompare'],
    ['yours-with-crew', 'Training room · BlochausClimbers without access only see Kilter Board'],
    ['yours-lost', 'Kilter BoardThis video names a board you can’t open anymore. Others may still see it.'],
    ['yours-at-home', '40°Garage 40Climbers only see Kilter Board'],
    ['loading', '0 of 24'],
    ['error', 'The video didn’t load.Try again'],
    ['expired', '7 of 24'],
    ['gone', 'This video isn’t available any more.'],
    ['getting', 'Getting the video'],
    ['yours', 'Delete'],
    ['posting', '43%'],
    ['asks', 'Wait for Wi‑Fi'],
    ['failed', 'Try again'],
    ['hidden', 'This video is hidden while we check a report.'],
    ['taken-down', 'This video was taken down.'],
    ['needs-rules', 'Read the rules for videos first.'],
    ['liked', 'Blochaus13CommentsCompare'],
    ['not-liked-with-count', 'Blochaus12CommentsCompare'],
    ['big-count', 'Blochaus1.2kCommentsCompare'],
    ['like-burst', 'Blochaus13CommentsCompare'],
    ['rail-reordered', 'BlochausComments13Compare'],
    ['rail-one-hidden', 'Blochaus13Comments'],
    ['attempt', 'Only you can see this'],
    ['attempt-send', 'Post'],
    ['attempt-linked', 'Keep a copy in Boardsesh'],
    ['attempt-away', 'This video is in your personal storage.'],
    ['attempt-in-cloud', 'Get it now'],
    ['attempt-gone', 'Pick it again'],
    ['rail-all-hidden', 'CloseTurn sound onRemove like, 13 likesCommentsCompareSave to Climb laterMaximiliana'],
  ])('%s shows "%s"', (key, words) => expect(read(`video-screen--${key}`)).toContain(words));

  it('offer the one thing to do about their own, and Compare only where it can be', () => {
    const has = (key: string, words: string) => {
      const isThere = read(`video-screen--${key}`).includes(words);
      cleanup();
      return isThere;
    };
    expect([has('hidden', 'See why'), has('taken-down', 'See why'), has('needs-rules', 'See the rules')]).toEqual([
      true,
      true,
      true,
    ]);
    expect([has('playing', 'Compare'), has('posting', 'Compare'), has('gone', 'Compare')]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('show a private attempt without anything that needs other people', () => {
    const attempt = read('video-screen--attempt');
    expect(attempt).toContain('Not posted');
    expect(['Like', 'Comments', 'Follow', 'Share link', 'Post '].filter((each) => attempt.includes(each))).toEqual([]);
    cleanup();
    expect(read('video-screen--attempt-gone')).not.toContain('Trim and crop');
    cleanup();
    const away = read('video-screen--attempt-away');
    expect(
      ['Trim and crop', 'Post', 'Instagram', 'Compare', 'Export', 'Get it now', 'Try again'].filter((each) =>
        away.includes(each),
      ),
    ).toEqual([]);
  });

  it.each([
    ['attempt', /only copy.*gone for good/],
    ['attempt-linked', /^It stays in your photos/],
  ])('ask before %s is removed, and say what goes', (key, message) => {
    asked.mockClear();
    read(`video-screen--${key}`);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(asked.mock.calls).toEqual([
      [expect.objectContaining({ title: 'Remove this video?', message: expect.stringMatching(message) })],
    ]);
  });

  it('show Trim and crop on every private attempt that plays, and Post only on a send', () => {
    const words = (key: string) => {
      const all = read(`video-screen--${key}`);
      cleanup();
      return ['Not posted', 'Trim and crop', 'Post'].filter((each) => all.includes(each));
    };
    expect([words('attempt'), words('attempt-send')]).toEqual([
      ['Not posted', 'Trim and crop'],
      ['Not posted', 'Trim and crop', 'Post'],
    ]);
    // The server can't change the trim or the cover of a posted video.
    expect(read('video-screen--yours')).not.toContain('Trim and crop');
  });

  it('show the time under the line while paused, and above the thumb while a finger drags', () => {
    const line = (key: string) => {
      read(`video-screen--${key}`);
      const { look, times } = screen.getByTestId('scrubber').dataset;
      cleanup();
      return [look, times];
    };
    expect([line('playing'), line('paused'), line('dragging')]).toEqual([
      ['thin', 'false'],
      ['big', 'true'],
      ['held', 'false'],
    ]);
  });

  it('spin while there is something on its way, and only then', () => {
    const spins = (key: string) => {
      read(`video-screen--${key}`);
      const count = screen.queryAllByLabelText('Getting the video ready').length;
      cleanup();
      return count;
    };
    expect(['paused', 'loading', 'expired', 'error', 'gone'].map(spins)).toEqual([0, 1, 1, 0, 0]);
  });
});

describe('the stories of swiping', () => {
  it.each([
    ['halfway', ['Morgan', 'Kim']],
    ['past-one-that-is-gone', ['This video isn’t available any more.', 'Kim']],
    ['end-of-climb', ['That’s every video on Left Hand First', 'Add video']],
    ['end-of-climb-with-links', ['Add video', '4 more on Instagram and TikTok', '@kimsends']],
    ['end-of-climber', ['That’s all of Morgan’s videos']],
    ['end-failed', ['The rest of the videos didn’t load.', 'Try again']],
  ])('%s shows %j', (key, words) => {
    const all = read(`video-pager--${key}`);
    expect(words.filter((each) => !all.includes(each))).toEqual([]);
  });

  it('hold the pages where a finger would have them', () => {
    read('video-pager--halfway');
    expect(screen.getByTestId('pages').dataset.offset).toBe('400');
  });
});

describe('the stories of the feed', () => {
  it.each([
    ['tried', ['Kilter Fullride · BlochausYou tried this']],
    ['followed', ['You follow Morgan']],
    ['level', ['Your level at 40°']],
    ['layout', ['On your layout']],
    ['board-type', ['Kilter BoardOn another Kilter Board']],
    ['unknown-reason', ['Left Hand First', 'Kilter Fullride · BlochausLike']],
    ['up-to-date', ['You’re up to date']],
    ['more', ['Close']],
    ['failed', ['The rest of the videos didn’t load.', 'Try again']],
  ])('%s shows %j', (key, words) => {
    const all = read(`video-feed--${key}`);
    expect(words.filter((each) => !all.includes(each))).toEqual([]);
    expect(all).not.toContain('Add video');
  });
});

it('looks at every story in the four files', () => {
  expect([...new Set(shown)].sort()).toEqual(registry.map(({ id }) => id).sort());
});

it('has a cover of the shape every real one has, so it fills the room of the video', () => {
  const png = Buffer.from(FLAT_STILL.split(',')[1], 'base64');
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
  const { size } = theirVideo();
  expect(width / height).toBe(9 / 16);
  expect(size && size.width / size.height).toBe(9 / 16);
});
