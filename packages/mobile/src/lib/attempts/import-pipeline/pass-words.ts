import type { CheckPass } from '../check-questions/types';

const setsOf = (sets: ReadonlyMap<string, ReadonlySet<string>>) => [...sets].map(([key, ids]) => [key, [...ids]]);

export const writePass = ({ answered, skipped, leftOut, answeredCards }: CheckPass) =>
  JSON.stringify({
    answered: setsOf(answered),
    skipped: [...skipped],
    leftOut: [...leftOut],
    answeredCards: setsOf(answeredCards),
  });

function words(stored: unknown): ReadonlySet<string> {
  if (!Array.isArray(stored) || !stored.every((one): one is string => typeof one === 'string')) {
    throw new Error('Unknown pass');
  }
  return new Set(stored);
}
function wordsByKey(stored: unknown): ReadonlyMap<string, ReadonlySet<string>> {
  if (!Array.isArray(stored)) {
    throw new Error('Unknown pass');
  }
  return new Map(
    stored.map((entry: unknown) => {
      const [key, ids] = Array.isArray(entry) ? (entry as unknown[]) : [];
      if (typeof key !== 'string') {
        throw new Error('Unknown pass');
      }
      return [key, words(ids)];
    }),
  );
}

/** Throws for one that it can't read: as an empty one it would file what they left out. */
export function readPass(stored: string): CheckPass {
  const { answered, skipped, leftOut, answeredCards } = JSON.parse(stored) as Partial<Record<keyof CheckPass, unknown>>;
  return {
    answered: wordsByKey(answered),
    skipped: words(skipped),
    leftOut: words(leftOut),
    answeredCards: wordsByKey(answeredCards),
  };
}
