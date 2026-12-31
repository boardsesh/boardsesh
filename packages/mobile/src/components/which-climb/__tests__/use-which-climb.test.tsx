// @vitest-environment jsdom
import { onlineManager } from '@tanstack/react-query';
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/graphql/client', async () => (await import('./fake-server')).modules.client);
vi.mock(
  '../../../lib/graphql/hooks/use-session-artwork-request',
  async () => (await import('./fake-server')).modules.artwork,
);
vi.mock('../../../lib/graphql/offline-request', async () => (await import('./fake-server')).modules.offlineRequest);
vi.mock('../../../hooks/use-viewer-user-id', async () => (await import('./fake-server')).modules.viewer);
vi.mock('../../../providers/auth-provider', async () => (await import('./fake-server')).modules.auth);
vi.mock('../../../lib/graphql/hooks', async () => (await import('./fake-server')).modules.hooks());
vi.mock('../../../settings/offline-boards', async () => (await import('./fake-server')).modules.offlineBoards);
vi.mock('../../../lib/graphql/use-active-board', async () => (await import('./fake-server')).modules.activeBoard);

import type { VideoTick } from '../../../db/queries/video-ticks-local';
import { createReviewMatcher } from '../../../lib/attempts/match-clips';
import { ask, evidence, near, NOTHING_KNOWN } from './ask-which-climb';
import { resetServer, server } from './fake-server';
import { sent, tried } from './logs-and-boards';

beforeEach(resetServer);
afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
});

describe('useWhichClimb', () => {
  it('has what the phone worked out on top, and their logbook under it', async () => {
    const { result, keys } = ask({ known: near(server.logs[1]) });
    await waitFor(() => expect(result.current.isLoadingMore).toBe(false));
    expect(result.current.state).toBe('ready');
    expect(keys()).toEqual(['closest', 'offer:climb-match', 'logbook', 'log:next', 'log:morning']);
  });

  it('offers more climbs from the filmed day and board before the latest logs on another layout', async () => {
    const filmedMs = new Date(2022, 0, 21, 20, 56).getTime();
    const log = (uuid: string, minutes: number, changes: Partial<VideoTick> = {}): VideoTick => ({
      uuid,
      climbUuid: uuid,
      climbName: uuid,
      boardType: 'kilter',
      boardId: 42,
      layoutId: 1,
      angle: 35,
      isMirror: false,
      status: 'send',
      climbedAt: new Date(filmedMs + minutes * 60_000).toISOString(),
      ...changes,
    });
    const ticks = [
      log('closest', 148),
      log('same climb', 150, { climbUuid: 'closest' }),
      log('another layout', 151, { layoutId: 2 }),
      log('another board', 152, { boardId: 43 }),
      log('another brand', 153, { boardType: 'tension' }),
      log('unnamed', 154, { climbName: null }),
      log('before', -158, { status: 'attempt' }),
      log('later', 164),
      log('morning', -13 * 60),
    ];
    const { matches } = createReviewMatcher(ticks, [])([{ id: 'clip', filmedMs, durationMs: 20_000 }]);
    const match = matches.get('clip')!;
    expect(match).toMatchObject({ suggested: null, candidates: [], nearest: { project: { tickUuid: 'closest' } } });
    server.logs = [sent('homewall', 1, { layoutId: 2 })];
    const known = { ...NOTHING_KNOWN, match, filmedMs };
    const { keys, rerender } = ask({ known });
    await waitFor(() => expect(keys()).toContain('log:homewall'));
    expect(keys()).toEqual(['closest', 'offer:closest', 'offer:before', 'offer:later', 'logbook', 'log:homewall']);

    // A partial logbook can have the day's logs without knowing which was closest.
    rerender({ known: { ...known, match: { ...match, nearest: undefined } } });
    expect(keys()).toEqual(['logbook', 'log:homewall']);
  });

  it('offers what they only tried as well', async () => {
    server.logs = [sent('match', 1), tried('morning', -6)];
    const { keys } = ask();
    await waitFor(() => expect(keys()).toEqual(['logbook', 'log:match', 'log:morning']));
  });

  it('asks the server for their logbook, and never by a time', async () => {
    const { result } = ask({ known: near(server.logs[1]) });
    await waitFor(() => expect(result.current.isLoadingMore).toBe(false));
    expect(server.feed).toEqual([expect.not.objectContaining({ fromDate: expect.anything() })]);
    expect(Object.keys(server.feed[0]).filter((key) => /date|time/i.test(key))).toEqual([]);
  });

  it('has what was lit lately before their logbook, and what they logged lately only in it', async () => {
    const recent = [evidence(sent('lit', 0), true), { ...evidence(server.logs[1]) }];
    const { keys } = ask({ known: { ...NOTHING_KNOWN, recent } });
    await waitFor(() =>
      expect(keys()).toEqual(['recent', 'offer:climb-lit', 'logbook', 'log:next', 'log:match', 'log:morning']),
    );
  });

  it('has everything recent that the phone knows of when their logbook can’t come', async () => {
    onlineManager.setOnline(false);
    server.onFeed = async () => {
      throw new Error('No signal');
    };
    const recent = [evidence(sent('lit', 0), true), evidence(server.logs[1])];
    const { result, keys } = ask({ known: { ...NOTHING_KNOWN, recent }, isOffline: true });
    await waitFor(() => expect(keys()).toEqual(['recent', 'offer:climb-lit', 'offer:climb-match']));
    // Nothing to try again before there is a signal.
    expect([result.current.state, result.current.hasFailed]).toEqual(['ready', false]);
  });

  it('goes on past a page that is all tries on a climb it already has', async () => {
    const tries = Array.from({ length: 40 }, (_none, hour) => tried(`try-${hour}`, -hour, { climbUuid: 'same' }));
    server.logs = [...tries, sent('older', -100)];
    const { result, keys } = ask();
    await waitFor(() => expect(keys()).toEqual(['logbook', 'log:try-0']));
    const { items } = result.current;
    act(() => result.current.onEndReached());
    // No new row, but a new list: that is what makes FlashList ask for the page after it.
    await waitFor(() => expect(result.current.items).not.toBe(items));
    expect(keys()).toEqual(['logbook', 'log:try-0']);
    act(() => result.current.onEndReached());
    await waitFor(() => expect(keys()).toEqual(['logbook', 'log:try-0', 'log:older']));
    expect(server.feed.map(({ offset }) => offset)).toEqual([0, 20, 40]);
  });

  it('has a climb once that they tried and then sent, and shows the send', async () => {
    const on = { climbUuid: 'same' };
    server.logs = [tried('first', 0.1, on), sent('top', 0.5, on), tried('again', 0.6, on), sent('next', 3)];
    const { keys } = ask();
    await waitFor(() => expect(keys()).toEqual(['logbook', 'log:next', 'log:top']));
  });

  it('holds their logbook back until the phone is done, so no row moves under a finger', async () => {
    const { result, rerender, keys } = ask({ known: { ...NOTHING_KNOWN, isMatching: true } });
    await waitFor(() => expect(server.feed).toHaveLength(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect([result.current.state, keys()]).toEqual(['loading', []]);
    rerender({ known: near(server.logs[1]) });
    expect(keys()).toEqual(['closest', 'offer:climb-match', 'logbook', 'log:next', 'log:morning']);
  });

  it('leaves the rows where they are when more videos come in and it goes over the logbook again', async () => {
    const { rerender, keys } = ask({ known: near(server.logs[1]) });
    const all = ['closest', 'offer:climb-match', 'logbook', 'log:next', 'log:morning'];
    await waitFor(() => expect(keys()).toEqual(all));
    rerender({ known: { ...near(server.logs[1]), isMatching: true } });
    expect(keys()).toEqual(all);
  });

  it('keeps what a shared video had on top while the phone goes over the logbook again', async () => {
    const { rerender, keys } = ask({ known: near(server.logs[1]) });
    const all = ['closest', 'offer:climb-match', 'logbook', 'log:next', 'log:morning'];
    await waitFor(() => expect(keys()).toEqual(all));
    // The signal is back, and half a logbook says nothing about a shared video.
    rerender({ known: { ...NOTHING_KNOWN, isMatching: true } });
    expect(keys()).toEqual(all);
    rerender({ known: near(server.logs[2]) });
    expect(keys()).toEqual(['closest', 'offer:climb-next', 'logbook', 'log:match', 'log:morning']);
  });

  it('keeps the climb of the video before it when another one lands in between', async () => {
    const [morning, match, next] = server.logs.map((log) => evidence(log).project);
    const { rerender, keys } = ask({ known: { ...near(server.logs[1]), previous: morning } });
    const all = [
      'closest',
      `offer:${match.climbUuid}`,
      'previous',
      `offer:${morning.climbUuid}`,
      'logbook',
      'log:next',
    ];
    await waitFor(() => expect(keys()).toEqual(all));
    rerender({ known: { ...near(server.logs[1]), previous: next } });
    expect(keys()).toEqual(all);
    rerender({ known: { ...near(server.logs[1]), previous: null } });
    expect(keys()).toEqual(all);
  });

  it('puts nothing over what a search found when the phone is done, until they search for something else', async () => {
    const { rerender, keys } = ask({ known: { ...NOTHING_KNOWN, isMatching: true }, name: 'match' });
    await waitFor(() => expect(keys()).toEqual(['logbook', 'log:match']));
    const known = near(server.logs[1]);
    rerender({ known, name: 'match' });
    expect(keys()).toEqual(['logbook', 'log:match']);
    rerender({ known, name: '' });
    await waitFor(() => expect(keys()).toEqual(['closest', 'offer:climb-match', 'logbook', 'log:next', 'log:morning']));
    rerender({ known, name: 'match' });
    await waitFor(() => expect(keys()).toEqual(['closest', 'offer:climb-match']));
  });

  it('finds a climb by its name while the phone is still working out the rest', async () => {
    server.climbs = () => ({ climbs: [{ uuid: 'found' }], hasMore: false });
    const { keys } = ask({ known: { ...NOTHING_KNOWN, isMatching: true }, name: 'match' });
    await waitFor(() => expect(keys()).toContain('log:match'));
    await waitFor(() => expect(keys().some((key) => key.endsWith(':found'))).toBe(true));
  });

  it('already has what is certain, with a spinner under it', async () => {
    const { current, known } = {
      current: evidence(server.logs[1]).project,
      known: { ...NOTHING_KNOWN, isMatching: true },
    };
    const { result, keys } = ask({ known: { ...known, current } });
    expect(keys()).toEqual(['offer:climb-match']);
    expect([result.current.state, result.current.isLoadingMore]).toEqual(['ready', true]);
  });

  it('says that the rest did not come, under what the phone knows', async () => {
    server.onFeed = async () => {
      throw new Error('What');
    };
    const { result, keys } = ask({ known: near(server.logs[1]) });
    await waitFor(() => expect(result.current.hasFailed).toBe(true));
    expect(keys()).toEqual(['closest', 'offer:climb-match']);
    server.onFeed = async () => {};
    act(() => result.current.onRetry());
    await waitFor(() => expect(keys()).toContain('log:next'));
    expect(result.current.hasFailed).toBe(false);
  });

  it('does not say "nothing logged" when it could not ask', async () => {
    server.onFeed = async () => {
      throw new Error('What');
    };
    const { result } = ask();
    await waitFor(() => expect(result.current.state).toBe('failed'));
    server.onFeed = async () => {};
    act(() => result.current.onRetry());
    await waitFor(() => expect(result.current.items).toHaveLength(4));
  });

  it('says the same without a signal, when the question waits instead of failing', async () => {
    onlineManager.setOnline(false);
    server.onFeed = async () => {
      throw new Error('No signal');
    };
    const { result } = ask({ isOffline: true });
    await waitFor(() => expect(result.current.state).toBe('failed'));
  });

  it('is ready with nothing in it for somebody who has logged nothing', async () => {
    server.logs = [];
    const { result, keys } = ask();
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(keys()).toEqual([]);
  });

  it('says that they need a board first when they have none, and logged nothing either', async () => {
    Object.assign(server, { logs: [], boards: [] });
    const { result, rerender } = ask();
    await waitFor(() => expect(result.current.state).toBe('no-boards'));
    rerender({ name: 'match' });
    await waitFor(() => expect(server.feed.at(-1)?.climbName).toBe('match'));
    await waitFor(() => expect(result.current.state).toBe('no-boards'));
    expect(server.searched).toEqual([]);
  });

  it('still has the logbook of somebody who has no board', async () => {
    server.boards = [];
    const { result } = ask();
    await waitFor(() => expect(result.current.items).toHaveLength(4));
    expect(result.current.state).toBe('ready');
  });
});
