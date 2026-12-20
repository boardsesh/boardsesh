/** The snapshot is not one the import can trust; nothing is written and the job waits for review. */
export class MoonBoardLogbookNeedsAttention extends Error {}

/**
 * Some entries have no catalogue climb yet, and the caller did not set
 * `acceptsPartialImport`. Nothing is written, as before partial imports, so a
 * caller that completes its job in `beforeCommit` can never close a partial one.
 */
export class MoonBoardLogbookCatalogueGap extends MoonBoardLogbookNeedsAttention {
  constructor() {
    super('An upstream problem has no canonical climb');
  }
}
