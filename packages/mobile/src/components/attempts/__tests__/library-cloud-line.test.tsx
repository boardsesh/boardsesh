// @vitest-environment jsdom
//
// A library of five pages, of which the list has only read the first.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VideoLibraryError } from '../../../../modules/video-intake/src/library-contract';
import { closeCloudDownloads, cloudDownloads } from '../../../lib/attempts/cloud-downloads';
import type { AttemptQuery } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { LibraryCloudLine } from '../CloudLine';

const phone = vi.hoisted(() => ({ confirm: vi.fn(), network: {} as object }));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Platform: { OS: 'ios' },
  useWindowDimensions: () => ({ fontScale: 1 }),
  StyleSheet: { create: (styles: unknown) => styles },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: async () => phone.network,
    refresh: async () => phone.network,
    addEventListener: (hear: (network: object) => void) => {
      hear(phone.network);
      return () => {};
    },
  },
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => phone.confirm }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ cardCorners: {}, spacing: {} }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <p>{children}</p> }));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));

const PAGE = 40;
const every = Array.from({ length: 5 * PAGE }, (_, index) => `v${index}`);
const firstPage = every.slice(0, PAGE).map((id) => ({ id, link: 'here' as const }));
const ALL: AttemptQuery = {};
const SENDS: AttemptQuery = { outcome: 'send' };
const list = vi.fn();
const linkedIds = vi.fn();
let archive: Archive;
let inCloud: Set<string>;
/** The phone thinks about this one until it is let go of. */
let slow: string | null;
let looked: string[];
let released: string[];

const settled = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
const line = () => document.body.textContent;
const queued = () => [...cloudDownloads(archive).queue.current().items.keys()];
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};
async function show() {
  const view = render(<LibraryCloudLine archive={archive} query={ALL} loaded={firstPage} />);
  await settled();
  return view;
}

beforeEach(() => {
  inCloud = new Set();
  slow = null;
  looked = [];
  released = [];
  phone.network = { type: 'wifi', details: null, isConnected: true };
  phone.confirm.mockReset().mockResolvedValue(true);
  list.mockReset();
  linkedIds.mockReset().mockImplementation(async (query: AttemptQuery) => (query === ALL ? every : ['s1', 's2']));
  const openVideo = (id: string, { network }: { network: boolean }) => {
    const never = new Promise(() => {});
    if (!network) {
      looked.push(id);
    }
    const answer = () => (inCloud.has(id) ? Promise.reject(new VideoLibraryError('cloud')) : Promise.resolve({}));
    return {
      opened: network || id === slow ? never : answer(),
      onProgress: () => {},
      release: () => void released.push(id),
    };
  };
  archive = { current: () => true, openVideo, list, linkedIds } as unknown as Archive;
});
afterEach(() => {
  cleanup();
  closeCloudDownloads(archive);
});

it('gets the videos of pages that the list never read', async () => {
  // Pages 3 and 5.
  inCloud = new Set(['v90', 'v170', 'v171']);
  await show();
  expect(line()).toBe('Some videos are in iCloudGet all');
  await press('Get all');
  expect(queued()).toEqual(['v90', 'v170', 'v171']);
  expect(line()).toBe('Getting 1 of 3 from iCloudCancel');
  expect(list).not.toHaveBeenCalled();
  expect(linkedIds).toHaveBeenCalledTimes(1);
});

it('starts at once with what it knows, and looks no further by itself than it has to', async () => {
  inCloud = new Set(['v1', 'v2', 'v90']);
  slow = 'v80';
  await show();
  expect(looked).toHaveLength(PAGE);
  await press('Get all');
  expect(queued()).toEqual(['v1', 'v2']);
  expect(line()).toBe('Getting videos from iCloudCancel');
});

it('looks for no more once they cancel', async () => {
  inCloud = new Set(['v1', 'v2', 'v90']);
  slow = 'v80';
  await show();
  await press('Get all');
  expect(looked.at(-1)).toBe('v80');
  await press('Cancel');
  expect(looked.at(-1)).toBe('v80');
  expect(released).toContain('v80');
  expect(queued()).toEqual([]);
  expect(line()).toBe('Some videos are in iCloudGet all');
});

it('stops looking when the list is about other videos, and takes none of those', async () => {
  inCloud = new Set(['v1', 'v2', 'v90', 's1', 's2']);
  slow = 'v80';
  const { rerender } = await show();
  await press('Get all');
  rerender(<LibraryCloudLine archive={archive} query={SENDS} loaded={[]} />);
  await settled();
  expect(released).toContain('v80');
  expect(looked).not.toContain('v90');
  // What was on its way already goes on.
  expect(queued()).toEqual(['v1', 'v2']);
  expect(line()).toBe('2 videos are only in iCloudGet all');
});

it('goes on looking when they close the list', async () => {
  inCloud = new Set(['v1', 'v2', 'v90']);
  const { unmount } = await show();
  fireEvent.click(screen.getByRole('button', { name: 'Get all' }));
  // The question about mobile data comes before anything else.
  await act(async () => {
    await vi.waitFor(() => expect(cloudDownloads(archive).queue.current().items.size).toBeGreaterThan(0));
  });
  unmount();
  await settled();
  expect(queued()).toEqual(['v1', 'v2', 'v90']);
});

it('asks once about mobile data, for all of them', async () => {
  phone.network = { type: 'cellular', details: null, isConnected: true };
  inCloud = new Set(['v1', 'v2', 'v90']);
  await show();
  await press('Get all');
  expect(phone.confirm.mock.calls).toMatchObject([
    [{ message: 'Getting all your videos from iCloud uses your mobile data.', confirmLabel: 'Get all' }],
  ]);
  expect(queued()).toEqual(['v1', 'v2', 'v90']);
  expect(line()).toBe('Getting 1 of 3 from iCloudCancel');
});

it('is there from the first paint when they come back, and comes later only the first time', async () => {
  inCloud = new Set(['v1', 'v2', 'v90']);
  const { unmount } = render(<LibraryCloudLine archive={archive} query={ALL} loaded={firstPage} />);
  expect(line()).toBe('');
  await settled();
  expect(line()).toBe('Some videos are in iCloudGet all');
  unmount();
  // Before anything that it asks for can answer, and before the list has read a row.
  render(<LibraryCloudLine archive={archive} query={ALL} loaded={[]} />);
  expect(line()).toBe('Some videos are in iCloudGet all');
});
