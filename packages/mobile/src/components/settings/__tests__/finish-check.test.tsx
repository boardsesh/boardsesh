// @vitest-environment jsdom
import type { ReactNode, Ref } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import VideoLinksScreen from '../VideoLinksScreen';

const phone = vi.hoisted(() => ({
  platform: { OS: 'ios' },
  focused: true,
  tester: true,
  id: 'account-one',
  available: true,
  changes: new Set<(state: string) => void>(),
  pick: vi.fn(),
  measure: vi.fn(),
  repeat: vi.fn(),
  canRepeat: vi.fn(),
  copy: vi.fn(),
  stop: vi.fn(),
  awake: vi.fn(),
}));
type Content = { children?: ReactNode };
vi.mock('react-native', async () => {
  const { useImperativeHandle } = await import('react');
  return {
    Platform: phone.platform,
    AppState: {
      currentState: 'active',
      addEventListener: (_event: string, handler: (state: string) => void) => {
        phone.changes.add(handler);
        return { remove: () => phone.changes.delete(handler) };
      },
    },
    StyleSheet: { create: (styles: unknown) => styles },
    ScrollView: function ScrollView({ children, ref }: Content & { ref: Ref<unknown> }) {
      useImperativeHandle(ref, () => ({ scrollTo: vi.fn() }));
      return <div>{children}</div>;
    },
    View: 'div',
  };
});
vi.mock('expo-application', () => ({ nativeApplicationVersion: '3.0', nativeBuildVersion: '55' }));
vi.mock('expo-clipboard', () => ({ setStringAsync: phone.copy }));
vi.mock('expo-device', () => ({ modelName: 'iPhone 13', osVersion: '18' }));
vi.mock('../../../lib/release-context', () => ({
  readMobileReleaseContext: () => ({
    isEmbeddedLaunch: false,
    runtimeVersion: 'a'.repeat(40),
    updateId: 'abcdef00-1111-4222-8333-444444444444',
    branch: 'private-branch',
    channel: 'other-channel',
  }),
}));
vi.mock('expo-router', () => ({ useIsFocused: () => phone.focused, Redirect: () => <p>Redirected</p> }));
vi.mock('expo-video', () => ({}));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: Content) => <div data-testid="masked">{children}</div>,
}));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: phone.awake }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: { isTester: phone.tester, id: phone.id } }),
}));
vi.mock('../../../lib/video-links/use-link-timings', () => ({
  useLinkTimings: () => ({
    lines: ['IMG_1234.mov'],
    videos: [{ link: 'ph://previous' }],
    opened: [],
    stop: phone.stop,
    isAvailable: true,
    isBusy: false,
  }),
}));
vi.mock('../../../lib/video-links/measure-finishes', () => ({
  pickFinishBatch: phone.pick,
  retainFinishLinks: vi.fn(),
  measureFinishes: phone.measure,
  canMeasureFinishes: () => phone.available,
}));
vi.mock('../../../lib/video-links/repeat-in-background', () => ({
  canRepeatInBackground: phone.canRepeat,
  repeatInBackground: phone.repeat,
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, spacing: [] }) }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled: boolean }) => (
    <button disabled={disabled} onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock('../../SectionHeader', () => ({ SectionHeader: ({ title }: { title: string }) => <h2>{title}</h2> }));
vi.mock('../../Text', () => ({ Text: ({ children }: Content) => <p>{children}</p> }));

const version = { durationMs: 26000, width: 640, height: 480, bytes: null, edited: false, editedAtMs: null };
const first = { link: 'ph://first', version };
const second = { link: 'ph://second', version };
const batch = { requested: 2, videos: [first, second] };
const sample = {
  durationMs: 26000,
  scanMs: 300,
  openMs: 34,
  priority: 'possible',
  loop: { startMs: 12345, endMs: 17345 },
  trim: { startMs: 2601, endMs: 20021 },
  crowded: false,
};
const result = {
  group: 'sends',
  requested: 2,
  samples: [sample, sample],
  elapsedMs: 1050,
  memory: { startBytes: 104857600, endBytes: 104857600, highestSampleBytes: 125829120, readings: 6 },
  skipped: 0,
  status: 'complete',
};
const tap = (label: string) => fireEvent.click(screen.getByText(label));
const start = async () => {
  const page = render(<VideoLinksScreen />);
  tap('Time finish checks');
  expect(screen.queryByText('Mixed or unknown')).toBeNull();
  tap('Pick videos for this test');
  await screen.findByText('2 of 2 linked');
  return page;
};

beforeEach(() => {
  vi.stubGlobal('__DEV__', false);
  phone.platform.OS = 'ios';
  phone.focused = true;
  phone.id = 'account-one';
  phone.available = true;
  phone.tester = true;
  phone.pick.mockResolvedValue(batch);
  phone.measure.mockResolvedValue(result);
  phone.copy.mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  expect(phone.changes.size).toBe(0);
});

it('keeps the entry off non-tester deep links and incompatible binaries on both platforms', () => {
  phone.tester = false;
  const { rerender } = render(<VideoLinksScreen />);
  expect(screen.getByText('Redirected')).toBeTruthy();
  phone.tester = true;
  phone.platform.OS = 'android';
  rerender(<VideoLinksScreen />);
  expect(screen.getByText('Time finish checks')).toBeTruthy();
  phone.available = false;
  rerender(<VideoLinksScreen />);
  expect(screen.queryByText('Time finish checks')).toBeNull();
  phone.platform.OS = 'ios';
  rerender(<VideoLinksScreen />);
  expect(screen.queryByText('Time finish checks')).toBeNull();
  expect(phone.pick).not.toHaveBeenCalled();
});

it('offers an explicit background repeat only after a full pass and copies its report separately', async () => {
  phone.canRepeat.mockReturnValue(true);
  const page = await start();
  expect(screen.queryByText('Repeat in background')).toBeNull();
  tap('All sends');
  await screen.findByText('Repeat in background');
  expect(phone.repeat).not.toHaveBeenCalled();
  const report = 'Background repeat · 2 videos · CPU';
  let finish!: () => void;
  phone.repeat.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve({ report, note: '' });
    }),
  );
  tap('Repeat in background');
  expect(screen.getByText(/Lock your phone within/)).toBeTruthy();
  act(() => {
    for (const listener of phone.changes) {
      listener('background');
    }
  });
  const [[selection, before, controller]] = phone.repeat.mock.calls;
  expect(selection).toBe(batch);
  expect(before).toBe(result);
  expect(controller.signal.aborted).toBe(false);
  await act(async () => finish());
  expect(screen.getByTestId('masked').textContent).toContain(report);
  expect(phone.copy).not.toHaveBeenCalled();
  tap('Copy comparison totals');
  await screen.findByText(/Copied totals/);
  const copied = phone.copy.mock.calls[0][0];
  expect(copied).toContain(report);
  expect(copied).toContain('Software ·');
  expect(copied).not.toMatch(/Picker order|ph:|IMG|account-one|12345|17345/);
  tap('Copy test totals');
  await act(async () => {});
  expect(phone.copy.mock.calls[1][0]).not.toContain(report);
  tap('Pick different videos');
  // The group buttons stay up while the picker is open, so wait for the old comparison to go.
  await waitFor(() => expect(screen.queryByText('Copy comparison totals')).toBeNull());
  expect(screen.getByText('All sends')).toBeTruthy();
  page.unmount();
});

it('cancels a background repeat on account change and discards a late result', async () => {
  phone.canRepeat.mockReturnValue(true);
  const page = await start();
  tap('All sends');
  await screen.findByText('Repeat in background');
  let finish!: () => void;
  phone.repeat.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve({ report: 'old comparison' });
    }),
  );
  tap('Repeat in background');
  const controller = phone.repeat.mock.calls[0][2];
  phone.id = 'account-two';
  page.rerender(<VideoLinksScreen />);
  expect(controller.signal.aborted).toBe(true);
  await act(async () => finish());
  expect(screen.queryByText(/old comparison/)).toBeNull();
});

it('runs only the new picks, reverses that selection and copies masked totals solely on request', async () => {
  await start();
  expect(phone.stop).toHaveBeenCalledOnce();
  expect(phone.measure).not.toHaveBeenCalled();
  tap('All sends');
  await screen.findByText('Run in reverse order');
  tap('Run in reverse order');
  await screen.findByText(/Reverse order/);
  expect(phone.measure.mock.calls.map(([selection, group]) => [selection, group])).toEqual([
    [batch, 'sends'],
    [{ requested: 2, videos: [second, first] }, 'sends'],
  ]);
  expect(phone.copy).not.toHaveBeenCalled();
  tap('Copy test totals');
  await screen.findByText(/Copied totals/);
  const [[copied]] = phone.copy.mock.calls;
  expect(copied).toContain('Boardsesh 3.0 (55) · iPhone 13 · iOS 18');
  expect(copied.split('\n')[1]).toBe(`Software · ${'a'.repeat(40)} · update abcdef00-1111-4222-8333-444444444444`);
  expect(copied.match(/Software ·/g)).toHaveLength(1);
  expect(copied).not.toMatch(/private-branch|other-channel/);
  expect(copied).toContain('Picker order');
  expect(copied).toContain('Reverse order');
  expect(copied).toContain('same top priority decision for 2 of 2 videos');
  expect(copied).toContain('Replays · 2 on both runs · 0 moved over 250 ms');
  expect(copied).toContain('Trims · 2 on both runs · 0 moved over 250 ms');
  expect(copied.match(/App memory \(MiB\) · start 100.0 · highest of 6 samples 120.0 · end 100.0/g)).toHaveLength(2);
  expect(copied).not.toMatch(/ph:|IMG|account-one|12345|17345|2601|20021/);
  expect(screen.getByTestId('masked').textContent).toContain(copied);
  tap('Back to video links');
  tap('Time finish checks');
  expect(screen.queryByText('Copy test totals')).toBeNull();
  expect(screen.queryByText('All sends')).toBeNull();
});

it('compares unmarked videos to the first pass even when the reverse check is repeated', async () => {
  await start();
  const moved = { ...sample, loop: { startMs: 1000, endMs: 6000 }, trim: undefined };
  const unmarked = { ...result, group: 'mixed' };
  phone.measure
    .mockResolvedValueOnce(unmarked)
    .mockResolvedValueOnce({ ...unmarked, samples: [sample, moved] })
    .mockResolvedValueOnce(unmarked);
  tap('Mixed or unknown');
  await screen.findByText('Run in reverse order');
  tap('Run in reverse order');
  await screen.findByText(/Replays · 2 on both runs · 1 moved over 250 ms/);
  expect(screen.getByText(/Trims · 1 on both runs · 0 moved over 250 ms · 1 lost · 0 gained/)).toBeTruthy();
  tap('Run in reverse order');
  await screen.findByText(/Replays · 2 on both runs · 0 moved over 250 ms/);
  expect(screen.queryByText(/Precision|Recall/)).toBeNull();
});

it('does not offer a reverse check after a skip on an all-attempt batch', async () => {
  await start();
  phone.measure.mockResolvedValueOnce({ ...result, group: 'attempts', samples: [sample], skipped: 1 });
  tap('All attempts');
  await screen.findByText(/1 skipped/);
  expect(screen.queryByText('Run in reverse order')).toBeNull();
});

it('checks a mixed batch without passing marks to the scanner and copies only one score', async () => {
  await start();
  phone.pick.mockResolvedValueOnce({ requested: 1, videos: [second] });
  tap('Pick just the sends');
  await screen.findByText('Check marked batch');
  expect(screen.getByText(/Marked as sends · 1 · Counted as attempts · 1/)).toBeTruthy();
  expect(screen.queryByText('All attempts')).toBeNull();
  expect(phone.measure).not.toHaveBeenCalled();
  const manual = { ...sample, priority: 'manual', uri: 'IMG_private' };
  phone.measure
    .mockResolvedValueOnce({ ...result, group: 'mixed', samples: [manual, sample] })
    .mockResolvedValueOnce({ ...result, group: 'mixed', samples: [sample, manual] });
  tap('Check marked batch');
  await screen.findByText(/Precision 1\/1/);
  expect(screen.queryByText('Change sends')).toBeNull();
  tap('Run in reverse order');
  await screen.findByText(/same top priority decision for 2 of 2/);
  expect(phone.measure.mock.calls.map(([selection, group]) => [selection, group])).toEqual([
    [batch, 'mixed'],
    [{ requested: 2, videos: [second, first] }, 'mixed'],
  ]);
  expect(phone.copy).not.toHaveBeenCalled();
  tap('Copy test totals');
  await screen.findByText(/Copied totals/);
  const [[copied]] = phone.copy.mock.calls;
  expect(copied.match(/Recall 1\/1/g)).toHaveLength(1);
  expect(copied).not.toMatch(/IMG|ph:|account-one|true|false/);
  tap('Pick different videos');
  await screen.findByText('Pick just the sends');
  expect(screen.queryByText('Check marked batch')).toBeNull();
  expect(screen.queryByText(/Precision/)).toBeNull();
});

it('compares the locked run against the original marks even after a reverse run', async () => {
  phone.canRepeat.mockReturnValue(true);
  await start();
  phone.pick.mockResolvedValueOnce({ requested: 1, videos: [second] });
  tap('Pick just the sends');
  await screen.findByText('Check marked batch');
  const baseline = { ...result, group: 'mixed' };
  phone.measure.mockResolvedValueOnce(baseline).mockResolvedValueOnce({ ...baseline });
  tap('Check marked batch');
  await screen.findByText('Run in reverse order');
  tap('Run in reverse order');
  await screen.findByText(/same top priority decision/);
  const report = 'Tester labels · Sends 1 · Attempts 1';
  phone.repeat.mockResolvedValueOnce({ report, note: '' });
  tap('Repeat in background');
  await screen.findByText(report);
  expect(phone.repeat).toHaveBeenCalledExactlyOnceWith(
    batch,
    baseline,
    expect.any(AbortController),
    expect.any(Function),
    [false, true],
  );
  expect(phone.copy).not.toHaveBeenCalled();
  tap('Copy comparison totals');
  await screen.findByText(/Copied totals/);
  expect(phone.copy.mock.calls[0][0]).toContain(report);
  expect(phone.copy.mock.calls[0][0]).not.toMatch(/Picker order|Reverse order|ph:|IMG|account-one|12345|true|false/);
});

it('keeps confirmed picks on cancellation or a wrong clip and lets the tester clear them', async () => {
  await start();
  phone.pick
    .mockResolvedValueOnce({ requested: 1, videos: [first] })
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ requested: 1, videos: [{ ...second, link: 'ph://outside' }] });
  tap('Pick just the sends');
  await screen.findByText('Change sends');
  tap('Change sends');
  await screen.findByText('Previous selection kept.');
  tap('Change sends');
  await screen.findByText(/Pick only sends from this batch/);
  expect(screen.queryByText(/ph:/)).toBeNull();
  expect(screen.getByText('Check marked batch')).toBeTruthy();
  tap('Clear answers');
  expect(screen.getByText('Mixed or unknown')).toBeTruthy();
  expect(phone.measure).not.toHaveBeenCalled();
});

it('keeps timing but withholds comparison and reverse on a skipped clip', async () => {
  await start();
  phone.pick.mockResolvedValueOnce({ requested: 1, videos: [first] });
  tap('Pick just the sends');
  await screen.findByText('Check marked batch');
  phone.measure.mockResolvedValueOnce({
    ...result,
    group: 'mixed',
    samples: [sample],
    skipped: 1,
    skipCounts: { duration: 1, 'IMG_private.mov': 2 },
  });
  tap('Check marked batch');
  await screen.findByText(/No comparison/);
  expect(screen.getByText(/1 skipped/)).toBeTruthy();
  expect(screen.queryByText('Run in reverse order')).toBeNull();
  expect(screen.queryByText('Change sends')).toBeNull();
  expect(screen.queryByText(/Recall/)).toBeNull();
  expect(screen.getByText('Check marked batch')).toBeTruthy();
  expect(phone.copy).not.toHaveBeenCalled();
  tap('Copy test totals');
  await screen.findByText(/Copied totals/);
  const [[copied]] = phone.copy.mock.calls;
  expect(copied).toContain('Skipped · Could not confirm length × 1');
  expect(copied).not.toMatch(/IMG|ph:|account-one|Precision/);
});

it('explains uncheckable picks without blaming permissions or silently changing the selected batch', async () => {
  await start();
  phone.pick
    .mockResolvedValueOnce({ requested: 2, videos: [], skipCounts: { edit: 2 } })
    .mockResolvedValueOnce({ requested: 2, videos: [first], skipCounts: { access: 1 } });
  tap('Pick different videos');
  await screen.findByText(/Edit date unavailable × 2 Previous selection kept/);
  expect(screen.queryByText(/Allow them in Photos/)).toBeNull();
  tap('Pick just the sends');
  await screen.findByText(/Missing or restricted in Photos × 1 Previous selection kept/);
  expect(screen.getByText('2 of 2 linked')).toBeTruthy();
  expect(screen.queryByText('Check marked batch')).toBeNull();
  expect(phone.measure).not.toHaveBeenCalled();
});

it('keeps results after picker cancellation or failure, but clears them on a new selection', async () => {
  await start();
  tap('Mixed or unknown');
  await screen.findByText('Copy test totals');
  expect(screen.queryByText('Pick just the sends')).toBeNull();
  phone.pick
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('IMG_private.mov'))
    .mockResolvedValueOnce({ requested: 3, videos: [second] });
  tap('Pick different videos');
  await screen.findByText('Previous selection kept.');
  expect(screen.getByText('Run in reverse order')).toBeTruthy();
  tap('Pick different videos');
  await screen.findByText(/Could not open this selection/);
  expect(screen.queryByText(/IMG_private/)).toBeNull();
  expect(screen.getByText('Copy test totals')).toBeTruthy();
  tap('Pick different videos');
  await screen.findByText('1 of 3 linked');
  expect(screen.queryByText('Pick just the sends')).toBeNull();
  expect(screen.queryByText('Copy test totals')).toBeNull();
});

it.each(['Stop', 'background'])('aborts on %s and does not offer a comparison on unfinished runs', async (reason) => {
  const pending = Promise.withResolvers<unknown>();
  phone.measure.mockImplementationOnce((_selection, _group, _signal, update: (count: number) => void) => {
    update(1);
    return pending.promise;
  });
  await start();
  tap('All attempts');
  expect(screen.getByText(/1 of 2 processed/)).toBeTruthy();
  expect(phone.awake).toHaveBeenLastCalledWith(true, 'time-finish-checks');
  if (reason === 'Stop') {
    tap('Stop');
  } else {
    act(() => phone.changes.forEach((change) => change('background')));
  }
  expect(phone.measure.mock.calls[0][2].aborted).toBe(true);
  await act(async () => pending.resolve({ ...result, group: 'attempts', status: 'stopped', samples: [sample] }));
  expect(screen.getByText(/1 unfinished/)).toBeTruthy();
  expect(screen.queryByText('Run in reverse order')).toBeNull();
  expect(phone.awake).toHaveBeenLastCalledWith(false, 'time-finish-checks');
});

it.each(['blur', 'account'])('drops late results and previous picks on %s', async (reason) => {
  const pending = Promise.withResolvers<unknown>();
  phone.measure.mockReturnValueOnce(pending.promise);
  const { rerender } = await start();
  tap('All sends');
  if (reason === 'blur') {
    phone.focused = false;
  } else {
    phone.id = 'new-account';
  }
  rerender(<VideoLinksScreen />);
  expect(phone.measure.mock.calls[0][2].aborted).toBe(true);
  await act(async () => pending.resolve(result));
  phone.focused = true;
  rerender(<VideoLinksScreen />);
  expect(screen.queryByText('Copy test totals')).toBeNull();
  expect(screen.queryByText('All sends')).toBeNull();
});
