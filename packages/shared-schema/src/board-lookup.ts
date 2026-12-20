/** Random per-attempt identifier. Never used for authorization or cache keys. */
export const BOARD_LOOKUP_HEADER = 'x-boardsesh-board-lookup';

/** Upper bound on work a web board lookup can use before its caller gives up. */
export const BOARD_LOOKUP_TIMEOUT_MS = 3000;
