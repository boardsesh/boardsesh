// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppMenuProps } from '../../AppMenu.types';

type Parent = { children?: ReactNode };
type ComposeRow = Parent & { modifiers?: { onOpen?: () => void }[] };
type TouchConfig = { onTouchesDown: () => void };

/** The platform whose real menu is on the cards. */
const menu = vi.hoisted(() => ({ AppMenu: null as ComponentType<AppMenuProps> | null }));

vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  return { ...reactNative, Platform: { OS: 'ios', select: ({ ios }: { ios?: unknown }) => ios } };
});
vi.mock('@expo/ui', () => ({ Host: ({ children }: Parent) => <>{children}</> }));
// SwiftUI's rows as they are at their worst: whatever the menu was opened on, a tap runs what is there now.
vi.mock('@expo/ui/swift-ui', () => {
  const Part = ({ children }: Parent) => <>{children}</>;
  const parts = ['ContextMenu', 'RNHostView', 'Divider', 'ControlGroup', 'HStack', 'VStack', 'Image'];
  return {
    ...Object.fromEntries(parts.map((name) => [name, Part])),
    Text: Part,
    Menu: ({ label, children }: Parent & { label: ReactNode }) => (
      <>
        <button>{label}</button>
        {children}
      </>
    ),
    Button: ({ label, onPress }: { label: string; onPress: () => void }) => <button onClick={onPress}>{label}</button>,
  };
});
vi.mock('@expo/ui/swift-ui/modifiers', () => {
  const names = 'buttonStyle clipShape contentShape controlSize backgroundOverlay disabled frame font foregroundStyle';
  const more = 'lineLimit truncationMode accessibilityLabel accessibilityHint';
  return {
    ...Object.fromEntries(`${names} ${more}`.split(' ').map((name) => [name, () => ({})])),
    shapes: { rectangle: () => ({}), roundedRectangle: () => ({}) },
  };
});
// Compose keeps the rows of a menu that closes until it has faded, so here they are always there to tap.
vi.mock('@expo/ui/jetpack-compose', () => {
  const Part = ({ children }: Parent) => <>{children}</>;
  const Item = ({ children, onClick }: Parent & { onClick: () => void }) => (
    <button onClick={onClick}>{children}</button>
  );
  const parts = ['Box', 'Column', 'HorizontalDivider', 'Icon', 'IconButton'];
  return {
    ...Object.fromEntries(parts.map((name) => [name, Part])),
    Text: Part,
    Row: ({ children, modifiers }: ComposeRow) => (
      <button onClick={modifiers?.find(({ onOpen }) => onOpen)?.onOpen}>{children}</button>
    ),
    DropdownMenu: Object.assign(Part, { Trigger: Part, Items: Part }),
    DropdownMenuItem: Object.assign(Item, { LeadingIcon: Part, Text: Part }),
  };
});
vi.mock('@expo/ui/jetpack-compose/modifiers', () => ({
  clickable: (onOpen: () => void) => ({ onOpen }),
  defaultMinSize: () => ({}),
  padding: () => ({}),
}));
vi.mock('react-native-gesture-handler', () => ({
  useManualGesture: (config: TouchConfig) => config,
  GestureDetector: ({ gesture, children }: Parent & { gesture: TouchConfig }) => (
    <div onPointerDown={gesture.onTouchesDown}>{children}</div>
  ),
}));
vi.mock('react-native-reanimated', () => ({ runOnJS: (run: unknown) => run }));
vi.mock('posthog-react-native', () => ({ PostHogMaskView: 'div' }));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ formatGrade: () => 'V6' }) }));
vi.mock('../../../lib/env', () => ({ BACKEND_URL: 'https://api.test', WEB_BASE_URL: 'https://www.test' }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => null }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => {} }));
vi.mock('../../../providers/theme-provider', async () => {
  const { makeThemeMock } = await import('../../../test/theme-mock');
  const theme = makeThemeMock({ variant: 'material' });
  return { useTheme: () => theme };
});
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../AppMenu', () => ({ AppMenu: (props: AppMenuProps) => menu.AppMenu && <menu.AppMenu {...props} /> }));
vi.mock('../../AppMenu.icons.android', () => ({ MORE_VERT_ICON: 1, ADD_ICON: 2, SHARE_ICON: 3, MENU_ROW_ICONS: {} }));
vi.mock('../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../climb-videos/HostedVideoCard', () => ({ HostedVideoCard: () => null }));
vi.mock('../../climb-videos/VideoCardFace', () => ({ VideoCardFace: () => null, VideoCardCorner: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../play-drawer/BetaVideoCardView', () => ({ detectPlatform: () => null }));
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { climberReviewItem } from '../../../dev/fixtures/climber-reviews';
import { commentReviewItem } from '../../../dev/fixtures/comment-reviews';
import { linkReviewItem } from '../../../dev/fixtures/link-reviews';
import { reviewItem } from '../../../dev/fixtures/video-reviews';
import { AppMenu as AndroidMenu } from '../../AppMenu.android';
import { AppMenu as IosMenu } from '../../AppMenu.ios';
import { ClimberReviewCard } from '../../climber-review/ClimberReviewCard';
import { CommentReviewCard } from '../../comment-review/CommentReviewCard';
import { LinkReviewCard } from '../../link-review/LinkReviewCard';
import { VideoReviewCard } from '../../video-review/VideoReviewCard';

const decided = vi.fn();
const nothing = () => {};
const shared = { state: 'idle', isOffline: false, onOpenProfile: nothing, onSetPosting: nothing } as const;
const people = { ...shared, isChangingPosting: false, isPostingLocked: false };

/** Each queue: what closes its reports without a question, and its card as it was read, loaded again,
 * with more to read, and reused. */
const queues = [
  {
    queue: 'comments',
    choice: 'Keep',
    items: [{}, {}, { upTo: '7' }, { commentUuid: 'two' }].map(commentReviewItem),
    card: (item: ReturnType<typeof commentReviewItem>) => (
      <CommentReviewCard
        {...people}
        item={item}
        isOpening={false}
        onOpenPlace={nothing}
        onRemove={nothing}
        onKeep={decided}
      />
    ),
  },
  {
    queue: 'climbers',
    choice: 'Nothing to do',
    items: [{}, {}, { upTo: '7' }, { climber: { id: 'robin' } }].map(climberReviewItem),
    card: (item: ReturnType<typeof climberReviewItem>) => (
      <ClimberReviewCard {...people} item={item} onDealtWith={nothing} onNothingToDo={decided} />
    ),
  },
  {
    queue: 'links',
    choice: 'Leave it on',
    items: [{}, {}, { upTo: '7' }, { climbUuid: 'another' }].map(linkReviewItem),
    card: (item: ReturnType<typeof linkReviewItem>) => (
      <LinkReviewCard {...shared} item={item} onOpen={nothing} onTakeOff={nothing} onLeaveOn={decided} />
    ),
  },
  {
    queue: 'videos',
    choice: 'Put it back up',
    items: [{}, {}, { revision: 5 }, { video: { id: 'video-2' } }].map(reviewItem),
    card: (item: ReturnType<typeof reviewItem>) => (
      <VideoReviewCard {...shared} item={item} onWatch={nothing} onTakeDown={nothing} onLeaveUp={decided} />
    ),
  },
].map(({ queue, choice, items, card }) => {
  const [read, again, newer, another] = items.map((item) => ({
    item,
    card: (card as (shown: unknown) => ReactNode)(item),
  }));
  return { queue, choice, read: read!, again: again!, newer: newer!, another: another! };
});

const openMenu = () => {
  const anchor = screen.getByRole('button', { name: /^Decide/ });
  fireEvent.pointerDown(anchor);
  fireEvent.click(anchor);
};
const pick = (choice: string) => fireEvent.click(screen.getByRole('button', { name: choice }));

beforeEach(() => void decided.mockClear());
afterEach(cleanup);

/** The three queues that can stop a climber from posting, and one where another admin just did. */
const stopped = [
  <CommentReviewCard
    {...people}
    item={commentReviewItem({ postingStopped: true })}
    isOpening={false}
    onOpenPlace={nothing}
    onRemove={nothing}
    onKeep={decided}
  />,
  <ClimberReviewCard
    {...people}
    item={climberReviewItem({ postingStopped: true })}
    onDealtWith={nothing}
    onNothingToDo={decided}
  />,
  <VideoReviewCard
    {...shared}
    item={reviewItem({ postingStopped: true })}
    onWatch={nothing}
    onTakeDown={nothing}
    onLeaveUp={decided}
  />,
].map((card, index) => {
  const { queue, choice, read } = [queues[0]!, queues[1]!, queues[3]!][index]!;
  return { queue, choice, read, card };
});

describe.each([
  ['iOS', IosMenu],
  ['Android', AndroidMenu],
])('an open menu on %s', (_platform, platformMenu) => {
  beforeEach(() => void (menu.AppMenu = platformMenu));

  describe.each(queues)('in the queue of $queue', ({ choice, read, again, newer, another }) => {
    it.each([
      ['new reports came in', newer],
      ['the card got another one', another],
    ])('decides nothing once %s, and is as good as new when opened again', (_what, next) => {
      const { rerender } = render(read.card);
      openMenu();
      rerender(next.card);
      pick(choice);
      expect(decided).not.toHaveBeenCalled();
      openMenu();
      pick(choice);
      expect(decided.mock.calls).toEqual([[next.item]]);
    });

    it('still decides when a reload brought nothing new', () => {
      const { rerender } = render(read.card);
      openMenu();
      rerender(again.card);
      pick(choice);
      expect(decided.mock.calls).toEqual([[again.item]]);
    });
  });
});

it.each(stopped)('decides nothing in $queue once another admin stopped them from posting', ({ choice, read, card }) => {
  menu.AppMenu = IosMenu;
  const { rerender } = render(read.card);
  openMenu();
  rerender(card);
  pick(choice);
  expect(decided).not.toHaveBeenCalled();
});

it('decides for VoiceOver, which opens the iOS menu without a touch', () => {
  menu.AppMenu = IosMenu;
  const { read, choice } = queues[0]!;
  render(read.card);
  pick(choice);
  expect(decided.mock.calls).toEqual([[read.item]]);
});
