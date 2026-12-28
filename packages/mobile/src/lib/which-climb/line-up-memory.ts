import { captureAuthCredentialGeneration } from '../auth-store';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import type { LineUp } from './board-line-up';

/**
 * Where the board was in the last video of the same shape, for as long as the app is open. Somebody who films a
 * session from one tripod lines the board up once. The next account starts without any.
 */
const lineUps = new Map<string, LineUp>();
let account = 0;

function ofThisAccount() {
  const generation = captureAuthCredentialGeneration();
  if (generation !== account) {
    lineUps.clear();
    account = generation;
  }
  return lineUps;
}

/** The same for every video that the board can be in the same place of. */
export const lineUpKey = ({ boardName, layoutId, sizeId }: BoardConfig, frameHeight: number) =>
  [boardName, layoutId, sizeId, frameHeight.toFixed(2)].join(':');

export const rememberedLineUp = (board: BoardConfig, frameHeight: number) =>
  ofThisAccount().get(lineUpKey(board, frameHeight));

export const rememberLineUp = (board: BoardConfig, frameHeight: number, lineUp: LineUp) =>
  void ofThisAccount().set(lineUpKey(board, frameHeight), lineUp);
