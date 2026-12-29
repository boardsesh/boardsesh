// @vitest-environment jsdom
// The page's phase line: what it shows, and when a screen reader is told.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { TaskRecord } from '@boardsesh/long-tasks';

const speech = vi.hoisted(() => ({ os: 'ios', queued: vi.fn(), plain: vi.fn() }));

vi.mock('react-native', () => {
  const View = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  return {
    View,
    ScrollView: View,
    Platform: {
      get OS() {
        return speech.os;
      },
    },
    AccessibilityInfo: {
      announceForAccessibility: speech.plain,
      announceForAccessibilityWithOptions: speech.queued,
    },
    StyleSheet: { create: <T,>(styles: T): T => styles },
    PlatformColor: (name: string) => name,
    DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  };
});
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../Text', () => ({
  Text: ({ children, style }: { children?: ReactNode; style?: { opacity?: number } }) =>
    createElement('span', { 'data-opacity': style?.opacity }, children),
}));
vi.mock('../ProgressTrack', () => ({ ProgressTrack: () => createElement('hr') }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { TaskPageView } from '../TaskPageView';

const phases = [
  { id: 'copy', weight: 1, words: { namespace: 'common', key: 'copying' } },
  { id: 'sends', weight: 1, words: { namespace: 'common', key: 'checking' } },
];

function task(current: number, phaseFraction: number, changes: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 'video-import:1',
    kind: 'video-import',
    owner: 'climber',
    title: { namespace: 'common', key: 'importing' },
    progress: { type: 'phases', phases, current, phaseFraction },
    state: { is: 'running' },
    tier: { is: 'needs-app-open' },
    origin: 'user',
    canStop: true,
    canPause: false,
    confirmStop: false,
    home: { path: '/you' },
    notifyOnDone: 'never',
    createdAt: 1,
    updatedAt: 1,
    ...changes,
  };
}

const page = (record: TaskRecord) => createElement(TaskPageView, { hero: null, record });

beforeEach(() => {
  speech.os = 'ios';
  speech.queued.mockClear();
  speech.plain.mockClear();
});
afterEach(cleanup);

describe('the phase line of a task page', () => {
  it('sits between the headline and the track', () => {
    const { container } = render(page(task(0, 0.2)));
    const text = container.innerHTML;
    expect(text.indexOf('common:importing')).toBeLessThan(text.indexOf('common:copying'));
    expect(text.indexOf('common:copying')).toBeLessThan(text.indexOf('<hr'));
  });

  it('keeps its room but shows nothing while the task is not running', () => {
    render(page(task(0, 0.2, { state: { is: 'waiting', reason: 'wifi' } })));
    expect(screen.getByText('common:copying').getAttribute('data-opacity')).toBe('0');
  });

  it('keeps a blank line once every phase is behind it', () => {
    const { container } = render(page(task(phases.length, 1, { state: { is: 'done' } })));
    expect(container.querySelector('span[data-opacity="0"]')?.textContent).toBe(' ');
  });

  it('has no line for a task with no phases and no subtitle', () => {
    const { container } = render(page(task(0, 0, { progress: { type: 'unknown' } })));
    expect(container.querySelector('span[data-opacity="0"]')).toBeNull();
  });

  it('announces two steps that share a key but name different things, and no new count', () => {
    const step = (wall: string, count: number) =>
      task(0, 0, {
        progress: { type: 'unknown' },
        subtitle: { namespace: 'common', key: 'on', params: { wall, count } },
      });
    const { rerender } = render(page(step('Garage', 1)));
    rerender(page(step('Garage', 2)));
    expect(speech.queued).not.toHaveBeenCalled();
    rerender(page(step('Cave', 2)));
    expect(speech.queued).toHaveBeenCalledTimes(1);
  });

  it('announces a new phase once, politely, and no tick', () => {
    const { rerender } = render(page(task(0, 0.2)));
    rerender(page(task(0, 0.8)));
    expect(speech.queued).not.toHaveBeenCalled();
    rerender(page(task(1, 0)));
    rerender(page(task(1, 0.5)));
    expect(speech.queued.mock.calls).toEqual([['common:checking', { queue: true }]]);
    expect(speech.plain).not.toHaveBeenCalled();
  });

  it('says nothing when a paused task resumes the same phase', () => {
    const { rerender } = render(page(task(0, 0.2)));
    rerender(page(task(0, 0.2, { state: { is: 'paused', by: 'system' } })));
    rerender(page(task(0, 0.3)));
    expect(speech.queued).not.toHaveBeenCalled();
  });

  it('says nothing when the page moves to another task', () => {
    const { rerender } = render(page(task(0, 0.2)));
    rerender(page(task(1, 0.2, { id: 'video-import:2' })));
    expect(speech.queued).not.toHaveBeenCalled();
  });

  it('uses the plain announcement off iOS', () => {
    speech.os = 'android';
    const { rerender } = render(page(task(0, 0.2)));
    rerender(page(task(1, 0)));
    expect(speech.plain.mock.calls).toEqual([['common:checking']]);
  });
});
