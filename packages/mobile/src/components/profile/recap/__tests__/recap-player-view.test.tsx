// @vitest-environment jsdom
// The builder's pages as the player draws them: one page per builder page, in the builder's
// order, for the month's full arc, its short arc and the year's arc. Navigation goes through the page's VoiceOver
// actions, which also proves each page reads its own summary. Story fixtures through the real
// builders, in UTC, so no result depends on the machine's zone.
import { buildProfileSummary, buildRecapPages, buildYearRecapPages } from '@boardsesh/profile-stats';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  establishedFacts,
  PROFILE_STORY_NOW,
  PROFILE_STORY_TODAY,
  shortMonthFacts,
} from '../../../../dev/fixtures/profile-summary-facts';
import { RECAP_BENCHMARKS_TENSION_DECEMBER } from '../../../../dev/fixtures/profile-recap-benchmarks-data';
import { establishedYearFacts, runningMarchFacts } from '../../../../dev/fixtures/profile-year-recap-facts';

type HostProps = Record<string, unknown> & { children?: ReactNode };
const host = vi.hoisted(() => ({ adjustable: null as null | Record<string, unknown> }));

vi.mock('react-native', () => ({
  View: (props: HostProps) => {
    if (props.accessibilityRole === 'adjustable') {
      host.adjustable = props;
    }
    return createElement('div', null, props.children);
  },
  ActivityIndicator: () => null,
  StyleSheet: {
    create: (styles: Record<string, unknown>) => styles,
    absoluteFill: {},
    hairlineWidth: 1,
  },
  Platform: { OS: 'ios', select: (choices: { ios?: unknown; default?: unknown }) => choices.ios ?? choices.default },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { dark: string }) => appearances.dark,
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock('react-native-reanimated', () => ({
  default: {
    View: ({ children }: HostProps) => createElement('div', null, children),
    createAnimatedComponent: () => () => null,
  },
  useSharedValue: (value: number) => ({ value }),
  useAnimatedStyle: (build: () => unknown) => build(),
  useAnimatedProps: (build: () => unknown) => build(),
  withTiming: (value: number) => value,
  withSpring: (value: number) => value,
  withDelay: (_delay: number, value: number) => value,
  cancelAnimation: () => {},
  runOnJS:
    (fn: (...args: unknown[]) => void) =>
    (...args: unknown[]) =>
      fn(...args),
  Easing: { linear: (value: number) => value, out: (ease: unknown) => ease, cubic: (value: number) => value },
}));
vi.mock('react-native-svg', () => ({
  default: ({ children }: HostProps) => createElement('svg', null, children),
  Circle: () => null,
}));
vi.mock('react-native-gesture-handler', () => {
  const chain = (): Record<string, unknown> =>
    new Proxy({}, { get: (_target, key) => (key === 'then' ? undefined : () => chain()) });
  return {
    Gesture: { Tap: chain, LongPress: chain, Pan: chain, Race: chain, Exclusive: chain },
    GestureDetector: ({ children }: HostProps) => children,
  };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
vi.mock('../../../Text', () => ({ Text: ({ children }: HostProps) => createElement('span', null, children) }));
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: 'liquidGlass',
    motion: { emphasized: { duration: 1 } },
    textStyles: { body: { lineHeight: 22 } },
  }),
}));
vi.mock('../../../../theme/motion-config', () => ({ timingFor: () => ({ duration: 1 }) }));
vi.mock('../../../SheetTopBar', () => ({ SHEET_TOP_BAR_HEIGHT: 56 }));
vi.mock('../../../LargeContentViewer', () => ({ LargeContentViewer: ({ children }: HostProps) => children }));
vi.mock('../../../ChromeIconButton', () => ({
  ChromeIconButton: ({ onPress, accessibilityLabel }: HostProps) =>
    createElement('button', { onClick: onPress as () => void, 'aria-label': accessibilityLabel as string }),
}));
vi.mock('../../../ClimbListThumbnail', () => ({ ClimbListThumbnail: () => null }));
vi.mock('../../../PressableSurface', () => ({
  PressableSurface: ({ children, onPress, accessibilityLabel }: HostProps) =>
    createElement('button', { onClick: onPress, 'aria-label': accessibilityLabel }, children),
}));
vi.mock('../../TopSendsShelf', () => ({ TOP_SEND_ART: { width: 148, height: 188 } }));
vi.mock('../../ProfileGradePill', () => ({
  ProfileGradePill: ({ grade }: { grade: string }) => createElement('span', null, grade),
}));
vi.mock('../../../../hooks/use-typography-styles', async () => {
  const { textStyles } = await import('../../../../theme/typography');
  return { useTypographyStyles: (factory: (scale: typeof textStyles) => unknown) => factory(textStyles) };
});
vi.mock('../../../../lib/announce-queued', () => ({ announceQueued: () => {} }));

import type { RecapFormat } from '../recap-page-text';
import { RecapPlayerView } from '../RecapPlayerView';
import type { StoryRecapPage } from '../year-recap-page-text';
import { useStoryPlayer } from '../../../story-player/use-story-player';

const format: RecapFormat = {
  t: ((key: string, options?: Record<string, unknown>) =>
    options ? `${key} ${JSON.stringify(options)}` : key) as RecapFormat['t'],
  language: 'en-US',
  count: (kind, value) => `${value} ${kind}`,
  monthName: (month) => `month:${month}`,
  shortDate: (date) => `date:${date}`,
  grade: (ref) => (ref ? `V${ref.difficulty}` : null),
};

function pagesOf(facts: ReturnType<typeof establishedFacts>): StoryRecapPage[] {
  const summary = buildProfileSummary({
    facts,
    scope: { period: 'month' },
    timeZone: 'UTC',
    now: PROFILE_STORY_NOW,
    perspective: 'self',
  });
  return buildRecapPages(summary.recap, summary, PROFILE_STORY_TODAY);
}

/** The year's pages as the route builds them, played on `today`. */
function yearPagesOf(facts: ReturnType<typeof establishedFacts>, now: number, today: string): StoryRecapPage[] {
  const summary = buildProfileSummary({
    facts,
    scope: { period: 'year', year: 2026 },
    timeZone: 'UTC',
    now,
    perspective: 'self',
  });
  return buildYearRecapPages(summary.yearRecap, summary.scope, today);
}

function Harness({ pages, shareable }: { pages: StoryRecapPage[]; shareable: boolean }) {
  const player = useStoryPlayer({ pageCount: pages.length, paused: true });
  const share = shareable ? { available: true, sharing: false, error: null, onShare: () => {} } : null;
  return (
    <RecapPlayerView
      pages={pages}
      title="recap"
      player={player}
      format={format}
      art={[]}
      reduceMotion={false}
      screenReader
      share={share}
      isPrivate={false}
      onClose={() => {}}
    />
  );
}

function adjustableHost(): Record<string, unknown> {
  if (!host.adjustable) {
    throw new Error('the page host was not rendered');
  }
  return host.adjustable;
}

/** The page host's VoiceOver value: "Page N of M. summary". */
function pageValue(): string {
  return (adjustableHost().accessibilityValue as { text: string }).text;
}

function fireAction(actionName: string): void {
  const onAction = adjustableHost().onAccessibilityAction as (event: unknown) => void;
  act(() => {
    onAction({ nativeEvent: { actionName } });
  });
}

/** Walks the story with the page's increment action, reading each page's VoiceOver value. */
function walk(pages: StoryRecapPage[], shareable: boolean): string[] {
  render(<Harness pages={pages} shareable={shareable} />);
  const values: string[] = [];
  for (let step = 0; step < pages.length; step++) {
    values.push(pageValue());
    fireAction('increment');
  }
  return values;
}

afterEach(() => {
  cleanup();
  host.adjustable = null;
});

describe('RecapPlayerView', () => {
  it('draws the full arc page by page, in the builder order, and offers Share at the end', () => {
    const pages = pagesOf(establishedFacts());
    expect(pages.map((page) => page.kind)).toEqual(['sends', 'sessions', 'weeks', 'topClimb', 'grades', 'share']);

    const values = walk(pages, true);
    expect(values).toHaveLength(6);
    values.forEach((value, index) => expect(value).toContain(`"index":${index + 1},"total":6`));
    expect(values[0]).toContain('month:2026-12');
    expect(values[1]).toContain('mobile.profileSummary.days.headline');
    expect(values[2]).toContain('mobile.profileSummary.recap.weeksTitle');
    expect(values[3]).toContain('mobile.profileSummary.recap.topClimbMonth');
    expect(values[4]).toContain('mobile.profileSummary.recap.grades');
    expect(values[5]).toContain('mobile.profileSummary.stats.sessions');
    // Increment on the last page stays there, and the closing page carries the Share button.
    expect(pageValue()).toContain('"index":6');
    expect(screen.getByText('mobile.profileSummary.recap.share')).toBeTruthy();
    expect(screen.getByLabelText('mobile.profileSummary.recap.shareA11y')).toBeTruthy();
  });

  it('draws a short month as that month, without the weeks, and offers Share at the end', () => {
    // 4 sends in December so far, after 8 in November: only December's appear.
    const pages = pagesOf(shortMonthFacts());
    expect(pages.map((page) => page.kind)).toEqual(['sends', 'sessions', 'topClimb', 'grades', 'share']);

    const values = walk(pages, true);
    expect(values).toHaveLength(5);
    expect(values[0]).toContain('month:2026-12');
    expect(values[0]).toContain('mobile.profileSummary.recap.sendsNoun {"count":4}');
    expect(values[1]).toContain('mobile.profileSummary.days.headline');
    expect(values[2]).toContain('mobile.profileSummary.recap.topClimbMonth {"month":"month:2026-12"}');
    expect(values[3]).toContain('mobile.profileSummary.recap.grades');
    expect(values[4]).toContain('month:2026-12');
    expect(values.join(' ')).not.toMatch(/soFar|2026-11/);
    expect(screen.getByLabelText('mobile.profileSummary.recap.shareA11y')).toBeTruthy();
  });

  it('moves on with Next in the top bar, and swaps it for Share on the last page', () => {
    const pages = pagesOf(establishedFacts());
    render(<Harness pages={pages} shareable />);
    for (let step = 1; step < pages.length; step++) {
      expect(screen.queryByLabelText('mobile.profileSummary.recap.shareA11y')).toBeNull();
      act(() => screen.getByText('mobile.profileSummary.recap.nextAction').click());
    }
    expect(pageValue()).toContain(`"index":${pages.length}`);
    expect(screen.queryByText('mobile.profileSummary.recap.nextAction')).toBeNull();
    expect(screen.getByLabelText('mobile.profileSummary.recap.shareA11y')).toBeTruthy();
    expect(screen.getByLabelText('mobile.profileSummary.recap.close')).toBeTruthy();
  });

  it('marks the weeks of a month in progress "not yet" for VoiceOver, never zero', () => {
    render(<Harness pages={pagesOf(establishedFacts())} shareable />);
    fireAction('next');
    fireAction('next');
    expect(pageValue()).toContain('mobile.profileSummary.recap.weekUpcomingA11y');
  });

  it('draws the benchmarks page between the grades and the closing page, read as one sentence', () => {
    const facts = establishedFacts();
    const summary = buildProfileSummary({
      facts,
      scope: { period: 'month' },
      timeZone: 'UTC',
      now: PROFILE_STORY_NOW,
      perspective: 'self',
    });
    const benchmarks = { facts: RECAP_BENCHMARKS_TENSION_DECEMBER, gradeFormat: 'v-grade' } as const;
    const pages = buildRecapPages(summary.recap, summary, PROFILE_STORY_TODAY, benchmarks);
    expect(pages.map((page) => page.kind).slice(-3)).toEqual(['grades', 'benchmarks', 'share']);

    const values = walk(pages, true);
    expect(values[5]).toContain('mobile.profileSummary.recap.benchmarksMonthBenchmark {"count":2');
    expect(values[5]).toContain('Slate Ladder');
    expect(values[5]).toContain('mobile.profileSummary.recap.benchmarksOverall');
    fireAction('previous');
    expect(pageValue()).toContain('"index":6');
    const headline = 'mobile.profileSummary.recap.benchmarksMonthBenchmark {"count":2,"month":"month:2026-12"}';
    expect(screen.getByText(headline)).toBeTruthy();
  });

  it('goes back with the previous action', () => {
    render(<Harness pages={pagesOf(establishedFacts())} shareable />);
    fireAction('next');
    fireAction('next');
    fireAction('previous');
    expect(pageValue()).toContain('"index":2');
  });
});

describe('RecapPlayerView, a year', () => {
  it('draws the year arc page by page with Share at the end, the top board second', () => {
    const pages = yearPagesOf(establishedYearFacts(), PROFILE_STORY_NOW, PROFILE_STORY_TODAY);
    expect(pages.map((page) => page.kind)).toEqual([
      'yearSends',
      'yearTopBoard',
      'yearDays',
      'yearMonths',
      'yearTopClimbs',
      'yearGrades',
      'yearShare',
    ]);

    const values = walk(pages, true);
    values.forEach((value, index) => expect(value).toContain(`"index":${index + 1},"total":7`));
    // From 1 December the year reads as itself, not "so far".
    expect(values[0]).toMatch(/^.*\. 2026\. /);
    expect(values[0]).not.toContain('eyebrowSoFar');
    // One sentence for the board page: the headline, its numbers, each board once.
    expect(values[1]).toContain('mobile.profileSummary.yearRecap.topBoardHeadline {"year":2026');
    expect(values[1]).toContain('mobile.profileSummary.yearRecap.topBoardRowA11y {"board":"Kilter Original"');
    expect(values[1]).toContain('mobile.profileSummary.yearRecap.topBoardRowA11y {"board":"Tension Mirror"');
    expect(values[2]).toContain('mobile.profileSummary.yearRecap.weeks');
    expect(values[3]).toContain('mobile.profileSummary.months.headline');
    expect(values[4]).toContain('mobile.profileSummary.yearRecap.topClimbsTitle');
    expect(values[5]).toContain('mobile.profileSummary.recap.grades');
    expect(values[6]).toContain('mobile.profileSummary.stats.sessions');
    expect(screen.getByLabelText('mobile.profileSummary.recap.shareA11y')).toBeTruthy();
  });

  it('reads a year still in March as "so far", its months to come as still to come, never zero', () => {
    const pages = yearPagesOf(runningMarchFacts(), Date.UTC(2026, 2, 15, 12), '2026-03-15');
    const values = walk(pages, true);
    expect(values[0]).toContain('mobile.profileSummary.yearRecap.eyebrowSoFar');
    expect(values[0]).toContain('mobile.profileSummary.yearRecap.monthsToCome {"count":9}');
    // A year on one board: the board page says so without "most", and draws no legend.
    expect(values[1]).toContain('mobile.profileSummary.yearRecap.topBoardHeadlineOnly {"year":2026');
    expect(values[1]).not.toContain('topBoardRowA11y');
    expect(values[3]).toContain('mobile.profileSummary.yearRecap.monthUpcomingA11y {"month":"month:2026-12"}');
    expect(values[3]).not.toContain('{"month":"month:2026-12","sends"');
  });
});
