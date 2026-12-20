import { randomBytes, randomUUID } from 'node:crypto';
import type {
  EdgeOwnedRequestReservation,
  EdgeOwnedResponseFailure,
  EdgeRequestObservation,
} from '../../partner-oauth-e2e/edge';
import { WWW_HOST } from './stack';

export type OwnedControllerHoldState = 'armed' | 'claimed' | 'holding' | 'releasing' | 'wire-finished' | 'failed';
export type OwnedControllerHoldFailure =
  | EdgeOwnedResponseFailure
  | 'duplicate-request'
  | 'wrong-target'
  | 'upstream-status'
  | 'early-release'
  | 'cancelled';

/** Safe control-plane evidence: no headers, request bodies, or credentials. */
export interface OwnedControllerHoldStatus {
  state: OwnedControllerHoldState;
  failure: OwnedControllerHoldFailure | null;
}

interface ControllerHold {
  readonly tag: string;
  state: OwnedControllerHoldState;
  failure: OwnedControllerHoldFailure | null;
  readonly gate: Promise<void>;
  openGate(): void;
}

/** One immutable lease for one original WWW controller DELETE, reserved on arrival. */
export class OwnedControllerHolds {
  private readonly holds = new Map<string, ControllerHold>();
  private readonly byTag = new Map<string, ControllerHold>();
  private readonly usedTags = new Set<string>();

  arm(): { id: string; tag: string } {
    let tag: string;
    do {
      tag = randomBytes(24).toString('base64url');
    } while (this.usedTags.has(tag));
    this.usedTags.add(tag);
    let openGate: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    const hold: ControllerHold = { tag, state: 'armed', failure: null, gate, openGate };
    const id = randomUUID();
    this.holds.set(id, hold);
    this.byTag.set(tag, hold);
    return { id, tag };
  }

  reserve(
    request: EdgeRequestObservation,
    tag: string | string[] | undefined,
  ): EdgeOwnedRequestReservation | undefined {
    if (tag === undefined) {
      return undefined;
    }
    if (typeof tag !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(tag)) {
      return { accepted: false };
    }
    const hold = this.byTag.get(tag);
    if (!hold) {
      return { accepted: false };
    }
    if (hold.state !== 'armed') {
      this.fail(hold, 'duplicate-request');
      return { accepted: false };
    }
    if (request.host !== WWW_HOST || request.method !== 'DELETE' || request.path !== '/api/internal/controllers') {
      this.fail(hold, 'wrong-target');
      return { accepted: false };
    }
    hold.state = 'claimed';
    // Capture this hold now. Looking it up when the upstream answers would let
    // a late response claim a later attempt's lease.
    return {
      accepted: true,
      response: {
        answered: (status) => {
          if (hold.state === 'claimed') {
            if (status === 200) {
              hold.state = 'holding';
            } else {
              this.fail(hold, 'upstream-status');
            }
          }
          return hold.gate;
        },
        failed: (failure) => this.fail(hold, failure),
        finished: () => {
          if (hold.state === 'releasing') {
            hold.state = 'wire-finished';
          }
        },
      },
    };
  }

  status(id: string): OwnedControllerHoldStatus | undefined {
    const hold = this.holds.get(id);
    return hold ? { state: hold.state, failure: hold.failure } : undefined;
  }

  release(id: string): 'released' | 'failed' | 'unknown' {
    const hold = this.holds.get(id);
    if (!hold) {
      return 'unknown';
    }
    if (hold.state === 'holding') {
      hold.state = 'releasing';
      hold.openGate();
    } else if (hold.state === 'armed' || hold.state === 'claimed') {
      this.fail(hold, 'early-release');
    }
    return hold.failure ? 'failed' : 'released';
  }

  cancel(id: string): boolean {
    const hold = this.holds.get(id);
    if (!hold) {
      return false;
    }
    if (hold.state !== 'wire-finished') {
      this.fail(hold, 'cancelled');
    }
    hold.openGate();
    this.holds.delete(id);
    this.byTag.delete(hold.tag);
    return true;
  }

  cancelAll(): void {
    for (const id of this.holds.keys()) {
      this.cancel(id);
    }
  }

  get size(): number {
    return this.holds.size;
  }

  private fail(hold: ControllerHold, failure: OwnedControllerHoldFailure): void {
    if (hold.failure) {
      return;
    }
    hold.failure = failure;
    hold.state = 'failed';
    hold.openGate();
  }
}
