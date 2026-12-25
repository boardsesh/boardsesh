// What climbers write to each other stays between them and the server. graphql-request puts the whole request
// into the message of its error, with every variable, and that is how a comment would get into error tracking.

/** The requests that carry somebody's words: a comment, a changed one, and the note of a report. */
const WITH_WORDS = /\b(?:AddComment|UpdateComment|ReportComment)\b/;

const textsOf = (error: object): unknown[] => {
  const { message, request } = error as { message?: unknown; request?: { query?: unknown } };
  return [message, request?.query];
};

/** Whether an error has a comment in it, or in the one it was made from. */
export function holdsComment(error: unknown): boolean {
  let each = error;
  // A few steps are enough, and a chain that ends in itself ends here too.
  for (let step = 0; step < 5; step += 1) {
    if (typeof each === 'string') {
      return WITH_WORDS.test(each);
    }
    if (typeof each !== 'object' || each === null) {
      return false;
    }
    if (textsOf(each).some((text) => typeof text === 'string' && WITH_WORDS.test(text))) {
      return true;
    }
    each = (each as { cause?: unknown }).cause;
  }
  return false;
}
