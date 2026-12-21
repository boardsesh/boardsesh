import { gql } from 'graphql-request';

// The live comp on a board (epic #8916, docs/product/gym-comps.md "Live
// snapshot"): the public snapshot the gym kiosk renders. It selects every
// field of CompLiveSnapshot, so the `Received<CompLiveSnapshot>` type in
// @boardsesh/kiosk describes what arrives. The subscription sends the current
// snapshot as soon as it starts, then the whole snapshot again on every change.

export const COMP_LIVE_SNAPSHOT_FIELDS = `
  phase
  liveCategoryUuid
  revision
  lastSeq
  serverTime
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
    liveRung {
      rungUuid
      position
      inCount
      throughCount
      complete
      hasNextRung
    }
    upNow
    upNext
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
    hostPrompt
    lastUndoableEventId
    estimatedStartAt
  }
  lastCall {
    kind
    entrantUuid
    rungUuid
    at
  }
`;

export const BOARD_COMP_SUBSCRIPTION = gql`
  subscription BoardComp($boardUuid: ID!) {
    boardComp(boardUuid: $boardUuid) {
      ${COMP_LIVE_SNAPSHOT_FIELDS}
    }
  }
`;
