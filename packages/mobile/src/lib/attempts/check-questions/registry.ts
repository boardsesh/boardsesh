import { sendOrAttempt } from './send-or-attempt';
import { splitVideo } from './split-video';
import type { QuestionType } from './types';
import { whichClimb } from './which-climb';

/**
 * The questions of the Check step. When several apply to one video, those about a whole group go first, then the order
 * here: a video with several tries in it has no single result, so splitting comes before that question.
 */
export const checkQuestions: readonly QuestionType[] = [whichClimb, splitVideo, sendOrAttempt];
