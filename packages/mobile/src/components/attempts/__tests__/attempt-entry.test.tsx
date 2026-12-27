// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LogbookGroupUnit } from '../../you/logbook-list-rows';
import { LogEntry, ProjectEntry } from '../AttemptEntry';

type Container = { children: ReactNode };
const { archive } = vi.hoisted(() => ({
  archive: { owner: 'me', current: () => true, list: vi.fn() },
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
  logProject: ({ uuid }: { uuid: string }) => ({ boardName: 'kilter', climbUuid: 'climb', angle: 40, tickUuid: uuid }),
}));

const log = (uuid: string, groupItems?: { uuid: string }[]) => ({ uuid, groupItems }) as unknown as LogbookGroupUnit;
const words = () => screen.getByRole('button').textContent;

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

it('says the same for a log with and without videos', () => {
  render(<LogEntry ascent={log('one')} />);
  expect(words()).toBe('yours.title');
  cleanup();
  render(<LogEntry ascent={log('one', [{ uuid: 'one' }, { uuid: 'two' }])} />);
  expect(words()).toBe('yours.title');
});

it('leaves the library alone: the pictures are on the logs', () => {
  render(
    <ProjectEntry boardName="kilter" layoutId={1} climbUuid="climb" climbName="Moss" angle={40} isMirror={false} />,
  );
  render(<LogEntry ascent={log('one')} />);
  expect(archive.list).not.toHaveBeenCalled();
});
