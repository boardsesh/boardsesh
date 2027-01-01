import type { FilmedOn } from '../../lib/climb-videos/video-place';
import type { BoardChoices } from './use-board-to-post';

/** What they said themselves, and the log that was chosen then. With neither it is "Don't show a board". */
export type PickedBoard = FilmedOn & {
  tickUuid?: string | null;
  /** They said a size here. The question stays then, also when a server from before sizes has none to pick. */
  hadSize?: boolean;
  /** They said that an answer isn't for this one, and nothing else. */
  isLeftOpen?: boolean;
};
/** Null while they said nothing: then it is the guess. */
export type BoardAnswer = PickedBoard | null;
/** Nobody has said which board it was, and nothing is guessed either. */
export const LEFT_OPEN: PickedBoard = { board: null, wallSize: null, isLeftOpen: true };

/** What a send says about its board, and how to make one say that. */
export type Said = {
  /** Undefined is nothing yet. */
  uuid: string | null | undefined;
  sizeId: number | null;
  say: (choices: BoardChoices) => void;
};

const isSameSaid = (one: Said, other: Said) => one.uuid === other.uuid && one.sizeId === other.sizeId;

/** One that nothing is known of yet can turn out to be the very same. */
export const canBeSaid = (had: Said, given: Said) => had.uuid === undefined || isSameSaid(had, given);

export const saidNow = ({ chosenUuid, chosenSizeId, answer }: BoardChoices): Said => ({
  uuid: chosenUuid,
  sizeId: chosenSizeId ?? null,
  say: ({ onAnswer }) => onAnswer(answer),
});

/** What is left of an answer for a send that is taken out of it, also when the answer has yet to come. */
export const NOT_SAID: Said = { uuid: undefined, sizeId: null, say: ({ onAnswer }) => onAnswer(LEFT_OPEN) };

/** Whether that is among what there is to pick. */
export const canSay = ({ boards, sizes }: Pick<BoardChoices, 'boards' | 'sizes'>, { uuid, sizeId }: Said) =>
  sizeId === null
    ? !uuid || boards.some((board) => board.uuid === uuid)
    : (sizes ?? []).some(({ id }) => id === sizeId);
