// @vitest-environment jsdom
import { formatProjectGrade } from '@boardsesh/play-view';
import type { SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bookmarkProps } from '../../../../../test/climb-later-bookmark-stub';
import { climbMenuTestState } from '../../../../../test/climb-menu-stub';

const { phone, getClimbActions } = vi.hoisted(() => ({
  phone: {
    viewer: 'viewer',
    fontScale: 1,
    hasBookmarks: true,
    stats: { hasCanonical: false, ascensionistCount: 0 },
  },
  getClimbActions: vi.fn((climb: { uuid: string }, boardConfig: object, extra?: object) => ({
    climb: { uuid: climb.uuid },
    boardConfig,
    ...extra,
  })),
}));
vi.mock('react-native', async () => ({
  ...(await import('../../../video-post/__tests__/fake-native')).reactNative,
  useWindowDimensions: () => ({ width: 402, fontScale: phone.fontScale }),
}));
vi.mock('react-i18next', async () => (await import('../../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../Text', async () => (await import('../../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../../Icon', () => ({ Icon: ({ name }: { name: string }) => <i data-icon={name} /> }));
vi.mock('../../../TextAction', () => ({ TextAction: () => null }));
vi.mock('../../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../../ProjectChip', () => ({
  ProjectChip: ({ grade }: { grade: string }) => <b>{formatProjectGrade('Project', grade)}</b>,
}));
vi.mock('../../../profile/ProfileGradePill', () => ({
  ProfileGradePill: ({ grade }: { grade: string }) => <b>{grade}</b>,
}));
vi.mock('../../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: ({ mirrored }: { mirrored: boolean }) => (
    <i data-testid="board" data-mirrored={String(mirrored)} />
  ),
}));
vi.mock('../../beta/SessionStill', () => ({
  SessionVideoStill: ({
    item,
    more,
    onOpen,
  }: {
    item: { key: string };
    more: number;
    onOpen: (of: unknown) => void;
  }) => <button data-testid="still" data-more={more} onClick={() => onOpen(item.key)} />,
  SessionLinkStill: ({ label, more }: { label: string; more: number }) => (
    <button data-testid="still" data-more={more} aria-label={label} />
  ),
}));
vi.mock('../../../climb-actions/ClimbActionsPressable', () => import('../../../../../test/climb-menu-stub'));
vi.mock('../../../climb-later/ClimbLaterBookmark', async () => {
  const stub = await import('../../../../../test/climb-later-bookmark-stub');
  return { useRowBookmark: (options: never) => (phone.hasBookmarks ? stub.useRowBookmark(options) : undefined) };
});
vi.mock('../../../climb-later/ClimbLaterBookmarkView', () => ({ ROW_BODY_END: 8 }));
vi.mock('../../../../lib/climb-later/climb-later-session', () => ({
  isClimbLaterViewer: (userId: string) => userId === phone.viewer,
}));
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (grade: string | null) => grade && grade.split('/').at(-1) }),
}));
vi.mock('../../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ getClimbActions }) }));
vi.mock('@boardsesh/board-react', () => ({ useEffectiveClimbStats: () => phone.stats }));

import { STORY_BOARD, STORY_CLIMBS } from '../../../../dev/fixtures/climbs';
import type { SessionBetaItem } from '../../../../lib/climb-videos/session-page-videos';
import { COOL_DOWN, FOUR_BY_FOUR, WARM_UP } from '../../workout/workout-story-fixtures';
import { ClimbsHeading } from '../ClimbsHeading';
import { PlannedClimbRow } from '../PlannedClimbRow';
import { climbEntryOf, logsByClimb } from '../session-climb-entries';
import type { ClimbSet } from '../session-climb-rows';
import { SessionClimbRow } from '../SessionClimbRow';

const BOARD = {
  boardType: STORY_BOARD.boardType,
  layoutId: STORY_BOARD.layoutId,
  renderBoard: {
    layoutId: STORY_BOARD.layoutId,
    sizeId: STORY_BOARD.sizeId,
    setIds: STORY_BOARD.setIds.split(',').map(Number),
  },
  frames: STORY_CLIMBS[0].frames,
};
const log = (userId: string, changes: Partial<SessionDetailTick> = {}) =>
  ({
    ...BOARD,
    uuid: `log-of-${userId}`,
    userId,
    climbUuid: 'climb-1',
    climbName: 'Night Bus',
    angle: 37,
    status: 'send',
    attemptCount: 3,
    difficulty: 22,
    difficultyName: '7a/V6',
    isMirror: false,
    comment: null,
    climbedAt: '2026-10-26T18:00:00.000Z',
    ...changes,
  }) as unknown as SessionDetailTick;
const person = (userId: string, displayName: string | null): [string, SessionFeedParticipant] => [
  userId,
  { userId, displayName, avatarUrl: null, sends: 1, flashes: 0, attempts: 1 },
];
const CREW = new Map([person('sam', 'Sam'), person('kim', 'Kim'), person('opaque', null)]);

const openClimb = vi.fn();
const openVideo = vi.fn();
type Given = {
  crew?: typeof CREW | null;
  set?: ClimbSet | null;
  isVariant?: boolean;
  stills?: Map<string, SessionBetaItem[]>;
  /** Logs of the climb that stand elsewhere on the page. */
  elsewhere?: SessionDetailTick[];
};
function show(
  ticks: SessionDetailTick[],
  { crew = null, set = null, isVariant = false, stills = new Map(), elsewhere = [] }: Given = {},
) {
  const entry = climbEntryOf(ticks, false);
  if (!entry) {
    throw new Error('No climb');
  }
  return render(
    <SessionClimbRow
      entry={entry}
      set={set}
      isVariant={isVariant}
      participantById={crew}
      logsByClimb={logsByClimb([...ticks, ...elsewhere])}
      stillsByTick={stills}
      videoActions={{ onOpenVideo: openVideo, onOpenLink: vi.fn(), onPosterError: vi.fn() }}
      onOpenClimb={openClimb}
    />,
  ).container;
}
const body = () => screen.getByTestId('climb-actions-body');
const spoken = () => body().getAttribute('aria-label');

beforeEach(() => {
  Object.assign(phone, { viewer: 'viewer', fontScale: 1, hasBookmarks: true });
  phone.stats = { hasCanonical: false, ascensionistCount: 0 };
  climbMenuTestState.commands = [];
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('what a row says', () => {
  it('is the climb, its grade and what came of it, without a name in a session of one', () => {
    show([log('sam', { comment: 'Toe hook' })]);
    expect(body().textContent).toBe('Night BusV63 tries“Toe hook”');
    expect(spoken()).toBe('Night Bus, V6, Sent in 3, Toe hook');
  });

  it('has a line for everyone who was on it, and never an id for somebody unnamed', () => {
    show([log('sam', { status: 'flash', attemptCount: 1 }), log('opaque', { status: 'attempt', attemptCount: 4 })], {
      crew: CREW,
    });
    expect(body().textContent).toBe('Night BusV6SamFlashClimber4 tries');
    expect(spoken()).toBe('Night Bus, V6, Sam, Flash, Climber, 4 tries, no send');
  });

  it('says how often they sent it', () => {
    show([log('sam'), log('sam', { uuid: 'again', attemptCount: 1 })]);
    expect(body().textContent).toContain('3 tries · 2 sends');
  });

  it('is the reps of a 4x4 for a set of it', () => {
    const [climb] = FOUR_BY_FOUR.climbs;
    show([log('sam', { comment: 'Pumped' })], { crew: CREW, set: { number: 1, repsPerSet: 4, climb } });
    expect(body().textContent).toBe('Night BusV6Set 13 of 4“Pumped”');
    expect(body().querySelectorAll('[data-icon]')).toHaveLength(4);
    expect(spoken()).toBe('Night Bus, V6, Set 1, 3 of 4 reps sent, Pumped');
  });

  it('draws the climb as they climbed it, and nothing where the board is unknown', () => {
    show([log('sam', { isMirror: true })]);
    expect(screen.getByTestId('board').getAttribute('data-mirrored')).toBe('true');
    cleanup();
    show([log('sam', { frames: null })]);
    expect(screen.queryByTestId('board')).toBeNull();
    expect(spoken()).toBe('Night Bus, V6, Sent in 3');
  });

  it('tells the two rows of a climb at two angles apart', () => {
    show([log('sam')], { isVariant: true });
    expect(body().textContent).toBe('Night BusV637°3 tries');
    expect(spoken()).toBe('Night Bus, V6, 37°, Sent in 3');
    cleanup();
    show([log('sam', { isMirror: true })], { isVariant: true });
    expect(body().textContent).toContain('37° · Mirrored');
    expect(spoken()).toBe('Night Bus, V6, 37°, Mirrored, Sent in 3');
  });

  it('marks a benchmark, a route of several frames and the rules of a climb', () => {
    const { frames } = BOARD;
    show([log('sam', { isBenchmark: true, frames: `${frames},${frames}`, characteristics: ['no_match', 'campus'] })]);
    expect(body().querySelector('[data-icon="benchmark"]')).not.toBeNull();
    expect(body().querySelector('[data-icon="frames"]')).not.toBeNull();
    expect(spoken()).toBe('Night Bus, V6, 2 frames, Verified climb, No matching, Campus, Sent in 3');
  });

  it('calls a graded Spraywall climb a project only while nobody has sent it', () => {
    const spray = log('sam', { boardType: 'spray', status: 'attempt' });
    phone.stats = { hasCanonical: true, ascensionistCount: 0 };
    expect(show([spray]).textContent).toContain('Project · V6');
    cleanup();
    phone.stats = { hasCanonical: true, ascensionistCount: 1 };
    expect(show([spray]).textContent).not.toContain('Project');
  });
});

describe('what a row does', () => {
  it('plays from its climb on a tap', () => {
    const tick = log('sam');
    show([tick]);
    fireEvent.click(body());
    expect(openClimb).toHaveBeenCalledExactlyOnceWith(tick);
  });

  it('has the menu of the climb on its own board and angle, for a screen reader too', () => {
    show([log('sam')]);
    expect(getClimbActions.mock.calls[0]?.[1]).toMatchObject({
      boardName: BOARD.boardType,
      layoutId: BOARD.layoutId,
      angle: 37,
    });
    fireEvent.doubleClick(body());
    expect(climbMenuTestState.commands.map(({ id }) => id)).toEqual(['share']);
    expect(openClimb).not.toHaveBeenCalled();
  });

  it("puts a new video on the viewer's last send of it, or their last try, and on nobody else's log", () => {
    phone.viewer = 'kim';
    const at = (uuid: string, time: string, status = 'send') =>
      log('kim', { uuid, status, climbedAt: `2026-10-26T${time}:00.000Z` });
    const tries = [at('late try', '20:00', 'attempt'), at('early try', '18:00', 'attempt')];
    const givenFor = (ticks: SessionDetailTick[], elsewhere: SessionDetailTick[] = []) => {
      cleanup();
      show(ticks, { crew: CREW, elsewhere });
      return getClimbActions.mock.lastCall?.[2];
    };
    expect(givenFor([log('sam'), ...tries])).toEqual({ logUuids: ['late try'] });
    const sends = [at('second send', '19:30'), at('first send', '19:00')];
    expect(givenFor([log('sam'), ...tries, ...sends])).toEqual({ logUuids: ['second send'] });
    expect(givenFor([log('sam')])).toBeUndefined();
    // In a workout their own logs can be under a block while this row is the crew's.
    expect(givenFor([log('sam')], sends)).toEqual({ logUuids: ['second send'] });
    expect(givenFor(tries, sends)).toEqual({ logUuids: ['late try'] });
  });

  it('saves the climb as they climbed it, beside the press area', () => {
    show([log('sam', { isMirror: true })], { crew: CREW });
    const bookmark = screen.getByTestId('bookmark');
    expect(bookmarkProps(bookmark)).toEqual({
      target: { boardType: BOARD.boardType, climbUuid: 'climb-1', angle: 37, isMirror: true },
      source: 'session',
      climbName: 'Night Bus',
      climberId: 'sam',
      isMixed: true,
      hasMenu: true,
    });
    expect(body().contains(bookmark)).toBe(false);
  });

  it("is the viewer's own climb once they were on it, whoever else was", () => {
    phone.viewer = 'kim';
    show([log('sam'), log('kim', { status: 'attempt' })], { crew: CREW });
    expect(bookmarkProps(screen.getByTestId('bookmark'))).toMatchObject({ climberId: 'kim' });
    cleanup();
    show([log('sam')], { crew: CREW, elsewhere: [log('kim')] });
    expect(bookmarkProps(screen.getByTestId('bookmark'))).toMatchObject({ climberId: 'kim' });
  });
});

describe('the videos beside a climb', () => {
  const still = (key: string) => ({ kind: 'video', key }) as unknown as SessionBetaItem;
  const stills = new Map([
    ['log-of-sam', [still('one'), still('two')]],
    ['log-of-kim', [still('three')]],
    ['another-climb', [still('four')]],
  ]);
  const logs = [log('sam'), log('kim')];
  const shown = () => screen.getAllByTestId('still').map((each) => each.getAttribute('data-more'));

  it('are two, and the last one says how many more there are', () => {
    phone.hasBookmarks = false;
    show(logs, { crew: CREW, stills });
    expect(shown()).toEqual(['0', '1']);
  });

  it('are one beside a bookmark', () => {
    show(logs, { crew: CREW, stills });
    expect(shown()).toEqual(['2']);
  });

  it('are one in large text', () => {
    Object.assign(phone, { hasBookmarks: false, fontScale: 3 });
    show(logs, { crew: CREW, stills });
    expect(shown()).toEqual(['2']);
  });

  it('play on a tap, which does not open the climb', () => {
    show(logs, { crew: CREW, stills });
    fireEvent.click(screen.getByTestId('still'));
    expect(openVideo).toHaveBeenCalledExactlyOnceWith('one');
    expect(openClimb).not.toHaveBeenCalled();
  });
});

describe('a climb of the workout without a log to open', () => {
  const [skipped] = COOL_DOWN.climbs.slice(-1);
  const label = (container: HTMLElement) => container.querySelector('[aria-label]')?.getAttribute('aria-label');

  it('says that it was skipped', () => {
    const { container } = render(<PlannedClimbRow climb={skipped} set={null} />);
    expect(container.textContent).toBe('Jug HaulV1Skipped');
    expect(label(container)).toBe('Jug Haul, V1, Skipped');
  });

  it('says what its block counted where the log is hidden', () => {
    const { container } = render(<PlannedClimbRow climb={WARM_UP.climbs[0]} set={null} />);
    expect(container.textContent).toBe('Jug HaulV1Flash');
  });

  it('is a skipped set without its empty reps, and the reps of one that was done', () => {
    const set = { number: 2, repsPerSet: 4, climb: { ...skipped } };
    expect(render(<PlannedClimbRow climb={skipped} set={set} />).container.textContent).toContain('Skipped');
    cleanup();
    const [climb] = FOUR_BY_FOUR.climbs;
    expect(render(<PlannedClimbRow climb={climb} set={{ ...set, climb }} />).container.textContent).toContain('3 of 4');
  });
});

describe('a heading', () => {
  const headingOf = (container: HTMLElement) => container.querySelector('[aria-label]')?.getAttribute('aria-label');

  it('reads out the name of a block, its plan and what came of it', () => {
    const { container } = render(<ClimbsHeading heading={{ kind: 'block', stage: FOUR_BY_FOUR }} isFirst />);
    expect(headingOf(container)).toBe('4x4 at V4, 4 reps by 4 sets, 9 sent, 7 attempts');
    expect(container.textContent).toContain('4 reps × 4 sets');
  });

  it('names the climbs beside the plan, and the crew', () => {
    const names = (['offPlan', 'crew'] as const).map((kind) =>
      headingOf(render(<ClimbsHeading heading={{ kind }} isFirst={false} />).container),
    );
    expect(names).toEqual(['Off plan', 'Crew']);
  });
});
