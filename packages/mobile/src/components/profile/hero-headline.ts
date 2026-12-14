import type { HeroSentence } from '@boardsesh/profile-stats';

export type HeadlineRun = { text: string; tone: 'strong' | 'quiet' };

/**
 * Counts are the strong runs; the joining words are quiet. A sentence with no count (the empty
 * profile's) reads strong throughout: the page's one line never sits entirely in grey.
 */
export function splitEmphasis(text: string): HeadlineRun[] {
  const runs: HeadlineRun[] = [];
  text.split(/<strong>(.*?)<\/strong>/g).forEach((segment, index) => {
    if (segment.length > 0) {
      runs.push({ text: segment, tone: index % 2 === 1 ? 'strong' : 'quiet' });
    }
  });
  return runs.some((run) => run.tone === 'strong')
    ? runs
    : runs.map((run): HeadlineRun => ({ ...run, tone: 'strong' }));
}

export type HeroTemplateKey =
  | 'hero.self.month'
  | 'hero.self.year'
  | 'hero.self.allTime'
  | 'hero.self.soFar'
  | 'hero.self.none'
  | 'hero.other.month'
  | 'hero.other.year'
  | 'hero.other.allTime'
  | 'hero.other.soFar'
  | 'hero.other.none';

/** `hero.self.monthUngraded` reads like `hero.self.month`: the hero's numbers carry the grade. */
export function heroTemplateKey(key: HeroSentence['key']): HeroTemplateKey {
  return key.replace(/Ungraded$/, '') as HeroTemplateKey;
}

export type HeadlineFormat = {
  count: (kind: 'sends' | 'days', count: number) => string;
  month: (month: string) => string;
};

/** The values a hero template interpolates; counts come wrapped in the strong tag. */
export function heroTemplateValues(sentence: HeroSentence, format: HeadlineFormat): Record<string, string> {
  const { params } = sentence;
  const strong = (kind: 'sends' | 'days', count: number) => `<strong>${format.count(kind, count)}</strong>`;
  const month = params.month ? format.month(params.month) : '';
  const year = params.year === null ? '' : String(params.year);
  return {
    sends: strong('sends', params.sends),
    // Days, not sessions: the Sessions number sits right under the sentence.
    days: strong('days', params.climbingDays),
    month,
    year,
    // `soFar` names the month or year that had no send.
    period: params.month ? month : year,
  };
}
