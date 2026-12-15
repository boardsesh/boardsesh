// "Bring your logbook" funnel telemetry (mobile only, behind the
// `logbook-import-onboarding` flag). See docs/product/logbook-import-onboarding.md,
// "Analytics".
//
// The server rows (`user_logbook_import_offers`, `user_logbook_imports`) are the
// primary measure: they hold the offer's SHOWN / STARTED / DECLINED, each
// brand's import state and the replay's first close for every climber, consent
// or not. These five events only answer what those rows cannot: which door
// opened the import list, how the two cards do, how far the replay is watched,
// how a file import ends, and when a MoonBoard copy was asked for. Signing in
// to an Aurora board or Kilter from the list already sends
// `Board Account Link Started / Linked / Link Failed` with
// `source: 'import_logbook'`, so nothing here repeats it.
//
// Kept out of SHARED_EVENTS like the gym and CNC funnels: www has no logbook
// import. Nothing here identifies a climber: `boardType` is the closed set from
// `boardTypeProperty`, every other field a closed union, a boolean or a page
// number of at most a handful.

import { boardTypeProperty, type AnalyticsBoardType } from './board-type-property';

export const LOGBOOK_IMPORT_EVENTS = {
  // The import list (`/import-logbook`) opened. Once per visit, after the flag
  // resolved on. Props: { entry, boardType }; `boardType` is the board the list
  // opened on (`?board=`), null for the plain list.
  Opened: 'Logbook Import Opened',
  // The Progress tab's "Sent on {Brand} before Boardsesh?" card (`progress`) or
  // Home's import card (`home`). Props: { card, action, boardType, state }.
  // `shown` fires once per card, state and board per signed-in account and
  // app launch, when the card draws; `tapped` on a tap; `hidden` is the
  // Progress card's ✕. Hiding the Home card is a Customize Home switch and
  // already sends `Setting Changed` (page `homeScreen`, key `logbookImport`). `state` is the Home card's 'copying' | 'done', null for
  // the Progress card.
  CardAction: 'Logbook Import Card Action',
  // The arrival replay (`/logbook-arrival`) closed, by Done, Android Back, the close button
  // or a swipe down. Props: { boardType, source, pageCount, pagesSeen,
  // finished }. `pageCount` 0 means it closed before anything loaded.
  // `finished` is Done on the last page.
  ReplayClosed: 'Logbook Replay Closed',
  // An export file brought in from the import list. Props: { boardType,
  // outcome: 'started' | 'succeeded' | 'failed', stage, partial }. `started` is
  // the tap on Import; every started import ends in one `succeeded` or
  // `failed` (stage 'import'), even when the climber left the page, unless
  // another account signed in or the flag went off before it ended. A file
  // refused before Import (too large, unreadable, not an export) is `failed`
  // with stage 'file' and has no `started`. `partial` is true when only some
  // chunks landed, on `succeeded` only.
  FileImport: 'Logbook File Import',
  // A MoonBoard copy asked for from the import list: the account linked and
  // the server took the request. Props: { boardType }, always 'moonboard'
  // today. An Aurora board or Kilter queues its copy with the link and sends
  // `Board Account Linked` (source 'import_logbook') instead, so this is the
  // MoonBoard half of "the list led to a copy".
  CopyRequested: 'Logbook Import Requested',
} as const;

export type LogbookImportEventName = (typeof LOGBOOK_IMPORT_EVENTS)[keyof typeof LOGBOOK_IMPORT_EVENTS];

/** The doors into the import list. `other` is a link with no (or an unknown) `entry`. */
export const LOGBOOK_IMPORT_ENTRIES = [
  'offer',
  'progress_card',
  'profile_card',
  'connected_apps',
  'link_prompt',
  'other',
] as const;
export type LogbookImportEntry = (typeof LOGBOOK_IMPORT_ENTRIES)[number];

/** What opened the replay. `other` is a link with no (or an unknown) `source`. */
export const LOGBOOK_REPLAY_SOURCES = ['home_card', 'push', 'import_list', 'other'] as const;
export type LogbookReplaySource = (typeof LOGBOOK_REPLAY_SOURCES)[number];

export type LogbookImportCard = 'progress' | 'home';
export type LogbookImportCardActionKind = 'shown' | 'tapped' | 'hidden';
export type LogbookImportCardState = 'copying' | 'done';
export type LogbookFileImportOutcome = 'started' | 'succeeded' | 'failed';
export type LogbookFileImportStage = 'file' | 'import';

function oneOf<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** A route param read as an entry; anything unexpected is `other`, never the raw value. */
export function toLogbookImportEntry(value: unknown): LogbookImportEntry {
  return oneOf(LOGBOOK_IMPORT_ENTRIES, value, 'other');
}

/** A route param read as a replay source; anything unexpected is `other`. */
export function toLogbookReplaySource(value: unknown): LogbookReplaySource {
  return oneOf(LOGBOOK_REPLAY_SOURCES, value, 'other');
}

type LogbookImportPayload<TName extends LogbookImportEventName, TProperties> = {
  name: TName;
  properties: TProperties;
};

type BoardType = AnalyticsBoardType | null;

export type LogbookImportOpenedProps = { entry: LogbookImportEntry; boardType: BoardType };

export function logbookImportOpened(input: {
  entry: unknown;
  boardType: string | null | undefined;
}): LogbookImportPayload<typeof LOGBOOK_IMPORT_EVENTS.Opened, LogbookImportOpenedProps> {
  return {
    name: LOGBOOK_IMPORT_EVENTS.Opened,
    properties: { entry: toLogbookImportEntry(input.entry), ...boardTypeProperty(input.boardType) },
  };
}

export type LogbookImportCardActionProps = {
  card: LogbookImportCard;
  action: LogbookImportCardActionKind;
  boardType: BoardType;
  state: LogbookImportCardState | null;
};

export function logbookImportCardAction(input: {
  card: LogbookImportCard;
  action: LogbookImportCardActionKind;
  boardType: string | null | undefined;
  state?: LogbookImportCardState | null;
}): LogbookImportPayload<typeof LOGBOOK_IMPORT_EVENTS.CardAction, LogbookImportCardActionProps> {
  return {
    name: LOGBOOK_IMPORT_EVENTS.CardAction,
    properties: {
      card: input.card,
      action: input.action,
      ...boardTypeProperty(input.boardType),
      state: input.state ?? null,
    },
  };
}

export type LogbookReplayClosedProps = {
  boardType: BoardType;
  source: LogbookReplaySource;
  pageCount: number;
  pagesSeen: number;
  finished: boolean;
};

export function logbookReplayClosed(input: {
  boardType: string | null | undefined;
  source: unknown;
  pageCount: number;
  pagesSeen: number;
  finished: boolean;
}): LogbookImportPayload<typeof LOGBOOK_IMPORT_EVENTS.ReplayClosed, LogbookReplayClosedProps> {
  const pageCount = Math.max(0, Math.trunc(input.pageCount));
  return {
    name: LOGBOOK_IMPORT_EVENTS.ReplayClosed,
    properties: {
      ...boardTypeProperty(input.boardType),
      source: toLogbookReplaySource(input.source),
      pageCount,
      pagesSeen: Math.min(pageCount, Math.max(0, Math.trunc(input.pagesSeen))),
      finished: input.finished,
    },
  };
}

export type LogbookFileImportProps = {
  boardType: BoardType;
  outcome: LogbookFileImportOutcome;
  stage: LogbookFileImportStage | null;
  partial: boolean | null;
};

export function logbookFileImport(
  input:
    | { boardType: string; outcome: 'started' }
    | { boardType: string; outcome: 'succeeded'; partial: boolean }
    | { boardType: string; outcome: 'failed'; stage: LogbookFileImportStage },
): LogbookImportPayload<typeof LOGBOOK_IMPORT_EVENTS.FileImport, LogbookFileImportProps> {
  return {
    name: LOGBOOK_IMPORT_EVENTS.FileImport,
    properties: {
      ...boardTypeProperty(input.boardType),
      outcome: input.outcome,
      stage: input.outcome === 'failed' ? input.stage : null,
      partial: input.outcome === 'succeeded' ? input.partial : null,
    },
  };
}

export type LogbookImportRequestedProps = { boardType: BoardType };

export function logbookImportRequested(input: {
  boardType: string;
}): LogbookImportPayload<typeof LOGBOOK_IMPORT_EVENTS.CopyRequested, LogbookImportRequestedProps> {
  return { name: LOGBOOK_IMPORT_EVENTS.CopyRequested, properties: boardTypeProperty(input.boardType) };
}
