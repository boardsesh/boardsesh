import { createSystemServerFlag, type FlagEnvironment } from './system-server-flag';

/**
 * The `moonboard-logbook-import` server flag (docs/backend/moonboard-migration.md,
 * docs/operations/feature-flags.md). While it is off, the backend refuses the
 * two calls that start something new: linking a MoonBoard account
 * (`POST /api/moonboard-migration/account`) and asking for the once-off import
 * (`POST /api/moonboard-migration/request`). Status, cancel and unlink always
 * answer, so a climber can see and remove what they already gave us.
 *
 * One switch for the whole service, evaluated for the fixed id
 * `system:moonboard-logbook-import`: turn it on with a plain 100% release
 * condition once the import is ready to run. The app reads the same key per
 * climber to decide whether to offer the import at all, so the one condition
 * opens both. `FEATURE_FLAG_OVERRIDES` decides it on or off in every
 * environment. It fails closed: no PostHog key, no answer, or a flag PostHog
 * does not have all read as off. Only a boolean `true` opens it.
 */

export const MOONBOARD_LOGBOOK_IMPORT_FLAG = 'moonboard-logbook-import';

const moonBoardLogbookImportFlag = createSystemServerFlag({
  flagKey: MOONBOARD_LOGBOOK_IMPORT_FLAG,
  logLabel: 'MoonBoardLogbookImport',
  outageConsequence: 'new MoonBoard links and import requests stay closed until it answers',
  booleanOnly: true,
});

/** Whether new links and import requests are open. Awaits PostHog (at most 1.5 s) when stale. Never throws. */
export function isMoonBoardLogbookImportOpen(environment: FlagEnvironment = process.env): Promise<boolean> {
  return moonBoardLogbookImportFlag.isEnabled(environment);
}

/** True or false when PostHog answered for the flag, false when its answer leaves it out, null when unusable. */
export function readMoonBoardLogbookImportFlagAnswer(payload: unknown): boolean | null {
  return moonBoardLogbookImportFlag.readAnswer(payload);
}

export function __resetMoonBoardLogbookImportFlagForTests(): void {
  moonBoardLogbookImportFlag.resetForTests();
}
