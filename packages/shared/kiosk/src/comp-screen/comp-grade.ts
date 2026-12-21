/**
 * How a rung's grade label reads on a comp screen. Aurora boards store
 * "6a/V3"; the TV leads with the V-grade at hero size and keeps the Font
 * grade beside it. A V-grade is never cut: the primary part always carries
 * its number. MoonBoard and other Font-only labels stay whole.
 */
export interface CompGradeDisplay {
  /** "V3", or the whole label when it holds no V-grade. */
  primary: string;
  /** "6a" beside "V3"; null when the label held only one grade. */
  secondary: string | null;
}

const V_GRADE = /V\d+\+?/i;

export function splitCompGrade(label: string | null | undefined): CompGradeDisplay | null {
  const trimmed = label?.trim() ?? '';
  if (trimmed === '') {
    return null;
  }
  const match = trimmed.match(V_GRADE);
  if (!match) {
    return { primary: trimmed, secondary: null };
  }
  const rest = trimmed
    .replace(match[0], ' ')
    .replace(/[\s/|·-]+/g, ' ')
    .trim();
  return { primary: match[0].toUpperCase(), secondary: rest === '' ? null : rest };
}
