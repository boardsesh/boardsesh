// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Fragment, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { AttemptProject } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { ReviewTrack } from '../ReviewTrack';
import { ReviewSummary } from '../ReviewSummary';
import type { VideoReview } from '../use-video-review';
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
vi.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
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
vi.mock('../../AppMenu', () => ({ AppMenu: () => null }));
vi.mock('../../video-compare/TransportButton', () => ({ TransportButton: () => null }));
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
const props = {
  clip,
  archive: {} as Archive,
  setManual: vi.fn(),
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
  it('anchors the choice to the recording and distinguishes a suggestion from an accepted match', () => {
    const { rerender } = render(<ReviewChoice {...props} />);
    expect(screen.getByText('recording 3000')).toBeTruthy();
    expect(screen.getByText('0:06')).toBeTruthy();
    const suggested = screen.getByRole('button', { name: /bulk.suggested.*Night Shift.*bulk.wall.*bulk.logged/ });
    expect(suggested.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getAllByText('Night Shift')).toHaveLength(1);
    fireEvent.click(suggested);
    expect(props.onChoose).toHaveBeenCalledWith(project);
    rerender(<ReviewChoice {...props} clip={{ ...clip, project: other.project }} />);
    expect(screen.queryByText('bulk.suggested')).toBeNull();
    expect(screen.getByRole('button', { name: /Side Pull/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: /Night Shift/ }).getAttribute('aria-pressed')).toBe('false');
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

  it('reuses the project alone and lets undated recordings search recents offline', () => {
    render(<ReviewChoice {...props} clip={{ ...clip, filmedMs: null }} match={undefined} />);
    expect(screen.getByText('bulk.unknown')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Night Shift/ }));
    expect(props.onChoose).toHaveBeenCalledWith(recent.project);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'side' } });
    expect(screen.queryByText('bulk.unknown')).toBeNull();
    expect(screen.queryByText('Night Shift')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Side Pull/ }));
    expect(props.setManual).toHaveBeenCalledWith(other.project);
  });

  it('waits for Done before saving a different angle and direction', () => {
    render(<ReviewChoice {...props} manual={{ ...other.project, angle: 37 }} />);
    fireEvent.click(screen.getByText('45°'));
    expect(screen.getByText('45°').getAttribute('data-stops')).toBe('37,40,45');
    fireEvent.click(screen.getByText('attempts.mirror'));
    expect(props.onChoose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('actions.done'));
    expect(props.onChoose).toHaveBeenCalledWith({ ...other.project, angle: 45, isMirror: true });
  });
});

describe('choosing from playback and review', () => {
  it('identifies a proposed tick before accepting it, distinguishing a wall-only match', () => {
    const navigate = vi.fn();
    const review = { clip, navigate } as unknown as VideoReview;
    const { rerender } = render(<ReviewTrack review={review} suggestion={evidence} loading={false} />);
    fireEvent.click(screen.getByRole('button', { name: /bulk.suggested.*bulk.logged.*Night Shift/ }));
    expect(navigate).toHaveBeenCalledWith('choose');
    rerender(<ReviewTrack review={review} suggestion={{ ...recent, tickAt: null }} loading={false} />);
    expect(screen.getByRole('button', { name: /bulk.suggested.*bulk.wall.*Night Shift/ })).toBeTruthy();
    expect(screen.queryByText(/bulk.logged/)).toBeNull();
  });

  it('does not ask for a climb when the recording itself is missing', () => {
    const missing = { ...clip, missing: true, outcome: 'try' };
    const review = { clips: [missing], count: 0, saved: 0 } as unknown as VideoReview;
    render(<ReviewSummary archive={props.archive} review={review} />);
    const row = screen.getByRole('button', { name: /attempts.missing/ });
    expect(row.getAttribute('aria-label')).not.toContain('bulk.choose');
  });

  it('opens the right recording, confirms only completed entries, then resumes or closes', () => {
    const watch = vi.fn();
    const finish = vi.fn();
    const back = vi.fn();
    const complete = { ...clip, project, outcome: 'send' as const };
    const pending = { ...clip, id: 'second', filmedMs: null };
    const review = { clips: [complete, pending], count: 1, saved: 0, watch, finish, back } as unknown as VideoReview;
    const { rerender } = render(<ReviewSummary archive={props.archive} review={review} />);
    expect(screen.getByText('bulk.ready 1')).toBeTruthy();
    expect(screen.getByText('bulk.unknown')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Night Shift.*attempts.linked.*bulk.ascent/ }));
    expect(watch).toHaveBeenCalledWith(clip.id);
    fireEvent.click(screen.getByRole('button', { name: 'bulk.finish 1' }));
    expect(finish).toHaveBeenCalledOnce();
    const receipt = { ...review, clips: [pending], count: 0, saved: 1, covers: [complete] };
    rerender(<ReviewSummary archive={props.archive} review={receipt} />);
    expect(screen.getByText('bulk.saved 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'bulk.resume 1' }));
    expect(watch).toHaveBeenLastCalledWith('second');
    rerender(<ReviewSummary archive={props.archive} review={{ ...receipt, clips: [] }} />);
    fireEvent.click(screen.getByRole('button', { name: 'actions.done' }));
    expect(back).toHaveBeenCalledOnce();
    expect(finish).toHaveBeenCalledOnce();
  });
});
