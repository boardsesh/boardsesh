import { gql } from 'graphql-request';
import type {
  AddCompCategoryInput,
  AddCompDivisionInput,
  AddCompEntrantInput,
  AddCompEntrantsInput,
  AddCompSpareRungInput,
  CompEntrantStatus,
  CompLadderImport,
  CompSetup,
  CompSummary,
  CreateCompInput,
  ImportCompLadderInput,
  UpdateCompCategoryInput,
  UpdateCompDivisionInput,
  UpdateCompEntrantInput,
  UpdateCompInput,
  UpdateCompRungInput,
} from '../generated/graphql';

export type {
  CompCategoryStatus,
  CompDivision,
  CompEntrantStatus,
  CompJudge,
  CompLadderImport,
  CompRungState,
  CompSetup,
  CompSetupCategory,
  CompSetupEntrant,
  CompSetupRung,
  CompStaffRole,
  CompStatus,
  CompSummary,
} from '../generated/graphql';

// ============================================
// Gym comps: setup (epic #8916, docs/product/gym-comps.md)
// ============================================
//
// Staff-only reads and the host's setup writes. Every write answers the whole
// `CompSetup`, so a client replaces its cached copy with the answer instead of
// patching it. The live snapshot documents live in `comp-live.ts`.

const COMP_SUMMARY_FIELDS = `
  uuid
  boardUuid
  boardName
  name
  startsAt
  status
  categoryCount
  viewerRole
`;

/** Every field of `CompSetup`, so the answer matches the schema type exactly. */
export const COMP_SETUP_FIELDS = `
  uuid
  gymUuid
  boardUuid
  boardName
  boardType
  name
  description
  registrationUrl
  startsAt
  status
  revision
  viewerRole
  createdAt
  updatedAt
  judges {
    userId
    displayName
    avatarUrl
    addedAt
  }
  categories {
    uuid
    name
    angle
    lives
    format
    status
    position
    plannedStartAt
    revision
    divisions {
      uuid
      name
      startRungPosition
      position
    }
    rungs {
      uuid
      position
      climbUuid
      mirrored
      gradeLabel
      state
      spareOfRungUuid
      climbName
      frames
    }
    entrants {
      uuid
      divisionUuid
      screenName
      nameConsent
      runningOrder
      status
      hasAccount
    }
  }
`;

/** Comps at one gym, earliest start first. A host sees drafts too. */
export const GET_GYM_COMPS = gql`
  query GetGymComps($gymUuid: ID!) {
    gymComps(gymUuid: $gymUuid) {
      ${COMP_SUMMARY_FIELDS}
    }
  }
`;

export type GetGymCompsQueryVariables = { gymUuid: string };
export type GetGymCompsQueryResponse = { gymComps: CompSummary[] };

/** The staff view of one comp: every climb, every entrant name. Null for anyone else. */
export const GET_COMP_SETUP = gql`
  query GetCompSetup($compUuid: ID!) {
    compSetup(compUuid: $compUuid) {
      ${COMP_SETUP_FIELDS}
    }
  }
`;

export type GetCompSetupQueryVariables = { compUuid: string };
export type GetCompSetupQueryResponse = { compSetup: CompSetup | null };

// ---- Comp ----

export const CREATE_COMP = gql`
  mutation CreateComp($input: CreateCompInput!) {
    createComp(input: $input) { ${COMP_SETUP_FIELDS} }
  }
`;
export type CreateCompMutationVariables = { input: CreateCompInput };
export type CreateCompMutationResponse = { createComp: CompSetup };

export const UPDATE_COMP = gql`
  mutation UpdateComp($input: UpdateCompInput!) {
    updateComp(input: $input) { ${COMP_SETUP_FIELDS} }
  }
`;
export type UpdateCompMutationVariables = { input: UpdateCompInput };
export type UpdateCompMutationResponse = { updateComp: CompSetup };

export const SCHEDULE_COMP = gql`
  mutation ScheduleComp($compUuid: ID!) {
    scheduleComp(compUuid: $compUuid) { ${COMP_SETUP_FIELDS} }
  }
`;
export type ScheduleCompMutationVariables = { compUuid: string };
export type ScheduleCompMutationResponse = { scheduleComp: CompSetup };

export const CANCEL_COMP = gql`
  mutation CancelComp($compUuid: ID!) {
    cancelComp(compUuid: $compUuid) { ${COMP_SETUP_FIELDS} }
  }
`;
export type CancelCompMutationVariables = { compUuid: string };
export type CancelCompMutationResponse = { cancelComp: CompSetup };

export const ADD_COMP_JUDGE = gql`
  mutation AddCompJudge($compUuid: ID!, $userId: ID!) {
    addCompJudge(compUuid: $compUuid, userId: $userId) { ${COMP_SETUP_FIELDS} }
  }
`;
export type AddCompJudgeMutationVariables = { compUuid: string; userId: string };
export type AddCompJudgeMutationResponse = { addCompJudge: CompSetup };

export const REMOVE_COMP_JUDGE = gql`
  mutation RemoveCompJudge($compUuid: ID!, $userId: ID!) {
    removeCompJudge(compUuid: $compUuid, userId: $userId) { ${COMP_SETUP_FIELDS} }
  }
`;
export type RemoveCompJudgeMutationVariables = { compUuid: string; userId: string };
export type RemoveCompJudgeMutationResponse = { removeCompJudge: CompSetup };

// ---- Categories and divisions ----

export const ADD_COMP_CATEGORY = gql`
  mutation AddCompCategory($input: AddCompCategoryInput!) {
    addCompCategory(input: $input) { ${COMP_SETUP_FIELDS} }
  }
`;
export type AddCompCategoryMutationVariables = { input: AddCompCategoryInput };
export type AddCompCategoryMutationResponse = { addCompCategory: CompSetup };

export const UPDATE_COMP_CATEGORY = gql`
  mutation UpdateCompCategory($input: UpdateCompCategoryInput!) {
    updateCompCategory(input: $input) { ${COMP_SETUP_FIELDS} }
  }
`;
export type UpdateCompCategoryMutationVariables = { input: UpdateCompCategoryInput };
export type UpdateCompCategoryMutationResponse = { updateCompCategory: CompSetup };

export const REORDER_COMP_CATEGORIES = gql`
  mutation ReorderCompCategories($compUuid: ID!, $categoryUuids: [ID!]!) {
    reorderCompCategories(compUuid: $compUuid, categoryUuids: $categoryUuids) { ${COMP_SETUP_FIELDS} }
  }
`;
export type ReorderCompCategoriesMutationVariables = { compUuid: string; categoryUuids: string[] };
export type ReorderCompCategoriesMutationResponse = { reorderCompCategories: CompSetup };

export const DELETE_COMP_CATEGORY = gql`
  mutation DeleteCompCategory($categoryUuid: ID!) {
    deleteCompCategory(categoryUuid: $categoryUuid) { ${COMP_SETUP_FIELDS} }
  }
`;
export type DeleteCompCategoryMutationVariables = { categoryUuid: string };
export type DeleteCompCategoryMutationResponse = { deleteCompCategory: CompSetup };

export const SET_COMP_CATEGORY_READY = gql`
  mutation SetCompCategoryReady($categoryUuid: ID!, $ready: Boolean!) {
    setCompCategoryReady(categoryUuid: $categoryUuid, ready: $ready) { ${COMP_SETUP_FIELDS} }
  }
`;
export type SetCompCategoryReadyMutationVariables = { categoryUuid: string; ready: boolean };
export type SetCompCategoryReadyMutationResponse = { setCompCategoryReady: CompSetup };

export const ADD_COMP_DIVISION = gql`
  mutation AddCompDivision($input: AddCompDivisionInput!) {
    addCompDivision(input: $input) { ${COMP_SETUP_FIELDS} }
  }
`;
export type AddCompDivisionMutationVariables = { input: AddCompDivisionInput };
export type AddCompDivisionMutationResponse = { addCompDivision: CompSetup };

export const UPDATE_COMP_DIVISION = gql`
  mutation UpdateCompDivision($input: UpdateCompDivisionInput!) {
    updateCompDivision(input: $input) { ${COMP_SETUP_FIELDS} }
  }
`;
export type UpdateCompDivisionMutationVariables = { input: UpdateCompDivisionInput };
export type UpdateCompDivisionMutationResponse = { updateCompDivision: CompSetup };

export const DELETE_COMP_DIVISION = gql`
  mutation DeleteCompDivision($divisionUuid: ID!) {
    deleteCompDivision(divisionUuid: $divisionUuid) { ${COMP_SETUP_FIELDS} }
  }
`;
export type DeleteCompDivisionMutationVariables = { divisionUuid: string };
export type DeleteCompDivisionMutationResponse = { deleteCompDivision: CompSetup };

// ---- Ladder ----

/** Copies a playlist's climbs onto the ladder once; the playlist is not read again. */
export const IMPORT_COMP_LADDER = gql`
  mutation ImportCompLadder($input: ImportCompLadderInput!) {
    importCompLadder(input: $input) {
      imported
      skipped
      comp { ${COMP_SETUP_FIELDS} }
    }
  }
`;
export type ImportCompLadderMutationVariables = { input: ImportCompLadderInput };
export type ImportCompLadderMutationResponse = { importCompLadder: CompLadderImport };

export const REORDER_COMP_RUNGS = gql`
  mutation ReorderCompRungs($categoryUuid: ID!, $rungUuids: [ID!]!) {
    reorderCompRungs(categoryUuid: $categoryUuid, rungUuids: $rungUuids) { ${COMP_SETUP_FIELDS} }
  }
`;
export type ReorderCompRungsMutationVariables = { categoryUuid: string; rungUuids: string[] };
export type ReorderCompRungsMutationResponse = { reorderCompRungs: CompSetup };

export const ADD_COMP_SPARE_RUNG = gql`
  mutation AddCompSpareRung($input: AddCompSpareRungInput!) {
    addCompSpareRung(input: $input) { ${COMP_SETUP_FIELDS} }
  }
`;
export type AddCompSpareRungMutationVariables = { input: AddCompSpareRungInput };
export type AddCompSpareRungMutationResponse = { addCompSpareRung: CompSetup };

export const UPDATE_COMP_RUNG = gql`
  mutation UpdateCompRung($input: UpdateCompRungInput!) {
    updateCompRung(input: $input) { ${COMP_SETUP_FIELDS} }
  }
`;
export type UpdateCompRungMutationVariables = { input: UpdateCompRungInput };
export type UpdateCompRungMutationResponse = { updateCompRung: CompSetup };

export const REMOVE_COMP_RUNG = gql`
  mutation RemoveCompRung($rungUuid: ID!) {
    removeCompRung(rungUuid: $rungUuid) { ${COMP_SETUP_FIELDS} }
  }
`;
export type RemoveCompRungMutationVariables = { rungUuid: string };
export type RemoveCompRungMutationResponse = { removeCompRung: CompSetup };

// ---- Roster ----

export const ADD_COMP_ENTRANT = gql`
  mutation AddCompEntrant($input: AddCompEntrantInput!) {
    addCompEntrant(input: $input) { ${COMP_SETUP_FIELDS} }
  }
`;
export type AddCompEntrantMutationVariables = { input: AddCompEntrantInput };
export type AddCompEntrantMutationResponse = { addCompEntrant: CompSetup };

/** Adds every line or none. */
export const ADD_COMP_ENTRANTS = gql`
  mutation AddCompEntrants($input: AddCompEntrantsInput!) {
    addCompEntrants(input: $input) { ${COMP_SETUP_FIELDS} }
  }
`;
export type AddCompEntrantsMutationVariables = { input: AddCompEntrantsInput };
export type AddCompEntrantsMutationResponse = { addCompEntrants: CompSetup };

export const UPDATE_COMP_ENTRANT = gql`
  mutation UpdateCompEntrant($input: UpdateCompEntrantInput!) {
    updateCompEntrant(input: $input) { ${COMP_SETUP_FIELDS} }
  }
`;
export type UpdateCompEntrantMutationVariables = { input: UpdateCompEntrantInput };
export type UpdateCompEntrantMutationResponse = { updateCompEntrant: CompSetup };

export const SET_COMP_RUNNING_ORDER = gql`
  mutation SetCompRunningOrder($categoryUuid: ID!, $entrantUuids: [ID!]!) {
    setCompRunningOrder(categoryUuid: $categoryUuid, entrantUuids: $entrantUuids) { ${COMP_SETUP_FIELDS} }
  }
`;
export type SetCompRunningOrderMutationVariables = { categoryUuid: string; entrantUuids: string[] };
export type SetCompRunningOrderMutationResponse = { setCompRunningOrder: CompSetup };

/** Check in, no-show or back to registered. Hosts and judges. */
export const SET_COMP_ENTRANT_STATUS = gql`
  mutation SetCompEntrantStatus($entrantUuid: ID!, $status: CompEntrantStatus!) {
    setCompEntrantStatus(entrantUuid: $entrantUuid, status: $status) { ${COMP_SETUP_FIELDS} }
  }
`;
export type SetCompEntrantStatusMutationVariables = { entrantUuid: string; status: CompEntrantStatus };
export type SetCompEntrantStatusMutationResponse = { setCompEntrantStatus: CompSetup };

export const REMOVE_COMP_ENTRANT = gql`
  mutation RemoveCompEntrant($entrantUuid: ID!) {
    removeCompEntrant(entrantUuid: $entrantUuid) { ${COMP_SETUP_FIELDS} }
  }
`;
export type RemoveCompEntrantMutationVariables = { entrantUuid: string };
export type RemoveCompEntrantMutationResponse = { removeCompEntrant: CompSetup };
