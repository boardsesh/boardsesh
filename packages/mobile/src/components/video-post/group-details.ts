import type { PlaceOnDetails } from './SendDetails';
import type { BoardChoices } from './use-board-to-post';

type Placed = { id: string; name: string; place: PlaceOnDetails };
type Options = Pick<BoardChoices, 'boards' | 'sizes'>;

/** Group sends with the same log audience or climb restriction. */
export function byWatchers<Send extends Placed>(sends: readonly Send[]): Send[][] {
  const groups = new Map<string, Send[]>();
  for (const send of sends) {
    const { watchers } = send.place;
    groups.set(watchers, [...(groups.get(watchers) ?? []), send]);
  }
  return [...groups.values()];
}

/** What all of them can pick: a board or a size that one of them can't have is no answer for all. */
function sharedOptions([first, ...others]: readonly Options[]): Options {
  const sizes = (first.sizes ?? []).filter(({ id }) =>
    others.every((each) => each.sizes?.some((size) => size.id === id)),
  );
  return {
    boards: first.boards.flatMap((board) => {
      const same = [board, ...others.flatMap(({ boards }) => boards.find(({ uuid }) => uuid === board.uuid) ?? [])];
      // The answer that says who sees the name.
      return same.length > others.length ? [same.find(({ seenBy }) => seenBy !== null) ?? board] : [];
    }),
    sizes: sizes.length > 0 ? sizes : null,
  };
}
const hasOptions = ({ boards, sizes }: Options) => boards.length > 0 || !!sizes?.length;

const answerOf = ({ boardName, layoutId, boards }: PlaceOnDetails) =>
  JSON.stringify([
    boardName,
    // Two layouts can share the ids of their sizes, and the row names the layout.
    layoutId ?? null,
    boards?.chosenUuid ?? String(boards?.chosenUuid),
    boards?.chosenSizeId ?? null,
  ]);

/**
 * One row for everything with the same answer, as long as there is something to pick for all of it. What has neither
 * a board nor a size to pick has no row.
 */
export function byBoard<Send extends Placed>(sends: readonly Send[]): Send[][] {
  const groups: { answer: string; options: Options; sends: Send[] }[] = [];
  for (const send of sends) {
    const { boards } = send.place;
    if (!boards) {
      continue;
    }
    const answer = answerOf(send.place);
    const fits = groups.find(
      (group) =>
        group.answer === answer &&
        (hasOptions(sharedOptions([group.options, boards])) || !(hasOptions(group.options) || hasOptions(boards))),
    );
    if (fits) {
      fits.options = sharedOptions([fits.options, boards]);
      fits.sends.push(send);
    } else {
      groups.push({ answer, options: boards, sends: [send] });
    }
  }
  return groups.map((group) => group.sends);
}

/** The sheet for several sends at once: what fits all of them, with the answer of the first. */
export function sharedChoices(choices: readonly BoardChoices[]) {
  const [{ chosenUuid, chosenSizeId }] = choices;
  const failed = choices.filter(({ list }) => list === 'failed');
  const list = (): BoardChoices['list'] => {
    if (failed.length > 0) {
      return 'failed';
    }
    return choices.some((each) => each.list === 'loading') ? 'loading' : 'ready';
  };
  return {
    ...sharedOptions(choices),
    chosenUuid,
    chosenSizeId,
    list: list(),
    onAskAgain: () => failed.forEach(({ onAskAgain }) => onAskAgain()),
  };
}

/** With more sends than this the rows under them would be off the screen. */
const MOST_UNFOLDED = 4;
const FIRST = 3;

/** Post waits for its log, and so do they: there is nothing to answer. */
export const isOnItsWay = ({ isReady, log: { on } }: Pick<PlaceOnDetails, 'isReady' | 'log'>) =>
  !isReady && (on.kind === 'waiting' || (on.kind === 'getting' && !on.hasFailed));

type Foldable = {
  problem: string | null;
  place: Pick<PlaceOnDetails, 'problem' | 'newLog' | 'isReady' | 'log'> | null;
};
/** The first few of a long list, and every one that has something to say, or that Post waits for them to answer. */
export function foldSends<Send extends Foldable>(sends: readonly Send[], isUnfolded: boolean) {
  if (isUnfolded || sends.length <= MOST_UNFOLDED) {
    return { shown: sends, folded: [] };
  }
  const isShown = ({ problem, place }: Send, index: number) =>
    index < FIRST ||
    problem !== null ||
    (place !== null && (place.problem !== null || place.newLog !== null || (!place.isReady && !isOnItsWay(place))));
  return { shown: sends.filter(isShown), folded: sends.filter((send, index) => !isShown(send, index)) };
}
