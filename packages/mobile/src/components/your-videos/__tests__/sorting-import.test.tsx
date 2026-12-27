// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { menuOf, phone, press } from './sorting-harness';
import { calls, plays, read, show, startSorting, video } from './sorting-review';

import type { ImportJob, ImportSlot } from '../../../lib/attempts/import-job-state';
import { list } from '../../video-player/__tests__/fake-list';
import { styleOf } from '../../video-post/__tests__/fake-native';

const retry = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/attempts/import-job', () => ({ retryImport: retry }));

const slot = (index: number, patch: Partial<ImportSlot> = {}): ImportSlot => ({
  index,
  state: 'waiting',
  fraction: null,
  received: null,
  slow: false,
  ...patch,
});
const job = (patch: Partial<ImportJob> = {}): ImportJob => ({
  archive: {} as ImportJob['archive'],
  phase: 'importing',
  total: 3,
  landed: [],
  repeats: 0,
  slots: [slot(1), slot(2)],
  ...patch,
});
const news = () => screen.queryByTestId('sorting-import');
const strip = () => Number(styleOf(screen.getByTestId('page-under')).height);

beforeEach(startSorting);
afterEach(cleanup);

describe('sorting: while more videos come in', () => {
  it('says how the import goes and can stop it, on the page of a video on its own', async () => {
    const shows = await show(undefined, { isAlone: true });
    expect(news()).toBeNull();
    const answers = strip();
    await shows({ isAlone: true, job: job(), canAdd: false });
    expect(news()?.textContent).toContain('2 of 3');
    // As tall as the phone says that it is, and the page goes up by that.
    expect(strip()).toBe(answers + 400);
    expect(styleOf(news()).bottom).toBe(34 + answers);
    await press('Stop');
    expect(calls.stop).toHaveBeenCalledOnce();
    await shows({ isAlone: true });
    expect(strip()).toBe(answers);
  });

  it('says that none of them came through, and can try again', async () => {
    const lost = [slot(0, { state: 'failed', problem: 'unreadable' })];
    const shows = await show(undefined, { isAlone: true, job: job({ phase: 'done', total: 1, slots: lost }) });
    expect(news()?.textContent).toContain('1 video didn’t come through.');
    await press('Try again');
    expect(retry).toHaveBeenCalledOnce();
    await press('Dismiss');
    expect(calls.stop).toHaveBeenCalledOnce();
    await shows({ isAlone: true, job: job({ phase: 'done', total: 1, repeats: 1, slots: [] }) });
    expect(news()?.textContent).toContain('1 video was already here.');
  });

  it('has Stop beside the words, and two buttons under them, which is too much for one line in most languages', async () => {
    const shows = await show(undefined, { job: job() });
    const under = () => screen.queryByTestId('import-actions');
    expect(under()).toBeNull();
    // However long, the video keeps its room.
    expect(styleOf(screen.getByTestId('import-status')).maxHeight).toBe(208);
    // The list says that they can close it. Here the video needs the room.
    expect(news()?.textContent).not.toContain('You can close this');
    await shows({ job: job({ slots: [slot(1, { slow: true })] }) });
    expect(news()?.textContent).toContain('Still');
    expect(under()).toBeNull();
    await shows({ job: job({ phase: 'done', slots: [slot(1, { state: 'failed', problem: 'offline' })] }) });
    expect(under()?.textContent).toBe('Try againDismiss');
  });

  it('has no row for linked videos, which are all in at once', async () => {
    await show(undefined, { job: job({ slots: [] }) });
    expect(news()).toBeNull();
  });

  it('stays the same row while the pages move, and the video plays on', async () => {
    await show([read('one'), read('two')], { job: job() });
    await plays('one');
    const row = news();
    expect(row?.closest('[data-testid="pages"]')).toBeNull();
    expect(video().playing).toBe(true);
    await list.dragsTo(1);
    expect(news()).toBe(row);
    expect(screen.getAllByTestId('import-status')).toHaveLength(1);
  });
});

describe('sorting: the menu of a page that slides away', () => {
  it('does nothing to the video that is in front by then', async () => {
    phone.canSplit = true;
    const does = { findTurns: vi.fn(), changeTrim: vi.fn() };
    await show([read('one'), read('two')], does);
    await list.dragsTo(1);
    const names = menuOf(0);
    expect(names).toEqual(['Use trim', 'Find tries', 'Change climb or log', 'Skip', 'Import more videos', 'Remove']);
    const select = (page: number) =>
      act(async () =>
        screen
          .getByTestId(`page ${page}`)
          .querySelectorAll<HTMLElement>('[role="group"] button')
          .forEach((item) => item.click()),
      );
    await select(0);
    const all = [does.findTurns, does.changeTrim, calls.chooseFor, calls.skip, calls.add];
    all.forEach((each) => expect(each).not.toHaveBeenCalled());
    expect(phone.alerts).toHaveLength(0);
    await select(1);
    all.forEach((each) => expect(each).toHaveBeenCalledOnce());
    expect(phone.alerts).toHaveLength(1);
  });
});
