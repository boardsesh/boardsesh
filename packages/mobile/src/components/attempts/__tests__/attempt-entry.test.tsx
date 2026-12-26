// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LogbookGroupUnit } from '../../you/logbook-list-rows';
import { LogEntry } from '../AttemptEntry';

type Container = { children: ReactNode };
const { archive, videos } = vi.hoisted(() => {
  const videos = new Map<string | undefined, { id: string; recordedAt: number; local: boolean }>();
  const list = vi.fn(async ({ tickUuid }: { tickUuid?: string }) => {
    const clip = videos.get(tickUuid);
    return clip ? [clip] : [];
  });
  return { videos, archive: { owner: 'me', current: () => true, list } };
});
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
}));
vi.mock('react-i18next', () => {
  const words = { i18n: { language: 'en-US' }, t: (key: string) => key };
  return { useTranslation: () => words };
});
vi.mock('posthog-react-native', () => ({ PostHogMaskView: ({ children }: Container) => <div>{children}</div> }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => archive, useArchiveRevision: () => 0 }));
vi.mock('../../../providers/queue/queue-contexts', () => ({ QueueSessionIdContext: { Provider: null } }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ brandColors: {}, systemColors: {} }) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <span>{children}</span> }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children }: Container) => <button>{children}</button>,
}));
vi.mock('../AttemptStill', () => ({
  AttemptStill: ({ attempt }: { attempt: { id: string } }) => <i data-testid="still">{attempt.id}</i>,
}));
vi.mock('../open-attempts', () => ({ openAttempts: vi.fn() }));
vi.mock('../log-project', () => ({
  canFileUnder: () => true,
  repeatsOf: ({ groupItems }: { groupItems?: unknown[] }) => groupItems,
  logProject: ({ uuid }: { uuid: string }) => ({ boardName: 'kilter', climbUuid: 'climb', angle: 40, tickUuid: uuid }),
}));

const log = (uuid: string, groupItems?: { uuid: string }[]) => ({ uuid, groupItems }) as unknown as LogbookGroupUnit;
/** A new object for the same logs, the way the list hands them over after every page. */
const repeats = () => log('one', [{ uuid: 'one' }, { uuid: 'two' }]);
const settle = () => act(async () => {});

beforeEach(() => {
  vi.clearAllMocks();
  videos.clear();
});
afterEach(cleanup);

it('stays put when the list builds the same group again', async () => {
  videos.set('one', { id: 'early', recordedAt: 1, local: true });
  videos.set('two', { id: 'late', recordedAt: 2, local: true });
  const { rerender } = render(<LogEntry hasMenu ascent={repeats()} />);
  await settle();
  expect(screen.getByTestId('still').textContent).toBe('late');
  archive.list.mockClear();
  rerender(<LogEntry hasMenu ascent={repeats()} />);
  expect(screen.getByTestId('still').textContent).toBe('late');
  await settle();
  expect(archive.list).not.toHaveBeenCalled();
});

it('never shows the videos of another log while it reads', async () => {
  videos.set('one', { id: 'first', recordedAt: 1, local: true });
  const { rerender } = render(<LogEntry hasMenu ascent={log('one')} />);
  await settle();
  expect(screen.getByTestId('still')).toBeTruthy();
  rerender(<LogEntry hasMenu ascent={log('two')} />);
  expect(screen.queryByRole('button')).toBeNull();
});

it('leaves the first videos to the menu, and offers them where there is no menu', async () => {
  render(<LogEntry hasMenu ascent={log('one')} />);
  await settle();
  expect(screen.queryByRole('button')).toBeNull();
  cleanup();
  render(<LogEntry hasMenu={false} ascent={log('one')} />);
  await settle();
  expect(screen.getByRole('button').textContent).toContain('attempts.add');
});
