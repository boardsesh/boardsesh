// "Bring your logbook" telemetry from the app. Every event goes through the
// consent-gated `track`, or for a card's `shown` the same gate's `capture`,
// which also says whether it took the event; the names and props are typed in
// `@boardsesh/analytics` (logbook-import-events.ts). Callers only reach these
// with the `logbook-import-onboarding` flag on: each surface renders nothing,
// and so sends nothing, while it is off. Work that can end after its screen
// closed (a file import, a MoonBoard copy request) checks the flag and the
// signed-in account again before it sends its result.

import {
  logbookFileImport,
  logbookImportCardAction,
  logbookImportOpened,
  logbookImportRequested,
  logbookReplayClosed,
  type AnalyticsProperties,
  type LogbookFileImportStage,
  type LogbookImportCard,
  type LogbookImportCardState,
} from '@boardsesh/analytics';
import { capture, track } from '../analytics';
import { captureAuthCredentialGeneration } from '../auth-store';

function send({ name, properties }: { name: string; properties: AnalyticsProperties }): void {
  track(name, properties);
}

export function trackLogbookImportOpened(entry: unknown, boardType: string | null | undefined): void {
  send(logbookImportOpened({ entry, boardType }));
}

// One `shown` per card, state and board per signed-in account for the life of
// the app process, so a re-render, a remount or a tab switch is not a second
// impression. A sign-in or sign-out starts a new credential generation, and with
// it a fresh set: the next account's first sight of the same card counts. A key
// is kept only once capture took the event, so a card drawn before consent (or
// with analytics off) still counts when it is drawn again after an Allow.
const shownThisLaunch = new Set<string>();
let shownGeneration = captureAuthCredentialGeneration();

export function trackLogbookImportCardShown(
  card: LogbookImportCard,
  boardType: string,
  state: LogbookImportCardState | null = null,
): void {
  const generation = captureAuthCredentialGeneration();
  if (generation !== shownGeneration) {
    shownThisLaunch.clear();
    shownGeneration = generation;
  }
  const key = `${card}:${state ?? ''}:${boardType}`;
  if (shownThisLaunch.has(key)) {
    return;
  }
  const { name, properties } = logbookImportCardAction({ card, action: 'shown', boardType, state });
  if (capture(name, properties)) {
    shownThisLaunch.add(key);
  }
}

export function trackLogbookImportCardTapped(
  card: LogbookImportCard,
  boardType: string,
  state: LogbookImportCardState | null = null,
): void {
  send(logbookImportCardAction({ card, action: 'tapped', boardType, state }));
}

export function trackLogbookImportCardHidden(card: LogbookImportCard, boardType: string): void {
  send(logbookImportCardAction({ card, action: 'hidden', boardType }));
}

export function trackLogbookReplayClosed(input: {
  boardType: string;
  source: unknown;
  pageCount: number;
  pagesSeen: number;
  finished: boolean;
}): void {
  send(logbookReplayClosed(input));
}

export function trackLogbookFileImportStarted(boardType: string): void {
  send(logbookFileImport({ boardType, outcome: 'started' }));
}

export function trackLogbookFileImportSucceeded(boardType: string, partial: boolean): void {
  send(logbookFileImport({ boardType, outcome: 'succeeded', partial }));
}

export function trackLogbookFileImportFailed(boardType: string, stage: LogbookFileImportStage): void {
  send(logbookFileImport({ boardType, outcome: 'failed', stage }));
}

/** A MoonBoard copy the server took. Aurora boards and Kilter send `Board Account Linked`. */
export function trackLogbookImportRequested(boardType: string): void {
  send(logbookImportRequested({ boardType }));
}
