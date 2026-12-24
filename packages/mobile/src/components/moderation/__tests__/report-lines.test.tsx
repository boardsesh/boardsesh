// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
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

it('has nothing about an answer while it waits, nor a name for an account that is gone', () => {
  const report = { note: null, reporter: null, createdAt };
  expect(read({ report, reason: 'Spam or ads', outcome: null })).toBe('Spam or adsDeleted account · 2 days ago');
});

it('knows somebody without a name from somebody who is gone', () => {
  const report = { note: null, reporter: { ...kim, displayName: null }, createdAt };
  expect(read({ report, reason: 'Spam or ads', outcome: null })).toBe('Spam or adsClimber · 2 days ago');
});
