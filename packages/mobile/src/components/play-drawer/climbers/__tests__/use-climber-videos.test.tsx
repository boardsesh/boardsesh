// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { asked } = vi.hoisted(() => ({ asked: vi.fn() }));
vi.mock('../../../climb-videos/ClimbLogVideos', () => ({ ClimbLogVideos: () => null }));
vi.mock('../../../climb-videos/use-log-videos', () => ({
  useVideosByLog: (_board: string, _climb: string, enabled: boolean) => {
    asked(enabled);
    return { byLog: new Map([['log-kim', [{ id: 'one' }]]]), isAnswered: true };
  },
}));

import { toClimberEntry, type ClimberLog } from '../climber-log-model';
import { useClimberVideos } from '../use-climber-videos';
import { serverLog } from './helpers/climb-logs-server';

const on = (boardName: string, enabled = true, climbUuid: string | null = 'climb-1') =>
  renderHook(() => useClimberVideos({ boardName, climbUuid, enabled })).result.current;
const entry = (log: ClimberLog, boardName: string) =>
  toClimberEntry(log, { boardName, followedUserIds: new Set(), sharedSendsByUser: new Map() });

beforeEach(() => asked.mockClear());
afterEach(cleanup);

it('puts the videos on the log they belong to', () => {
  const { hasVideo, renderVideos } = on('kilter');
  expect([hasVideo(serverLog('kim')), hasVideo(serverLog('alex'))]).toEqual([true, false]);
  expect(renderVideos(entry(serverLog('kim'), 'kilter'))).toMatchObject({
    props: { logUuid: 'log-kim', climberId: 'kim' },
  });
  expect(renderVideos(entry(serverLog('alex'), 'kilter'))).toBeNull();
});

it('never shows a video next to a climber who goes unnamed on a wall, not even if the server says which', () => {
  const unnamed = serverLog('kim', { userDisplayName: null });
  const { hasVideo, renderVideos } = on('spray');
  expect(hasVideo(unnamed)).toBe(false);
  expect(renderVideos(entry(unnamed, 'spray'))).toBeNull();
});

it('asks for nothing before the list is open on a climb', () => {
  on('kilter', false);
  on('kilter', true, null);
  expect(asked.mock.calls).toEqual([[false], [false]]);
});
