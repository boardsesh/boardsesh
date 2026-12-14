import type { ProfileGradeRef } from './facts';
import type { GradePyramidRow } from './grade-pyramid';
import { readsAsSameGrade } from './grade-scale';
import type { HeroSentence } from './hero-sentence';
import type { ProfileRecap, RecapKind } from './recap';
import type { ResolvedProfileScope } from './scope';
import type { ProfileTopSend } from './top-sends';

// The monthly recap as story pages, for the in-app viewer and the share card.
// Every page reads one recap, so the pages can never disagree with each other.

export type RecapPage =
  | { kind: 'sends'; month: string; recapKind: RecapKind; sends: number; flashes: number }
  | { kind: 'hardest'; hardest: ProfileGradeRef; sendsAtGrade: number; flashesAtGrade: number }
  | { kind: 'sessions'; sessions: number; climbingDays: number }
  | { kind: 'grades'; rows: GradePyramidRow[] }
  | { kind: 'topClimb'; climb: ProfileTopSend }
  | { kind: 'share'; hero: HeroSentence; boardType: string | null; layoutId: number | null };

export type RecapPageKind = RecapPage['kind'];

type RecapPagesSummary = {
  hero: HeroSentence;
  scope: Pick<ResolvedProfileScope, 'boardType' | 'layoutId'>;
};

/**
 * Up to six pages in a fixed order: sends, hardest, sessions, grades, top
 * climb, share. A page with nothing to show is dropped (no hardest page when
 * every send is ungraded), so a graded recap has six. No recap, no pages.
 */
export function buildRecapPages(recap: ProfileRecap | null, summary: RecapPagesSummary): RecapPage[] {
  if (!recap || recap.totals.sends === 0) {
    return [];
  }
  const { totals } = recap;
  const pages: RecapPage[] = [
    { kind: 'sends', month: recap.month, recapKind: recap.kind, sends: totals.sends, flashes: totals.flashes },
  ];
  const { hardest } = totals;
  if (hardest) {
    // Every board's row that reads as the hardest grade: a Tension 7A counts
    // with a Kilter 7A, a MoonBoard 6A (V2) not with a Kilter 6a (V3).
    const rowsAtGrade = recap.grades.filter((row) => readsAsSameGrade(row, hardest));
    pages.push({
      kind: 'hardest',
      hardest,
      sendsAtGrade: rowsAtGrade.reduce((sum, row) => sum + row.sends, 0),
      flashesAtGrade: rowsAtGrade.reduce((sum, row) => sum + row.flashes, 0),
    });
  }
  if (totals.sessions > 0) {
    pages.push({ kind: 'sessions', sessions: totals.sessions, climbingDays: totals.climbingDays });
  }
  if (recap.grades.length > 0) {
    pages.push({ kind: 'grades', rows: recap.grades });
  }
  if (recap.topSend) {
    pages.push({ kind: 'topClimb', climb: recap.topSend });
  }
  pages.push({
    kind: 'share',
    hero: summary.hero,
    boardType: summary.scope.boardType,
    layoutId: summary.scope.layoutId,
  });
  return pages;
}
