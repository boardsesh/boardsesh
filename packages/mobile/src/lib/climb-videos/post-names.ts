import { keptMap, type KeptStorage } from './kept-map';

// A post that has to go up again gets a new id, while its saved attempt still goes by the old one. The new id is
// kept here until the attempt has it (`follow-posts.ts`). Not in the queue: that one forgets a post once it is live,
// and it would have to hold on to the whole video until then.

type Name = { id: string; owner: string };

function parse(stored: unknown): Name | undefined {
  const { id, owner } = typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
  return typeof id === 'string' && typeof owner === 'string' ? { id, owner } : undefined;
}

export function createPostNames(storage?: () => KeptStorage) {
  const names = keptMap<Name>({ key: 'names', parse, atMost: 500, storage });
  return {
    /** Whether the video of this id goes by another one now, and an attempt may not know that yet. */
    has: (id: string) => names.all().has(id),
    /** By the old id, for the posts of one account. */
    of: (owner: string): ReadonlyMap<string, string> =>
      new Map([...names.all()].flatMap(([old, name]) => (name.owner === owner ? [[old, name.id]] : []))),
    /** Whether any of it is news. */
    learn(owner: string, found: ReadonlyMap<string, string>): boolean {
      const news = [...found].filter(([old, id]) => names.all().get(old)?.id !== id);
      if (news.length > 0) {
        names.change(new Map(news.map(([old, id]) => [old, { id, owner }])));
      }
      return news.length > 0;
    },
    drop(ids: ReadonlySet<string>) {
      names.change(new Map(), ids);
    },
  };
}
