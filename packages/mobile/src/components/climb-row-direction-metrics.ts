/**
 * A mirror board's direction statuses as the row draws them: one line holding
 * two slots, the original's 12pt status glyph, then an 11pt mirror marker and
 * the mirror's 12pt status glyph. The line is as tall as a caption2 line, so it
 * keeps one height with statuses in it or without.
 */
export const CLIMB_ROW_DIRECTION_STATUS = {
  iconSize: 12,
  /** The mirror marker in front of the mirror slot's glyph. */
  markerSize: 11,
  /** Between the mirror marker and the mirror's status glyph. */
  markerGap: 2,
  /** Between the original slot and the mirror slot. */
  slotGap: 6,
} as const;
