/** Room for "V14". */
export const GRADE_WIDTH = 34;
export const GRADE_GAP = 3;

type GradeLine<Part> = {
  parts: readonly Part[];
  /** The room that a shorter line leaves open. Without it, one send could look longer than ten on the line above. */
  open: { basis: number; grow: number } | null;
};

/** The grades on as many lines as they need, all drawn to one scale. */
export function gradeLines<Part extends { value: number }>(parts: readonly Part[], width: number): GradeLine<Part>[] {
  const perLine = Math.max(1, Math.floor((width + GRADE_GAP) / (GRADE_WIDTH + GRADE_GAP)));
  const lines = Array.from({ length: Math.ceil(parts.length / perLine) }, (_, index) =>
    parts.slice(index * perLine, (index + 1) * perLine),
  );
  const sends = lines.map((line) => line.reduce((total, { value }) => total + value, 0));
  const scale = Math.max(...sends);
  return lines.map((line, index) => {
    const missing = lines[0].length - line.length;
    const grow = scale - sends[index];
    // The gap before the open room is the row's own.
    const basis = Math.max(0, missing * (GRADE_WIDTH + GRADE_GAP) - GRADE_GAP);
    return { parts: line, open: missing > 0 || grow > 0 ? { basis, grow } : null };
  });
}
