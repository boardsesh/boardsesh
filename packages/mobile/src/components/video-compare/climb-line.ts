import type { ComparedClimb } from '../../lib/video-compare/comparison';

type FormatGrade = (difficulty: string | null, boardName: string) => string | null | undefined;
type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Grade and angle, "V5 · 40°". Null when the climb has neither. */
export function climbLine(
  { difficulty, boardName, angle }: Pick<ComparedClimb, 'difficulty' | 'boardName' | 'angle'>,
  formatGrade: FormatGrade,
  t: Translate,
): string | null {
  const parts = [formatGrade(difficulty, boardName), angle === null ? null : t('video:compare.angle', { angle })];
  return parts.filter(Boolean).join(' · ') || null;
}
