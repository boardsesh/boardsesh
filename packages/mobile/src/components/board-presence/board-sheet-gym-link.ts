// The board sheet's way to the gym page, for the rows inside it. Provided by
// `BoardSheet` (it owns the dismiss) and read by `GymWallSwitcher`, so the
// panel between them carries no extra prop. Outside the sheet (the iPad wall
// column) there is no provider and no link.

import { createContext, useContext } from 'react';

/** Close the board sheet, then open the gym's page. */
export type OpenGymFromBoardSheet = (gymUuid: string) => void;

export const BoardSheetGymLinkContext = createContext<OpenGymFromBoardSheet | null>(null);

export function useBoardSheetGymLink(): OpenGymFromBoardSheet | null {
  return useContext(BoardSheetGymLinkContext);
}
