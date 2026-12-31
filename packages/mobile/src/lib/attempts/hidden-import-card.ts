import { createMMKV } from 'react-native-mmkv';
import { tellListeners } from './tell-listeners';

// The ✕ of the import card on Home: whose card it hid, and for which import. It holds until the next import, also after
// a restart, and the videos stay where they are. One value, for one account: every way out of an account forgets it
// (`clearAccountScopedCaches`).

export type HiddenImport = {
  /** `archive.key`. */
  library: string;
  /** Null when the card counted what waits and there was no import any more. */
  runId: string | null;
};

const KEY = 'hidden';
const listeners = new Set<() => void>();
let opened: ReturnType<typeof createMMKV> | null = null;
const storage = () => (opened ??= createMMKV({ id: 'boardsesh-home-import-card-v1' }));
/** Undefined until it was read. */
let known: HiddenImport | null | undefined;

function read(): HiddenImport | null {
  try {
    const kept = JSON.parse(storage().getString(KEY) ?? 'null') as Partial<HiddenImport> | null;
    return typeof kept?.library === 'string'
      ? { library: kept.library, runId: typeof kept.runId === 'string' ? kept.runId : null }
      : null;
  } catch {
    return null;
  }
}

function put(next: HiddenImport | null) {
  known = next;
  try {
    if (next) {
      storage().set(KEY, JSON.stringify(next));
    } else {
      storage().remove(KEY);
    }
  } catch {
    // It holds until the app starts again.
  }
  tellListeners(listeners);
}

export const hiddenImportCard = {
  /** Null when this library's card shows. The same object until that changes. */
  of(library: string): HiddenImport | null {
    known = known === undefined ? read() : known;
    return known?.library === library ? known : null;
  },
  hide: (library: string, runId: string | null) => put({ library, runId }),
  /** This library got another import. */
  show(library: string) {
    if (hiddenImportCard.of(library)) {
      put(null);
    }
  },
  /** The account left the phone. */
  forget: () => put(null),
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** `runId`: the import that is known now. The last one is not known any more after a restart, and is still the last. */
export const isCardHidden = (hidden: HiddenImport | null, runId: string | null) =>
  hidden !== null && (runId === null || runId === hidden.runId);
