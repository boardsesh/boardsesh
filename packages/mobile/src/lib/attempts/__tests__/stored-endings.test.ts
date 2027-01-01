import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import type { ReviewClip } from '../review';
import { testCatalog } from './fixtures';
import { linked, versionText } from './linked-phone';

// What the check of how videos end found, kept in the archive on this phone.

const { native, report } = vi.hoisted(() => ({
  report: vi.fn(),
  native: {
    reserveEnding: () => 'token',
    cancelEnding: vi.fn(),
    reviewEnding: vi.fn<(token: string, owner: string, id: string) => Promise<EndingReading>>(),
    reviewOpenEnding: vi.fn<() => Promise<EndingReading>>(),
  },
}));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    size = 1000;
    uri = 'file:///movie.mp4';
    delete() {}
  },
  Paths: {},
}));
vi.mock('expo-sqlite', () => ({}));
vi.mock('../../local-user-id', () => ({}));
vi.mock('../../error-reporting', () => ({ reportHandledError: report }));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: native }));
vi.mock('../../../../modules/video-intake/src/library', async () => ({
  ...(await import('../../../../modules/video-intake/src/library-contract')),
  videoLibrary: null,
}));
import { Archive } from '../archive';
import { createEndingScan } from '../ending-scan-engine';
import { suggestedTrim } from '../ending-scan-readings';
import { applyNews } from '../link-rows';
import { stageReview } from '../review';
import { scanRun } from '../scan-run';
import { dropReadings, keepReading } from '../stored-endings';

const ids = ['a', 'b', 'c'].map((letter) => `${letter.repeat(8)}-0000-4000-8000-000000000000`);
const [first, second, third] = ids;
const SEND: EndingReading = { anchorMs: 15_000, rank: 0.95, trimStartMs: 2_000, trimEndMs: 17_000 };
const stagedClip = (id: string): ReviewClip => ({
  id,
  outcome: null,
  durationMs: 20_000,
  addedAt: 1,
  filmedMs: null,
  project: null,
  bytes: 1000,
  width: 540,
  height: 960,
});

async function phone() {
  const { db, catalog } = await testCatalog();
  for (const id of ids) {
    await stageReview(catalog.db, stagedClip(id));
  }
  db.exec("UPDATE review SET state='ready'");
  let isCurrent = true;
  const archive = new Archive(
    'me',
    'owner',
    'private',
    catalog,
    () => isCurrent,
    async () => {},
  );
  const rows = () =>
    db.prepare('SELECT id,isTrimUsed FROM review_endings ORDER BY id').all() as {
      id: string;
      isTrimUsed: number | null;
    }[];
  /** A new engine, as after a restart, with the videos as the review reads them. */
  const open = async (of: readonly string[] = ids) => {
    const clips = (await archive.reviewClips()).filter(({ id }) => of.includes(id));
    const scan = createEndingScan();
    scan.look(archive, { clips });
    await settled(archive);
    return { scan, clips };
  };
  return { db, catalog, archive, rows, open, retire: () => (isCurrent = false) };
}
/** Everything asked of the archive so far is answered, and whoever asked has heard it. */
async function settled(archive: Archive) {
  await archive.run(async () => {}).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 0));
}
const checkedIds = () => native.reviewEnding.mock.calls.map(([, , id]) => id);

beforeEach(() => {
  vi.clearAllMocks();
  native.reviewEnding.mockReset().mockResolvedValue(SEND);
});

describe('readings kept on the phone', () => {
  it.each(['review', 'import'] as const)('can stop a %s check while the archive is busy', async (asker) => {
    const { archive } = await phone();
    const clips = await archive.reviewClips();
    const busy = Promise.withResolvers<void>();
    void archive.run(() => busy.promise);
    const scan = createEndingScan();
    scan.look(archive, { clips }, asker);
    const job = scan.start(asker);
    const starting = scan.state();
    const wasRunning = scan.isRunning(archive);
    const card = scanRun.now();
    scan.stop();
    busy.resolve();
    await job;
    expect(checkedIds()).toEqual([]);
    expect(starting).toMatchObject({
      isRunning: true,
      readingId: null,
      run: { asker, status: 'running', isQuiet: false, checked: 0, total: 3 },
    });
    expect(card).toBeNull();
    expect(wasRunning).toBe(true);
    expect(scan.state().isRunning).toBe(false);
    await scan.start(asker);
    expect(checkedIds()).toEqual(ids);
  });

  it('offers Stop on a retry at once and ignores both taps once stopped', async () => {
    const { archive } = await phone();
    const clips = await archive.reviewClips();
    const scan = createEndingScan();
    scan.look(archive, { clips: clips.slice(0, 1) }, 'import');
    native.reviewEnding.mockResolvedValueOnce({ unavailable: 1 });
    await scan.start('import');
    const run = scan.state().run;
    expect(run?.status).toBe('interrupted');
    scan.look(archive, { clips }, 'import');
    const retry = scan.start('import');
    const repeated = scan.start('import');
    const resuming = scan.state().run;
    scan.stop();
    await Promise.all([retry, repeated]);
    expect(resuming).toMatchObject({ id: run?.id, status: 'running', isQuiet: false, checked: 0, total: 3 });
    expect(scan.state().run).toMatchObject({ id: run?.id, status: 'stopped' });
    expect(checkedIds()).toEqual([first]);
  });

  it.each(['cloud', 'access'] as const)('remembers a tap before a saved %s skip has loaded', async (issue) => {
    const { archive } = await phone();
    const clips = (await archive.reviewClips()).slice(0, 1);
    await keepReading(archive, first, {
      sourceRevision: clips[0].sourceRevision,
      listedMs: clips[0].durationMs,
      state: 'skipped',
      issue,
      awaitingRead: false,
      bystander: false,
    });
    const scan = createEndingScan();
    const busy = Promise.withResolvers<void>();
    void archive.run(() => busy.promise);
    scan.look(archive, { clips }, 'import');
    const cards: ReturnType<typeof scanRun.now>[] = [];
    native.reviewEnding.mockImplementationOnce(async () => {
      cards.push(scanRun.now());
      return SEND;
    });
    const job = scan.start('import', { isByItself: true, isOwn: true });
    const tap = scan.start('import', { retryCloud: new Set([first]) });
    const before = scanRun.now();
    const waiting = scan.state().run;
    busy.resolve();
    await Promise.all([job, tap]);
    expect(before).toBeNull();
    expect(waiting).toMatchObject({ status: 'running', isQuiet: false });
    expect(checkedIds()).toEqual(issue === 'cloud' ? [first] : []);
    expect(cards).toEqual(issue === 'cloud' ? [{ checked: 0, total: 1 }] : []);
    expect(scanRun.now()).toBeNull();
    scan.forget();
  });

  it('keeps an automatic check quiet while the archive is busy', async () => {
    const { archive } = await phone();
    const clips = await archive.reviewClips();
    const scan = createEndingScan();
    scan.look(archive, { clips, filed: new Set(ids) }, 'import');
    const job = scan.start('import', { isByItself: true, isOwn: true });
    expect(scan.state().run?.isQuiet).toBe(true);
    expect(scanRun.now()).toBeNull();
    await job;
    expect(scan.state().run).toMatchObject({ status: 'done', isQuiet: true });
  });

  it('brings back every reading as it was, with nothing left to check', async () => {
    const { archive, open } = await phone();
    const before = await open();
    await before.scan.start();
    await settled(archive);
    const after = await open();
    expect(after.scan.state().readings).toEqual(before.scan.state().readings);
    expect(after.scan.state().readings.get(first)?.hint).toMatchObject({ priority: 'possible', loop: [11.5, 16.5] });
    await after.scan.start();
    expect(checkedIds()).toEqual(ids);
  });

  it('goes on with only the videos that were not checked yet', async () => {
    const { archive, open } = await phone();
    const { scan } = await open([first]);
    await scan.start();
    await settled(archive);
    const { scan: later } = await open();
    await later.start();
    expect(checkedIds()).toEqual([first, second, third]);
    expect(later.state().run).toMatchObject({ status: 'done', checked: 3, total: 3 });
  });

  it('does not begin a check when every video was checked before, also not right away', async () => {
    const { archive, open } = await phone();
    const { scan, clips } = await open([first, second]);
    await scan.start();
    await settled(archive);
    const heard = vi.fn();
    const stopHearing = [scanRun.subscribe(heard), scanRun.onEnded(heard)];
    const later = createEndingScan();
    later.look(archive, { clips });
    await later.start();
    expect(checkedIds()).toEqual([first, second]);
    expect(later.state()).toMatchObject({ isRunning: false, run: null });
    expect(later.state().readings.size).toBe(2);
    expect(heard).not.toHaveBeenCalled();
    stopHearing.forEach((stop) => stop());
  });

  it('can still check when a screen fails on what was brought back', async () => {
    const { archive, open } = await phone();
    const { scan, clips } = await open([first]);
    await scan.start();
    await settled(archive);
    const later = createEndingScan();
    later.look(archive, { clips });
    const failure = new Error('a screen');
    const stopHearing = later.subscribe(() => {
      throw failure;
    });
    await settled(archive);
    stopHearing();
    await vi.waitFor(() => expect(report).toHaveBeenCalledOnce());
    expect(report).toHaveBeenCalledWith(failure, { tags: { source: 'ending-scan', op: 'show' } });
    later.look(archive, { clips: [...clips, { ...clips[0], id: second }] });
    await later.start();
    expect(checkedIds()).toEqual([first, second]);
    expect(later.state().run?.status).toBe('done');
  });

  it('keeps a warning about a read that was cut off, and checks that video again', async () => {
    const { archive, open } = await phone();
    native.reviewEnding.mockResolvedValueOnce({ unavailable: 1, cooling: 1, reviewOnlyInterrupted: 1 });
    const { scan } = await open([first]);
    await scan.start();
    await settled(archive);
    const { scan: later } = await open([first]);
    expect(later.state().readings.get(first)).toMatchObject({
      state: 'interrupted',
      bystander: true,
      hint: { priority: 'check', needsConfirmation: true },
    });
    await later.start();
    expect(checkedIds()).toEqual([first, first]);
  });

  it('remembers which trims were taken and which were undone', async () => {
    const { archive, open, rows } = await phone();
    const { scan } = await open();
    await scan.start();
    const offered = new Map(ids.map((id) => [id, suggestedTrim(scan.state().readings.get(id)!)!]));
    expect(offered.get(first)).toEqual({ startMs: 2_000, endMs: 17_000 });
    scan.answerTrims(offered, (before) => before ?? true);
    scan.answerTrims(new Map([[second, offered.get(second)!]]), () => false);
    scan.answerTrims(new Map([[third, offered.get(third)!]]), () => undefined);
    // Not the trim that is offered now.
    scan.answerTrims(new Map([[first, { startMs: 2_000, endMs: 17_000 }]]), () => false);
    await settled(archive);
    expect(rows().map(({ isTrimUsed }) => isTrimUsed)).toEqual([1, 0, null]);
    const { readings } = (await open()).scan.state();
    expect(ids.map((id) => readings.get(id)?.isTrimUsed)).toEqual([true, false, undefined]);
  });

  it('checks a video again when its row is one this app cannot read', async () => {
    const { archive, db, open } = await phone();
    const { scan } = await open([first, second]);
    await scan.start();
    await settled(archive);
    db.prepare("UPDATE review_endings SET reading='{' WHERE id=?").run(first);
    db.prepare("UPDATE review_endings SET reading=json_set(reading,'$.format',2) WHERE id=?").run(second);
    expect((await open()).scan.state().readings.size).toBe(0);
  });
});

describe('what drops a reading', () => {
  const link = (db: Awaited<ReturnType<typeof phone>>['db'], version = versionText({ durationMs: 20_000 })) =>
    db.prepare("INSERT INTO sources(id,link,version,state) VALUES (?,?,?,'here')").run(first, 'photo-1', version);
  /** Photos can't be opened here, so the row is written as a finished check leaves it. */
  const reading = (db: Awaited<ReturnType<typeof phone>>['db']) =>
    db
      .prepare('INSERT INTO review_endings(id,reading) VALUES (?,?)')
      .run(first, JSON.stringify({ format: 1, listedMs: 20_000, state: 'checked' }));

  it('is an edit in Photos or another video, not a look that changed nothing', async () => {
    const { db, open, rows } = await phone();
    link(db);
    reading(db);
    // Every launch counts its versions anew, so the number itself is never what is compared.
    expect((await open([first])).scan.state().readings.get(first)?.state).toBe('checked');
    db.exec("UPDATE sources SET state='gone'");
    expect((await open([first])).scan.state().readings.size).toBe(0);
    db.exec("UPDATE sources SET state='here',version=version,still='a.jpg'");
    expect((await open([first])).scan.state().readings.size).toBe(1);
    const edited = versionText({ durationMs: 20_000, edited: true, editedAtMs: 5 });
    db.prepare('UPDATE sources SET version=?').run(edited);
    expect(rows()).toEqual([]);
    reading(db);
    db.prepare('UPDATE sources SET link=?').run(linked('photo-2').link);
    expect(rows()).toEqual([]);
    expect((await open([first])).scan.state().readings.size).toBe(0);
  });

  it('is an edit that cannot be stored, not a video that left and came back', async () => {
    const { catalog, db, open, rows } = await phone();
    const { link: address, version } = linked('photo-1', { durationMs: 20_000 });
    db.prepare("INSERT INTO sources(id,link,version,state) VALUES (?,?,?,'gone')").run(
      first,
      address,
      versionText({ durationMs: 20_000 }),
    );
    reading(db);
    await applyNews(catalog, [{ id: first, link: address, state: 'here', version }]);
    expect((await open([first])).scan.state().readings.size).toBe(1);
    db.exec("UPDATE sources SET state='gone'");
    await applyNews(catalog, [{ id: first, link: address, state: 'here', version: { ...version, durationMs: 0 } }]);
    // The row still has the version from before, and is within reach again.
    expect(db.prepare('SELECT state,version FROM sources').get()).toEqual({
      state: 'here',
      version: versionText({ durationMs: 20_000 }),
    });
    expect(rows()).toEqual([]);
  });

  it('is a copy in Boardsesh, or another source for the same video', async () => {
    const { db, rows } = await phone();
    link(db);
    reading(db);
    db.exec("UPDATE sources SET copy=NULL,state='here'");
    expect(rows()).toHaveLength(1);
    db.exec("UPDATE sources SET copy='kept'");
    expect(rows()).toEqual([]);
    reading(db);
    // As the list of another phone brings it in (`link-list.ts`).
    db.prepare("INSERT OR REPLACE INTO sources(id,link,version,state) VALUES (?,?,?,'unmatched')").run(
      first,
      'photo-1',
      versionText({ durationMs: 20_000 }),
    );
    expect(rows()).toEqual([]);
  });

  it('does not keep a reading of the version from before an edit', async () => {
    const { archive, db, open, rows } = await phone();
    const pending = Promise.withResolvers<EndingReading>();
    native.reviewEnding.mockReturnValueOnce(pending.promise);
    const { scan } = await open([first]);
    const job = scan.start();
    await settled(archive);
    link(db);
    pending.resolve(SEND);
    await job;
    await settled(archive);
    expect(rows()).toEqual([]);
  });

  it('is removing the video or saving it, also while it is being read', async () => {
    const { archive, db, open, rows } = await phone();
    const { scan } = await open([first, second]);
    await scan.start();
    await settled(archive);
    await archive.discardReview(first);
    expect(rows().map(({ id }) => id)).toEqual([second]);
    // A removal that the app could not finish.
    db.prepare("UPDATE review SET state='removing' WHERE id=?").run(second);
    expect(rows()).toEqual([]);

    const pending = Promise.withResolvers<EndingReading>();
    native.reviewEnding.mockReturnValueOnce(pending.promise);
    const { scan: later } = await open([third]);
    const job = later.start();
    await settled(archive);
    db.prepare('DELETE FROM review WHERE id=?').run(third);
    pending.resolve(SEND);
    await job;
    await settled(archive);
    expect(rows()).toEqual([]);
  });

  it('is the account going, which leaves the videos', async () => {
    const { archive, db, open, retire, rows } = await phone();
    const { scan, clips } = await open();
    await scan.start();
    retire();
    await archive.close(() => dropReadings(archive));
    expect(rows()).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS count FROM review').get()).toEqual({ count: 3 });
    // Nothing is brought back for a screen that is still up.
    scan.look(archive, { clips });
    await settled(archive);
    expect(report).not.toHaveBeenCalled();
  });

  it('is not the archive closing for the same account', async () => {
    const { archive, open, rows } = await phone();
    const { scan } = await open();
    await scan.start();
    await settled(archive);
    await archive.close();
    expect(rows()).toHaveLength(3);
  });
});

it('replaces a trigger with another body, and writes nothing when they are the same', async () => {
  const { catalog, db, rows } = await phone();
  const triggers = () => db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY name").all();
  const changes = () => db.prepare('PRAGMA schema_version').get();
  const before = [triggers(), changes()];
  await catalog.initialize('owner');
  expect([triggers(), changes()]).toEqual(before);
  db.exec(`DROP TRIGGER forget_ending;
    CREATE TRIGGER forget_ending AFTER DELETE ON review BEGIN SELECT 1; END;`);
  await catalog.initialize('owner');
  expect(triggers()).toEqual(before[0]);
  db.prepare("INSERT INTO review_endings(id,reading) VALUES (?,'{}')").run(first);
  db.prepare('DELETE FROM review WHERE id=?').run(first);
  expect(rows()).toEqual([]);
});

it('finishes the check in memory when nothing can be written, and says so once', async () => {
  const { archive, db, open } = await phone();
  const { scan } = await open();
  db.exec('DROP TABLE review_endings');
  await scan.start();
  await settled(archive);
  expect(scan.state().run).toMatchObject({ status: 'done', checked: 3, likely: 3 });
  expect(scan.state().readings.size).toBe(3);
  await vi.waitFor(() => expect(report).toHaveBeenCalledOnce());
  expect(report.mock.calls[0][0].message).toBe('A video check could not be kept on the phone');
});
