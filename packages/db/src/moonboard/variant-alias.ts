// A MoonBoard problem can be a method variant of a listed twin: identical holds
// on the same hold setup, a different climbing method (for example "No
// kickboard"). The variant has no climb of its own. The catalogue import points
// its ids at the twin and records the variant's method in the alias `source`;
// the logbook import reads it there to note on the tick which version the
// climber logged. The method lives in the source because the alias table is
// the catalogue data every importer can already read.

const VARIANT_SOURCE_PREFIX = 'moonboard-catalog-variant:';

/** SQL LIKE pattern matching every variant alias source. */
export const MOONBOARD_VARIANT_ALIAS_SOURCE_PATTERN = `${VARIANT_SOURCE_PREFIX}%`;

/** `board_climb_aliases.source` for a variant with this method token (`method_no_kickboard`, ...). */
export function moonBoardVariantAliasSource(method: string): string {
  return `${VARIANT_SOURCE_PREFIX}${method}`;
}

/** The method token a variant alias records, or null for any other alias. */
export function moonBoardVariantMethod(source: string | null | undefined): string | null {
  if (!source?.startsWith(VARIANT_SOURCE_PREFIX)) {
    return null;
  }
  return source.slice(VARIANT_SOURCE_PREFIX.length) || null;
}
