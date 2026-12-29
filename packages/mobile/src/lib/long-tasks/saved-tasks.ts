// How a task that ended badly looks on the phone, and reading it back. Only what a row in "Needs a look" shows is
// kept: what the climber can do to it comes from the adapter, never from here.

import { progressFraction, type Progress, type TaskKind, type TaskRecord, type Words } from '@boardsesh/long-tasks';

const VERSION = 1;
/** The newest rows of one owner. More than this is a fault in an engine, not work the climber looks after. */
export const MAX_SAVED_TASKS = 50;
export const SAVED_TASK_LIFE_MS = 7 * 24 * 60 * 60 * 1000;

/** Every kind this version knows. A new `TaskKind` doesn't compile until it is here. */
const KNOWN_KINDS: Readonly<Record<TaskKind, true>> = {
  'video-post': true,
  'video-import': true,
  'cloud-download': true,
  'ending-scan': true,
  'find-tries': true,
  'compare-export': true,
  'reel-export': true,
  'board-download': true,
  'logbook-import': true,
  'moonboard-import': true,
  'spray-detection': true,
  'data-export': true,
  'file-logbook-import': true,
  'spray-photo-upload': true,
  'wled-install': true,
};

type Fields = Record<string, unknown>;

const fields = (stored: unknown): Fields | null =>
  typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? (stored as Fields) : null;
const finite = (stored: unknown): stored is number => typeof stored === 'number' && Number.isFinite(stored);
const text = (stored: unknown): stored is string => typeof stored === 'string' && stored !== '';
const isKind = (stored: unknown): stored is TaskKind => text(stored) && Object.hasOwn(KNOWN_KINDS, stored);

/** Their engine has nothing left after a relaunch, so a saved row would have nothing to go on with. */
const MEMORY_ONLY_KINDS: ReadonlySet<TaskKind> = new Set<TaskKind>([
  'ending-scan',
  'video-import',
  'cloud-download',
  'compare-export',
  'reel-export',
  'find-tries',
  'file-logbook-import',
  'spray-photo-upload',
]);

/** The states no engine holds after a relaunch. */
export const isKeptState = ({ kind, state }: Pick<TaskRecord, 'kind' | 'state'>): boolean =>
  (state.is === 'failed' || state.is === 'stopped') && !MEMORY_ONLY_KINDS.has(kind);

const endOf = ({ endedAt, updatedAt }: TaskRecord): number => endedAt ?? updatedAt;

/** The newest first, without those that are too old. */
function worthKeeping(records: readonly TaskRecord[], now: number): TaskRecord[] {
  return records
    .filter((record) => isKeptState(record) && now - endOf(record) < SAVED_TASK_LIFE_MS)
    .sort((first, second) => endOf(second) - endOf(first))
    .slice(0, MAX_SAVED_TASKS);
}

/** The phases say what goes on, and nothing does any more: how far it got is all that is left of them. */
function progressToSave(progress: Progress): Progress {
  if (progress.type !== 'phases') {
    return progress;
  }
  const fraction = progressFraction(progress);
  return fraction === null ? { type: 'unknown' } : { type: 'fraction', fraction };
}

function toSavedRow(record: TaskRecord) {
  const { id, kind, title, subtitle, state, origin, home, createdAt, startedAt, updatedAt, endedAt } = record;
  const progress = progressToSave(record.progress);
  return { id, kind, title, subtitle, progress, state, origin, home, createdAt, startedAt, updatedAt, endedAt };
}

/** Whether saving the second would change nothing but the time of its last tick. */
export function isSavedTheSame(first: TaskRecord, second: TaskRecord): boolean {
  const withoutTick = (record: TaskRecord) => JSON.stringify({ ...toSavedRow(record), updatedAt: null });
  return withoutTick(first) === withoutTick(second);
}

/** One owner's rows as they are saved. Null when there is nothing to save. */
export function saveTasks(records: readonly TaskRecord[], now: number): string | null {
  const tasks = worthKeeping(records, now).map(toSavedRow);
  return tasks.length === 0 ? null : JSON.stringify({ version: VERSION, tasks });
}

function parseWords(stored: unknown): Words | null {
  const { namespace, key, params } = fields(stored) ?? {};
  if (!text(namespace) || !text(key)) {
    return null;
  }
  if (params === undefined) {
    return { namespace, key };
  }
  const known = fields(params);
  if (!known || !Object.values(known).every((param) => typeof param === 'string' || finite(param))) {
    return null;
  }
  return { namespace, key, params: known as Record<string, string | number> };
}

/** Never a reason to give up the row: without it, the row just doesn't say how far it got. */
function parseProgress(stored: unknown): Progress {
  const { type, fraction, done, total, unit } = fields(stored) ?? {};
  if (type === 'fraction' && finite(fraction)) {
    return { type, fraction };
  }
  const isKnownUnit = unit === 'videos' || unit === 'bytes' || unit === 'climbs' || unit === 'rows' || unit === 'files';
  if (type === 'units' && finite(done) && finite(total) && isKnownUnit) {
    return { type, done, total, unit };
  }
  return { type: 'unknown' };
}

function parseState(stored: unknown): TaskRecord['state'] | null {
  const { is, reason, isRetryable } = fields(stored) ?? {};
  if (is === 'stopped') {
    return { is };
  }
  const words = parseWords(reason);
  return is === 'failed' && words ? { is, reason: words, isRetryable: isRetryable === true } : null;
}

function parseHome(stored: unknown): TaskRecord['home'] | null {
  const { path, params } = fields(stored) ?? {};
  if (!text(path) || !path.startsWith('/')) {
    return null;
  }
  if (params === undefined) {
    return { path };
  }
  const known = fields(params);
  return known && Object.values(known).every((param) => typeof param === 'string')
    ? { path, params: known as Record<string, string> }
    : null;
}

function parseTask(stored: unknown, owner: string | null): TaskRecord | null {
  const saved = fields(stored);
  if (!saved || !text(saved.id) || !isKind(saved.kind) || !finite(saved.createdAt) || !finite(saved.updatedAt)) {
    return null;
  }
  const title = parseWords(saved.title);
  const subtitle = parseWords(saved.subtitle);
  const state = parseState(saved.state);
  const home = parseHome(saved.home);
  if (!title || !state || !home) {
    return null;
  }
  return {
    id: saved.id,
    kind: saved.kind,
    owner,
    title,
    ...(subtitle ? { subtitle } : {}),
    progress: parseProgress(saved.progress),
    state,
    // Nothing is at work, so nothing goes on, stops or is worth a message. A retry comes with a record of its own.
    tier: { is: 'needs-app-open' },
    origin: saved.origin === 'automatic' ? 'automatic' : 'user',
    canStop: false,
    canPause: false,
    confirmStop: false,
    home,
    notifyOnDone: 'never',
    createdAt: saved.createdAt,
    ...(finite(saved.startedAt) ? { startedAt: saved.startedAt } : {}),
    updatedAt: saved.updatedAt,
    ...(finite(saved.endedAt) ? { endedAt: saved.endedAt } : {}),
  };
}

function parseJson(saved: string): unknown {
  try {
    return JSON.parse(saved);
  } catch {
    return null;
  }
}

/** The rows this version can read. Another version's list, a kind it doesn't know and a row that is too old go. */
export function parseSavedTasks(saved: string | null, owner: string | null, now: number): readonly TaskRecord[] {
  const { version, tasks } = fields(saved === null ? null : parseJson(saved)) ?? {};
  if (version !== VERSION || !Array.isArray(tasks)) {
    return [];
  }
  return worthKeeping(
    tasks.flatMap((task) => parseTask(task, owner) ?? []),
    now,
  );
}
