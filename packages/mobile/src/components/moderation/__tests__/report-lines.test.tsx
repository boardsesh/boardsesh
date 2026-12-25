// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => {
  const { reactNative } = await import('../../video-post/__tests__/fake-native');
  // A screen reader reads a group as one thing, where it would stop at each line.
  const View = ({ accessible, children }: { accessible?: boolean; children?: ReactNode }) => (
    <div role={accessible ? 'group' : undefined}>{children}</div>
  );
  return { ...reactNative, View };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/format-relative-time', () => ({ formatRelativeTime: () => '2 days ago' }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { ReportLines } from '../ReportLines';

const createdAt = '2026-12-20T10:00:00.000Z';
const kim = { id: 'kim', displayName: ' Kim ', avatarUrl: null };
const read = (props: Parameters<typeof ReportLines>[0]) => render(<ReportLines {...props} />).container.textContent;

afterEach(cleanup);

it('says what, in their words, by whom, when and what was done about it', () => {
  const report = { note: 'In every comment.', reporter: kim, createdAt };
  expect(read({ report, reason: 'Bullying or threats', outcome: 'Dealt with' })).toBe(
    'Bullying or threatsIn every comment.Kim · 2 days ago · Dealt with',
  );
});

it('is read out in one go', () => {
  read({
    report: { note: 'In every comment.', reporter: kim, createdAt },
    reason: 'Bullying or threats',
    outcome: null,
  });
  expect(screen.getByRole('group').textContent).toBe('Bullying or threatsIn every comment.Kim · 2 days ago');
});

it('has nothing about an answer while it waits, nor a name for an account that is gone', () => {
  const report = { note: null, reporter: null, createdAt };
  expect(read({ report, reason: 'Spam or ads', outcome: null })).toBe('Spam or adsDeleted account · 2 days ago');
});

it('knows somebody without a name from somebody who is gone', () => {
  const report = { note: null, reporter: { ...kim, displayName: null }, createdAt };
  expect(read({ report, reason: 'Spam or ads', outcome: null })).toBe('Spam or adsClimber · 2 days ago');
});

it('has room for what a queue knows besides, and for what an admin wrote down', () => {
  const report = { note: 'Look at the name.', reporter: kim, createdAt };
  const more = ['Was called Ana then', 'New picture since then'];
  expect(read({ report, reason: 'Something else', outcome: 'Dealt with', more, adminNote: 'Asked them.' })).toBe(
    'Something elseLook at the name.Was called Ana thenNew picture since thenKim · 2 days ago · Dealt withAsked them.',
  );
});
