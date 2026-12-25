import { reportNoteProblem } from '@boardsesh/directory-moderation';

/** The very check the server does for reports on videos and on climbers, which has no words of its own for it. */
export const noteProblem = (reason: string, note: string) => reportNoteProblem(reason.toLowerCase(), note);
