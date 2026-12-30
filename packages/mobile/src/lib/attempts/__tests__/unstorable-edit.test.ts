import { beforeEach, describe, expect, it, vi } from 'vitest';
import { linked } from './linked-phone';
import { here, library, phone, phoneStorage } from './linked-archive';

// The climber edits a checked video in Photos, and what Photos then says about it can't be stored.

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
import { subscribeArchive } from '../changes';
import { createEndingScan } from '../ending-scan-engine';
import { suggestedTrim, viewScan } from '../ending-scan-readings';
import { matchesTrimSource } from '../review-sources';

const video = linked('one');
const unstorable = linked('one', { durationMs: 0, edited: true, editedAtMs: 5 });

beforeEach(() => {
  phoneStorage.now = {
    reserveEnding: () => 'token',
    cancelEnding: () => {},
    reviewEnding: () => {},
    reviewOpenEnding: async () => ({ anchorMs: 9_000, rank: 0.95, trimStartMs: 2_000, trimEndMs: 11_000 }),
  };
  library.open.mockImplementation(() => ({
    opened: Promise.resolve({ uri: 'file:///movie.mp4', durationMs: 12_000 }),
    release: () => {},
  }));
});

async function checked() {
  const { archive, catalog, db, reopen } = await phone();
  here(video);
  await archive.links.add([video]);
  const scan = createEndingScan();
  const [clip] = await archive.reviewClips();
  scan.look(archive, { clips: [clip] });
  await scan.start();
  await archive.run(async () => {});
  expect(suggestedTrim(scan.state().readings.get(clip.id)!)).toEqual({ startMs: 2_000, endMs: 11_000 });
  scan.answerTrims(new Map([[clip.id, suggestedTrim(scan.state().readings.get(clip.id)!)!]]), () => true);
  await archive.run(async () => {});
  const stored = () => db.prepare('SELECT id,isTrimUsed FROM review_endings').all();
  expect(stored()).toEqual([{ id: clip.id, isTrimUsed: 1 }]);
  return { archive, catalog, clip, db, reopen, scan, stored };
}

describe('an edit in Photos that cannot be stored', () => {
  it('drops the reading and its trim for the next launch and for this one', async () => {
    const { archive, catalog, clip, db, reopen, scan, stored } = await checked();
    const before = db.prepare('SELECT version,state FROM sources').get();
    here(unstorable);
    const heard = vi.fn();
    const stopHearing = subscribeArchive(heard);
    await archive.links.look();
    stopHearing();
    expect(db.prepare('SELECT version,state FROM sources').get()).toEqual(before);
    expect(stored()).toEqual([]);
    expect(heard).toHaveBeenCalledOnce();

    // The review that is still open. Save goes by the same comparison.
    expect(await matchesTrimSource(catalog.db, clip.id, clip.sourceRevision)).toBe(false);
    const clips = await archive.reviewClips();
    expect(clips[0].sourceRevision).not.toBe(clip.sourceRevision);
    scan.look(archive, { clips });
    const { checked: known, remaining } = viewScan({ clips, readings: scan.state().readings, isRunning: false });
    expect([known.hints.size, known.openings.size, remaining.length]).toEqual([0, 0, 1]);

    const later = createEndingScan();
    const again = reopen();
    later.look(again, { clips: await again.reviewClips() });
    await again.run(async () => {});
    expect(later.state().readings.size).toBe(0);
  });

  it('is acted on once, and again after a version that can be stored', async () => {
    const { archive, clip, db, stored } = await checked();
    const deletes = vi.spyOn(archive.catalog.db, 'runAsync');
    await archive.links.look();
    expect(deletes).not.toHaveBeenCalled();
    here(unstorable);
    await archive.links.look();
    await archive.links.look();
    expect(deletes).toHaveBeenCalledOnce();

    here(video);
    await archive.links.look();
    db.prepare("INSERT INTO review_endings(id,reading) VALUES (?,'{}')").run(clip.id);
    await archive.links.look();
    expect(stored()).toHaveLength(1);
    here(unstorable);
    await archive.links.look();
    expect(stored()).toEqual([]);
  });
});
