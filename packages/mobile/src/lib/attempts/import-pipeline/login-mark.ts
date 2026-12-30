import { randomUUID } from 'expo-crypto';
import { createMMKV } from 'react-native-mmkv';

type MarkStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;
const KEY = 'login';

/**
 * Tells one sign-in on this phone from the next. The journal of an import has the mark of its own, so it can't
 * come back after a sign-out, also when its rows could not be deleted or the app ended first. It is made for the
 * first import of a login, and says nothing about who that is.
 */
export function createLoginMark(open: () => MarkStorage = () => createMMKV({ id: 'boardsesh-import-login-v1' })) {
  let opened: MarkStorage | null = null;
  const storage = () => (opened ??= open());
  /** Undefined until it is read or made. After that it is never read again, so what can't be removed stays gone. */
  let known: string | null | undefined;

  const current = (): string | null => {
    if (known === undefined) {
      try {
        known = storage().getString(KEY) ?? null;
      } catch {
        return null;
      }
    }
    return known;
  };
  return {
    current,
    make: (): string => {
      const mark = current() ?? randomUUID();
      if (mark !== known) {
        known = mark;
        try {
          storage().set(KEY, mark);
        } catch {
          // Good for as long as the app runs. After a restart its import isn't taken up.
        }
      }
      return mark;
    },
    forget: () => {
      known = null;
      try {
        storage().remove(KEY);
      } catch {
        // `dropRuns` still deletes the rows.
      }
    },
  };
}
export const loginMark = createLoginMark();

/** How the rows of this sign-in are marked. Null when nothing of it was ever written down. */
export const loginOf = ({ key }: { key: string }) => {
  const mark = loginMark.current();
  return mark && `${mark}/${key}`;
};
