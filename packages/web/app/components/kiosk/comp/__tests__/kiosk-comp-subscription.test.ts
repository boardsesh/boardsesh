import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { buildCompScreenFixture } from '@boardsesh/kiosk/comp-fixtures';
import type { Client } from '@/app/lib/realtime/graphql-client';

type CapturedSink = {
  next: (data: { boardComp: unknown }) => void;
  error: (error: unknown) => void;
  complete: () => void;
};

const sinks: CapturedSink[] = [];
const unsubscribes: Array<ReturnType<typeof vi.fn>> = [];

vi.mock('@/app/lib/realtime/graphql-client', () => ({
  subscribe: vi.fn((_client: unknown, _operation: unknown, sink: CapturedSink) => {
    sinks.push(sink);
    const unsubscribe = vi.fn();
    unsubscribes.push(unsubscribe);
    return unsubscribe;
  }),
}));

import {
  KIOSK_COMP_RESEED_WHILE_IDLE_MS,
  KIOSK_COMP_RETRY_AFTER_COMPLETE_MS,
  KIOSK_COMP_RETRY_AFTER_ERROR_MS,
  subscribeKioskBoardComp,
  type KioskCompFeedEntry,
} from '../kiosk-comp-subscription';

const client = {} as Client;

describe('subscribeKioskBoardComp', () => {
  beforeEach(() => {
    sinks.length = 0;
    unsubscribes.length = 0;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('measures the server clock offset on every snapshot', () => {
    const entries: KioskCompFeedEntry[] = [];
    const snapshot = { ...buildCompScreenFixture('climb-live').snapshot, serverTime: '2026-12-12T16:00:02.000Z' };
    subscribeKioskBoardComp(
      client,
      'wall-a',
      (entry) => entries.push(entry),
      () => Date.parse('2026-12-12T16:00:00.000Z'),
    );
    sinks[0].next({ boardComp: snapshot });
    sinks[0].next({ boardComp: null });
    expect(entries.map((entry) => [entry.snapshot?.phase ?? null, entry.clockOffsetMs])).toEqual([
      ['live', 2_000],
      [null, 0],
    ]);
  });

  it('falls back to no comp when the stream errors, then subscribes again', () => {
    const entries: KioskCompFeedEntry[] = [];
    subscribeKioskBoardComp(client, 'wall-a', (entry) => entries.push(entry));
    sinks[0].next({ boardComp: buildCompScreenFixture('climb-live').snapshot });
    sinks[0].error(new Error('socket gone'));
    expect(entries.at(-1)?.snapshot).toBeNull();
    expect(unsubscribes[0]).toHaveBeenCalled();
    vi.advanceTimersByTime(KIOSK_COMP_RETRY_AFTER_ERROR_MS - 1);
    expect(sinks).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sinks).toHaveLength(2);
  });

  it('tries a completed stream again after the longer wait', () => {
    subscribeKioskBoardComp(client, 'wall-a', () => {});
    sinks[0].next({ boardComp: null });
    sinks[0].complete();
    vi.advanceTimersByTime(KIOSK_COMP_RETRY_AFTER_ERROR_MS);
    expect(sinks).toHaveLength(1);
    vi.advanceTimersByTime(KIOSK_COMP_RETRY_AFTER_COMPLETE_MS);
    expect(sinks).toHaveLength(2);
  });

  it('reads the board again every 15 minutes while no comp is running, without blanking the screen', () => {
    const entries: KioskCompFeedEntry[] = [];
    subscribeKioskBoardComp(client, 'wall-a', (entry) => entries.push(entry));
    sinks[0].next({ boardComp: buildCompScreenFixture('lead-up').snapshot });
    vi.advanceTimersByTime(KIOSK_COMP_RESEED_WHILE_IDLE_MS);
    expect(unsubscribes[0]).toHaveBeenCalled();
    expect(sinks).toHaveLength(2);
    expect(entries.map((entry) => entry.snapshot?.phase ?? null)).toEqual(['upcoming']);
    // graphql-ws completes the stream we closed a tick later: the new one stays open.
    sinks[0].complete();
    expect(unsubscribes[1]).not.toHaveBeenCalled();
    vi.advanceTimersByTime(KIOSK_COMP_RETRY_AFTER_COMPLETE_MS);
    expect(sinks).toHaveLength(2);
  });

  it('leaves the stream of a running comp alone', () => {
    subscribeKioskBoardComp(client, 'wall-a', () => {});
    sinks[0].next({ boardComp: null });
    sinks[0].next({ boardComp: buildCompScreenFixture('climb-live').snapshot });
    vi.advanceTimersByTime(KIOSK_COMP_RESEED_WHILE_IDLE_MS * 2);
    expect(sinks).toHaveLength(1);
    expect(unsubscribes[0]).not.toHaveBeenCalled();
  });

  it('stops for good: no retry after stop', () => {
    const stop = subscribeKioskBoardComp(client, 'wall-a', () => {});
    sinks[0].error(new Error('socket gone'));
    stop();
    vi.advanceTimersByTime(KIOSK_COMP_RETRY_AFTER_COMPLETE_MS);
    expect(sinks).toHaveLength(1);
  });
});
