// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';

const phone = vi.hoisted(() => ({ pass: vi.fn(), bringIn: vi.fn(), picker: vi.fn(), room: vi.fn() }));
const counted = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: counted }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('react-i18next', () => {
  const words = { t: (key: string, fields?: object) => [key, ...Object.values(fields ?? {})].join(' ') };
  return { useTranslation: () => words };
});
vi.mock('../use-import-gate', () => ({ useImportGate: () => ({ step: null, pass: phone.pass }) }));
vi.mock('../use-link-questions', () => ({ useLinkQuestions: () => async () => 'leave' }));
vi.mock('../import-attempts', () => ({ importAttempts: phone.bringIn }));
vi.mock('../open-intake', () => ({ hadNoPicker: phone.picker, hadNoRoom: phone.room }));

import { useAttemptImport } from '../use-attempt-import';
import { useOneAtATime } from '../use-one-at-a-time';

const current = vi.fn(() => true);
const archive = { current } as unknown as Archive;
const project = { climbUuid: 'river' } as AttemptProject;
const onSaved = vi.fn();
async function tapImport() {
  const { result } = renderHook(() => {
    const one = useOneAtATime(archive);
    return { ...one, ...useAttemptImport({ archive, project, ...one, onSaved }) };
  });
  await act(async () => result.current.pick());
  return { problem: result.current.problem, notice: result.current.notice };
}

beforeEach(() => {
  vi.resetAllMocks();
  current.mockReturnValue(true);
  phone.pass.mockResolvedValue({ kind: 'link' });
  phone.picker.mockReturnValue(false);
  phone.room.mockResolvedValue(false);
});
afterEach(cleanup);

it('shows the new ones, and has nothing to add when all of them came in as links', async () => {
  phone.bringIn.mockResolvedValue({
    saved: 2,
    total: 2,
    repeats: 0,
    isOnOtherLog: false,
    elsewhere: [],
    canMove: true,
    copied: 0,
  });
  expect(await tapImport()).toEqual({ problem: undefined, notice: undefined });
  expect(phone.bringIn).toHaveBeenCalledWith(archive, project, { way: { kind: 'link' }, ask: expect.any(Function) });
  expect(onSaved).toHaveBeenCalledExactlyOnceWith({ everyLog: false });
});

it('says what was copied, what was here before and what did not come in', async () => {
  phone.bringIn.mockResolvedValue({
    saved: 2,
    total: 3,
    repeats: 1,
    isOnOtherLog: true,
    elsewhere: [],
    canMove: true,
    copied: 2,
  });
  expect(await tapImport()).toEqual({
    problem: 'attempts.importPartial 2 3',
    notice: 'linking.copied 2 bulk.arriving.repeats 1',
  });
  // The one that was here is on another log, and the list has to show it.
  expect(onSaved).toHaveBeenCalledExactlyOnceWith({ everyLog: true });
});

it('says which climb has a video that is not added here', async () => {
  phone.bringIn.mockResolvedValue({
    saved: 0,
    total: 0,
    repeats: 0,
    isOnOtherLog: false,
    elsewhere: ['Lake'],
    canMove: true,
    copied: 0,
  });
  expect(await tapImport()).toEqual({ problem: undefined, notice: 'linking.elsewhere 1 Lake linking.elsewhereMove 1' });
  phone.bringIn.mockResolvedValue({
    saved: 0,
    total: 0,
    repeats: 0,
    isOnOtherLog: false,
    elsewhere: [''],
    canMove: false,
    copied: 0,
  });
  // It was posted there, so it stays there.
  expect((await tapImport()).notice).toBe('linking.elsewhere 1 detail.unknownClimb');
  expect(onSaved).not.toHaveBeenCalled();
});

it('does nothing when they go back, before the picker or in it, or when the account is gone', async () => {
  phone.pass.mockResolvedValueOnce(null);
  await tapImport();
  current.mockReturnValueOnce(true).mockReturnValueOnce(false);
  await tapImport();
  expect(phone.bringIn).not.toHaveBeenCalled();
  phone.bringIn.mockResolvedValue(null);
  expect(await tapImport()).toEqual({ problem: undefined, notice: undefined });
  expect(onSaved).not.toHaveBeenCalled();
});

it('tells a full phone from a picker that did not open and from anything else', async () => {
  phone.bringIn.mockRejectedValue(new Error('private/path'));
  expect((await tapImport()).problem).toBe('attempts.importFailed');
  phone.picker.mockReturnValue(true);
  expect((await tapImport()).problem).toBe('bulk.arriving.noPicker');
  phone.room.mockResolvedValue(true);
  expect((await tapImport()).problem).toBe('linked.room');
});

it('counts an import from the climb as started, also when they go back before the picker', async () => {
  phone.pass.mockResolvedValue(null);
  await tapImport();
  expect(counted.mock.calls).toEqual([[{ name: 'Video Import Started', properties: { surface: 'climb' } }]]);
});
