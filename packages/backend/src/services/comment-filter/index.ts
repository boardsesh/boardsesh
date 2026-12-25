import { GraphQLError } from 'graphql';
import { logger } from '../../utils/logger';
import { refusedWordsLanguage } from './refused-words';

/** Refuses a comment with words from the lists, and keeps those words out of the logs and the error. */
export function requireAllowedWords(body: string): void {
  const list = refusedWordsLanguage(body);
  if (list === null) {
    return;
  }
  logger.info('[CommentFilter] Refused a comment', { list });
  throw new GraphQLError("This can't be posted. Change the words and try again.", {
    extensions: { code: 'COMMENT_WORDS_REFUSED' },
  });
}
