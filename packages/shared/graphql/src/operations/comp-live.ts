import { gql } from 'graphql-request';
import type { CompControlResult, CompLiveSnapshot, RecordCompScoreEventsResult } from '../generated/graphql';

export type {
  Comp,
  CompCategory,
  CompEntrant,
  CompLastCall,
  CompLiveCategory,
  CompLiveDivisionStandings,
  CompLiveEntrant,
  CompLiveEntrantStatus,
  CompLivePhase,
  CompLiveRung,
  CompLiveSnapshot,
  CompLiveStandingRow,
  CompRevealedRung,
} from '../generated/graphql';

// ============================================
// Gym comps: live snapshot (epic #8916, docs/product/gym-comps.md)
// ============================================
//
// A snapshot is sent whole on every change. `boardComp` is the public stream
// (rungs only once lit, names only with consent); `compLive` is the staff
// stream. Both subscriptions send the current snapshot as soon as they open and
// null when the comp is gone or the caller lost access. Order snapshots by
// (revision, lastSeq); `serverTime` lets a client correct its clock.

/** Every field of `CompLiveSnapshot`. The control mutations (slice 6) reuse it. */
export const COMP_LIVE_SNAPSHOT_FIELDS = `
  phase
  liveCategoryUuid
  revision
  lastSeq
  serverTime
  lastCall {
    kind
    entrantUuid
    rungUuid
    at
  }
  comp {
    uuid
    gymUuid
    boardUuid
    boardName
    name
    description
    registrationUrl
    startsAt
    status
    categories {
      uuid
      name
      angle
      lives
      format
      status
      position
      plannedStartAt
      divisions {
        uuid
        name
        startRungPosition
        position
      }
      revealedRungs {
        uuid
        position
        climbUuid
        mirrored
        gradeLabel
        state
        climbName
        frames
      }
      entrants {
        uuid
        divisionUuid
        screenName
        runningOrder
        status
      }
    }
  }
  categories {
    categoryUuid
    status
    revision
    lastSeq
    upNow
    upNext
    hostPrompt
    lastUndoableEventId
    estimatedStartAt
    liveRung {
      rungUuid
      position
      inCount
      throughCount
      complete
      hasNextRung
    }
    entrants {
      entrantUuid
      status
      livesLeft
      outRungUuid
      outReason
      goesOnLiveRung
      highestToppedPosition
    }
    standings {
      divisionUuid
      rows {
        entrantUuid
        place
        sharedPlace
        status
        highestToppedPosition
        goesOnToppedRungs
      }
    }
  }
`;

/** The comp on a board: live, starting within a day, or finished within 12 hours. Null when none. */
export const GET_BOARD_COMP = gql`
  query GetBoardComp($boardUuid: ID!) {
    boardComp(boardUuid: $boardUuid) {
      ${COMP_LIVE_SNAPSHOT_FIELDS}
    }
  }
`;

export type GetBoardCompQueryVariables = { boardUuid: string };
export type GetBoardCompQueryResponse = { boardComp: CompLiveSnapshot | null };

/** The public stream for one board. */
export const BOARD_COMP_SUBSCRIPTION = gql`
  subscription BoardCompUpdates($boardUuid: ID!) {
    boardComp(boardUuid: $boardUuid) {
      ${COMP_LIVE_SNAPSHOT_FIELDS}
    }
  }
`;

export type BoardCompSubscriptionVariables = { boardUuid: string };
export type BoardCompSubscriptionResponse = { boardComp: CompLiveSnapshot | null };

/** The staff stream for one comp: hosts and judges only. */
export const COMP_LIVE_SUBSCRIPTION = gql`
  subscription CompLiveUpdates($compUuid: ID!) {
    compLive(compUuid: $compUuid) {
      ${COMP_LIVE_SNAPSHOT_FIELDS}
    }
  }
`;

export type CompLiveSubscriptionVariables = { compUuid: string };
export type CompLiveSubscriptionResponse = { compLive: CompLiveSnapshot | null };

// ============================================
// Gym comps: control moves and scoring (slice 6)
// ============================================
//
// Every control move takes the category revision the console last saw and
// answers `applied` or `conflict`, each with the staff snapshot that won. A
// conflict changes nothing: the console shows the snapshot and the host decides
// again. Score batches carry ids made on the judge's phone, so sending the same
// batch twice records nothing new.

export type {
  CompControlInput,
  CompControlResult,
  CompControlStatus,
  CompScoreEventInput,
  CompScoreEventInputKind,
  CompScoreEventResult,
  CompScoreRejection,
  RecordCompScoreEventsResult,
} from '../generated/graphql';

const COMP_CONTROL_RESULT_FIELDS = `
  status
  revision
  snapshot {
    ${COMP_LIVE_SNAPSHOT_FIELDS}
  }
`;

/** ready to live: lights the first climb. */
export const START_COMP_CATEGORY = gql`
  mutation StartCompCategory($input: CompControlInput!) {
    startCompCategory(input: $input) {
      ${COMP_CONTROL_RESULT_FIELDS}
    }
  }
`;

/** The live climb is done; the next one that is not skipped goes live. */
export const ADVANCE_COMP_RUNG = gql`
  mutation AdvanceCompRung($input: CompControlInput!) {
    advanceCompRung(input: $input) {
      ${COMP_CONTROL_RESULT_FIELDS}
    }
  }
`;

/** live to paused: the board is free for the break. */
export const PAUSE_COMP_CATEGORY = gql`
  mutation PauseCompCategory($input: CompControlInput!) {
    pauseCompCategory(input: $input) {
      ${COMP_CONTROL_RESULT_FIELDS}
    }
  }
`;

/** paused to live. */
export const RESUME_COMP_CATEGORY = gql`
  mutation ResumeCompCategory($input: CompControlInput!) {
    resumeCompCategory(input: $input) {
      ${COMP_CONTROL_RESULT_FIELDS}
    }
  }
`;

/** The live climb is replaced by its next spare (a broken hold). */
export const SWAP_COMP_RUNG = gql`
  mutation SwapCompRung($input: CompControlInput!) {
    swapCompRung(input: $input) {
      ${COMP_CONTROL_RESULT_FIELDS}
    }
  }
`;

/** The live climb is dropped; nothing is lit until the next climb. */
export const SKIP_COMP_RUNG = gql`
  mutation SkipCompRung($input: CompControlInput!) {
    skipCompRung(input: $input) {
      ${COMP_CONTROL_RESULT_FIELDS}
    }
  }
`;

/** live or paused to finished. */
export const END_COMP_CATEGORY = gql`
  mutation EndCompCategory($input: CompControlInput!) {
    endCompCategory(input: $input) {
      ${COMP_CONTROL_RESULT_FIELDS}
    }
  }
`;

/** finished back to live, on the climb it ended on. */
export const REOPEN_COMP_CATEGORY = gql`
  mutation ReopenCompCategory($input: CompControlInput!) {
    reopenCompCategory(input: $input) {
      ${COMP_CONTROL_RESULT_FIELDS}
    }
  }
`;

/** finished to published: the results are final. */
export const PUBLISH_COMP_CATEGORY = gql`
  mutation PublishCompCategory($input: CompControlInput!) {
    publishCompCategory(input: $input) {
      ${COMP_CONTROL_RESULT_FIELDS}
    }
  }
`;

export type CompControlMutationVariables = { input: { categoryUuid: string; expectedRevision: number } };

/** Up to 50 events from a judge's phone, in order. Hosts and judges. */
export const RECORD_COMP_SCORE_EVENTS = gql`
  mutation RecordCompScoreEvents($categoryUuid: ID!, $events: [CompScoreEventInput!]!) {
    recordCompScoreEvents(categoryUuid: $categoryUuid, events: $events) {
      results {
        id
        accepted
        seq
        reason
      }
      snapshot {
        ${COMP_LIVE_SNAPSHOT_FIELDS}
      }
    }
  }
`;

export type RecordCompScoreEventsMutationVariables = {
  categoryUuid: string;
  events: Array<{
    id: string;
    kind: 'top' | 'fall' | 'withdraw' | 'void';
    entrantUuid: string | null;
    rungUuid: string | null;
    targetEventId: string | null;
  }>;
};

export type CompControlMutationResponse<Field extends string> = Record<Field, CompControlResult>;
export type RecordCompScoreEventsMutationResponse = { recordCompScoreEvents: RecordCompScoreEventsResult };
