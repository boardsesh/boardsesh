const refused = (code: string) => async () => {
  const errors = [{ message: 'no', extensions: { code } }];
  throw Object.assign(new Error('no'), { response: { status: 200, errors } });
};
const breaks = async () => {
  throw new Error('no');
};

/** Why a comment does not go up, how the request ends, and what the climber reads. Null for the plain "Failed to". */
export const REFUSALS: [string, () => Promise<never>, string | null][] = [
  ['for no reason we know', breaks, null],
  ['because of its words', refused('COMMENT_WORDS_REFUSED'), 'This can’t be posted. Change the words and try again.'],
  ['because comments are off', refused('CLIMB_VIDEO_COMMENTS_OFF'), 'Comments on videos are off right now.'],
  ['because they can’t post', refused('CLIMB_VIDEO_POSTING_STOPPED'), 'You can’t comment on videos right now.'],
  [
    'because of the rules, which only the app shows',
    refused('CLIMB_VIDEO_RULES'),
    'Agree to the video rules in the app first. They open when you comment there.',
  ],
];
