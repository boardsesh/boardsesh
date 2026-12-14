import { describe, expect, it } from 'vitest';
import type { ProfileTickFact } from '../../summary/facts';
import type { HeroSentence } from '../../summary/hero-sentence';
import { buildRecap } from '../../summary/recap';
import { buildRecapPages } from '../../summary/recap-pages';
import { decemberSends, fact, prepare, utc } from './fixtures';

const hero: HeroSentence = {
  key: 'hero.self.month',
  params: { sends: 12, month: '2026-12', year: null, hardest: { difficulty: 20, boardType: 'kilter' } },
};
const summary = { hero, scope: { boardType: 'kilter', layoutId: 1 } };

function recapOf(facts: readonly ProfileTickFact[]) {
  const allTimeTicks = prepare(facts);
  return buildRecap({
    month: '2026-12',
    monthTicks: allTimeTicks.filter((tick) => tick.month === '2026-12'),
    allTimeTicks,
  });
}

describe('buildRecapPages', () => {
  it('has no pages without a recap', () => {
    expect(buildRecapPages(null, summary)).toEqual([]);
  });

  it('gives a graded recap all six pages, in order', () => {
    // 12 sends on 8 December (grades 14-20, four flashes), 2 attempts on the 9th.
    const facts = [
      ...decemberSends(12),
      fact({ climbUuid: 'project', status: 'attempt', climbedAt: utc(2026, 12, 9, 7) }),
      fact({ climbUuid: 'project', status: 'attempt', climbedAt: utc(2026, 12, 9, 8) }),
    ];
    const pages = buildRecapPages(recapOf(facts), summary);
    expect(pages.map((page) => page.kind)).toEqual(['sends', 'hardest', 'sessions', 'grades', 'topClimb', 'share']);
    expect(pages[0]).toEqual({ kind: 'sends', month: '2026-12', recapKind: 'full', sends: 12, flashes: 4 });
    expect(pages[1]).toEqual({
      kind: 'hardest',
      hardest: { difficulty: 20, boardType: 'kilter' },
      sendsAtGrade: 3,
      flashesAtGrade: 1,
    });
    expect(pages[2]).toEqual({ kind: 'sessions', sessions: 2, climbingDays: 2 });
    expect(pages[3]).toMatchObject({
      kind: 'grades',
      rows: [{ difficulty: 20 }, { difficulty: 18 }, { difficulty: 16 }, { difficulty: 14 }],
    });
    expect(pages[4]).toMatchObject({ kind: 'topClimb', climb: { difficulty: 20, climbUuid: 'dec-8-11' } });
    expect(pages[5]).toEqual({ kind: 'share', hero, boardType: 'kilter', layoutId: 1 });
  });

  it('drops the pages an ungraded recap has nothing for', () => {
    const facts = [fact({ difficulty: null, climbedAt: utc(2026, 12, 3, 7) })];
    const pages = buildRecapPages(recapOf(facts), summary);
    expect(pages.map((page) => page.kind)).toEqual(['sends', 'sessions', 'share']);
    expect(pages[0]).toMatchObject({ recapKind: 'soFar', sends: 1 });
  });
});
