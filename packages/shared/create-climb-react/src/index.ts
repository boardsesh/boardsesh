// Shared, renderer-agnostic create-climb logic for web + React Native.
// Pure React + board-constants/shared-schema: no DOM, no react-native, no
// react-query, no MUI. Hold-state machine + save-decision helpers; platform
// apps own rendering, persistence, GraphQL transport, and navigation.

export { useCreateClimb } from './use-create-climb';
export {
  EDIT_WINDOW_MS,
  computeCanUpdate,
  computeEditLocked,
  canEditClimb,
  buildInitialFrames,
  type SavedClimbSnapshot,
  type EditableClimb,
  type CanEditClimbInput,
} from './helpers';
export { applyHoldState, MAX_HOLDS_PER_CAPPED_ROLE } from './hold-paint';
export {
  FEEDBACK_VISIBILITY_AVAILABLE,
  visibilityOfSnapshot,
  isDraftForVisibility,
  editWindowHoursLeft,
  deriveSaveSheet,
  createClimbCloseOutcome,
  draftAgeHours,
  shouldAutosaveToServer,
  isAutoDraftName,
  nextAutoDraftNumber,
  type ClimbVisibility,
  type SaveSheetRow,
  type SaveSheetRowId,
  type SaveSheetModel,
  type SaveSheetInput,
  type CreateClimbCloseOutcome,
} from './visibility';
export {
  MY_CLIMBS_SHELF_LIMIT,
  deriveMyClimbsShelf,
  type MyClimbsShelf,
  type MyClimbsShelfBody,
  type MyClimbsShelfBlockedReason,
  type MyClimbsShelfEntry,
  type MyClimbsShelfInput,
} from './my-climbs-shelf';
