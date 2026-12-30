/** What the server takes, in UTF-16 units, which is what `length` counts. */
export const GYM_NOTICE_MAX_LENGTH = 280;

const LINE_BREAK = /\r\n|[\r\v\f\u0085\u2028\u2029]/g;
const EMPTY_LINES = /\n(?:[^\S\n]*\n){2,}/g;

/**
 * What they wrote as the server keeps it, so that the count is about the same text: more than one empty line in a
 * row is one, and nothing is left around it (`NoticeBodySchema`).
 */
export const gymNoticeBody = (written: string): string =>
  written.replace(LINE_BREAK, '\n').replace(EMPTY_LINES, '\n\n').trim();
