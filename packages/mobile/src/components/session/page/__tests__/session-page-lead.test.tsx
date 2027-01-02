// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SessionDetail, SessionDetailTick } from '@boardsesh/shared-schema';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({
  phone: {
    beta: [] as unknown[],
    videos: null as null | { isFirstImport: boolean; open: (mode: string) => () => void },
    askedFor: [] as unknown[],
    isOn: [] as boolean[],
    opened: [] as string[],
    votes: [] as { upvotes: number; userVote: number | null }[],
  },
}));
vi.mock('react-native', async () => ({
  ...(await import('../../../video-post/__tests__/fake-native')).reactNative,
  FlatList: ({ data, renderItem }: { data: unknown[]; renderItem: (row: { item: unknown }) => ReactNode }) => (
    <ul>
      {data.map((item, index) => (
        <li key={index}>{renderItem({ item })}</li>
      ))}
    </ul>
  ),
}));
vi.mock('react-i18next', async () => (await import('../../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../Text', async () => (await import('../../../video-post/__tests__/fake-native')).controls.Text);
vi.mock(
  '../../../PressableSurface',
  async () => (await import('../../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../../Icon', () => ({ Icon: () => null }));
vi.mock('../../../Avatar', () => ({ Avatar: () => null }));
vi.mock('../../../PressableAvatar', () => ({
  PressableAvatar: ({ name }: { name: string | null }) => <i data-testid="author">{name}</i>,
}));
vi.mock('../../../you/AvatarGroup', () => ({
  AvatarGroup: ({ participants }: { participants: { userId: string | null }[] }) => (
    <i data-testid="faces">{participants.map(({ userId }) => userId ?? 'nobody').join(' ')}</i>
  ),
}));
vi.mock('../../../ShelfHeader', () => ({
  SHELF_SECTION_GAP: 28,
  SHELF_HEADER_CONTENT_GAP: 8,
  ShelfHeader: ({ title }: { title: string }) => <h2>{title}</h2>,
  ShelfSection: ({ title, children }: Record<string, ReactNode>) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  ),
}));
vi.mock('../../../you/profile-chart-colors', () => ({
  buildSessionGradeBars: (grades: { grade: string; send: number }[], format: (grade: string) => string) =>
    grades.map(({ grade, send }) => ({ key: grade, label: format(grade), segments: [{ value: send, color: 'red' }] })),
}));
vi.mock('../../../playlist/GradeGround', () => ({ GradeGround: () => null }));
vi.mock('../../../home/cards/ClimbCover', () => ({ ClimbCover: () => null }));
vi.mock('../../SessionCoverBoard', () => ({ SessionCoverBoard: () => null, coverClimbOf: () => null }));
vi.mock('../../CoverGrade', () => ({ CoverGrade: ({ grade }: { grade: string }) => <b>{grade}</b> }));
vi.mock('../../beta/SessionBeta', () => ({
  SessionBeta: () => <h2>Beta</h2>,
}));
vi.mock('../../../attempts/SessionVideos', () => ({
  useSessionVideos: (session: unknown, isOn: boolean) => {
    phone.askedFor.push(session);
    phone.isOn.push(isOn);
    return isOn ? phone.videos : null;
  },
  SessionVideosRow: () => <h2>Videos wait</h2>,
}));
vi.mock('../../../you/use-optimistic-vote', () => ({
  useOptimisticVote: (_id: string, upvotes: number, userVote: number | null) => ({
    voted: userVote === 1,
    count: upvotes,
    toggle: () => phone.opened.push('like'),
    isPending: false,
  }),
}));
vi.mock('../../../../lib/graphql/hooks', () => ({ useBulkVoteSummaries: () => ({ data: phone.votes }) }));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: () => {} }));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({ push: () => {} }) }));
vi.mock('../../../../lib/format-session-when', () => ({ formatSessionWhen: () => 'Monday evening' }));
vi.mock('../../../../hooks/use-display-grade', () => ({ useBoardseshGradesActive: () => false }));
vi.mock('../../../../hooks/use-grade-format', () => ({
  useGradeFormat: () => ({ formatGrade: (grade: string | null) => grade && grade.split('/').at(-1) }),
}));
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {}, colorScheme: 'dark' }),
}));

import { SessionPageLead } from '../SessionPageLead';

const person = (userId: string, displayName: string | null, sends = 1) => ({
  userId,
  displayName,
  avatarUrl: null,
  sends,
  flashes: 0,
  attempts: 3,
});
const SAM = person('sam', 'Sam', 2);
const log = (userId: string, climbName: string, changes: Partial<SessionDetailTick> = {}) =>
  ({
    uuid: climbName,
    userId,
    climbUuid: climbName,
    climbName,
    boardType: 'kilter',
    layoutId: 1,
    angle: 40,
    status: 'send',
    attemptCount: 3,
    difficulty: 16,
    difficultyName: '6a/V3',
    comment: null,
    ...changes,
  }) as unknown as SessionDetailTick;
const HARD = log('sam', 'Night Bus', { difficulty: 22, difficultyName: '7a/V6' });
const session = (changes: Partial<SessionDetail> = {}) =>
  ({
    tickCount: (changes.ticks ?? [1, 2]).length,
    sessionId: 'session-1',
    sessionName: null,
    ownerUserId: 'sam',
    participants: [SAM],
    totalSends: 2,
    totalFlashes: 1,
    totalAttempts: 6,
    gradeDistribution: [{ grade: '6a/V3', flash: 0, send: 2, attempt: 0 }],
    boardTypes: ['kilter'],
    hardestGrade: '7a/V6',
    firstTickAt: '2026-10-26T17:30:00.000Z',
    lastTickAt: '2026-10-26T19:12:00.000Z',
    durationMinutes: 102,
    goal: null,
    notes: null,
    ticks: [log('sam', 'Slab Dog'), HARD],
    upvotes: 4,
    commentCount: 2,
    ...changes,
  }) as SessionDetail;

const openClimb = vi.fn();
type Given = { viewerId?: string | null; isDaily?: boolean; onEdit?: (() => void) | null };
function show(given: SessionDetail, { viewerId = 'sam', isDaily = false, onEdit = null }: Given = {}) {
  return render(
    <SessionPageLead
      session={given}
      title="October 26"
      participantById={new Map(given.participants.map((each) => [each.userId, each]))}
      viewerId={viewerId}
      isDaily={isDaily}
      workout={null}
      beta={phone.beta as never}
      videoActions={{ onOpenVideo: () => {}, onOpenLink: () => {}, onPosterError: () => {} }}
      headerHeight={98}
      onTitleEnd={() => {}}
      onOpenClimb={openClimb}
      onOpenComments={(id) => phone.opened.push(`comments of ${id}`)}
      onEdit={onEdit}
    />,
  ).container;
}
const headings = () => screen.getAllByRole('heading').map(({ textContent }) => textContent);
const buttons = () => screen.queryAllByRole('button').map((button) => button.getAttribute('aria-label'));

beforeEach(() => {
  Object.assign(phone, { beta: [], videos: null, askedFor: [], isOn: [], opened: [], votes: [] });
  openClimb.mockClear();
});
afterEach(cleanup);

describe('what leads the page', () => {
  it('is the hardest send without videos, which the numbers then leave out', () => {
    const page = show(session());
    expect(headings()).toEqual(['Hardest send', 'Climbs']);
    expect(page.textContent).not.toContain('hardest');
    fireEvent.click(screen.getByRole('button', { name: /Night Bus, V6/ }));
    expect(openClimb).toHaveBeenCalledWith(HARD);
  });

  it('is the videos when there are any, with the hardest grade in the numbers', () => {
    phone.beta = [{}];
    const page = show(session());
    expect(headings()).toEqual(['Beta', 'Climbs']);
    expect(page.textContent).toContain('V6hardest');
  });

  it('is nothing when nobody sent anything', () => {
    show(
      session({ hardestGrade: null, gradeDistribution: [], ticks: [log('sam', 'Slab Dog', { status: 'attempt' })] }),
    );
    expect(headings()).toEqual(['Climbs']);
  });

  it('has no heading for climbs without a log', () => {
    show(session({ ticks: [], hardestGrade: null, gradeDistribution: [] }));
    expect(screen.queryAllByRole('heading')).toEqual([]);
  });
});

describe('with logs that the viewer does not get to see', () => {
  const some = (hardestGrade: string) => session({ tickCount: 5, hardestGrade });

  it('does not call the next best one the hardest send, and keeps the real grade in the numbers', () => {
    const page = show(some('7b+/V8'));
    expect(headings()).toEqual(['Climbs']);
    expect(page.textContent).toContain('V8hardest');
  });

  it('still leads with a send that is as hard as any', () => {
    show(some('7a/V6'));
    expect(headings()).toEqual(['Hardest send', 'Climbs']);
  });
});

describe('who climbed', () => {
  const line = (...people: ReturnType<typeof person>[]) => show(session({ participants: people })).textContent;

  it('names up to three, and counts the rest of a bigger crew', () => {
    const [robin, kim, lou] = ['Robin', 'Kim', 'Lou'].map((name) => person(name, name));
    expect(line(SAM, robin)).toContain('Sam and Robin');
    expect(line(SAM, robin, kim)).toContain('Sam, Robin and Kim');
    expect(line(SAM, robin, kim, lou)).toContain('Sam and 3 others');
  });

  it('counts whoever is left unnamed, and opens nothing for them', () => {
    expect(line(SAM, person('opaque', null))).toContain('Sam and 1 other');
    expect(screen.getByTestId('faces').textContent).toBe('sam nobody');
  });

  it('says nothing of nobody', () => {
    const page = show(session({ participants: [], ticks: [], tickCount: 0 }));
    expect(screen.queryByTestId('faces')).toBeNull();
    expect(page.textContent).not.toContain('0 climbers');
  });

  it('leaves your own name out of your own page, and nobody else’s', () => {
    expect(show(session()).textContent).not.toContain('Sam');
    cleanup();
    expect(show(session(), { viewerId: 'kim' }).textContent).toContain('Sam');
  });

  it('has a shelf of them from two climbers on', () => {
    show(session({ participants: [SAM, person('kim', 'Kim')] }));
    expect(headings()).toEqual(['Hardest send', 'Crew', 'Climbs']);
  });
});

describe('what the page says', () => {
  it('has the gym only when the server names it', () => {
    expect(show(session({ gymName: 'The Boulder Barn' })).textContent).toContain('at The Boulder Barn');
    cleanup();
    expect(show(session()).textContent).toContain('Kilter OriginalMonday evening · 1h 42m');
  });

  it('has the goal and the note, by whoever ran the session', () => {
    const page = show(session({ goal: 'One V6 each', notes: '  Back on Thursday  ' }));
    expect(page.textContent).toContain('One V6 each');
    expect(page.textContent).toContain('Back on Thursday');
    expect(screen.getByTestId('author').textContent).toBe('Sam');
  });

  it('has the note of an unnamed host without a face', () => {
    show(session({ notes: 'Back on Thursday', participants: [person('sam', null)] }));
    expect(screen.queryByTestId('author')).toBeNull();
  });
});

describe('what the viewer can do', () => {
  it('likes and opens the comments of the session', () => {
    phone.votes = [{ upvotes: 5, userVote: 1 }];
    show(session(), { viewerId: null });
    const [like, comments] = screen.getAllByRole('button');
    expect(like.textContent).toBe('5');
    fireEvent.click(like);
    fireEvent.click(comments);
    expect(phone.opened).toEqual(['like', 'comments of session-1']);
  });

  it('can’t like a day’s logs, nor import to them', () => {
    phone.videos = { isFirstImport: true, open: () => () => {} };
    show(session(), { isDaily: true });
    expect(buttons()).toEqual([expect.stringContaining('Night Bus')]);
    expect(phone.isOn).toEqual([false]);
  });

  it('imports the first videos from the head', () => {
    phone.videos = { isFirstImport: true, open: (mode) => () => phone.opened.push(mode) };
    show(session());
    fireEvent.click(screen.getByRole('button', { name: 'Import videos' }));
    expect(phone.opened).toEqual(['add']);
    expect(headings()).not.toContain('Videos wait');
  });

  it('has a row instead once there is more to say about them', () => {
    phone.videos = { isFirstImport: false, open: () => () => {} };
    show(session());
    expect(headings()).toEqual(['Hardest send', 'Videos wait', 'Climbs']);
    expect(buttons()).not.toContain('Import videos');
  });

  it('offers no import to someone who logged nothing here', () => {
    phone.videos = { isFirstImport: true, open: () => () => {} };
    show(session(), { viewerId: 'kim' });
    expect(phone.isOn).toEqual([false]);
  });

  it('edits only what it may', () => {
    const edit = vi.fn();
    show(session(), { onEdit: edit });
    fireEvent.click(screen.getByRole('button', { name: 'Edit session' }));
    expect(edit).toHaveBeenCalledOnce();
    cleanup();
    show(session());
    expect(buttons()).not.toContain('Edit session');
  });
});
