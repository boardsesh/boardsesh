// @vitest-environment jsdom
// The Climbers card against a climbLogs server in memory: the card, the row
// views, the query hooks and the like button are the real ones.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET_CLIMB_LOGS } from '@boardsesh/graphql/operations';

vi.mock('../use-climber-videos', () => import('../../../../../test/log-videos-stub'));
vi.mock('react-native', async () => (await import('./helpers/native-stubs')).reactNative);
vi.mock('react-i18next', () => import('./helpers/english'));
vi.mock('../../../Text', async () => (await import('./helpers/native-stubs')).text);
vi.mock('../../../Icon', async () => (await import('./helpers/native-stubs')).icon);
vi.mock('../../../Avatar', async () => (await import('./helpers/native-stubs')).avatar);
vi.mock('../../../PressableSurface', async () => (await import('./helpers/native-stubs')).pressable);
vi.mock('../../../CardActionRow', async () => (await import('./helpers/native-stubs')).cardActionRow);
vi.mock('../../../../providers/theme-provider', async () => (await import('./helpers/native-stubs')).theme);
vi.mock('../../../../hooks/use-grade-format', async () => (await import('./helpers/native-stubs')).gradeFormat);
vi.mock('../../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../../lib/format-relative-time', () => ({ formatRelativeTime: () => '1 day ago' }));

const network = vi.hoisted(() => ({ request: null as unknown as (...args: never[]) => Promise<unknown> }));
vi.mock('../../../../lib/graphql/client', () => ({
  getHttpClient: () => ({ request: (...args: never[]) => network.request(...args) }),
}));
const vote = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock('../../../../lib/graphql/hooks', () => ({ useVote: () => ({ mutate: vote.mutate, isPending: false }) }));
const viewer = vi.hoisted(() => ({ userId: 'me' as string | undefined, isLoading: false }));
vi.mock('../../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => viewer }));
const follows = vi.hoisted(() => ({ userIds: [] as string[] }));
vi.mock('../../../../lib/graphql/hooks/use-followed-authors', () => ({
  useFollowedAuthorsSnapshot: () => ({ data: { users: follows.userIds.map((userId) => ({ userId })) } }),
}));
const connectivity = vi.hoisted(() => ({
  snapshot: { effectiveOffline: false, reason: null as 'device_offline' | null },
}));
vi.mock('../../../../lib/connectivity/use-connectivity', () => ({ useConnectivity: () => connectivity.snapshot }));

import { climbLogsSupport, resetClimbLogsSupportForTests } from '../../../../lib/graphql/hooks/climb-logs-support';
import { ClimbersCard } from '../ClimbersCard';
import { createClimbLogsServer, serverLog, type ClimbLogsServer } from './helpers/climb-logs-server';

let server: ClimbLogsServer;
let client: QueryClient;
type CardProps = Partial<Parameters<typeof ClimbersCard>[0]>;

function renderCard(overrides: CardProps = {}) {
  const actions = {
    onSeeAll: vi.fn(),
    onOpenThread: vi.fn(),
    onOpenProfile: vi.fn(),
    onSignIn: vi.fn(),
    leaveClimb: vi.fn(),
  };
  const element = (props: CardProps) => (
    <QueryClientProvider client={client}>
      <ClimbersCard
        climbUuid="climb-1"
        boardName="kilter"
        angle={40}
        climbGradeId={18}
        isAuthenticated
        viewerHasLogged
        settled
        actions={actions}
        {...props}
      />
    </QueryClientProvider>
  );
  const view = render(element(overrides));
  return { ...view, actions, update: (props: CardProps) => view.rerender(element({ ...overrides, ...props })) };
}
const row = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}, `) });
const kindOf = ({ likeMe, withNotes }: { likeMe?: boolean | null; withNotes?: boolean | null }) => {
  if (likeMe) {
    return 'likeMe';
  }
  return withNotes ? 'withNotes' : 'everyone';
};
const kinds = () => server.inputs.map(kindOf).sort();

beforeEach(() => {
  server = createClimbLogsServer([
    serverLog('Mika', { comment: 'Heel hook on the start jug.', upvotes: 3, commentCount: 2, sharedSends: 61 }),
    serverLog('Tomas', { comment: 'Harder if you are short.' }),
    serverLog('Jonas', { sharedSends: 58 }),
    serverLog('Sofia'),
  ]);
  network.request = server.request as unknown as typeof network.request;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  resetClimbLogsSupportForTests();
  viewer.userId = 'me';
  follows.userIds = [];
  connectivity.snapshot = { effectiveOffline: false, reason: null };
  vote.mutate.mockReset();
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe('the Climbers card', () => {
  it('opens on everybody for a climber who follows nobody', async () => {
    renderCard();
    expect(await row('Mika')).not.toBeNull();
    expect(await row('Tomas')).not.toBeNull();
    expect(screen.getByText('Heel hook on the start jug.')).not.toBeNull();
    expect(screen.getByText('See all 4 climbers')).not.toBeNull();
    // Nothing in the request narrows it to anybody.
    expect(server.inputs.every((input) => input.excludeFollowed === undefined && input.angle === undefined)).toBe(true);
  });

  it('shows the same people, in the same order, to a climber who follows one of them', async () => {
    follows.userIds = ['Tomas'];
    renderCard();
    await row('Mika');
    const listed = screen
      .getAllByRole('button', { name: /Opens the log/ })
      .map((node) => node.getAttribute('aria-label'));
    expect(listed[0]).toMatch(/^Mika/);
    expect(listed[1]).toMatch(/^Tomas, .*Following/);
  });

  it('shows climbers who send what the viewer sends, once each', async () => {
    renderCard();
    expect(await screen.findByText('Climb like you')).not.toBeNull();
    expect(screen.getByRole('button', { name: /^Jonas, 58 shared sends/ })).not.toBeNull();
    // Mika shares more, but is on the card already with a note.
    expect(screen.getAllByRole('button', { name: /^Mika/ })).toHaveLength(1);
  });

  it('says whether a climber with no note is followed, and how it went, on a cell too', async () => {
    follows.userIds = ['Jonas', 'Sofia'];
    server.logs = [serverLog('Jonas', { sharedSends: 58 }), serverLog('Sofia')];
    renderCard();
    // Jonas is on the card as one of the newest logs, with what he shares on the visible line.
    expect(await screen.findByText('58 shared sends · Following')).not.toBeNull();
    expect(screen.getByText('Sent in 2 · 40° · Following')).not.toBeNull();
    expect(
      screen.getByRole('button', { name: /^Jonas, 58 shared sends, Sent in 2 · 40°, Following\. / }),
    ).not.toBeNull();
  });

  it('writes a large count the way the language does', async () => {
    network.request = (async (...args: Parameters<ClimbLogsServer['request']>) => {
      const answer = (await server.request(...args)) as { climbLogs: { climberCount: number } };
      return { climbLogs: { ...answer.climbLogs, climberCount: 2164 } };
    }) as unknown as typeof network.request;
    renderCard();
    expect(await screen.findByText('See all 2,164 climbers')).not.toBeNull();
  });

  it("never lists the viewer's own log, and leaves it out of the count", async () => {
    server.logs = [serverLog('me', { comment: 'My words.' }), ...server.logs];
    renderCard();
    expect(await screen.findByText('See all 4 climbers')).not.toBeNull();
    expect(screen.queryByText('My words.')).toBeNull();
  });

  it('says so when nobody has written anything, and shows who logged it', async () => {
    server.logs = [serverLog('Sofia'), serverLog('Ben')];
    renderCard();
    expect(await screen.findByText("Nobody's said how it climbs yet.")).not.toBeNull();
    expect(await row('Sofia')).not.toBeNull();
  });

  it('says so when nobody else has logged it', async () => {
    server.logs = [];
    renderCard();
    expect(await screen.findByText('No logs to show here yet.')).not.toBeNull();
  });

  it('asks three things at once, and only once the climb has settled', async () => {
    const view = renderCard({ settled: false });
    await act(async () => {});
    expect(server.inputs).toEqual([]);

    view.update({ settled: true });
    await row('Mika');
    expect(kinds()).toEqual(['everyone', 'likeMe', 'withNotes']);
  });

  it('opens the thread from the row and from the reply button, and says it was the card', async () => {
    const { actions } = renderCard();
    fireEvent.click(await row('Mika'));
    fireEvent.click(screen.getAllByRole('button', { name: /^Open comments/ })[0]);
    // With the climb the row was drawn for, whatever uuid the log was saved under.
    expect(
      actions.onOpenThread.mock.calls.map(([log, surface, drawnFor]) => [
        (log as { uuid: string }).uuid,
        surface,
        drawnFor,
      ]),
    ).toEqual([
      ['log-Mika', 'card', 'climb-1'],
      ['log-Mika', 'card', 'climb-1'],
    ]);
    expect(actions.onOpenProfile).not.toHaveBeenCalled();
  });

  it('likes the log it stands under', async () => {
    renderCard();
    await row('Mika');
    fireEvent.click(screen.getAllByRole('button', { name: /^Like, / })[0]);
    expect(vote.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ entityType: 'tick', entityId: 'log-Mika', wantVoted: true }),
      expect.anything(),
    );
  });

  it('keeps its rows when only the ranking fails', async () => {
    server.failing = (input) => input.likeMe === true;
    renderCard();
    expect(await row('Mika')).not.toBeNull();
    expect(screen.queryByText('Climb like you')).toBeNull();
    expect(screen.queryByText('Retry')).toBeNull();
  });

  it('falls back to the notes among the newest logs when the notes read fails', async () => {
    server.failing = (input) => input.withNotes === true;
    renderCard();
    expect(await screen.findByText('Heel hook on the start jug.')).not.toBeNull();
  });
});

describe('the Climbers card on a server from before likes and replies', () => {
  beforeEach(() => {
    server.social = false;
    server.logs = server.logs.map(
      ({ upvotes: _upvotes, userVote: _userVote, commentCount: _comments, sharedSends: _shared, ...older }) => older,
    );
  });

  it('shows the logs, with no like, reply, count or ranking', async () => {
    const { actions } = renderCard();
    const mika = await row('Mika');
    expect(screen.queryByRole('button', { name: /^Like|Open comments/ })).toBeNull();
    expect(screen.queryByText('Climb like you')).toBeNull();
    expect(screen.getByText('See all climbers')).not.toBeNull();
    // With no thread to open, the row leads to the climber.
    fireEvent.click(mika);
    expect(actions.onOpenProfile).toHaveBeenCalledWith('Mika');
    expect(actions.onOpenThread).not.toHaveBeenCalled();
  });

  it('is not sent the refused document again on the next climb', async () => {
    const view = renderCard();
    await row('Mika');
    const refusedSoFar = server.documents.filter((document) => document === GET_CLIMB_LOGS).length;
    view.update({ climbUuid: 'climb-2' });
    await waitFor(() => expect(server.inputs.some((input) => input.climbUuid === 'climb-2')).toBe(true));
    await row('Mika');
    expect(server.documents.filter((document) => document === GET_CLIMB_LOGS)).toHaveLength(refusedSoFar);
  });
});

describe('the Climbers card on a server with no climbLogs query', () => {
  it('never says nobody has logged the climb', async () => {
    server.known = false;
    const view = renderCard();
    await waitFor(() => expect(climbLogsSupport()).toBe('none'));
    await act(async () => {});
    expect(screen.queryByText('No logs to show here yet.')).toBeNull();

    // The same climb again once the answer has expired: the page it left behind says nothing either.
    resetClimbLogsSupportForTests();
    view.update({ angle: 45 });
    expect(screen.queryByText('No logs to show here yet.')).toBeNull();
  });
});

describe('the Climbers card signed out', () => {
  beforeEach(() => {
    viewer.userId = undefined;
  });

  it('offers sign-in without asking for rows, notes or rankings', () => {
    const { actions } = renderCard({ isAuthenticated: false, viewerHasLogged: false });
    expect(kinds()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to see climbers' }));
    expect(actions.onSignIn).toHaveBeenCalledOnce();
    expect(vote.mutate).not.toHaveBeenCalled();
  });
});

describe('the Climbers card on a spray wall', () => {
  it('gives an anonymous climber a note and nothing to tap', async () => {
    server.logs = [
      serverLog('made-up-id', { userDisplayName: null, comment: 'Left foot first.' }),
      serverLog('Ben', { comment: 'Match the lip.' }),
    ];
    renderCard({ boardName: 'spray' });
    expect(await screen.findByText('Left foot first.')).not.toBeNull();
    // Ben has a row, a heart and a reply button. The anonymous log has none of them.
    expect(screen.getAllByRole('button', { name: /Opens the log/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /^Like, / })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /^Open comments/ })).toHaveLength(1);
    expect(kinds()).not.toContain('likeMe');
  });

  it("does not show an earlier answer when nobody can be asked who may see the wall's logs", async () => {
    const view = renderCard({ boardName: 'spray' });
    await screen.findByText('Heel hook on the start jug.');
    connectivity.snapshot = { effectiveOffline: true, reason: 'device_offline' };
    view.update({ boardName: 'spray', angle: 45 });
    expect(screen.queryByText('Heel hook on the start jug.')).toBeNull();
    expect(screen.getByText(/saved on your phone/)).not.toBeNull();
  });
});

describe('the Climbers card with no answer', () => {
  it('shows the server delay when a reader needs to wait', async () => {
    network.request = vi.fn().mockRejectedValue({
      response: { errors: [{ extensions: { code: 'RATE_LIMITED', retryAfterSeconds: 17 } }] },
    });
    renderCard();
    expect(await screen.findByText('Too many attempts. Try again in 17 s.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('says the request failed and tries again when asked', async () => {
    server.failing = () => true;
    renderCard();
    const retry = await screen.findByRole('button', { name: 'Try again' });
    server.failing = () => false;
    fireEvent.click(retry);
    expect(await row('Mika')).not.toBeNull();
  });
});
