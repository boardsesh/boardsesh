// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Every story draws the real screen. A view that asks for a climb throws here, as it does in the story app, which
// has no query client.
const { asks } = vi.hoisted(() => ({
  asks: () => {
    throw new Error('No QueryClient set');
  },
}));
vi.mock('../../../hooks/use-board-preview-climb', () => ({ useBoardPreviewClimb: asks }));
vi.mock('../use-project-climb', () => ({ useProjectClimb: asks }));
vi.mock('../use-photo-access', () => ({ usePhotoAccess: asks }));
vi.mock('@react-native-community/netinfo', () => {
  const free = { type: 'wifi', details: null, isConnected: true };
  const hears = (hear: (network: object) => void) => (hear(free), () => {});
  return { default: { fetch: async () => free, refresh: async () => free, addEventListener: hears } };
});
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('../../../lib/open-app-settings', () => ({ openAppSettings: asks }));
type List = {
  data: unknown[];
  renderItem: (row: { item: unknown; index: number }) => ReactNode;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
};
vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  return {
    ...reactNative,
    AccessibilityInfo: { announceForAccessibility: () => {} },
    FlatList: ({ data, renderItem, ListHeaderComponent, ListFooterComponent }: List) => (
      <div>
        {ListHeaderComponent}
        {data.map((item, index) => (
          <div key={index}>{renderItem({ item, index })}</div>
        ))}
        {ListFooterComponent}
      </div>
    ),
  };
});
vi.mock('react-i18next', async () => ({
  ...(await import('../../video-post/__tests__/english')).reactI18next,
  I18nextProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../../lib/i18n', () => ({ i18n: { cloneInstance: () => ({}) } }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => asks }));
vi.mock('../../../hooks/use-display-grade', () => ({
  useDisplayGrade: () => ({ resolveGrade: () => ({ label: 'V4', color: 'violet' }) }),
}));
vi.mock('../../../dev/stories/StoryClimbRow', () => ({ StoryClimbThumbnail: () => null }));
vi.mock('../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
// The still is the real one, because it reads the archive of the story. A stand-in for it hid that a story had an
// archive without stills, which crashed on the phone.
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('../../../lib/climb-videos/video-still', () => ({ openForStill: asks }));
vi.mock('posthog-react-native', async () => ({
  PostHogMaskView: (await import('../../video-post/__tests__/fake-native')).Box,
}));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Button', () => ({ Button: ({ title }: { title: string }) => <button>{title}</button> }));
vi.mock('../../ChromeIconButton', () => ({ ChromeIconButton: () => null }));
vi.mock('../../Icon', async () => (await import('../../video-post/__tests__/fake-native')).controls.Icon);
vi.mock(
  '../../ActivityIndicator',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ActivityIndicator,
);
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock(
  '../../ReadableColumn',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ReadableColumn,
);
vi.mock('../../Text', () => ({
  Text: ({ children, variant }: { children?: ReactNode; variant?: string }) => (
    <span data-variant={variant}>{children}</span>
  ),
}));

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import { textStyles } from '../../../theme/typography';
import { native, resetNative } from '../../video-post/__tests__/fake-native';
import { reviewHeaderStyles } from '../ReviewGroupHeader';
import stories from '../ReviewVideos.stories';

const registry = buildStoryRegistry([{ path: 'attempts/ReviewVideos.stories.tsx', module: stories }]);
const draw = (name: string) => {
  const found = registry.find(({ id }) => id === `review-videos--${name}`);
  expect(found, name).toBeTruthy();
  return render(<>{found?.story.render({ onReady: () => {}, onError: () => {} })}</>).container;
};
afterEach(() => {
  cleanup();
  resetNative();
});

type Style = Record<string, number | string | undefined>;
const styleOf = (node: Element): Style => JSON.parse(node.getAttribute('data-style') ?? '{}');
// Stacked or not, it is the only box of this height.
const isHeader = (node: Element) => styleOf(node).minHeight === reviewHeaderStyles.header.minHeight;
const points = (style: Style, ...names: string[]) => Number(names.map((name) => style[name]).find(Boolean) ?? 0);
const before = (style: Style) =>
  points(style, 'marginTop', 'marginVertical') + points(style, 'paddingTop', 'paddingVertical', 'padding');
const after = (style: Style) =>
  points(style, 'marginBottom', 'marginVertical') + points(style, 'paddingBottom', 'paddingVertical', 'padding');

/** How high a box is when no line wraps, which is enough to compare two headers made of the same parts. */
function heightOf(node: Element): number {
  const variant = node.getAttribute('data-variant');
  if (variant) {
    return Number(textStyles[variant as keyof typeof textStyles].lineHeight);
  }
  const style = styleOf(node);
  if (style.position === 'absolute') {
    return 0;
  }
  const inside = [...node.children].map(heightOf);
  const gaps = points(style, 'gap') * Math.max(0, inside.length - 1);
  const content =
    style.flexDirection === 'row' ? Math.max(0, ...inside) : inside.reduce((sum, each) => sum + each, 0) + gaps;
  // As Yoga counts: a height includes the padding, and a margin is around it.
  const margins = points(style, 'marginTop', 'marginVertical') + points(style, 'marginBottom', 'marginVertical');
  return Math.max(points(style, 'minHeight', 'height'), content + before(style) + after(style) - margins) + margins;
}
/** From the top of the page to the first pile. */
function roomAbove(page: Element): number {
  const header = [...page.querySelectorAll('[data-style]')].find(isHeader);
  expect(header).toBeTruthy();
  let room = 0;
  for (let node = header!; node !== page; node = node.parentElement!) {
    const { parentElement } = node;
    const siblings = [...parentElement!.children];
    const above = siblings.slice(0, siblings.indexOf(node));
    const style = styleOf(parentElement!);
    room += above.reduce((sum, each) => sum + heightOf(each) + points(style, 'gap'), before(style));
  }
  return room;
}

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));

describe('the stories of the review', () => {
  it.each(registry.map(({ id }) => id.replace('review-videos--', '')))('%s draws without an account', async (name) => {
    expect(draw(name).textContent).not.toBe('');
    // What the phone answers later is drawn too, and that can throw just as well.
    await settle();
    expect(document.body.textContent).not.toBe('');
    expect(document.querySelector('[data-sheet-top-bar]')).toBeTruthy();
  });

  it('shows the bar of the saved page, with what is left', () => {
    draw('saved');
    expect(screen.getByTestId('sheet-top-bar-trailing').textContent).toBe('Label the other 4');
  });

  // From 1.2 the rows and the header put their words on lines of their own.
  it.each([1, 1.25])('starts the first pile at one height, from the picker to the settled list, at %f', (fontScale) => {
    native.fontScale = fontScale;
    const settled = roomAbove(draw('list'));
    // A line, a check with its note and a day, so more than the bar.
    expect(settled).toBeGreaterThan(100);
    const others = ['arrival-opening', 'arrival-getting', 'arrival-matching', 'matching', 'nothing-ready'];
    // The check has another name and note where every video has its label already.
    for (const name of [...others, 'before-scan', 'suggest-trims']) {
      cleanup();
      expect(roomAbove(draw(name)), name).toBe(settled);
    }
  });

  const block = () => screen.getByTestId('review-check').textContent;

  it.each([1, 1.25])('never moves the first pile for iCloud, at %f', async (fontScale) => {
    native.fontScale = fontScale;
    const settled = roomAbove(draw('list'));
    cleanup();
    const found = draw('icloud-found');
    // Nothing is known yet, then all of it is, then it runs, and then they stop it and put it away.
    expect(roomAbove(found)).toBe(settled);
    await settle();
    expect(block()).toContain('5 videos are only in iCloud');
    expect(roomAbove(found)).toBe(settled);
    const rows = [...found.querySelectorAll('[data-testid="review-row"]')].map(heightOf);
    fireEvent.click(screen.getByText('Get all'));
    await settle();
    expect(block()).toContain('Getting 1 of 5 from iCloud');
    expect(roomAbove(found)).toBe(settled);
    expect([...found.querySelectorAll('[data-testid="review-row"]')].map(heightOf)).toEqual(rows);
    fireEvent.click(screen.getByText('Cancel'));
    await settle();
    expect(roomAbove(found)).toBe(settled);
    fireEvent.click(screen.getByText('Not now'));
    expect(screen.getByText('Find the sends')).toBeTruthy();
    expect(roomAbove(found)).toBe(settled);
    cleanup();
    for (const [name, words] of [
      ['icloud-coming', 'Getting 1 of 5'],
      ['icloud-paused', 'Use dataCancel'],
      ['icloud-put-away', 'Find the sends'],
    ]) {
      const page = draw(name);
      await settle();
      expect(block(), name).toContain(words);
      expect(roomAbove(page), name).toBe(settled);
      cleanup();
    }
  });

  it.each([1, 1.25])('waits with a header and rows as high as the real ones, at %f', (fontScale) => {
    native.fontScale = fontScale;
    const heights = (page: Element) => {
      const boxes = [...page.querySelectorAll('[data-style]')];
      const row = boxes.find((node) => styleOf(node).paddingVertical && styleOf(node).backgroundColor);
      return [boxes.find(isHeader)!, row!].map(heightOf);
    };
    const real = heights(draw('list'));
    cleanup();
    expect(heights(draw('arrival-getting'))).toEqual(real);
  });

  it('has one line about the import while videos are copied, at one height too', () => {
    const list = draw('more-coming');
    expect(screen.queryByTestId('review-status')).toBeNull();
    expect(screen.getByText('Importing 8 of 9')).toBeTruthy();
    const settled = roomAbove(list);
    cleanup();
    const copying = roomAbove(draw('arrival-copying'));
    expect(screen.queryByTestId('review-status')).toBeNull();
    expect(copying).toBe(settled);
  });

  // The import row and the line about the review take turns in one slot.
  it('starts the first pile at one height, with the import row or the line over it', () => {
    const settled = roomAbove(draw('list'));
    for (const name of ['more-coming', 'arrival-copying', 'arrival-long', 'logged-send']) {
      cleanup();
      expect(roomAbove(draw(name)), name).toBe(settled);
    }
  });

  it('speaks of one video as one', () => {
    draw('arrival-long');
    expect(screen.getByText('You can close this. It keeps coming in while Boardsesh is open.')).toBeTruthy();
  });
});
