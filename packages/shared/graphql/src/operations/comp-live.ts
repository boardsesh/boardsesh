import { gql } from 'graphql-request';
import type { CompLiveSnapshot } from '../generated/graphql';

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
