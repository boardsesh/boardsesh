import {
  ADD_COMP_CATEGORY,
  ADD_COMP_DIVISION,
  ADD_COMP_ENTRANT,
  ADD_COMP_ENTRANTS,
  ADD_COMP_JUDGE,
  ADD_COMP_SPARE_RUNG,
  CANCEL_COMP,
  CREATE_COMP,
  DELETE_COMP_CATEGORY,
  DELETE_COMP_DIVISION,
  REMOVE_COMP_ENTRANT,
  REMOVE_COMP_JUDGE,
  REMOVE_COMP_RUNG,
  REORDER_COMP_CATEGORIES,
  REORDER_COMP_RUNGS,
  SCHEDULE_COMP,
  SET_COMP_CATEGORY_READY,
  SET_COMP_ENTRANT_STATUS,
  SET_COMP_RUNNING_ORDER,
  UPDATE_COMP,
  UPDATE_COMP_CATEGORY,
  UPDATE_COMP_DIVISION,
  UPDATE_COMP_ENTRANT,
  UPDATE_COMP_RUNG,
  type AddCompCategoryMutationVariables,
  type AddCompDivisionMutationVariables,
  type AddCompEntrantMutationVariables,
  type AddCompEntrantsMutationVariables,
  type AddCompJudgeMutationVariables,
  type AddCompSpareRungMutationVariables,
  type CancelCompMutationVariables,
  type CreateCompMutationVariables,
  type DeleteCompCategoryMutationVariables,
  type DeleteCompDivisionMutationVariables,
  type RemoveCompEntrantMutationVariables,
  type RemoveCompJudgeMutationVariables,
  type RemoveCompRungMutationVariables,
  type ReorderCompCategoriesMutationVariables,
  type ReorderCompRungsMutationVariables,
  type ScheduleCompMutationVariables,
  type SetCompCategoryReadyMutationVariables,
  type SetCompEntrantStatusMutationVariables,
  type SetCompRunningOrderMutationVariables,
  type UpdateCompCategoryMutationVariables,
  type UpdateCompDivisionMutationVariables,
  type UpdateCompEntrantMutationVariables,
  type UpdateCompMutationVariables,
  type UpdateCompRungMutationVariables,
} from '@boardsesh/graphql/operations';

/**
 * Every setup write that answers the whole `CompSetup`, keyed by its root
 * field: the answer arrives under the same name. `importCompLadder` answers a
 * different shape and has its own hook.
 */
export type CompSetupActionVariables = {
  createComp: CreateCompMutationVariables;
  updateComp: UpdateCompMutationVariables;
  scheduleComp: ScheduleCompMutationVariables;
  cancelComp: CancelCompMutationVariables;
  addCompJudge: AddCompJudgeMutationVariables;
  removeCompJudge: RemoveCompJudgeMutationVariables;
  addCompCategory: AddCompCategoryMutationVariables;
  updateCompCategory: UpdateCompCategoryMutationVariables;
  reorderCompCategories: ReorderCompCategoriesMutationVariables;
  deleteCompCategory: DeleteCompCategoryMutationVariables;
  setCompCategoryReady: SetCompCategoryReadyMutationVariables;
  addCompDivision: AddCompDivisionMutationVariables;
  updateCompDivision: UpdateCompDivisionMutationVariables;
  deleteCompDivision: DeleteCompDivisionMutationVariables;
  reorderCompRungs: ReorderCompRungsMutationVariables;
  addCompSpareRung: AddCompSpareRungMutationVariables;
  updateCompRung: UpdateCompRungMutationVariables;
  removeCompRung: RemoveCompRungMutationVariables;
  addCompEntrant: AddCompEntrantMutationVariables;
  addCompEntrants: AddCompEntrantsMutationVariables;
  updateCompEntrant: UpdateCompEntrantMutationVariables;
  setCompRunningOrder: SetCompRunningOrderMutationVariables;
  setCompEntrantStatus: SetCompEntrantStatusMutationVariables;
  removeCompEntrant: RemoveCompEntrantMutationVariables;
};

export type CompSetupAction = keyof CompSetupActionVariables;

export type CompSetupActionRequest = {
  [Action in CompSetupAction]: { action: Action; variables: CompSetupActionVariables[Action] };
}[CompSetupAction];

export const COMP_SETUP_ACTION_DOCUMENTS: Record<CompSetupAction, string> = {
  createComp: CREATE_COMP,
  updateComp: UPDATE_COMP,
  scheduleComp: SCHEDULE_COMP,
  cancelComp: CANCEL_COMP,
  addCompJudge: ADD_COMP_JUDGE,
  removeCompJudge: REMOVE_COMP_JUDGE,
  addCompCategory: ADD_COMP_CATEGORY,
  updateCompCategory: UPDATE_COMP_CATEGORY,
  reorderCompCategories: REORDER_COMP_CATEGORIES,
  deleteCompCategory: DELETE_COMP_CATEGORY,
  setCompCategoryReady: SET_COMP_CATEGORY_READY,
  addCompDivision: ADD_COMP_DIVISION,
  updateCompDivision: UPDATE_COMP_DIVISION,
  deleteCompDivision: DELETE_COMP_DIVISION,
  reorderCompRungs: REORDER_COMP_RUNGS,
  addCompSpareRung: ADD_COMP_SPARE_RUNG,
  updateCompRung: UPDATE_COMP_RUNG,
  removeCompRung: REMOVE_COMP_RUNG,
  addCompEntrant: ADD_COMP_ENTRANT,
  addCompEntrants: ADD_COMP_ENTRANTS,
  updateCompEntrant: UPDATE_COMP_ENTRANT,
  setCompRunningOrder: SET_COMP_RUNNING_ORDER,
  setCompEntrantStatus: SET_COMP_ENTRANT_STATUS,
  removeCompEntrant: REMOVE_COMP_ENTRANT,
};
