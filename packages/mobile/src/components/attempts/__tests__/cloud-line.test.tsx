// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeOpenings } from '../../../lib/attempts/__tests__/fake-opening';
import { closeCloudDownloads } from '../../../lib/attempts/cloud-downloads';
import { canBeInCloud, type CloudVideo } from '../../../lib/attempts/cloud-video';
import type { Archive } from '../../../lib/attempts/use-archive';
import { CloudLineView } from '../CloudLine';
import { useCloudLine, useCloudMarkWords, useSameIds } from '../use-cloud-line';

/** The line of a list that has all of its videos. */
function CloudLine({ archive: from, videos }: { archive: Archive; videos: readonly CloudVideo[] }) {
  const ids = useSameIds(videos.filter(canBeInCloud).map(({ id }) => id));
  const { stage, ...acts } = useCloudLine(from, 'review', ids, ids);
  return stage && <CloudLineView stage={stage} {...acts} />;
}
const CloudMark = ({ id }: { id: string }) => useCloudMarkWords(archive, id);

type Goes = (state: string) => void;
const phone = vi.hoisted(() => ({
  says: vi.fn(),
  confirm: vi.fn(),
  network: { type: 'wifi', details: null, isConnected: true } as object,
  hears: new Set<(network: object) => void>(),
  goes: new Set<Goes>(),
  fontScale: 1,
}));
vi.mock('react-native', () => ({
  View: ({ children, style, testID }: { children?: ReactNode; style?: unknown; testID?: string }) => (
    <div data-testid={testID} data-style={JSON.stringify(style)}>
      {children}
    </div>
  ),
  useWindowDimensions: () => ({ fontScale: phone.fontScale }),
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, goes: Goes) => {
      phone.goes.add(goes);
      return { remove: () => phone.goes.delete(goes) };
    },
  },
}));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: async () => phone.network,
    refresh: async () => phone.network,
    addEventListener: (hear: (network: object) => void) => {
      phone.hears.add(hear);
      hear(phone.network);
      return () => phone.hears.delete(hear);
    },
  },
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: phone.says }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => phone.confirm }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../theme/tokens', () => ({ cardCorners: {}, spacing: {} }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <p>{children}</p> }));
vi.mock('../../CardActionRow', () => ({
  CardActionRow: ({ primary }: { primary: { title: string } }) => <p data-testid="card-actions">{primary.title}</p>,
}));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));

let openings: ReturnType<typeof fakeOpenings>;
let archive: Archive;
const linked = (...ids: string[]): CloudVideo[] => ids.map((id) => ({ id, link: 'here' }));
const settled = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
const latest = (id: string) => openings.asked.filter((one) => one.id === id).at(-1)!;
const fails = async (id: string, code: 'cloud' | 'full' | 'unreadable') => {
  await settled();
  await act(async () => latest(id).fails(code));
  await settled();
};
const opens = async (id: string) => {
  await settled();
  await act(async () => latest(id).opens(`file:///${id}.mov`));
  await settled();
};
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};
const goesOver = (network: object) =>
  act(() => {
    phone.network = network;
    phone.hears.forEach((hear) => hear(network));
  });
const line = () => document.body.textContent;
const wifi = { type: 'wifi', details: null, isConnected: true };
const mobile = { type: 'cellular', details: null, isConnected: true };

/** The list, with what the phone says about each of its videos. */
async function show(videos: CloudVideo[], inCloud: readonly string[]) {
  const view = render(<CloudLine archive={archive} videos={videos} />);
  for (const { id } of videos) {
    await (inCloud.includes(id) ? fails(id, 'cloud') : opens(id));
  }
  return view;
}

beforeEach(() => {
  openings = fakeOpenings();
  archive = { current: () => true, openVideo: openings.openVideo } as unknown as Archive;
  phone.says.mockClear();
  phone.confirm.mockReset().mockResolvedValue(true);
  phone.network = wifi;
  phone.fontScale = 1;
});
afterEach(() => {
  cleanup();
  closeCloudDownloads(archive);
  expect([phone.hears.size, phone.goes.size]).toEqual([0, 0]);
});

describe('the line about iCloud over a list', () => {
  it.each([
    [1, false],
    [1.2, true],
  ])('puts what there is to do under the words from large text, at %f', (fontScale, isStacked) => {
    phone.fontScale = fontScale;
    render(<CloudLineView stage={{ kind: 'idle', count: 2 }} onGet={() => {}} onCancel={() => {}} />);
    const style = screen.getByTestId('cloud-line').getAttribute('data-style') ?? '';
    expect(style.includes('"flexDirection":"column"')).toBe(isStacked);
    // From there the shared card row draws the buttons.
    expect(screen.queryByTestId('card-actions') !== null).toBe(isStacked);
  });

  it('counts the videos that are only there, one question at a time and never over the network', async () => {
    render(<CloudLine archive={archive} videos={linked('a', 'b', 'c')} />);
    await settled();
    expect(openings.asked).toHaveLength(1);
    await fails('a', 'cloud');
    await opens('b');
    expect(line()).toBe('');
    await fails('c', 'cloud');
    expect(line()).toBe('2 videos are only in iCloudGet all');
    expect(openings.asked.map(({ network }) => network)).toEqual([false, false, false]);
    expect(openings.asked.every(({ release }) => release.mock.calls.length === 1)).toBe(true);
  });

  it('says nothing about one, about copies and about videos that are lost', async () => {
    const others: CloudVideo[] = [
      { id: 'kept', link: 'here', isKept: true },
      { id: 'lost', link: 'gone' },
      { id: 'filmed' },
    ];
    render(<CloudLine archive={archive} videos={[...linked('a'), ...others]} />);
    await fails('a', 'cloud');
    expect([line(), openings.asked.length]).toEqual(['', 1]);
  });

  it('gets all of them with one tap, two at a time, and says the start and the end once', async () => {
    await show(linked('a', 'b', 'c', 'd'), ['a', 'b', 'c']);
    await press('Get all');
    expect(phone.confirm).not.toHaveBeenCalled();
    expect(line()).toBe('Getting 1 of 3 from iCloudCancel');
    expect(openings.asked.slice(4).map(({ id, network }) => `${id} ${network}`)).toEqual(['a true', 'b true']);
    act(() => latest('a').progress(0.5));
    act(() => latest('a').progress(0.6));
    await opens('a');
    expect(line()).toBe('Getting 2 of 3 from iCloudCancel');
    await opens('b');
    await opens('c');
    expect(line()).toBe('');
    expect(phone.says.mock.calls).toEqual([['Getting 3 videos from iCloud'], ['3 videos came in from iCloud']]);
  });

  it('goes on when they leave the list, and is there when they come back', async () => {
    const { unmount } = await show(linked('a', 'b', 'c'), ['a', 'b', 'c']);
    await press('Get all');
    unmount();
    await opens('a');
    expect(latest('c').network).toBe(true);
    render(<CloudLine archive={archive} videos={linked('a', 'b', 'c')} />);
    expect(line()).toBe('Getting 2 of 3 from iCloudCancel');
  });

  it('stops for all of them, and offers them again', async () => {
    await show(linked('a', 'b', 'c'), ['a', 'b', 'c']);
    await press('Get all');
    await press('Cancel');
    expect(latest('a').release).toHaveBeenCalledTimes(1);
    expect(line()).toBe('3 videos are only in iCloudGet all');
  });

  it('does not say that videos came in when they cancel the rest', async () => {
    await show(linked('a', 'b', 'c'), ['a', 'b', 'c']);
    await press('Get all');
    await opens('a');
    await press('Cancel');
    expect(phone.says.mock.calls).toEqual([['Getting 3 videos from iCloud']]);
    await press('Get all');
    await opens('b');
    await opens('c');
    expect(phone.says).toHaveBeenLastCalledWith('2 videos came in from iCloud');
  });

  it('says once that the phone is full, and tries none of the others', async () => {
    await show(linked('a', 'b', 'c', 'd'), ['a', 'b', 'c', 'd']);
    await press('Get all');
    await fails('a', 'full');
    await opens('b');
    expect(line()).toBe('Your phone is full. Free up space for the rest.Try again');
    expect(phone.says.mock.calls.slice(1)).toEqual([['Your phone is full. Free up space for the rest.']]);
    expect(openings.asked.filter(({ network }) => network)).toHaveLength(2);
  });

  it('asks about mobile data once for all of them, and stays where it was after a no', async () => {
    phone.network = mobile;
    await show(linked('a', 'b', 'c'), ['a', 'b', 'c']);
    phone.confirm.mockResolvedValueOnce(false);
    await press('Get all');
    expect(line()).toBe('3 videos are only in iCloudGet all');
    await press('Get all');
    expect(phone.confirm).toHaveBeenCalledTimes(2);
    expect(phone.confirm.mock.lastCall?.[0]).toMatchObject({
      message: 'Getting 3 videos from iCloud uses your mobile data.',
      confirmLabel: 'Get all',
    });
    await opens('a');
    await opens('b');
    expect([line(), phone.confirm.mock.calls.length]).toEqual(['Getting 3 of 3 from iCloudCancel', 2]);
  });

  it('pauses when the phone goes over to mobile data, until they say that it may', async () => {
    await show(linked('a', 'b'), ['a', 'b']);
    await press('Get all');
    goesOver(mobile);
    expect(line()).toBe('Paused until you’re on Wi‑Fi.Use dataCancel');
    await press('Use data');
    expect(line()).toBe('Getting 1 of 2 from iCloudCancel');
  });

  it.each([
    ['on mobile data', mobile],
    ['without signal', { type: 'none', details: null, isConnected: false }],
  ])('can be stopped while it waits %s, and stays stopped over Wi-Fi', async (_when, network) => {
    await show(linked('a', 'b', 'c'), ['a', 'b', 'c']);
    await press('Get all');
    goesOver(network);
    await press('Cancel');
    const { length } = openings.asked;
    goesOver(wifi);
    await settled();
    expect(line()).toBe('3 videos are only in iCloudGet all');
    expect(openings.asked.slice(length).filter(({ network: isOver }) => isOver)).toEqual([]);
  });

  it('waits for the signal and carries on by itself', async () => {
    await show(linked('a', 'b'), ['a', 'b']);
    await press('Get all');
    goesOver({ type: 'none', details: null, isConnected: false });
    expect(line()).toBe('No signal. Your videos carry on when it’s back.Cancel');
    goesOver(wifi);
    expect(line()).toBe('Getting 1 of 2 from iCloudCancel');
  });

  it('says how many did not come, and tries those again', async () => {
    await show(linked('a', 'b', 'c'), ['a', 'b', 'c']);
    await press('Get all');
    await fails('a', 'unreadable');
    await opens('b');
    await opens('c');
    expect(line()).toBe('1 video didn’t come throughTry again');
    expect(phone.says).toHaveBeenLastCalledWith('1 video didn’t come through');
    await press('Try again');
    expect(line()).toBe('Getting 1 of 1 from iCloudCancel');
    await fails('a', 'full');
    expect(line()).toBe('Your phone is full. Free up space for the rest.Try again');
  });

  it('asks the phone again when they come back to the app', async () => {
    await show(linked('a', 'b'), ['a', 'b']);
    act(() => phone.goes.forEach((goes) => goes('active')));
    expect(line()).toBe('2 videos are only in iCloudGet all');
    await opens('a');
    expect(line()).toBe('');
  });
});

it('says no number while it does not know all of them', async () => {
  render(<CloudLine archive={archive} videos={linked('a', 'b', 'c')} />);
  await fails('a', 'cloud');
  await fails('b', 'cloud');
  expect(line()).toBe('Some videos are in iCloudGet all');
  await press('Get all');
  expect(line()).toBe('Getting videos from iCloudCancel');
  await fails('c', 'cloud');
  expect(line()).toBe('Getting 1 of 3 from iCloudCancel');
});

it('shows on each row how its own video stands', async () => {
  const row = render(<CloudMark id="b" />);
  const text = () => row.container.textContent;
  render(<CloudLine archive={archive} videos={linked('a', 'b', 'c')} />);
  // Its row is on screen, so it is asked about before the others.
  await fails('b', 'cloud');
  expect(text()).toBe('In iCloud');
  await fails('a', 'cloud');
  await fails('c', 'cloud');
  const other = render(<CloudMark id="c" />);
  await press('Get all');
  act(() => latest('b').progress(0.426));
  expect([text(), other.container.textContent]).toEqual(['iCloud · 42%', 'iCloud · Next in line']);
  goesOver(mobile);
  expect(text()).toBe('iCloud · Paused');
  goesOver(wifi);
  await fails('b', 'unreadable');
  expect(text()).toBe('iCloud · Failed');
  await opens('a');
  expect(line()).not.toContain('Get all');
});
