import { NO_NAME } from '../climb-name';
import { isSameVideo, LibraryItem } from './link-version';
import { matchesPost, postLinks } from './post-links';
import { isUndated, savedInSession } from './review-session';
import {
  linkedBytes,
  readClip,
  type Attempt,
  type AttemptQuery,
  type Clip,
  type LibraryExtent,
  type LibraryScope,
  type LinkState,
  type ProjectKey,
  type ProjectUsage,
} from './types';

type Bind = string | number | null;
export type CatalogDb = {
  getFirstSync<Result>(sql: string, params: Bind[]): Result | null;
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params: Bind[]): Promise<unknown>;
  getFirstAsync<Result>(sql: string, params: Bind[]): Promise<Result | null>;
  getAllAsync<Result>(sql: string, params: Bind[]): Promise<Result[]>;
};

// Index immutable JSON fields. Replacing one payload updates all indexes in the same statement.
const SCHEMA = `
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS clips (
 id TEXT PRIMARY KEY NOT NULL,
 payload TEXT NOT NULL,
 revision INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('importing','ready','remote','missing','removing','evicting')),
 digest TEXT,
 synced INTEGER,
 board TEXT AS (json_extract(payload,'$.boardName')) STORED,
 climb TEXT AS (json_extract(payload,'$.climbUuid')) STORED,
 tick TEXT AS (json_extract(payload,'$.tickUuid')),
 filmed INTEGER AS (json_extract(payload,'$.recordedAt')),
 angle REAL AS (json_extract(payload,'$.angle')),
 ordinal INTEGER AS (json_extract(payload,'$.attemptNumber')),
 bytes INTEGER AS (json_extract(payload,'$.bytes')) STORED,
 sent INTEGER AS (json_extract(payload,'$.outcome')='send') STORED
);
CREATE INDEX IF NOT EXISTS project ON clips(board,climb,filmed DESC,id DESC);
CREATE INDEX IF NOT EXISTS by_tick ON clips(board,climb,tick,filmed DESC,id DESC);
CREATE INDEX IF NOT EXISTS by_angle ON clips(board,climb,angle,filmed DESC,id DESC);
CREATE INDEX IF NOT EXISTS by_attempt ON clips(board,climb,ordinal);
CREATE INDEX IF NOT EXISTS by_state ON clips(state);
CREATE TABLE IF NOT EXISTS preferences(key TEXT PRIMARY KEY, setting TEXT NOT NULL);
PRAGMA user_version=1;
COMMIT;`;

/**
 * Where the video of a row is when it is not a file of ours. Additive to v1 as well: an app from before links
 * reads the rows and only finds no file. `version` tells an edit in Photos. `copy` is a file that the climber
 * asked for, at the usual path, made from `copyVersion`. `still` is a file name, `stillOf` what it shows.
 * `album` holds the links that we put in the climber's album.
 */
const SOURCES = `CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY NOT NULL,
  link TEXT,
  sharedId TEXT,
  version TEXT,
  state TEXT NOT NULL,
  copy TEXT,
  copyVersion TEXT,
  still TEXT,
  stillOf TEXT
);
CREATE TABLE IF NOT EXISTS album (link TEXT PRIMARY KEY NOT NULL);`;

/**
 * What the check of how a video in review ends found, and whether they took its trim (null: not answered). Additive
 * to v1 as well. The triggers are part of the database, so an app from before this drops the same rows. `sourceRevision`
 * only counts within one launch: here a reading lasts for as long as its video keeps its address, version and file.
 */
const ENDINGS = `CREATE TABLE IF NOT EXISTS review_endings (
  id TEXT PRIMARY KEY NOT NULL,
  reading TEXT NOT NULL,
  isTrimUsed INTEGER CHECK(isTrimUsed IN (0,1))
);
CREATE TRIGGER IF NOT EXISTS forget_ending AFTER DELETE ON review
  BEGIN DELETE FROM review_endings WHERE id=OLD.id; END;
CREATE TRIGGER IF NOT EXISTS forget_removed_ending AFTER UPDATE OF state ON review WHEN NEW.state='removing'
  BEGIN DELETE FROM review_endings WHERE id=NEW.id; END;
CREATE TRIGGER IF NOT EXISTS forget_linked_ending AFTER INSERT ON sources
  BEGIN DELETE FROM review_endings WHERE id=NEW.id; END;
CREATE TRIGGER IF NOT EXISTS forget_edited_ending AFTER UPDATE OF link,version,copy ON sources
  WHEN OLD.link IS NOT NEW.link OR OLD.version IS NOT NEW.version OR OLD.copy IS NOT NEW.copy
  BEGIN DELETE FROM review_endings WHERE id=NEW.id; END;`;

type Named = 'payload' | 'project';
/** `realClimbName` in SQL, about the JSON of a saved video (`payload`) or of one that still has to be sorted. */
export const isNameless = (json: Named) => `trim(json_extract(${json},'$.climbName')) IN ('','${NO_NAME}')`;
/**
 * The names of climbs that a video was saved without, found later. They stay beside the videos: a new revision in
 * the background would be an edit for personal storage, and two phones that both write one down would each have a
 * version of their own. SQLite only uses the index for a question with that very text in it.
 */
const NAMES = `CREATE TABLE IF NOT EXISTS climb_names (
  board TEXT NOT NULL, climb TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(board,climb)
);
CREATE INDEX IF NOT EXISTS nameless ON clips(board,climb) WHERE ${isNameless('payload')};`;
/** Null for a video that has a name of its own. The only place where a found name meets its video. */
export const foundName = (json: Named) => `(SELECT name FROM climb_names WHERE ${isNameless(json)}
  AND board=json_extract(${json},'$.boardName') AND climb=json_extract(${json},'$.climbUuid')) AS foundName`;

export type RecordState = 'importing' | 'ready' | 'missing' | 'remote' | 'removing' | 'evicting';
export type ClipRow = {
  payload: string;
  revision: number;
  state: RecordState;
  digest: string | null;
  synced: number | null;
  link?: LinkState | null;
  libraryLink?: string | null;
  copy?: string | null;
  version?: string | null;
  copyVersion?: string | null;
  foundName?: string | null;
  checkFinishBeforePost?: number;
};
const sourceOf = (table: 'clips' | 'review', column: string) => `(SELECT ${column} FROM sources WHERE id=${table}.id)`;
export const linkOf = (table: 'clips' | 'review') =>
  `${sourceOf(table, 'state')} AS link,${sourceOf(table, 'copy')} AS copy,
   ${sourceOf(table, 'version')} AS version,${sourceOf(table, 'copyVersion')} AS copyVersion`;
export const fields = `payload,revision,state,digest,synced,${linkOf('clips')},${sourceOf('clips', 'link')} AS libraryLink,
  EXISTS(SELECT 1 FROM post_finish_checks WHERE id=clips.id) AS checkFinishBeforePost,
  ${foundName('payload')}`;
const visible = "state IN ('ready','remote','missing')";
/** The latest first. Those without a recording time come after all the others, as while they are being sorted. */
const inOrder = `${isUndated},filmed DESC,id DESC`;
/** One page of a list is never longer than this. */
export const LIST_AT_MOST = 250;

/** The videos of a list before any filter. A number that stands for that list has to come from here too. */
export function inScope({ boardName, climbUuid, session }: LibraryScope): { where: string[]; params: Bind[] } {
  if (boardName !== undefined) {
    return { where: [visible, 'board=?', 'climb=?'], params: [boardName, climbUuid] };
  }
  if (session) {
    const { where, params } = savedInSession(session);
    return { where: [visible, where], params };
  }
  return { where: [visible], params: [] };
}

function matching(query: AttemptQuery) {
  const { tickUuid, angle, until, outcome, hasPost } = query;
  const { where, params } = inScope(query);
  if (tickUuid !== undefined) {
    where.push('tick IS ?');
    params.push(tickUuid);
  }
  if (angle !== undefined) {
    where.push('angle=?');
    params.push(angle);
  }
  if (until !== undefined) {
    // One that nobody knows the time of may be from before.
    where.push(`(filmed<? OR ${isUndated})`);
    params.push(until);
  }
  if (outcome !== undefined) {
    where.push('sent=?');
    params.push(outcome === 'send' ? 1 : 0);
  }
  if (hasPost) {
    where.push("(json_extract(payload,'$.postId') IS NOT NULL OR id IN (SELECT value FROM json_each(?)))");
    params.push(JSON.stringify(postLinks.ids()));
  }
  return { where, params };
}

function linkFields({ link, libraryLink, copy, version, copyVersion }: ClipRow): Partial<Attempt> {
  if (!link) {
    return {};
  }
  if (copy !== 'kept') {
    return {
      link,
      ...(libraryLink ? { libraryItem: new LibraryItem(libraryLink) } : {}),
      ...(version ? { version } : {}),
    };
  }
  // Copies installed before the stamp was added keep their original generation until replaced.
  const { installedRevision = 0, ...metadata } = (copyVersion ? JSON.parse(copyVersion) : {}) as {
    installedRevision?: number;
  };
  return {
    link,
    isKept: true,
    libraryItem: new LibraryItem(installedRevision),
    ...(copyVersion ? { version: JSON.stringify(metadata) } : {}),
    ...(isSameVideo(copyVersion, version) ? {} : { isCopyOld: true }),
  };
}

/** An unrelated edit must not commit a pending post before its source is checked. */
export const storedClip = ({ payload }: ClipRow): Clip => readClip(JSON.parse(payload));

export function parseRow(row: ClipRow): Attempt {
  const clip = storedClip(row);
  const source = linkFields(row);
  const link = postLinks.get(clip.id);
  return {
    ...clip,
    climbName: row.foundName ?? clip.climbName,
    ...(row.checkFinishBeforePost && clip.outcome === 'send' ? { checkFinishBeforePost: true } : {}),
    ...source,
    ...(link && matchesPost(link, clip.id, source) ? { postId: link.postId } : {}),
    local: row.state === 'ready' && (!row.link || row.link === 'here' || row.copy === 'kept'),
    cloud: row.synced !== null,
    ...(row.synced === null && row.digest !== null ? { transferPending: true } : {}),
    ...(row.state === 'ready' && row.synced === row.revision ? { canEvict: true } : {}),
  };
}

export class Catalog {
  constructor(readonly db: CatalogDb) {}

  async initialize(ownerKey: string) {
    const version = await this.db.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []);
    if (version?.user_version === 0) {
      await this.db.execAsync(SCHEMA);
    } else if (version?.user_version !== 1) {
      throw new Error('Unknown archive version');
    }
    await this.db.runAsync("INSERT OR IGNORE INTO preferences VALUES('owner',?)", [ownerKey]);
    if ((await this.setting('owner')) !== ownerKey) {
      throw new Error('Archive unavailable');
    }
    // Additive to v1 so an older app can still read its library. Inbox files are
    // invisible to project cleanup and personal sync until a review is committed.
    // Both tables use the same movie path. Reserve inbox IDs even when a cloud
    // restore supplies the UUID (including a case change on iOS).
    await this.db.execAsync(`CREATE TABLE IF NOT EXISTS review (
      id TEXT PRIMARY KEY NOT NULL,
      filmedMs INTEGER,
      addedAt INTEGER NOT NULL,
      durationMs INTEGER NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      bytes INTEGER NOT NULL,
      outcome TEXT CHECK(outcome IN ('send','try')),
      project TEXT,
      state TEXT NOT NULL CHECK(state IN ('importing','ready','missing','removing'))
    );
    CREATE TABLE IF NOT EXISTS review_turns (id TEXT PRIMARY KEY NOT NULL);
    CREATE TRIGGER IF NOT EXISTS forget_review_turn AFTER DELETE ON review
      BEGIN DELETE FROM review_turns WHERE id=OLD.id; END;
    CREATE TABLE IF NOT EXISTS post_finish_checks (id TEXT PRIMARY KEY NOT NULL);
    CREATE TRIGGER IF NOT EXISTS forget_post_finish_check AFTER DELETE ON clips
      BEGIN DELETE FROM post_finish_checks WHERE id=OLD.id; END;
    CREATE TRIGGER IF NOT EXISTS protect_review_movie BEFORE INSERT ON clips
      WHEN EXISTS(SELECT 1 FROM review WHERE id=lower(NEW.id))
      BEGIN SELECT RAISE(ABORT, 'Recording still in review'); END;
    CREATE TRIGGER IF NOT EXISTS protect_filed_movie BEFORE INSERT ON review
      WHEN EXISTS(SELECT 1 FROM clips WHERE id=NEW.id)
      BEGIN SELECT RAISE(ABORT, 'Recording already filed'); END;
    ${SOURCES}
    ${NAMES}
    ${ENDINGS}`);
  }

  async setting(key: string) {
    return (await this.db.getFirstAsync<{ setting: string }>('SELECT setting FROM preferences WHERE key=?', [key]))
      ?.setting;
  }

  async list(query: AttemptQuery) {
    const { limit = 50, offset = 0 } = query;
    const { where, params } = matching(query);
    const rows = await this.db.getAllAsync<ClipRow>(
      `SELECT ${fields} FROM clips WHERE ${where.join(' AND ')} ORDER BY ${inOrder} LIMIT ? OFFSET ?`,
      [...params, Math.max(1, Math.min(limit, LIST_AT_MOST)), Math.max(0, offset)],
    );
    return rows.map(parseRow);
  }

  /** Every video of a list that plays from the climber's photos, in its order. Only their ids, so not in pages. */
  async linkedIds(query: AttemptQuery) {
    const { where, params } = matching(query);
    const linked = "EXISTS(SELECT 1 FROM sources WHERE id=clips.id AND state='here' AND copy IS NOT 'kept')";
    const rows = await this.db.getAllAsync<{ id: string }>(
      `SELECT id FROM clips WHERE ${[...where, linked].join(' AND ')} ORDER BY ${inOrder}`,
      params,
    );
    return rows.map(({ id }) => id);
  }

  async extent(scope: LibraryScope): Promise<LibraryExtent> {
    const { where, params } = inScope(scope);
    const rows = await this.db.getAllAsync<{ angle: number; count: number }>(
      `SELECT angle,COUNT(*) AS count FROM clips WHERE ${where.join(' AND ')} GROUP BY angle ORDER BY angle`,
      params,
    );
    return { count: rows.reduce((sum, { count }) => sum + count, 0), angles: rows.map(({ angle }) => angle) };
  }

  async nextNumber({ boardName, climbUuid }: ProjectKey) {
    const last = await this.db.getFirstAsync<{ ordinal: number | null }>(
      'SELECT MAX(ordinal) AS ordinal FROM clips WHERE board=? AND climb=?',
      [boardName, climbUuid],
    );
    return (last?.ordinal ?? 0) + 1;
  }

  async byIds(ids: readonly string[]) {
    const rows = await this.db.getAllAsync<ClipRow>(
      `SELECT ${fields} FROM clips WHERE id IN (SELECT value FROM json_each(?)) AND ${visible}`,
      [JSON.stringify(ids)],
    );
    return rows.map(parseRow);
  }

  find(id: string) {
    return this.db.getFirstAsync<ClipRow>(`SELECT ${fields} FROM clips WHERE id=?`, [id]);
  }

  async stage(clip: Clip) {
    await this.db.runAsync("INSERT INTO clips(id,payload,revision,state) VALUES (?,?,?,'importing')", [
      clip.id,
      JSON.stringify(readClip(clip)),
      Date.now(),
    ]);
  }

  async change(id: string, clip: Clip, revision: number) {
    await this.db.runAsync(`UPDATE clips SET payload=?,revision=? WHERE id=? AND ${visible}`, [
      JSON.stringify(readClip(clip)),
      revision,
      id,
    ]);
  }

  async setState(id: string, state: RecordState) {
    await this.db.runAsync('UPDATE clips SET state=? WHERE id=?', [state, id]);
  }

  pending() {
    return this.db.getAllAsync<ClipRow>(
      `SELECT ${fields} FROM clips WHERE state IN ('importing','removing','evicting')`,
      [],
    );
  }

  usage() {
    return this.db.getAllAsync<ProjectUsage>(
      `SELECT board AS boardName,climb AS climbUuid,
      COALESCE(MAX(CASE WHEN NOT ${isNameless('payload')} THEN json_extract(payload,'$.climbName') END),
        (SELECT name FROM climb_names WHERE board=clips.board AND climb=clips.climb),
        json_extract(payload,'$.climbName')) AS climbName, COUNT(*) AS count,
      SUM(CASE WHEN state='ready' AND bytes>${linkedBytes} THEN bytes ELSE 0 END) AS localBytes,
      SUM(CASE WHEN synced IS NOT NULL AND bytes>${linkedBytes} THEN bytes ELSE 0 END) AS cloudBytes,
      SUM(sent) AS sends,
      SUM(CASE WHEN state='ready' AND synced=revision THEN bytes ELSE 0 END) AS reclaimable
      FROM clips WHERE ${visible} GROUP BY board,climb ORDER BY localBytes DESC,board,climb`,
      [],
    );
  }
}
