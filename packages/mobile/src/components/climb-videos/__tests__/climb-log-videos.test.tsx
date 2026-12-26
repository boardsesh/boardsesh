// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../LogVideoThumb', () => ({
  LogVideoThumb: ({ label, onOpen }: { label: string; onOpen: () => void }) => (
    <button type="button" aria-label={label} onClick={onOpen} />
  ),
}));
const { openLogVideos } = vi.hoisted(() => ({ openLogVideos: vi.fn() }));
vi.mock('../open-log-videos', () => ({ openLogVideos }));
vi.mock('../use-log-videos', () => ({
  useClimbLogVideos: ({ uuid }: { uuid: string }, { byLog }: VideosByLog, isOwn: boolean) =>
    joinLogVideos({ rows: byLog.get(uuid) ?? [], logs: [uuid], isAnswered: true, gone: new Set(), isOwn }),
}));

import { row } from '../../../lib/climb-videos/__tests__/fixture';
import { joinLogVideos } from '../../../lib/climb-videos/log-videos';
import { ClimbLogVideos } from '../ClimbLogVideos';
import type { VideosByLog } from '../use-log-videos';

const source: VideosByLog = { byLog: new Map([['log-1', [row()]]]), isAnswered: true };
const show = (logUuid: string, props: { about?: string; leaveSheet?: (open: () => void) => void } = {}) =>
  render(<ClimbLogVideos logUuid={logUuid} climberId="kim" source={source} {...props} />);

afterEach(() => {
  cleanup();
  openLogVideos.mockClear();
});

it('says which log it is on a page with several of these, as the note button does', () => {
  show('log-1', { about: 'Sent in 3 at 40°, Yesterday' });
  expect(screen.getByRole('button').getAttribute('aria-label')).toBe(
    'Play video, 1 video, Sent in 3 at 40°, Yesterday',
  );
});

it('is nothing at all for a log without a video', () => {
  expect(show('log-2', { about: 'Sent in 3 at 40°, Yesterday' }).container.innerHTML).toBe('');
});

it('closes the sheet it is in first, and only then opens', () => {
  const leaveSheet = vi.fn<(open: () => void) => void>();
  show('log-1', { leaveSheet });
  screen.getByRole('button').click();
  expect(openLogVideos).not.toHaveBeenCalled();
  leaveSheet.mock.calls[0][0]();
  expect(openLogVideos).toHaveBeenCalledTimes(1);
});
