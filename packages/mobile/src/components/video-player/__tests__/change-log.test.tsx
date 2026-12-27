// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';

const phone = vi.hoisted(() => ({
  generation: 1,
  account: { enabled: true, isPrivate: false } as { enabled: boolean; isPrivate: boolean } | undefined,
  logs: [] as LogbookEntry[],
  audiences: {} as Record<string, PrivacyAudience>,
  questions: [] as { title: string; message: string }[],
  agrees: async () => true,
  sent: [] as unknown[],
  save: async (): Promise<unknown> => ({}),
  refreshed: 0,
  moved: [] as unknown[],
  /** The log of each video, as the server has it. */
  on: {} as Record<string, string>,
  refused: '',
  forgotten: [] as unknown[],
  askedAudience: [] as string[],
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    // The question about one video, as the real one has it in its cache.
    resetQueries: ({ predicate }: { predicate: (query: { queryKey: unknown[] }) => boolean }) => {
      const key = ['contentAudience', 'alex', 3];
      const known = ['video-1', 'video-2'].map((id) => [...key, 'beta', id]);
      phone.forgotten = [...known, [...key, 'tick', 'video-1']].filter((queryKey) => predicate({ queryKey }));
    },
  }),
}));
vi.mock('../../../lib/attempts/published-attempt', () => ({
  movePublishedAttempt: async (...asked: unknown[]) => void phone.moved.push(asked),
}));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
}));
vi.mock('../../../lib/climb-videos/video-lists', () => ({ refreshVideoLists: () => (phone.refreshed += 1) }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError: () => {} }));
vi.mock('../../../lib/graphql/content-audience', () => ({
  contentAudience: async (_type: string, uuid: string) => {
    if (!phone.audiences[uuid]) {
      throw new Error('Network request failed');
    }
    return { audience: phone.audiences[uuid], canEdit: true };
  },
}));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({ usePrivacySettings: () => ({ data: phone.account }) }));
vi.mock('../../../lib/graphql/hooks/use-resource-privacy', () => ({
  useContentAudience: (type: string, uuid = '') => {
    phone.askedAudience.push(uuid);
    const logUuid = type === 'beta' ? phone.on[uuid] : uuid;
    if (logUuid === 'refused') {
      return { data: { audience: 'only_me', canEdit: false } };
    }
    const audience = phone.audiences[logUuid];
    return { data: audience && { audience, canEdit: true } };
  },
}));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({
  setClimbVideoLog: (...asked: unknown[]) => {
    phone.sent.push(asked);
    return phone.save().then(() => {
      phone.on['video-1'] = String(asked[1]);
    });
  },
}));
vi.mock('../../../providers/dialog-provider', () => {
  const confirm = (question: { title: string; message: string }) => {
    phone.questions.push(question);
    return phone.agrees();
  };
  return { useConfirm: () => confirm };
});
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../video-post/use-is-log-refused', () => ({
  useIsLogRefused: (_climb: string, logUuid: string | null, enabled: boolean) => enabled && logUuid === phone.refused,
}));
vi.mock('../../climb-videos/use-climb-logs', () => ({
  useClimbLogs: () => ({ logs: phone.logs, list: 'ready', askAgain: () => {} }),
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
vi.mock('../../ModalSheet', async () => (await import('./fake-sheets')).sheets.ModalSheet);
vi.mock('../../RadioGroup', async () => (await import('./fake-sheets')).sheets.RadioGroup);
vi.mock('../../SectionHeader', () => ({ SectionHeader: () => null }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { climbLog } from '../../../dev/fixtures/climb-logs';
import { myRow, row } from '../../../lib/climb-videos/__tests__/fixture';
import { shownRow, type ShownVideo } from '../../../lib/climb-videos/shown-video';
import { useChangeLog } from '../use-change-log';

function Page({ video, canChange, isActive }: { video: ShownVideo; canChange: boolean; isActive: boolean }) {
  const { logUuid, whoWatches, open, isOpen, sheet } = useChangeLog(video, 1, { canChange, isActive });
  return (
    <>
      <output>{[logUuid ?? 'no log', whoWatches, isOpen ? 'open' : null].filter(Boolean).join(', ')}</output>
      {open ? <button onClick={open}>Change log</button> : null}
      {sheet}
    </>
  );
}
const settled = () =>
  act(async () => {
    await vi.dynamicImportSettled();
  });
const show = (video = shownRow(myRow({ logUuid: 'mine' })), canChange = true, isActive = true) =>
  render(<Page video={video} canChange={canChange} isActive={isActive} />);
const now = () => screen.getByRole('status').textContent;
const tap = async (name: string, role = 'button') => {
  fireEvent.click(screen.getByRole(role, { name }));
  await settled();
};
/** Opens the sheet and picks the log of that angle. */
async function pick(angle: number) {
  await tap('Change log');
  await tap(`Sent in 4 · ${angle}°`, 'radio');
}

beforeEach(() => {
  Object.assign(phone, {
    generation: 1,
    account: { enabled: true, isPrivate: false },
    logs: [
      climbLog('mine'),
      climbLog('steep', 30, { angle: 55, is_mirror: true }),
      climbLog('temp-1', 0, { angle: 20 }),
    ],
    audiences: { mine: 'public', steep: 'public' },
    questions: [],
    agrees: async () => true,
    sent: [],
    save: async () => ({}),
    refreshed: 0,
    moved: [],
    on: { 'video-1': 'mine' },
    refused: '',
    forgotten: [],
    askedAudience: [],
  });
});
afterEach(cleanup);

it('puts the video on the log they pick, with the attempt of it on this phone, and closes', async () => {
  show();
  await tap('Change log');
  // A video that is up goes on a log that is there. A new one is made by logging the climb.
  expect(screen.getAllByRole('radio').map((each) => each.textContent)).not.toContain('New log');
  expect(screen.getByRole('radio', { checked: true }).textContent).toBe('Sent in 4 · 40°');
  expect(screen.getByRole('radio', { name: 'Sent in 4 · 20°' }).hasAttribute('disabled')).toBe(true);
  await tap('Sent in 4 · 55°', 'radio');
  expect(phone.sent).toEqual([['video-1', 'steep']]);
  expect([now(), phone.refreshed, phone.questions]).toEqual(['steep', 1, []]);
  expect(phone.moved).toEqual([
    ['video-1', { boardName: 'kilter', climbUuid: 'climb-1' }, { uuid: 'steep', angle: 55, isMirror: true }],
  ]);
});

it('forgets who could watch it, and nothing else, so that the next answer is about the new log', async () => {
  show();
  await pick(55);
  expect(phone.forgotten).toEqual([['contentAudience', 'alex', 3, 'beta', 'video-1']]);
});

it('asks who can watch only for the page in front of them, and keeps its log and its button on the others', () => {
  phone.on = { 'video-1': 'refused' };
  const page = show(undefined, true, false);
  expect([now(), phone.askedAudience.filter(Boolean)]).toEqual(['mine', []]);
  expect(screen.getByRole('button', { name: 'Change log' })).toBeTruthy();
  page.rerender(<Page video={shownRow(myRow({ logUuid: 'mine' }))} canChange isActive />);
  expect([now(), phone.askedAudience.filter(Boolean)]).toEqual(['mine, Only you until it’s on a log', ['video-1']]);
});

it('sends nothing for the log it is on already', async () => {
  show();
  await pick(40);
  expect([phone.sent, now()]).toEqual([[], 'mine']);
});

it.each([
  ['somebody else’s', () => shownRow(row({ logUuid: 'theirs' })), true],
  ['one that is not live yet', () => shownRow(myRow({ state: 'PROCESSING', logUuid: 'mine' })), true],
  ['one that an admin looks at', () => shownRow(myRow({ logUuid: 'mine' })), false],
])('is not there on %s', (_what, video, canChange) => {
  phone.audiences = { theirs: 'only_me', mine: 'only_me' };
  show(video(), canChange);
  expect(screen.queryByRole('button', { name: 'Change log' })).toBeNull();
  // Nor who can watch it: that is between the climber and their log, so nobody asks.
  expect([now()?.includes('Only you'), phone.askedAudience.filter(Boolean)]).toEqual([false, []]);
});

describe('who can watch it then', () => {
  it.each([
    ['followers', 'public', 'Everyone can see that log, so everyone can watch this video.'],
    ['only_me', 'followers', 'Your followers can see that log, so they can watch this video.'],
    ['public', undefined, 'We couldn’t check who can see that log. Whoever can will be able to watch this video.'],
  ] as const)('is asked before it goes from a log for %s to one for %s', async (from, to, message) => {
    phone.audiences = { mine: from, ...(to && { steep: to }) };
    phone.agrees = async () => false;
    show();
    await pick(55);
    expect(phone.questions).toMatchObject([{ title: 'Let more people watch?', message }]);
    expect(phone.sent).toEqual([]);
    expect(now()).toContain('mine');
    phone.agrees = async () => true;
    await tap('Sent in 4 · 55°', 'radio');
    expect(phone.sent).toEqual([['video-1', 'steep']]);
  });

  it('is asked when nobody knows who can see the log it is on', async () => {
    phone.audiences = { steep: 'followers' };
    show();
    await pick(55);
    expect(phone.questions).toHaveLength(1);
  });

  it('needs no question when nobody new gets to watch', async () => {
    phone.audiences = { mine: 'public', steep: 'only_me' };
    show();
    await pick(55);
    expect([phone.questions, phone.sent.length, now()]).toEqual([[], 1, 'steep, Only you']);
  });

  it('is said on their own video when it is not everyone', () => {
    phone.audiences = { mine: 'followers' };
    show();
    expect(now()).toBe('mine, Followers');
    cleanup();
    phone.audiences = {};
    show();
    expect(now()).toBe('mine');
  });

  it('is them alone while its log is not there, so any other log is a question', async () => {
    phone.on = { 'video-1': 'refused' };
    show();
    expect(now()).toBe('mine, Only you until it’s on a log');
    await pick(55);
    expect(phone.questions).toHaveLength(1);
  });

  it('says that the log did not save when this phone knows, and still offers another', () => {
    Object.assign(phone, { on: { 'video-1': 'refused' }, refused: 'mine' });
    show();
    expect(now()).toBe('mine, Only you: your log didn’t save');
    expect(screen.getByRole('button', { name: 'Change log' })).toBeTruthy();
  });

  it('is a question for an open log on a private account too: everyone sees that one', async () => {
    phone.account = { enabled: true, isPrivate: true };
    phone.audiences = { mine: 'followers', steep: 'public' };
    show();
    await pick(55);
    expect(phone.questions).toMatchObject([
      { message: 'Everyone can see that log, so everyone can watch this video.' },
    ]);
  });
});

it('says why it stays where it is, and lets them pick again', async () => {
  phone.save = () =>
    Promise.reject(
      Object.assign(new Error('refused'), {
        response: { errors: [{ message: 'no', extensions: { code: 'CLIMB_VIDEO_LOG' } }] },
      }),
    );
  show();
  await pick(55);
  expect(screen.getByRole('alert').textContent).toBe('This video can’t go on that log. Pick another.');
  phone.save = () => Promise.reject(new TypeError('Network request failed'));
  await tap('Sent in 4 · 55°', 'radio');
  expect(screen.getByRole('alert').textContent).toBe('That didn’t save. Try again.');
  expect([now(), phone.refreshed, phone.moved]).toEqual(['mine, open', 0, []]);
});

it('sends nothing for an account that signed out during the question', async () => {
  phone.audiences = { mine: 'followers', steep: 'public' };
  phone.agrees = async () => {
    phone.generation = 2;
    return true;
  };
  show();
  await pick(55);
  expect([phone.questions.length, phone.sent]).toEqual([1, []]);
});
