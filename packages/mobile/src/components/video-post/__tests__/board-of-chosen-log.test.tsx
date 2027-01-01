// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listed, open, phone, serverAnswer, settled, TARGET, type Asked } from './place-harness';
import { wallSizeRefusal } from '../../../lib/climb-videos/server-refuses';
import { approvedPlace } from '../approved-place';

// The sheet is there all the time.
vi.mock('../../../hooks/use-deferred-sheet-data', () => ({
  useDeferredSheetData: () => ({ data: true, visible: true, open: () => {}, close: () => {}, clearIfClosed: () => {} }),
}));

afterEach(() => wallSizeRefusal.forget());

describe('the board of a new video', () => {
  it('follows the log that they choose', async () => {
    const page = await open();
    expect(page.board()).toBe('x');
    await page.pickLog('log-y');
    expect(page.board()).toBe('y');
    await page.pickLog('log-x');
    expect(page.board()).toBe('x');
  });

  it('is not the one of the log they came from while the server looks for the next', async () => {
    const page = await open();
    phone.answer = () => new Promise(() => {});
    await page.pickLog('log-y');
    expect(page.board()).toBeNull();
  });

  it('is not the one of any log for a new log, which is saved without it', async () => {
    const page = await open();
    await page.pickLog(null);
    expect([page.board(), phone.asked.at(-1)]).toEqual([null, ['kilter', 'abc', [], null]]);
    const asked = phone.asked.length;
    await act(async () => void (await page.place().log.begin()(page.board())));
    await settled();
    // Saved, it is a log with a name. It is still the new one, so nothing is asked again.
    expect([phone.savedOn, page.board(), phone.asked.length]).toEqual([[null], null, asked]);
  });

  it('is asked for without a log that is still being saved', async () => {
    const page = await open();
    await page.pickLog('temp-1');
    expect([page.board(), phone.asked.at(-1)]).toEqual([null, ['kilter', 'abc', [], null]]);
  });

  it.each(['home', 'x'])('stays the one they picked by hand (%s), whatever log they choose after it', async (own) => {
    const page = await open();
    const asked = phone.asked.length;
    await page.pickBoard(own);
    expect([page.board(), phone.asked.length]).toEqual([own, asked]);
    phone.answer = () => new Promise(() => {});
    await page.pickLog('log-y');
    expect(page.board()).toBe(own);
    phone.answer = async (question) => serverAnswer(question as Asked);
    for (const log of ['temp-1', null, 'log-x']) {
      await page.pickLog(log);
      expect([log, page.board()]).toEqual([log, own]);
    }
  });

  it('offers the board of the other log next to the one they picked', async () => {
    const page = await open();
    await page.pickBoard('x');
    await page.pickLog('log-y');
    expect([page.board(), page.listed()]).toEqual(['x', ['home', 'x', 'y']]);
  });

  it('stays none when they said so, whatever log they choose after it', async () => {
    const page = await open();
    await page.pickBoard(null);
    await page.pickLog('log-y');
    expect(page.board()).toBeNull();
  });

  it('is still what they approved earlier, also when it is of another log', async () => {
    const first = await open(null);
    const approved = { log: first.place().log.approve()!, board: listed('y'), wallSize: null };
    cleanup();
    const again = await open(approved);
    expect([again.board(), again.place().isAsApproved]).toEqual(['y', true]);
  });
});

describe('how big the wall was', () => {
  const SIZES = [
    { id: 25, label: '10×12 · Full Ride' },
    { id: 17, label: '7×10 · Full Ride' },
  ];

  it('is never a guess, and a board of theirs still is', async () => {
    phone.sizes = SIZES;
    const page = await open();
    expect([page.board(), page.size(), page.choices()?.sizes]).toEqual(['x', null, SIZES]);
    await page.pickLog(null);
    expect([page.board(), page.size(), page.choices()?.chosenUuid]).toEqual([null, null, undefined]);
  });

  it('stays what they said, whatever log they choose after it, also while the server looks for its boards', async () => {
    phone.sizes = SIZES;
    const page = await open();
    await page.pickSize(17);
    const answer = phone.answer;
    phone.answer = () => new Promise(() => {});
    await page.pickLog('log-y');
    expect([page.board(), page.size(), page.choices()?.sizes]).toEqual([null, 17, [SIZES[1]]]);
    phone.answer = answer;
    for (const log of ['temp-1', null, 'log-x']) {
      await page.pickLog(log);
      expect([log, page.board(), page.size()]).toEqual([log, null, 17]);
    }
  });

  it('goes when they pick a board, or none, and takes the board away itself', async () => {
    phone.sizes = SIZES;
    const page = await open();
    await page.pickSize(25);
    expect([page.board(), page.size(), page.choices()?.chosenUuid]).toEqual([null, 25, null]);
    await page.pickBoard('home');
    expect([page.board(), page.size(), page.choices()?.chosenSizeId]).toEqual(['home', null, null]);
    await page.pickSize(17);
    await page.pickBoard(null);
    expect([page.board(), page.size(), page.choices()?.chosenUuid]).toEqual([null, null, null]);
  });

  it('is open again when the climb does not fit there any more, and nothing goes along', async () => {
    phone.sizes = SIZES;
    const page = await open();
    await page.pickSize(17);
    phone.sizes = SIZES.slice(0, 1);
    await page.pickLog('log-y');
    expect([page.board(), page.size(), page.choices()?.chosenUuid]).toEqual([null, null, undefined]);
  });

  it('is still an open question when they went on before the server answered', async () => {
    phone.sizes = SIZES;
    const { answer } = phone;
    phone.answer = () => new Promise(() => {});
    const first = await open(null, { ...TARGET, isFromLog: false });
    expect([first.board(), first.choices()]).toEqual([null, null]);
    const approved = approvedPlace(first.place());
    expect(approved).toMatchObject({ board: null, wallSize: null, isBoardOpen: true });
    cleanup();
    phone.answer = answer;
    const again = await open(approved, { ...TARGET, isFromLog: false });
    expect([again.choices()?.sizes, again.choices()?.chosenUuid]).toEqual([SIZES, undefined]);
  });

  it('stays "Don’t show a board" when that was the answer, also while the server looks', async () => {
    const first = await open();
    await first.pickBoard(null);
    const approved = approvedPlace(first.place());
    cleanup();
    phone.answer = () => new Promise(() => {});
    const again = await open(approved);
    expect(again.place().isBoardOpen).toBe(false);
  });

  it.each([
    ['a board of theirs', ['home']],
    ['no board', []],
  ])('is an open question on a server that went back to before sizes, with %s to pick', async (_what, boards) => {
    phone.sizes = SIZES;
    phone.answer = async () => ({ boards: boards.map(listed), loggedOnUuid: null, wallSizes: SIZES });
    const page = await open();
    await page.pickSize(17);
    // What a post hears that went up with one.
    wallSizeRefusal.remember();
    await page.pickLog('log-y');
    expect([page.size(), page.place().isBoardOpen, page.choices()]).toEqual([
      null,
      true,
      expect.objectContaining({ sizes: null, chosenUuid: undefined, chosenSizeId: null }),
    ]);
    await page.pickBoard(null);
    expect([page.place().isBoardOpen, page.choices()?.chosenUuid]).toEqual([false, null]);
  });

  it('can’t be one that is not in the list', async () => {
    phone.sizes = SIZES;
    const page = await open();
    await page.pickSize(99);
    expect([page.board(), page.size()]).toEqual(['x', null]);
  });

  it('is still what they approved earlier', async () => {
    phone.sizes = SIZES;
    const first = await open(null);
    const approved = { log: first.place().log.approve()!, board: null, wallSize: SIZES[0] };
    cleanup();
    const again = await open(approved);
    expect([again.board(), again.size(), again.place().isAsApproved]).toEqual([null, 25, true]);
    await again.pickSize(17);
    expect(again.place().isAsApproved).toBe(false);
  });
});
