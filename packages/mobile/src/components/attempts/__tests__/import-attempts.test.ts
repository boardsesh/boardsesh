import { beforeEach, expect, it, vi } from 'vitest';
import type { Intake } from '../../../lib/attempts/import-job-state';
import type { AttemptProject } from '../../../lib/attempts/types';
import type { ImportWay } from '../import-way';
import { importAttempts } from '../import-attempts';

const phone = vi.hoisted(() => ({ open: vi.fn(), batch: vi.fn(), save: vi.fn() }));
vi.mock('../open-intake', () => ({ openIntake: phone.open, openBatch: phone.batch }));
vi.mock('../attempt-import', () => ({ saveTake: phone.save }));

const project: AttemptProject = {
  boardName: 'kilter',
  layoutId: 1,
  climbName: 'River',
  climbUuid: 'river',
  angle: 40,
  isMirror: false,
  sessionId: 'active',
  tickUuid: null,
};
const target = { ...project, sessionId: null };
const archive = {
  key: 'me',
  links: {},
  current: vi.fn(),
  importVideo: vi.fn(),
  finishReview: vi.fn(),
  reviewClips: vi.fn(),
  findRecording: vi.fn(),
  run: async <Result>(task: () => Promise<Result>) => task(),
  catalog: { byIds: vi.fn() },
};
const intakeOf = (patch: Partial<Pick<Intake, 'items' | 'linked' | 'copyReason'>>) => {
  const intake = {
    items: [],
    parallel: 1,
    load: vi.fn(async (index: number) => ({ uri: `copy-${index}` })),
    onProgress: () => () => {},
    discard: vi.fn((_uri: string) => {}),
    release: vi.fn(),
    ...patch,
  };
  return intake satisfies Intake;
};
const ask = async () => 'leave' as const;
const bringIn = (way: ImportWay = { kind: 'link' }) => importAttempts(archive as never, project, { way, ask });

beforeEach(() => {
  vi.resetAllMocks();
  archive.current.mockReturnValue(true);
  archive.reviewClips.mockResolvedValue([]);
  archive.catalog.byIds.mockResolvedValue([]);
  phone.save.mockResolvedValue({});
});

it('puts linked videos on the climb as tries, and leaves those of another climb where they are', async () => {
  const intake = intakeOf({ linked: { landed: ['new'], repeats: ['waiting', 'filed'] } });
  phone.open.mockResolvedValue(intake);
  archive.reviewClips.mockResolvedValue([{ id: 'waiting', outcome: 'send' }]);
  archive.catalog.byIds.mockResolvedValue([{ ...project, climbUuid: 'lake', climbName: 'Lake', postId: 'post' }]);
  expect(await bringIn()).toEqual({
    saved: 2,
    total: 2,
    repeats: 0,
    isOnOtherLog: false,
    elsewhere: ['Lake'],
    canMove: false,
    copied: 0,
  });
  expect(archive.catalog.byIds).toHaveBeenCalledWith(['filed']);
  // A pick from before Android ended the app was not made for this climb.
  expect(phone.open.mock.calls[0][0]).toMatchObject({ limit: 10, recovers: false });
  const [ids, answers] = archive.finishReview.mock.calls[0];
  expect(ids).toEqual(['new', 'waiting']);
  expect(answers.get('new')).toEqual({ project: target, outcome: 'try' });
  // Said in the review.
  expect(answers.get('waiting')).toEqual({ project: target, outcome: 'send' });
  expect(phone.save).not.toHaveBeenCalled();
  expect(intake.release).toHaveBeenCalledOnce();
});

it('copies what has no link, and says how many when nobody asked for a copy', async () => {
  const intake = intakeOf({
    linked: { landed: ['new'], repeats: [] },
    items: [{}, {}, { problem: 'damaged' }],
    copyReason: 'cloud',
  });
  phone.open.mockResolvedValue(intake);
  phone.save.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Unreadable'));
  expect(await bringIn()).toEqual({
    saved: 2,
    total: 4,
    repeats: 0,
    isOnOtherLog: false,
    elsewhere: [],
    canMove: true,
    copied: 1,
  });
  expect(phone.save.mock.calls.map(([, on, uri]) => [on, uri])).toEqual([
    [target, 'copy-0'],
    [target, 'copy-1'],
  ]);
  expect(intake.discard.mock.calls.flat()).toEqual(['copy-0', 'copy-1']);
  expect(intake.load).not.toHaveBeenCalledWith(2);
});

it('says nothing about copies that the climber chose', async () => {
  phone.open.mockResolvedValue(intakeOf({ linked: { landed: [], repeats: [] }, items: [{}] }));
  expect(await bringIn()).toMatchObject({ saved: 1, copied: 0 });
  phone.batch.mockResolvedValue(intakeOf({ items: [{}] }));
  expect(await bringIn({ kind: 'copy' })).toMatchObject({ saved: 1, copied: 0 });
  // With Photos turned off they expected links.
  expect(await bringIn({ kind: 'copy', reason: 'access' })).toMatchObject({ saved: 1, copied: 1 });
  expect(phone.batch).toHaveBeenCalledWith(expect.any(Function), 10);
});

it('is over without a word when they go back, and lets go of the pick when it fails', async () => {
  phone.open.mockResolvedValueOnce(null);
  expect(await bringIn()).toBeNull();
  const intake = intakeOf({ linked: { landed: ['new'], repeats: [] } });
  phone.open.mockResolvedValueOnce(intake);
  archive.finishReview.mockRejectedValueOnce(new Error('Account changed'));
  await expect(bringIn()).rejects.toThrow('Account changed');
  expect(intake.release).toHaveBeenCalledOnce();
});

it('recognises a copy of a video that is here, and tells this climb from another', async () => {
  const known = ['here', 'waiting', 'there'];
  phone.open.mockResolvedValue(intakeOf({ items: [{}, {}, {}], copyReason: 'cloud' }));
  phone.save.mockImplementation(async (_archive, _project, _uri, { onRepeat }) => {
    onRepeat(known.shift());
    return null;
  });
  archive.reviewClips.mockResolvedValue([{ id: 'waiting', outcome: null }]);
  archive.catalog.byIds.mockResolvedValue([
    { ...project, postId: null },
    { ...project, climbUuid: 'lake', climbName: 'Lake', postId: null },
  ]);
  expect(await bringIn()).toEqual({
    saved: 1,
    total: 1,
    repeats: 1,
    isOnOtherLog: false,
    elsewhere: ['Lake'],
    canMove: true,
    copied: 0,
  });
  expect(archive.finishReview.mock.calls[0][0]).toEqual(['waiting']);
});

it('tells when one that is here belongs to another log', async () => {
  phone.open.mockResolvedValue(intakeOf({ linked: { landed: [], repeats: ['filed'] } }));
  archive.catalog.byIds.mockResolvedValue([{ ...project, tickUuid: 'before', postId: null }]);
  const from = (tickUuid: string | null) =>
    importAttempts(archive as never, { ...project, tickUuid }, { way: { kind: 'link' }, ask });
  expect(await from('today')).toMatchObject({ repeats: 1, isOnOtherLog: true });
  expect(await from('before')).toMatchObject({ repeats: 1, isOnOtherLog: false });
  // The list shows every log already.
  expect(await from(null)).toMatchObject({ repeats: 1, isOnOtherLog: false });
});
