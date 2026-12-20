import { z } from 'zod';
import { CLIMB_RULE_FILTER_TOKENS } from '@boardsesh/shared-schema';

// The ClimbSearchInput filters with a shape of their own: the hold map, the
// board zone and the climb-rule tokens.

// Cap holdsFilter entries: each ANY entry becomes a LIKE scan over board_climbs.frames
// (no trigram index there), so an unbounded record is a cheap amplification vector on
// an anonymous endpoint. 300 is far above the number of holds anyone taps by hand —
// though no longer above every board's hold count, since a Woods 12x12 has 894.
const MAX_HOLD_FILTER_ENTRIES = 300;

// Per-hold map of type→mode filters. Each hold can carry filters for
// multiple types (e.g. STARTING:include + FOOT:exclude). ANY means "hold
// present in any state" (the wildcard, was the legacy `ANY`/`NOT` value).
// Uses an explicit z.object instead of nested z.record because Zod 4's
// two-arg z.record(keyEnum, valueEnum) emits one "expected include|exclude"
// error per outer key when the inner record uses an enum key — the explicit
// object form sidesteps that and is clearer about which keys are allowed.
export const HoldsFilterSchema = z
  .record(
    z.string(),
    z
      .object({
        STARTING: z.enum(['include', 'exclude']).optional(),
        HAND: z.enum(['include', 'exclude']).optional(),
        FINISH: z.enum(['include', 'exclude']).optional(),
        FOOT: z.enum(['include', 'exclude']).optional(),
        ANY: z.enum(['include', 'exclude']).optional(),
      })
      .strict(),
  )
  .refine((holds) => Object.keys(holds).length <= MAX_HOLD_FILTER_ENTRIES, {
    message: 'Too many hold filters',
  })
  .optional();

export const ZoneBoxSchema = z
  .object({
    edgeLeft: z.number().int(),
    edgeRight: z.number().int(),
    edgeBottom: z.number().int(),
    edgeTop: z.number().int(),
  })
  .refine((box) => box.edgeRight > box.edgeLeft && box.edgeTop > box.edgeBottom, {
    message: 'zoneBox edges must form a non-empty box (right > left, top > bottom)',
  })
  .optional();

/**
 * Climb rules (#5533): keep climbs carrying any of these tokens. Only the tokens
 * a rule filter can send are accepted, so a typo 400s instead of silently
 * matching nothing, and the list is capped at the known set. Duplicates are
 * folded and the list sorted, so two spellings of one selection share a
 * search-cache key. An empty list means no filter and is dropped.
 */
export const CharacteristicsAnySchema = z
  .array(z.enum([...CLIMB_RULE_FILTER_TOKENS] as [string, ...string[]]))
  .max(CLIMB_RULE_FILTER_TOKENS.length * 2)
  .transform((tokens) => {
    const unique = Array.from(new Set(tokens)).sort();
    return unique.length > 0 ? unique : undefined;
  })
  .optional()
  .nullable();
