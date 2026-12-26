// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LogbookGroupUnit } from '../../you/logbook-list-rows';
import { LogEntry, ProjectEntry } from '../AttemptEntry';

type Container = { children: ReactNode };
const { archive, clips } = vi.hoisted(() => ({
  archive: { owner: 'me', current: () => true, list: vi.fn() },
  clips: new Map<string, readonly { id: string }[]>(),
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
}));
vi.mock('react-i18next', () => {
  const words = { i18n: { language: 'en-US' }, t: (key: string) => key };
  return { useTranslation: () => words };
});
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchive: () => archive }));
vi.mock('../../../lib/attempts/log-clips', () => ({
  logClips: { subscribe: () => () => {}, of: (uuid: string) => clips.get(uuid) ?? [] },
}));
vi.mock('../../../providers/queue/queue-contexts', async () => {
  const { createContext } = await import('react');
  return { QueueSessionIdContext: createContext(null) };
});
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ brandColors: {}, systemColors: {} }) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: Container) => <span>{children}</span> }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children }: Container) => <button>{children}</button>,
}));
vi.mock('../open-attempts', () => ({ openAttempts: vi.fn() }));
vi.mock('../log-project', () => ({
  canFileUnder: () => true,
  repeatsOf: ({ groupItems }: { groupItems?: unknown[] }) => groupItems,
  logProject: ({ uuid }: { uuid: string }) => ({ boardName: 'kilter', climbUuid: 'climb', angle: 40, tickUuid: uuid }),
}));

const log = (uuid: string, groupItems?: { uuid: string }[]) => ({ uuid, groupItems }) as unknown as LogbookGroupUnit;
const words = () => screen.getByRole('button').textContent;

beforeEach(() => {
  vi.clearAllMocks();
  clips.clear();
});
afterEach(cleanup);

it('offers to add a video to a log without one, and opens the ones it has', () => {
  render(<LogEntry ascent={log('one')} />);
  expect(words()).toBe('attempts.add');
  cleanup();
  clips.set('one', [{ id: 'first' }]);
  render(<LogEntry ascent={log('one')} />);
  expect(words()).toBe('attempts.title');
});

it('finds the videos of every log behind a row that stands for several', () => {
  render(<LogEntry ascent={log('one')} />);
  expect(words()).toBe('attempts.add');
  cleanup();
  clips.set('two', [{ id: 'late' }]);
  render(<LogEntry ascent={log('one', [{ uuid: 'one' }, { uuid: 'two' }])} />);
  expect(words()).toBe('attempts.title');
});

it('leaves the library alone: the pictures are on the logs', () => {
  render(
    <ProjectEntry boardName="kilter" layoutId={1} climbUuid="climb" climbName="Moss" angle={40} isMirror={false} />,
  );
  render(<LogEntry ascent={log('one')} />);
  expect(archive.list).not.toHaveBeenCalled();
});
