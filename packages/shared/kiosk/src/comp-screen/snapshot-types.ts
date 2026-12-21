/**
 * The live comp snapshot a board's screens render (epic #8916, contracts.md
 * "Live snapshot" and "Slice 3"). `boardComp(boardUuid)` sends one whole
 * snapshot per change; the kiosk TV, the iPad wall display and the phone page
 * read it.
 *
 * Every type here is derived from the GraphQL codegen output, so a schema
 * change shows up as a type error instead of a silent drift. `Received<T>`
 * describes what actually arrives: no `__typename` unless asked for, and every
 * selected field present, null when it has no value.
 *
 * The public stream (`boardComp`) always sends `hostPrompt` and
 * `lastUndoableEventId` as null; only the staff stream fills them.
 */
import type * as Wire from '@boardsesh/shared-schema/generated';

/** A codegen output type as a client receives it: fields present, nulls kept, no `__typename`. */
export type Received<T> =
  T extends ReadonlyArray<infer Item>
    ? Received<Item>[]
    : T extends object
      ? { [Key in keyof T as Key extends '__typename' ? never : Key]-?: Received<Exclude<T[Key], undefined>> }
      : T;

export type CompLiveSnapshot = Received<Wire.CompLiveSnapshot>;

/** The public `Comp` shape (slice 2). Drafts are never shown. */
export type CompPublic = CompLiveSnapshot['comp'];
export type CompPublicCategory = CompPublic['categories'][number];
/** A podium inside a category. Its entrants start at `startRungPosition`. */
export type CompPublicDivision = CompPublicCategory['divisions'][number];
/** A rung everyone may see: live now or already climbed. Rungs still to come are never sent. */
export type CompPublicRung = CompPublicCategory['revealedRungs'][number];
/** An entrant as everyone sees them. `screenName` is null unless the climber agreed to show it. */
export type CompPublicEntrant = CompPublicCategory['entrants'][number];

/** Derived on the server: any category `live` → live; `paused` → break. */
export type CompLivePhase = CompLiveSnapshot['phase'];
/** One category's folded state, ids replaced by uuids. */
export type CompLiveCategory = CompLiveSnapshot['categories'][number];
export type CompLiveRung = NonNullable<CompLiveCategory['liveRung']>;
export type CompLiveEntrant = CompLiveCategory['entrants'][number];
export type CompLiveDivisionStandings = CompLiveCategory['standings'][number];
export type CompLiveStandingRow = CompLiveDivisionStandings['rows'][number];

/** The most recent counted go, so every screen shows the same call. */
export type CompLastCall = NonNullable<CompLiveSnapshot['lastCall']>;
export type CompCallKind = CompLastCall['kind'];
