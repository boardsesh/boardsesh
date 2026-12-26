/** The same at every text size: it is a picture, and the rows beside it line up on it. */
export const LOG_PICTURE = { width: 36, height: 48 } as const;
/** Wider than the picture, so a thumb that lands beside it still means it. */
export const LOG_PICTURE_TARGET = 48;
/** What the target has on each side of the picture. A margin of its own has to take that off again. */
export const BESIDE_PICTURE = (LOG_PICTURE_TARGET - LOG_PICTURE.width) / 2;
