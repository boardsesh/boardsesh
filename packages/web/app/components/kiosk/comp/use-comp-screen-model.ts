'use client';

// The comp screen for one feed entry, on the server's clock. Re-renders when
// the call band's six seconds run out, so the band drops back without waiting
// for the next snapshot.

import { useEffect, useMemo, useState } from 'react';
import { buildCompScreenModel, type CompScreenModel } from '@boardsesh/kiosk';
import type { KioskCompFeedEntry } from './kiosk-comp-subscription';

/** Lands the re-render just after the expiry rather than a hair before it. */
const CALL_EXPIRY_SLACK_MS = 50;

export function useCompScreenModel(entry: KioskCompFeedEntry): CompScreenModel | null {
  const [tickMs, setTickMs] = useState(() => Date.now());
  // A snapshot that arrived after the last tick is newer than the tick.
  const serverNowMs = Math.max(tickMs, entry.receivedAtMs) + entry.clockOffsetMs;
  const model = useMemo(() => buildCompScreenModel(entry.snapshot, serverNowMs), [entry.snapshot, serverNowMs]);
  const callExpiresAt = model !== null && 'call' in model ? (model.call?.expiresAt ?? null) : null;

  useEffect(() => {
    if (callExpiresAt === null) {
      return;
    }
    const timer = setTimeout(
      () => setTickMs(Date.now()),
      Math.max(0, callExpiresAt - serverNowMs) + CALL_EXPIRY_SLACK_MS,
    );
    return () => clearTimeout(timer);
  }, [callExpiresAt, serverNowMs]);

  return model;
}
