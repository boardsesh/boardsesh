// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { Attempt, AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';

const phone = vi.hoisted(() => ({
  logs: [] as LogbookEntry[],
  list: 'ready' as 'ready' | 'loading' | 'failed',
  local: [] as LogbookEntry[],
  /** What the log sheet comes back with. */
  logged: 'fresh' as string | null,
  opened: [] as unknown[],
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../hooks/use-local-climb-ticks', () => ({
  useLocalClimbTicks: (_board: string, _climb: string, enabled: boolean) => (enabled ? phone.local : undefined),
}));
vi.mock('../../../hooks/use-privacy-scoped-state', async () => ({
  usePrivacyScopedState: (await import('react')).useState,
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../climb-videos/use-climb-logs', () => ({
  useClimbLogs: () => ({ logs: phone.logs, list: phone.list, askAgain: () => {} }),
}));
vi.mock('../LogSend', () => ({
  LogSend: ({
    project,
    at,
    sessionId,
    onLogged,
    onClosed,
  }: Record<'onLogged' | 'onClosed', (uuid?: string | null) => void> & {
    project: AttemptProject;
    at: number | null;
    sessionId: string | null;
  }) => {
    const save = () => {
      phone.opened.push({ angle: project.angle, isMirror: project.isMirror, at, sessionId });
      onLogged(phone.logged);
      onClosed();
    };
    return <button onClick={save}>Save the log</button>;
  },
}));
vi.mock(
  '../../ActivityIndicator',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.ActivityIndicator,
);
vi.mock(
  '../../InlineSheetError',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InlineSheetError,
);
vi.mock(
  '../../InsetGroupedActionRow',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedActionRow,
);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../RadioGroup', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.RadioGroup);
vi.mock('../../SectionHeader', () => ({ SectionHeader: () => null }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { climbLog } from '../../../dev/fixtures/climb-logs';
import { useAttemptLog } from '../use-attempt-log';

const project: AttemptProject = {
  boardName: 'kilter',
  layoutId: 1,
  climbUuid: 'story',
  climbName: 'The ridge',
  angle: 40,
  isMirror: false,
  tickUuid: null,
  sessionId: null,
};
const film = (id: string, changes: Partial<Attempt> = {}) =>
  ({ ...project, id, recordedAt: 5, outcome: 'try', ...changes }) as Attempt;
const EVENING = { sessionId: 'evening' };
const LOOSE = { sessionId: null };
const attach = vi.fn(async () => {});
const archive = { owner: 'me', attach } as unknown as Archive;
const onDone = vi.fn();
const run = async (work: () => Promise<void>) => work();

function Page({ selected, from }: { selected: Attempt[]; from: AttemptProject }) {
  const { open, sheet } = useAttemptLog({
    archive,
    project: from,
    selected,
    run,
    busy: false,
    problem: undefined,
    onDone,
  });
  return (
    <>
      <button onClick={open}>Change log</button>
      {sheet}
    </>
  );
}
const settled = () =>
  act(async () => {
    await vi.dynamicImportSettled();
  });
async function open(selected: Attempt[] = [film('one')], from = project) {
  render(<Page selected={selected} from={from} />);
  fireEvent.click(screen.getByText('Change log'));
  await settled();
}
const options = () => screen.getAllByRole('radio').map(({ textContent }) => textContent);
const tap = async (name: string) => {
  fireEvent.click(screen.getByText(name));
  await settled();
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(phone, {
    logs: [
      climbLog('send', 2, { comment: 'Left heel high.' }),
      climbLog('steeper', 26, { angle: 45, status: 'flash', tries: 1 }),
      climbLog('mirrored', 30, { is_mirror: true }),
    ],
    list: 'ready',
    local: [],
    logged: 'fresh',
    opened: [],
  });
});
afterEach(cleanup);

describe('which log a video in Your videos goes on', () => {
  it('has only the logs that fit, says why, and shows what they wrote', async () => {
    await open();
    expect(options()).toEqual(['New log', 'Not on a log', 'Sent in 4 · 40°']);
    expect(screen.getByText('Sent in 4 · 40°').title).toContain('Left heel high.');
    expect(screen.getByText('Only logs at the same angle and direction are here.')).toBeTruthy();
    await tap('Sent in 4 · 40°');
    expect(attach.mock.calls).toEqual([[['one'], 'send', null]]);
    expect(onDone).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('takes them off their log', async () => {
    await open([film('one', { tickUuid: 'send' }), film('two', { tickUuid: 'send' })]);
    expect(screen.getByText('Sent in 4 · 40°').getAttribute('aria-checked')).toBe('true');
    await tap('Not on a log');
    expect(attach.mock.calls).toEqual([[['one', 'two'], null, null]]);
  });

  it('says that none is chosen when they are on different logs', async () => {
    await open([film('one', { tickUuid: 'send' }), film('two')]);
    expect(screen.queryByRole('radio', { checked: true })).toBeNull();
  });

  it('makes a new log for the send, once this sheet is gone, and puts them on it', async () => {
    await open([film('try', { recordedAt: 9 }), film('sent', { recordedAt: 7, outcome: 'send' })]);
    await tap('New log');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(attach).not.toHaveBeenCalled();
    await tap('Save the log');
    expect(phone.opened).toEqual([{ angle: 40, isMirror: false, at: 7, sessionId: null }]);
    expect(attach.mock.calls).toEqual([[['try', 'sent'], 'fresh', null]]);
  });

  it.each<[string, Partial<Attempt>[], object]>([
    ['no time and the session it was imported for', [{ undated: EVENING }], { at: null, sessionId: 'evening' }],
    ['no time and no session', [{ undated: LOOSE }], { at: null, sessionId: null }],
    ['no session when they are from two', [{ undated: EVENING }, { undated: LOOSE }], { at: null, sessionId: null }],
    [
      'the time of the one that has it, also next to the send',
      [{ recordedAt: 3 }, { recordedAt: 9, undated: EVENING, outcome: 'send' }],
      { at: 3, sessionId: null },
    ],
  ])('starts a new log for videos without a filming time with %s', async (_what, clips, starts) => {
    await open(clips.map((changes, index) => film(`film-${index}`, changes)));
    await tap('New log');
    await tap('Save the log');
    expect(phone.opened).toEqual([{ angle: 40, isMirror: false, ...starts }]);
  });

  it.each([null, 'temp-1'])('never points a video at a log without its real name yet: %s', async (logged) => {
    phone.logged = logged;
    await open();
    await tap('New log');
    await tap('Save the log');
    expect(attach).not.toHaveBeenCalled();
  });

  it('offers no log for videos at two angles, and can still take them off', async () => {
    await open([film('one'), film('two', { angle: 45 })]);
    expect(options()).toEqual(['Not on a log']);
    expect(document.body.textContent).toContain('select videos at the same angle and direction');
  });

  it('has the log they came from on top, also when no list comes', async () => {
    const from = { ...project, tickUuid: 'older', sessionId: 's1' };
    phone.logs = [climbLog('send'), climbLog('older', 50, { tries: 2 })];
    await open([film('one')], from);
    expect(options()).toEqual(['New log', 'Not on a log', 'Sent in 2 · 40°', 'Sent in 4 · 40°']);
    expect(screen.getByText('Sent in 2 · 40°').title).toContain('The log you came from');
    cleanup();
    Object.assign(phone, { logs: [], list: 'failed' });
    await open([film('one')], from);
    expect(options()).toEqual(['New log', 'Not on a log', 'The log you came from']);
    await tap('The log you came from');
    expect(attach.mock.calls).toEqual([[['one'], 'older', 's1']]);
  });

  it('has the logs that are on the phone while there is no signal', async () => {
    Object.assign(phone, { logs: [], list: 'failed', local: [climbLog('kept', 2, { tries: 3 })] });
    await open();
    expect(options()).toContain('Sent in 3 · 40°');
    expect(screen.getByText('Try again')).toBeTruthy();
  });
});
