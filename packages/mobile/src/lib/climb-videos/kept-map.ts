import { createMMKV } from 'react-native-mmkv';

// Small facts about posted videos, by the id of the video or of its saved attempt, that have to outlive the app and a sign-out. A saved
// attempt stays on the phone too when its climber signs out, and it goes by the id of its post when they are back.
// There is nothing in here but ids and how the climb was up: nothing to watch, and nothing that says who or what is in a video.

export type KeptStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set'>;

const STORAGE_ID = 'boardsesh-post-proofs-v1';
let opened: KeptStorage | null = null;
const phone = () => (opened ??= createMMKV({ id: STORAGE_ID }));

export type KeptOptions<Fact> = {
  key: string;
  /** Undefined for what this version can't read. */
  parse: (stored: unknown) => Fact | undefined;
  /** The ones that were heard of last stay. */
  atMost: number;
  storage?: () => KeptStorage;
};

/** Reads the phone once, at the first question. A phone that can't write still remembers until the app closes. */
export function keptMap<Fact>({ key, parse, atMost, storage = phone }: KeptOptions<Fact>) {
  let facts: ReadonlyMap<string, Fact> | null = null;
  const read = (): ReadonlyMap<string, Fact> => {
    try {
      const kept: unknown = JSON.parse(storage().getString(key) ?? '[]');
      return new Map(
        (Array.isArray(kept) ? (kept as unknown[]) : []).flatMap((entry): [string, Fact][] => {
          const [id, stored] = Array.isArray(entry) ? (entry as unknown[]) : [];
          const fact = parse(stored);
          return typeof id === 'string' && fact !== undefined ? [[id, fact]] : [];
        }),
      );
    } catch {
      return new Map();
    }
  };
  const all = () => (facts ??= read());
  return {
    all,
    change(news: ReadonlyMap<string, Fact>, dropped: ReadonlySet<string> = new Set()) {
      const next = new Map([...all()].filter(([id]) => !dropped.has(id) && !news.has(id)));
      facts = new Map([...next, ...news].slice(-atMost));
      try {
        storage().set(key, JSON.stringify([...facts]));
      } catch {
        // Not kept: the next start knows as much as before this.
      }
    },
  };
}
