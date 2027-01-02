import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { UserBoard } from '@boardsesh/shared-schema';

const server = vi.hoisted(() => ({ search: vi.fn(), request: vi.fn() }));
vi.mock('../../graphql/search-boards-request', () => ({ requestSearchBoards: server.search }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: server.request }) }));
vi.mock('../../../hooks/use-board-visibility', () => ({ useIsBoardConfigVisible: () => () => true }));

import { gpsEvidenceFrom, MAX_GYM_LISTS, requestSurroundings } from '../arrival-gyms';
import { GYM_B, NO_GYM, testBoard } from './arrival-test-boards';

const here = { latitude: 51.5136, longitude: -0.1 };
const fix = { ...here, accuracyMeters: 20, ageMs: 0, receivedAtMs: 0 };
const moon = testBoard('moon-b', GYM_B, { boardType: 'moonboard' });
const hiddenPlace = testBoard('hidden-place', GYM_B, { boardType: 'moonboard' });
/** What `gymBoards` gives: no position. */
const asListed = ({ latitude: _latitude, longitude: _longitude, ...board }: UserBoard) => board;

const find = (signal = new AbortController().signal) => requestSurroundings(new QueryClient(), here, signal);
const finds = (boards: UserBoard[], hasMore = false) =>
  server.search.mockResolvedValue({ searchBoards: { boards, hasMore, totalCount: boards.length } });
const lists = (boards: unknown[]) => server.request.mockResolvedValue({ gymBoards: boards });

beforeEach(() => {
  server.search.mockReset();
  server.request.mockReset();
  lists([]);
});

describe('requestSurroundings', () => {
  it('asks for 150 m around, and for nothing about the climber or the box', async () => {
    finds([]);
    await find();
    expect(server.search.mock.calls[0]?.[0]).toEqual({ ...here, radiusKm: 0.15, limit: 50 });
    expect(server.request).not.toHaveBeenCalled();
  });

  it('adds a board the search left out, with the gym’s position', async () => {
    finds([moon]);
    lists([asListed(moon), asListed(hiddenPlace)]);
    const { gyms } = await find();
    expect(gyms).toMatchObject([{ gymUuid: 'gym-b', isFullList: true }]);
    expect(gyms[0]?.boards.map((board) => [board.uuid, board.latitude])).toEqual([
      ['moon-b', GYM_B.latitude],
      ['hidden-place', GYM_B.latitude],
    ]);
  });

  it.each([
    ['fails', () => server.request.mockRejectedValue(new Error('503'))],
    ['may not be read, which answers with nothing', () => lists([])],
    ['lacks a board the search found', () => lists([asListed(hiddenPlace)])],
  ])('does not call a list whole that %s, and keeps what the search found', async (_name, arrange) => {
    finds([moon]);
    arrange();
    const { gyms } = await find();
    expect(gyms[0]?.isFullList).toBe(false);
    expect(gyms[0]?.boards).toContainEqual(moon);
  });

  it('calls no list whole when the search had more to give', async () => {
    finds([moon], true);
    lists([asListed(moon)]);
    expect((await find()).gyms[0]?.isFullList).toBe(false);
  });

  it('reads the nearest few gyms’ lists and trusts no other', async () => {
    const boards = Array.from({ length: MAX_GYM_LISTS + 1 }, (_, index) =>
      testBoard(`m${index}`, { ...GYM_B, gymUuid: `gym-${index}` }),
    );
    finds(boards);
    server.request.mockImplementation(async (_document: string, { gymUuid }: { gymUuid: string }) => ({
      gymBoards: boards.filter((board) => board.gymUuid === gymUuid).map(asListed),
    }));
    const { gyms } = await find();
    expect(server.request).toHaveBeenCalledTimes(MAX_GYM_LISTS);
    expect(gyms.map((gym) => gym.isFullList)).toEqual([true, true, true, true, false]);
  });

  it('asks for no list once called off', async () => {
    const controller = new AbortController();
    server.search.mockImplementation(async () => {
      controller.abort();
      return { searchBoards: { boards: [moon], hasMore: false } };
    });
    await find(controller.signal);
    expect(server.request).not.toHaveBeenCalled();
  });
});

describe('gpsEvidenceFrom', () => {
  const gyms = [{ ...GYM_B, boards: [moon], isFullList: true }];
  const visible = () => true;

  it('counts a private board of the climber’s own at the gym', () => {
    const privateMoon = testBoard('private-moon', GYM_B, { boardType: 'moonboard', isPublic: false });
    const evidence = gpsEvidenceFrom({ gyms, gymless: [] }, fix, [moon, privateMoon], visible);
    expect(evidence.gyms[0]?.boards).toEqual([moon, privateMoon]);
    expect(evidence.otherBoards).toEqual([]);
  });

  it('knows a home wall in reach, and leaves out one further off or with no position', () => {
    const atHome = testBoard('home', { ...NO_GYM, ...here });
    const faraway = testBoard('far', { ...NO_GYM, latitude: 51.6, longitude: -0.1 });
    const unplaced = testBoard('unplaced', NO_GYM);
    const evidence = gpsEvidenceFrom({ gyms, gymless: [] }, fix, [atHome, faraway, unplaced], visible);
    expect(evidence.otherBoards).toEqual([atHome]);
  });

  it('measures from where the climber is now', () => {
    const evidence = gpsEvidenceFrom({ gyms, gymless: [] }, { ...fix, latitude: 51.5155 }, [], visible);
    expect(evidence.gyms[0]?.distanceMeters).toBeGreaterThan(200);
  });
});
