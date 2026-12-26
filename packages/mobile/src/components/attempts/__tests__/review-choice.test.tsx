// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Fragment, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { readClips } from '../../../lib/attempts/review-groups';
import { ReviewAngle } from '../ReviewAngle';
import { ReviewChoice } from '../ReviewChoice';

type Container = { children: ReactNode };
type List = {
  data: unknown[];
  renderItem: (row: { item: unknown; index: number }) => ReactNode;
  keyExtractor: (item: unknown) => string;
  ListHeaderComponent: ReactNode;
  ListEmptyComponent: ReactNode;
};
type Pressable = Container & {
  accessibilityLabel: string;
  accessibilityState?: { selected?: boolean };
  onPress: () => void;
  disabled: boolean;
};

vi.mock('react-native', () => ({
  View: ({ children }: Container) => <div>{children}</div>,
  ScrollView: ({ children }: Container) => <div>{children}</div>,
  ActivityIndicator: () => null,
  useWindowDimensions: () => ({ width: 375, fontScale: 1 }),
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  StyleSheet: { create: (styles: unknown) => styles },
  FlatList: ({ data, renderItem, ListHeaderComponent, ListEmptyComponent, keyExtractor }: List) => (
    <>
      {ListHeaderComponent}
      {data.length
        ? data.map((item, index) => <Fragment key={keyExtractor(item)}>{renderItem({ item, index })}</Fragment>)
        : ListEmptyComponent}
    </>
  ),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (key: string, args?: Record<string, unknown>) => [key, ...Object.values(args ?? {})].join(' '),
  }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('../ClimbHeading', () => ({
  ClimbHeading: ({ project, detail, note }: { project: AttemptProject; detail: string; note?: string }) => (
    <span>{[project.climbName, detail, note].filter(Boolean).join(' | ')}</span>
  ),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <span>{children}</span> }));
vi.mock('../AttemptStill', () => ({
  AttemptStill: ({ attempt }: { attempt: ReviewClip & { coverMs: number } }) => (
    <span>
      {attempt.id} {attempt.coverMs}
    </span>
  ),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, accessibilityLabel, accessibilityState, onPress, disabled }: Pressable) => (
    <button
      aria-label={accessibilityLabel}
      aria-pressed={accessibilityState?.selected}
      onClick={onPress}
      disabled={disabled}
    >
      {children}
    </button>
  ),
}));
vi.mock('../../SearchField', () => ({
  SearchField: ({ onChangeText }: { onChangeText: (text: string) => void }) => (
    <input onChange={(event) => onChangeText(event.target.value)} />
  ),
}));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress }: { title: string; onPress: () => void }) => <button onClick={onPress}>{title}</button>,
}));
vi.mock('../../SwitchRow', () => ({
  SwitchRow: ({
    label,
    value,
    onValueChange,
  }: {
    label: string;
    value: boolean;
    onValueChange: (next: boolean) => void;
  }) => (
    <button aria-pressed={value} onClick={() => onValueChange(!value)}>
      {label}
    </button>
  ),
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../play-drawer/AngleSlider', () => ({
  AngleSlider: ({ onChange, angles }: { onChange: (angle: number) => void; angles: number[] }) => (
    <button data-stops={angles.join(',')} onClick={() => onChange(45)}>
      45°
    </button>
  ),
}));
vi.mock('../../../hooks/use-board-angle-options', () => ({ useBoardAngleOptions: () => [40, 45] }));
vi.mock('../../../hooks/use-board-angle-state', () => ({
  useBoardAngleState: () => ({ angles: [40, 45], snapAngles: [], ready: true }),
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({ useConnectivity: () => ({ effectiveOffline: true }) }));
vi.mock('../../share-video/use-searched-boards', () => ({ useSearchedBoards: () => ({ boards: [] }) }));
vi.mock('../../share-video/use-board-searches', () => ({ useBoardSearches: () => ({ results: [] }) }));

const project: AttemptProject = {
  boardName: 'tension',
  layoutId: 8,
  angle: 40,
  isMirror: false,
  climbUuid: 'one',
  climbName: 'Night Shift',
  tickUuid: 'tick1',
  sessionId: 's1',
};
const filmedMs = Date.parse('2026-12-21T11:23:00Z');
const clip: ReviewClip = {
  id: 'recording',
  addedAt: 1,
  filmedMs,
  durationMs: 6001,
  width: 540,
  height: 960,
  bytes: 100,
  project: null,
  outcome: null,
};
const evidence = { project, wallAt: filmedMs - 30000, tickAt: filmedMs + 90000 };
const recent = { ...evidence, project: { ...project, tickUuid: null, sessionId: null } };
const other = { ...recent, project: { ...recent.project, climbName: 'Side Pull', climbUuid: 'two' } };
const read = (clips: ReviewClip[]) => readClips(clips, new Map(), new Map());
const props = {
  chosen: read([clip]),
  archive: {} as Archive,
  onAskAngle: vi.fn(),
  onChoose: vi.fn(),
  disabled: false,
  match: { suggested: evidence, candidates: [evidence] },
  recent: [recent, other],
  previous: project,
};
beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('matching a recording to a climb', () => {
  it('shows which recording this is and distinguishes a suggestion from an accepted match', () => {
    const { rerender } = render(<ReviewChoice {...props} />);
    expect(screen.getByText('recording 3000')).toBeTruthy();
    expect(screen.getByText(/ · 0:06/)).toBeTruthy();
    const suggested = screen.getByRole('button', { name: /Night Shift.*bulk.suggested.*bulk.logged/ });
    expect(suggested.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getAllByRole('button', { name: /Night Shift/ })).toHaveLength(1);
    fireEvent.click(suggested);
    expect(props.onChoose).toHaveBeenCalledWith(project);
    rerender(<ReviewChoice {...props} chosen={read([{ ...clip, project: other.project }])} />);
    expect(screen.queryByText(/bulk.suggested/)).toBeNull();
    expect(screen.getByRole('button', { name: /Side Pull/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: /Night Shift/ }).getAttribute('aria-pressed')).toBe('false');
  });

  it('says how many videos get the climb when a whole pile is being matched', () => {
    render(<ReviewChoice {...props} chosen={read([clip, { ...clip, id: 'b', filmedMs: filmedMs + 60000 }])} />);
    expect(screen.getByText(/ – .* · bulk.videos 2/)).toBeTruthy();
  });

  it('shows distinct log entries for the same climb without repeating recent choices', () => {
    const alternative = { ...evidence, project: { ...project, tickUuid: 'tick2' }, tickAt: filmedMs + 120000 };
    render(<ReviewChoice {...props} match={{ suggested: null, candidates: [evidence, alternative] }} />);
    const entries = screen.getAllByRole('button', { name: /Night Shift/ });
    expect(entries).toHaveLength(2);
    expect(screen.getAllByText('share.closest')).toHaveLength(1);
    fireEvent.click(entries[1]);
    expect(props.onChoose).toHaveBeenCalledWith(alternative.project);
  });

  it('says what each log was, because an attempt and its send can have the same minute', () => {
    const sent = { ...evidence, project: { ...project, tickUuid: 'tick2' }, tickAt: evidence.tickAt + 5000 };
    const logs = new Map([
      ['tick1', { at: evidence.tickAt, status: 'attempt' as const }],
      ['tick2', { at: sent.tickAt, status: 'flash' as const }],
    ]);
    render(<ReviewChoice {...props} match={{ suggested: null, candidates: [evidence, sent] }} logs={logs} />);
    const entries = screen.getAllByRole('button', { name: /Night Shift/ });
    expect(entries.map(({ textContent }) => textContent?.match(/bulk\.(attempt|ascent)/)?.[0])).toEqual([
      'bulk.attempt',
      'bulk.ascent',
    ]);
  });

  it('puts the logs of this session under their own heading, each with its own time', () => {
    const later = { ...evidence, project: { ...project, tickUuid: 'tick2' }, tickAt: filmedMs + 7200000 };
    render(
      <ReviewChoice
        {...props}
        previous={null}
        match={{ suggested: null, candidates: [], next: evidence, session: [evidence, later] }}
      />,
    );
    expect(screen.getByText(/^bulk.next /)).toBeTruthy();
    expect(screen.getAllByText('bulk.session')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Night Shift.*bulk.logged/ })).toHaveLength(2);
  });

  it('reuses the project alone and lets undated recordings search recents offline', () => {
    render(<ReviewChoice {...props} chosen={read([{ ...clip, filmedMs: null }])} match={undefined} />);
    expect(screen.getByText(/^bulk.unknown/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Night Shift/ }));
    expect(props.onChoose).toHaveBeenCalledWith(recent.project);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'side' } });
    expect(screen.queryByRole('button', { name: /Night Shift/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Side Pull/ }));
    expect(props.onAskAngle).toHaveBeenCalledWith(other.project);
    expect(props.onChoose).toHaveBeenCalledTimes(1);
  });

  it('lets a climb from the search get another angle and direction', () => {
    const onChange = vi.fn();
    render(
      <ReviewAngle
        archive={props.archive}
        clip={clip}
        project={{ ...other.project, angle: 37 }}
        onChange={onChange}
        disabled={false}
      />,
    );
    expect(screen.getByText('45°').getAttribute('data-stops')).toBe('37,40,45');
    fireEvent.click(screen.getByText('45°'));
    expect(onChange).toHaveBeenLastCalledWith({ ...other.project, angle: 45 });
    fireEvent.click(screen.getByText('attempts.mirror'));
    expect(onChange).toHaveBeenLastCalledWith({ ...other.project, angle: 37, isMirror: true });
  });
});
