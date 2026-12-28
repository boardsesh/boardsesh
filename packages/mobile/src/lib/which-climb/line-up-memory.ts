import { captureAuthCredentialGeneration } from '../auth-store';
import { getBoardGeometryVersion } from '../board-geometry-adapters';
import type { LineUp } from './board-line-up';
import type { SearchedBoard } from './searched-boards';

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

type Wall = SearchedBoard['config'];

/**
 * The same for every video that the board can be in the same place of. A Spraywall's holds are in the pixels of its
 * picture, so another picture, or a reset, is another board here.
 */
export const lineUpKey = (board: Wall, frameHeight: number) =>
  [board.boardName, board.layoutId, board.sizeId, getBoardGeometryVersion(board), frameHeight.toFixed(2)].join(':');

export const rememberedLineUp = (board: Wall, frameHeight: number) =>
  ofThisAccount().get(lineUpKey(board, frameHeight));

export const rememberLineUp = (board: Wall, frameHeight: number, lineUp: LineUp) =>
  void ofThisAccount().set(lineUpKey(board, frameHeight), lineUp);

/** It was wrong, so the next video doesn't start with it either. */
export const forgetLineUp = (board: Wall, frameHeight: number) =>
  void ofThisAccount().delete(lineUpKey(board, frameHeight));
