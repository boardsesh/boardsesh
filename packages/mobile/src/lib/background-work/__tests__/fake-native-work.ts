import { vi } from 'vitest';
import type { ActionKind, ExpiredReason, NativeWork } from '../share-work';

/** The native side by hand. It answers a request as `says` is then, and stops a task in its two steps. */
export function fakeNativeWork() {
  const expiring = new Set<(reason: ExpiredReason) => void | Promise<void>>();
  const expired = new Set<(reason: ExpiredReason) => void>();
  const tapped = new Set<(action: ActionKind) => void>();
  const add = <Listener>(to: Set<Listener>, listener: Listener) => {
    to.add(listener);
    return () => void to.delete(listener);
  };
  const phone = { says: true };
  const native = {
    isAvailable: vi.fn(() => true),
    begin: vi.fn<NativeWork['begin']>(async () => phone.says),
    update: vi.fn<NativeWork['update']>(),
    end: vi.fn<NativeWork['end']>(),
    // One keeper for every mode, running as soon as the request is answered with a yes.
    keeperOf: () => 'running' as const,
    onKeeperChange: () => () => {},
    retry: vi.fn(),
    onExpiring: (listener: (reason: ExpiredReason) => void | Promise<void>) => add(expiring, listener),
    onExpired: (listener: (reason: ExpiredReason) => void) => add(expired, listener),
    onAction: (listener: (action: ActionKind) => void) => add(tapped, listener),
  } satisfies NativeWork;
  const tell = <Told>(listeners: Set<(told: Told) => unknown>, told: Told) =>
    listeners.forEach((listener) => listener(told));
  return {
    native,
    phone,
    /** The system says it is about to stop the task. `expired` comes up to half a second later. */
    expiring: (reason: ExpiredReason) => tell(expiring, reason),
    expired: (reason: ExpiredReason) => tell(expired, reason),
    tap: (action: ActionKind) => tell(tapped, action),
  };
}
