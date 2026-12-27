import { focusManager, onlineManager } from '@tanstack/react-query';
import { ClientError } from 'graphql-request';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clip } from '../types';

const { phone } = vi.hoisted(() => ({
  phone: {
    db: null as object | null,
    names: vi.fn(),
    sessions: vi.fn(),
    request: vi.fn(),
  },
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => phone.db }));
vi.mock('../../../db/queries/video-climbs-local', () => ({
  climbNamesLocal: phone.names,
  sessionsOfLogsLocal: phone.sessions,
}));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: phone.request }) }));

import type { Archive } from '../archive';
import { parseRow, storedClip } from '../catalog';
import { notifyArchive, subscribeArchive } from '../changes';
import { fillNames } from '../fill-names';
import { fixture, project } from './fixtures';
import { files, phone as openPhone } from './linked-archive';

const stops: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  phone.db = {};
  phone.names.mockResolvedValue([]);
  phone.sessions.mockResolvedValue([]);
  phone.request.mockResolvedValue({ sessionDetail: null, climb: null });
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  onlineManager.setOnline(true);
  focusManager.setFocused(undefined);
  vi.useRealTimers();
});

async function archiveWith(...clips: Partial<Clip>[]) {
  const { db, archive, retire } = await openPhone();
  const save = (changes: Partial<Clip>) => {
    const clip = fixture({ climbName: '', layoutId: null, sessionId: null, ...changes });
    db.prepare("INSERT INTO clips(id,payload,revision,state) VALUES(?,?,7,'ready')").run(clip.id, JSON.stringify(clip));
    return clip;
  };
  const saved = clips.map(save);
  const read = async (id: string) => {
    const row = await archive.catalog.find(id);
    if (!row) {
      throw new Error('gone');
    }
    return row;
  };
  return { db, archive, retire, save, saved, read, nameOf: async (id: string) => parseRow(await read(id)).climbName };
}
const start = (archive: Archive) => stops.push(fillNames(archive));
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const tick = (climbUuid: string, climbName: string | null, boardType = 'kilter') => ({
  uuid: 'log',
  boardType,
  climbUuid,
  climbName,
  layoutId: 1,
});

describe('videos whose climb has no name', () => {
  it('get it from another video, then from this phone, and only then from the server', async () => {
    const { archive, saved, nameOf } = await archiveWith(
      { climbUuid: 'twin' },
      { climbUuid: 'twin', climbName: 'Old name', recordedAt: 1000 },
      { climbUuid: 'twin', climbName: 'The ridge', recordedAt: 2000 },
      { climbUuid: 'downloaded', recordedAt: 2000 },
      { climbUuid: 'in-session', recordedAt: 1000, sessionId: 'evening' },
    );
    phone.names.mockResolvedValue([{ boardName: 'kilter', climbUuid: 'downloaded', name: 'Left hand first' }]);
    phone.request.mockResolvedValue({ sessionDetail: { ticks: [tick('in-session', 'Crimp city')] } });
    start(archive);
    await wait();
    expect(await Promise.all(saved.map(({ id }) => nameOf(id)))).toEqual([
      'The ridge',
      'Old name',
      'The ridge',
      'Left hand first',
      'Crimp city',
    ]);
    expect(phone.names.mock.calls[0].slice(1)).toEqual([
      'me',
      [expect.objectContaining({ climbUuid: 'downloaded' }), expect.objectContaining({ climbUuid: 'in-session' })],
    ]);
    expect(phone.request.mock.calls.map(([, variables]) => variables)).toEqual([{ sessionId: 'evening' }]);
    expect((await archive.usage()).map(({ climbName }) => climbName).sort()).toEqual([
      'Crimp city',
      'Left hand first',
      'The ridge',
    ]);
  });

  it('get the name that another video has, also when the newest one only says that it has none', async () => {
    const { archive, saved, nameOf } = await archiveWith(
      { climbUuid: 'twin', climbName: 'The ridge', recordedAt: 1000 },
      { climbUuid: 'twin', climbName: 'Unknown Climb', recordedAt: 3000 },
      { climbUuid: 'twin', recordedAt: 2000, layoutId: 1 },
    );
    start(archive);
    await wait();
    expect(await Promise.all(saved.map(({ id }) => nameOf(id)))).toEqual(['The ridge', 'The ridge', 'The ridge']);
    expect([phone.names.mock.calls.length, phone.request.mock.calls.length]).toEqual([0, 0]);
  });

  it('never take the name of a climb on another board', async () => {
    const { db, archive, saved, nameOf } = await archiveWith(
      { climbUuid: 'twin' },
      { climbUuid: 'twin', boardName: 'tension', climbName: 'Not this one' },
    );
    start(archive);
    await wait();
    expect(await nameOf(saved[0].id)).toBe('');
    expect(db.prepare('SELECT * FROM climb_names').all()).toEqual([]);
    // It is still without a name, so the next one is asked.
    expect(phone.names.mock.calls[0]?.[2]).toEqual([
      expect.objectContaining({ boardName: 'kilter', climbUuid: 'twin' }),
    ]);
  });

  it('tell every open list once a name is there, and nobody when none was found', async () => {
    const heard = vi.fn();
    stops.push(subscribeArchive(heard));
    const { archive } = await archiveWith({ climbUuid: 'downloaded' });
    start(archive);
    await wait();
    expect(heard).not.toHaveBeenCalled();
    phone.names.mockResolvedValue([{ boardName: 'kilter', climbUuid: 'downloaded', name: 'Left hand first' }]);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await wait();
    expect(heard).toHaveBeenCalledOnce();
  });

  it('are not asked about again once their climb has a name beside them', async () => {
    const { db, archive } = await archiveWith({ sessionId: 'evening', layoutId: 1 });
    const { id, durationMs, width, height, bytes } = fixture();
    db.prepare(
      `INSERT INTO review(id,filmedMs,addedAt,durationMs,width,height,bytes,outcome,project,state)
       VALUES(?,1000,2000,?,?,?,?,'send',?,'ready')`,
    ).run(id, durationMs, width, height, bytes, JSON.stringify({ ...project, climbName: '' }));
    db.prepare("INSERT INTO climb_names VALUES('kilter','climb','The ridge')").run();
    start(archive);
    await wait();
    expect([phone.names.mock.calls.length, phone.request.mock.calls.length]).toEqual([0, 0]);
  });

  it('are named before they are sorted as well, and keep that name when they are saved', async () => {
    const { db, archive } = await archiveWith();
    const { id, durationMs, width, height, bytes } = fixture();
    const choice = { ...project, climbName: 'Unknown Climb', sessionId: 'evening' };
    db.prepare(
      `INSERT INTO review(id,filmedMs,addedAt,durationMs,width,height,bytes,outcome,project,state)
       VALUES(?,1000,2000,?,?,?,?,'send',?,'ready')`,
    ).run(id, durationMs, width, height, bytes, JSON.stringify(choice));
    files.set(`private/${id}.mp4`, bytes);
    phone.request.mockResolvedValue({ sessionDetail: { ticks: [tick('climb', 'The ridge')] } });
    start(archive);
    await wait();
    expect(phone.request.mock.calls.map(([, variables]) => variables)).toEqual([{ sessionId: 'evening' }]);
    expect((await archive.reviewClips()).map((clip) => clip.project)).toEqual([{ ...choice, climbName: 'The ridge' }]);
    await archive.finishReview([id]);
    expect((await archive.list({})).map(({ climbName }) => climbName)).toEqual(['The ridge']);
  });

  it('are not edited for it: personal storage sees no change, and an edit later leaves the name where it is', async () => {
    const { archive, saved, read, nameOf } = await archiveWith({ climbUuid: 'downloaded' });
    const [{ id }] = saved;
    phone.names.mockResolvedValue([{ boardName: 'kilter', climbUuid: 'downloaded', name: 'Left hand first' }]);
    start(archive);
    await wait();
    const row = await read(id);
    expect([storedClip(row).climbName, row.revision, await nameOf(id)]).toEqual(['', 7, 'Left hand first']);
    await archive.update(id, { outcome: 'send' });
    expect(await nameOf(id)).toBe('Left hand first');
  });

  it('never change a name that is there, and nobody is asked about it', async () => {
    const { db, archive, saved, nameOf } = await archiveWith({ climbName: 'Good name' });
    db.prepare("INSERT INTO climb_names VALUES('kilter','climb','Another name')").run();
    start(archive);
    await wait();
    expect(await nameOf(saved[0].id)).toBe('Good name');
    expect([phone.names.mock.calls.length, phone.request.mock.calls.length]).toEqual([0, 0]);
  });

  it('ask for the session of their log, or for its day, and never say when anything was filmed', async () => {
    const { archive, saved, nameOf } = await archiveWith(
      { climbUuid: 'one', tickUuid: 'log-1' },
      { climbUuid: 'two', tickUuid: 'log-2' },
      { climbUuid: 'three', tickUuid: 'not-here' },
    );
    phone.sessions.mockResolvedValue([
      { uuid: 'log-1', sessionId: 'evening', climbedAt: '2026-12-20 19:00:00' },
      { uuid: 'log-2', sessionId: null, climbedAt: '2026-12-21 19:00:00' },
    ]);
    phone.request.mockImplementation(async (_document, { sessionId }) => ({
      sessionDetail: { ticks: [sessionId === 'evening' ? tick('one', 'First') : tick('two', 'Second')] },
    }));
    start(archive);
    await wait();
    const sessions = phone.request.mock.calls.map(([, variables]) => variables as unknown);
    expect(sessions).toHaveLength(2);
    expect(sessions).toEqual(expect.arrayContaining([{ sessionId: 'daily:me:2026-12-21' }, { sessionId: 'evening' }]));
    expect(await Promise.all(saved.map(({ id }) => nameOf(id)))).toEqual(['First', 'Second', '']);
  });

  it('ask for the climb itself when its board is known', async () => {
    const { archive, saved, nameOf } = await archiveWith({ climbUuid: 'one', layoutId: 1, angle: 45 });
    phone.request.mockResolvedValue({ climb: { name: 'The ridge' } });
    start(archive);
    await wait();
    expect(phone.request).toHaveBeenCalledOnce();
    expect(phone.request.mock.calls[0][1]).toMatchObject({
      boardName: 'kilter',
      climbUuid: 'one',
      layoutId: 1,
      angle: 45,
    });
    expect(await nameOf(saved[0].id)).toBe('The ridge');
  });

  it('ask five questions and rest, and do not repeat one that did not help for a while', async () => {
    const { archive } = await archiveWith(
      ...Array.from({ length: 7 }, (_, index) => ({ climbUuid: `climb-${index}`, sessionId: `session-${index}` })),
    );
    start(archive);
    await wait();
    expect(phone.request).toHaveBeenCalledTimes(5);
    await wait(15_000);
    expect(phone.request).toHaveBeenCalledTimes(7);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await wait(60_000);
    expect(phone.request).toHaveBeenCalledTimes(7);
    await wait(30 * 60_000);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await wait();
    expect(phone.request).toHaveBeenCalledTimes(12);
  });

  it('wait for a signal, and lose no question to a bad one', async () => {
    const { archive, saved, nameOf } = await archiveWith({ sessionId: 'evening' });
    onlineManager.setOnline(false);
    start(archive);
    await wait();
    expect(phone.request).not.toHaveBeenCalled();
    phone.request.mockRejectedValueOnce(new TypeError('Network request failed'));
    onlineManager.setOnline(true);
    await wait();
    expect(phone.request).toHaveBeenCalledOnce();
    phone.request.mockResolvedValue({ sessionDetail: { ticks: [tick('climb', 'The ridge')] } });
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    await wait();
    expect(await nameOf(saved[0].id)).toBe('The ridge');
  });

  it("take the server's words for no name as no name, whoever says them", async () => {
    const { db, archive, saved, nameOf } = await archiveWith(
      { climbUuid: 'one', climbName: 'Unknown Climb', sessionId: 'evening', layoutId: 1, recordedAt: 3000 },
      { climbUuid: 'one', recordedAt: 2000, sessionId: 'evening', layoutId: 1 },
      { climbUuid: 'two', climbName: 'Unknown Climb', recordedAt: 1000 },
    );
    phone.names.mockResolvedValue([{ boardName: 'kilter', climbUuid: 'two', name: 'Unknown Climb' }]);
    phone.request.mockImplementation(async (_document, { sessionId }) =>
      sessionId ? { sessionDetail: { ticks: [tick('one', 'Unknown Climb')] } } : { climb: { name: 'The ridge' } },
    );
    start(archive);
    await wait();
    // Its session didn't know the name, and the climb itself was still asked.
    expect(phone.request).toHaveBeenCalledTimes(2);
    expect(await Promise.all(saved.map(({ id }) => nameOf(id)))).toEqual(['The ridge', 'The ridge', 'Unknown Climb']);
    expect(db.prepare('SELECT climb,name FROM climb_names').all()).toEqual([{ climb: 'one', name: 'The ridge' }]);
    expect((await archive.usage()).map(({ climbName }) => climbName).sort()).toEqual(['The ridge', 'Unknown Climb']);
  });

  it('ask nothing more and keep no answer when the account goes while a question is on its way', async () => {
    const { db, archive, retire } = await archiveWith(
      { climbUuid: 'one', sessionId: 'evening', recordedAt: 2000 },
      { climbUuid: 'two', sessionId: 'morning', recordedAt: 1000 },
    );
    let answer = (_detail: object) => {};
    phone.request.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    start(archive);
    await wait();
    expect(phone.request).toHaveBeenCalledOnce();
    retire();
    answer({ sessionDetail: { ticks: [tick('one', 'First')] } });
    await wait(60_000);
    expect(phone.request).toHaveBeenCalledOnce();
    expect(db.prepare('SELECT * FROM climb_names').all()).toEqual([]);
  });

  it('go on with the others when the server refuses one', async () => {
    const { archive, saved, nameOf } = await archiveWith(
      { climbUuid: 'one', sessionId: 'private', recordedAt: 2000 },
      { climbUuid: 'two', sessionId: 'evening', recordedAt: 1000 },
    );
    phone.request.mockImplementation(async (_document, { sessionId }) => {
      if (sessionId === 'private') {
        throw new ClientError(
          { status: 200, headers: new Headers(), body: '', errors: [] } as ConstructorParameters<typeof ClientError>[0],
          { query: '' },
        );
      }
      return { sessionDetail: { ticks: [tick('two', 'Second')] } };
    });
    start(archive);
    await wait();
    expect(await Promise.all(saved.map(({ id }) => nameOf(id)))).toEqual(['', 'Second']);
  });

  it('are looked at again after an import, and by nobody once the account is gone', async () => {
    const { archive, retire, save, nameOf } = await archiveWith();
    phone.names.mockImplementation(async (_db, _viewer, climbs: { climbUuid: string }[]) =>
      climbs.map(({ climbUuid }) => ({ boardName: 'kilter', climbUuid, name: `Name of ${climbUuid}` })),
    );
    start(archive);
    await wait();
    const { id } = save({ climbUuid: 'new' });
    notifyArchive();
    notifyArchive();
    await wait(2_000);
    expect(phone.names).toHaveBeenCalledOnce();
    expect(await nameOf(id)).toBe('Name of new');
    save({ climbUuid: 'late' });
    retire();
    notifyArchive();
    await wait(60_000);
    expect(phone.names).toHaveBeenCalledOnce();
  });
});
