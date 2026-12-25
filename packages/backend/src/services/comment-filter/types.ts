/**
 * What a comment may not say in one language. How to change a list, and what
 * does not belong in one: docs/product/comment-filter.md.
 */
export type WordList = {
  /** The only thing about a refused comment that is ever logged. */
  language: 'en' | 'es' | 'fr' | 'de' | 'it' | 'zh';
  /**
   * A word, or several in a row, wherever they stand. `^` before one means only at
   * the start of a sentence and `$` after it only at the end, for words that are
   * innocent beside others: "I'll kill you if you spoil the beta". A comma is not the
   * end of a sentence. `=` before one means only as the whole comment.
   *
   * Every entry counts in a comment in any language, so it must be innocent in none.
   * Lower case, no accents, no apostrophes, `ss` for `ß`. Chinese as it is written.
   */
  refused: readonly string[];
};
