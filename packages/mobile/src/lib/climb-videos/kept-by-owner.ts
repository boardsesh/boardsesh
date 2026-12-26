import { keptMap, type KeptOptions } from './kept-map';

/** Facts on the phone that belong to an account. They outlive its sign-out, and are gone when it is deleted. */
export function keptByOwner<Fact extends { owner: string }>(options: KeptOptions<Fact>) {
  const facts = keptMap<Fact>(options);
  const deleted = new Set<string>();
  const of = (owner: string) => [...facts.all()].filter(([, fact]) => fact.owner === owner);
  return {
    all: facts.all,
    of,
    /** Whether any of it is kept. */
    keep(owner: string, news: ReadonlyMap<string, Fact>): boolean {
      if (deleted.has(owner) || news.size === 0) {
        return false;
      }
      facts.change(news);
      return true;
    },
    drop(ids: Iterable<string>) {
      facts.change(new Map(), new Set(ids));
    },
    /** An account that was deleted. What was still at work for it until the sign-out after that changes nothing. */
    forget(owner: string) {
      deleted.add(owner);
      facts.change(new Map(), new Set(of(owner).map(([id]) => id)));
    },
  };
}
