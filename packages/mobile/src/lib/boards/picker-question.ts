import { isStackStateLike, resolveAppStackState } from '../phone-split-player';
import type { PickerGymRowParams } from './picker-gym-row-params';

// "Which board?" (docs/product/gym-arrival.md): the one question an opening of the picker carries, from its opener to
// the row that shows it and back. Each has an id of its own, in the picker's params (`rowAsks`), so that the opener
// finds the picker with its question in it and no other, and knows whether anybody saw it.

const PICKER_ROUTE = 'boards';

let lastId = 0;
/** One at a time: the picker covers the screens that ask. */
let shownId: string | null = null;

export const nextPickerQuestion = (): string => String((lastId += 1));

/** The boards it asks about are on screen. */
export function notePickerQuestionShown(question: string): void {
  shownId = question;
}

export const wasPickerQuestionShown = (question: string): boolean => shownId === question;

const pickersIn = (rootState: unknown) =>
  (resolveAppStackState(rootState)?.routes ?? []).filter(({ name }) => name === PICKER_ROUTE) as {
    key?: string;
    state?: unknown;
  }[];

/** The open picker that asks this, by its key in the root stack. Null until the push has landed. */
export function pickerAsking(rootState: unknown, question: string): string | null {
  const picker = pickersIn(rootState).find(
    ({ state }) =>
      isStackStateLike(state) &&
      (state.routes as readonly { params?: PickerGymRowParams }[]).some(({ params }) => params?.rowAsks === question),
  );
  return picker?.key ?? null;
}

/** Whether it is still open: in front, or under something, such as the gym map or what a link opened. */
export const isPickerOpen = (rootState: unknown, pickerKey: string): boolean =>
  pickersIn(rootState).some(({ key }) => key === pickerKey);
