import { getSetting, hasSetting, setSetting, subscribeSettings } from './hooks';
import type { AppSettings, SettingsKey } from './types';

/**
 * For a setting that moved to a new key: fills the new key from an older one, once,
 * and returns how to read it. The older key is left as it is, so an older bundle
 * still finds its own record after a rollback. A new key that is there is never
 * filled again, also when it holds `null`.
 *
 * Call it where a store is created, never from a render. When the write fails, the
 * imported choice still stands for this launch.
 */
export function importSettingOnce<Key extends SettingsKey>(
  key: Key,
  readOlder: () => AppSettings[Key],
): () => AppSettings[Key] {
  let unwritten: { choice: AppSettings[Key] } | null = null;
  try {
    if (!hasSetting(key)) {
      unwritten = { choice: readOlder() };
      setSetting(key, unwritten.choice);
      unwritten = null;
    }
  } catch {
    // The defaults remain usable if the older record cannot be read either.
  }
  subscribeSettings((change) => {
    if (change.kind === 'reset' || change.key === key) {
      unwritten = null;
    }
  });
  return () => (unwritten === null ? getSetting(key) : unwritten.choice);
}
