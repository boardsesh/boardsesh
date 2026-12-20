/// <reference types="node" />

import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import {
  armOwnedControllerReply,
  disposeOwnedControllerReplies,
  type OwnedControllerControl,
  type OwnedControllerReply,
} from '../../packages/web/e2e/browser-session/owned-controller-reply';
import { OwnedControllerHolds } from '../../packages/web/e2e/browser-session/owned-response-holds';
import type { EdgeOwnedRequestReservation } from '../../packages/web/partner-oauth-e2e/edge';

type Page = Parameters<typeof armOwnedControllerReply>[0];
type Route = Parameters<Parameters<Page['route']>[1]>[0];

const target = { host: 'www.boardsesh.test', method: 'DELETE', path: '/api/internal/controllers' };

function accepted(reservation: EdgeOwnedRequestReservation | undefined) {
  if (!reservation?.accepted) {
    throw new Error('Expected an owned request reservation.');
  }
  return reservation.response;
}

describe('owned WWW controller response holds', () => {
  it('requires arrival, upstream 200, release and wire finish in that order', async () => {
    const holds = new OwnedControllerHolds();
    const lease = holds.arm();
    expect(holds.status(lease.id)).toEqual({ state: 'armed', failure: null });
    const request = accepted(holds.reserve(target, lease.tag));
    expect(holds.status(lease.id)).toEqual({ state: 'claimed', failure: null });
    let gateOpened = false;
    const gate = request.answered(200).then(() => {
      gateOpened = true;
    });
    await Promise.resolve();
    expect(gateOpened).toBe(false);
    expect(holds.status(lease.id)).toEqual({ state: 'holding', failure: null });
    expect(holds.release(lease.id)).toBe('released');
    await gate;
    expect(holds.status(lease.id)).toEqual({ state: 'releasing', failure: null });
    request.finished();
    expect(holds.status(lease.id)).toEqual({ state: 'wire-finished', failure: null });
    expect(holds.release(lease.id)).toBe('released');
  });

  it('pins a late first response while another attempt is armed', async () => {
    const holds = new OwnedControllerHolds();
    const first = holds.arm();
    const firstRequest = accepted(holds.reserve(target, first.tag));
    const second = holds.arm();
    const firstGate = firstRequest.answered(200);
    expect(holds.status(first.id)?.state).toBe('holding');
    expect(holds.status(second.id)?.state).toBe('armed');
    holds.release(first.id);
    await firstGate;
    firstRequest.finished();
    expect(holds.status(second.id)?.state).toBe('armed');
    expect(first.id).not.toBe(second.id);
    expect(first.tag).not.toBe(second.tag);
  });

  it.each([undefined, '', 'unknown', 'x'.repeat(32), ['x'.repeat(32)]])(
    'rejects unknown or malformed tags: %s',
    (tag) => {
      const holds = new OwnedControllerHolds();
      const lease = holds.arm();
      const reservation = holds.reserve(target, tag);
      if (tag === undefined) {
        expect(reservation).toBeUndefined();
      } else {
        expect(reservation).toEqual({ accepted: false });
      }
      expect(holds.status(lease.id)?.state).toBe('armed');
    },
  );

  it.each([
    { ...target, host: 'app.boardsesh.test' },
    { ...target, method: 'POST' },
    { ...target, path: '/api/internal/controllers/other' },
  ])('rejects a known tag on the wrong target', (request) => {
    const holds = new OwnedControllerHolds();
    const lease = holds.arm();
    expect(holds.reserve(request, lease.tag)).toEqual({ accepted: false });
    expect(holds.status(lease.id)).toEqual({ state: 'failed', failure: 'wrong-target' });
  });

  it.each(['claimed', 'holding', 'releasing', 'wire-finished'] as const)(
    'rejects a duplicate request while %s',
    async (phase) => {
      const holds = new OwnedControllerHolds();
      const lease = holds.arm();
      const request = accepted(holds.reserve(target, lease.tag));
      if (phase !== 'claimed') {
        const gate = request.answered(200);
        if (phase === 'releasing' || phase === 'wire-finished') {
          holds.release(lease.id);
          await gate;
        }
        if (phase === 'wire-finished') {
          request.finished();
        }
      }
      expect(holds.reserve(target, lease.tag)).toEqual({ accepted: false });
      expect(holds.status(lease.id)).toEqual({ state: 'failed', failure: 'duplicate-request' });
      request.finished();
      expect(holds.status(lease.id)?.state).toBe('failed');
    },
  );

  it.each(['armed', 'claimed'] as const)('rejects early release while %s', (phase) => {
    const holds = new OwnedControllerHolds();
    const lease = holds.arm();
    if (phase === 'claimed') {
      holds.reserve(target, lease.tag);
    }
    expect(holds.release(lease.id)).toBe('failed');
    expect(holds.status(lease.id)).toEqual({ state: 'failed', failure: 'early-release' });
  });

  it('does not count a non-200 as holding and opens only cleanup', async () => {
    const holds = new OwnedControllerHolds();
    const lease = holds.arm();
    const request = accepted(holds.reserve(target, lease.tag));
    await request.answered(503);
    expect(holds.status(lease.id)).toEqual({ state: 'failed', failure: 'upstream-status' });
    expect(holds.release(lease.id)).toBe('failed');
    request.finished();
    expect(holds.status(lease.id)?.failure).toBe('upstream-status');
  });

  it.each(['request-aborted', 'response-closed', 'upstream-error'] as const)(
    'retains %s after release and finish',
    async (failure) => {
      const holds = new OwnedControllerHolds();
      const lease = holds.arm();
      const request = accepted(holds.reserve(target, lease.tag));
      const gate = request.answered(200);
      request.failed(failure);
      await gate;
      holds.release(lease.id);
      request.failed('response-error');
      request.finished();
      expect(holds.status(lease.id)).toEqual({ state: 'failed', failure });
    },
  );

  it('cancels only its lease and never accepts a closed tag again', async () => {
    const holds = new OwnedControllerHolds();
    const first = holds.arm();
    const second = holds.arm();
    const request = accepted(holds.reserve(target, first.tag));
    const gate = request.answered(200);
    expect(holds.cancel(first.id)).toBe(true);
    await gate;
    request.finished();
    expect(holds.status(first.id)).toBeUndefined();
    expect(holds.reserve(target, first.tag)).toEqual({ accepted: false });
    expect(holds.status(second.id)?.state).toBe('armed');
    holds.cancelAll();
    expect(holds.size).toBe(0);
    expect(holds.cancel(first.id)).toBe(false);
  });
});

class CleanupPage extends EventEmitter {
  routeFailure: Error | undefined;
  unrouteFailure: Error | undefined;
  handler: ((route: Route) => Promise<void>) | undefined;

  isClosed(): boolean {
    return false;
  }

  async route(_pattern: unknown, handler: (route: Route) => Promise<void>): Promise<void> {
    if (this.routeFailure) {
      throw this.routeFailure;
    }
    this.handler = handler;
  }

  async unroute(): Promise<void> {
    if (this.unrouteFailure) {
      throw this.unrouteFailure;
    }
    this.handler = undefined;
  }
}

function cleanupControl(cancelFailure?: Error) {
  let cancellations = 0;
  const control: OwnedControllerControl = async <Result>(path: string) => {
    if (path.endsWith('/cancel')) {
      cancellations += 1;
      if (cancelFailure) {
        throw cancelFailure;
      }
      return { cancelled: true } as Result;
    }
    return { id: 'unit-lease', tag: 'x'.repeat(32) } as Result;
  };
  return { control, cancellations: () => cancellations };
}

describe('owned controller browser cleanup failures', () => {
  it.each(['unroute', 'cancel'] as const)(
    'still cancels and joins an active continuation when %s fails',
    async (failure) => {
      const page = new CleanupPage();
      const cleanupError = new Error(`expected ${failure} failure`);
      if (failure === 'unroute') {
        page.unrouteFailure = cleanupError;
      }
      const controller = cleanupControl(failure === 'cancel' ? cleanupError : undefined);
      const held = await armOwnedControllerReply(page as unknown as Page, controller.control);
      let finishHeaders: (headers: Record<string, string>) => void = () => undefined;
      const headers = new Promise<Record<string, string>>((resolve) => {
        finishHeaders = resolve;
      });
      const routing = page.handler!({
        request: () => ({ method: () => 'DELETE', allHeaders: () => headers }),
        continue: async () => undefined,
      } as unknown as Route);
      let settled = false;
      const disposal = held.dispose().finally(() => {
        settled = true;
      });
      void disposal.catch(() => undefined);
      await expect.poll(controller.cancellations).toBe(1);
      expect(settled).toBe(false);
      finishHeaders({});
      await routing;
      await expect(disposal).rejects.toBe(cleanupError);
      for (const event of ['response', 'requestfinished', 'requestfailed', 'close']) {
        expect(page.listenerCount(event)).toBe(0);
      }
      await expect(held.dispose()).rejects.toBe(cleanupError);
      expect(controller.cancellations()).toBe(1);
    },
  );

  it('preserves both installation and cancellation failures', async () => {
    const page = new CleanupPage();
    const installation = new Error('expected installation failure');
    const cancellation = new Error('expected cancellation failure');
    page.routeFailure = installation;
    const controller = cleanupControl(cancellation);
    const failure = await armOwnedControllerReply(page as unknown as Page, controller.control).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([installation, cancellation]);
    expect(controller.cancellations()).toBe(1);
    expect(page.listenerCount('close')).toBe(0);
  });

  it('attempts every handle after a synchronous dispose failure and retains the test failure', async () => {
    const primary = new Error('original assertion failure');
    const firstCleanup = new Error('first cleanup failure');
    const attempted: number[] = [];
    const replies = [
      {
        dispose: () => {
          attempted.push(1);
          throw firstCleanup;
        },
      },
      {
        dispose: async () => {
          attempted.push(2);
        },
      },
    ] as unknown as OwnedControllerReply[];
    const failure = await disposeOwnedControllerReplies(replies, [primary]).catch((error: unknown) => error);
    expect(attempted).toEqual([1, 2]);
    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([primary, firstCleanup]);
  });

  it('successful cleanup removes only its route and all four listeners', async () => {
    const page = new CleanupPage();
    const unrelated = () => undefined;
    page.on('response', unrelated);
    const controller = cleanupControl();
    const held = await armOwnedControllerReply(page as unknown as Page, controller.control);
    await held.dispose();
    await held.dispose();
    expect(page.handler).toBeUndefined();
    expect(page.listeners('response')).toEqual([unrelated]);
    expect(page.listenerCount('requestfinished')).toBe(0);
    expect(page.listenerCount('requestfailed')).toBe(0);
    expect(page.listenerCount('close')).toBe(0);
    expect(controller.cancellations()).toBe(1);
  });
});
