// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { saved } from '../../../lib/climb-videos/__tests__/saved';

const { library } = vi.hoisted(() => ({ library: { clips: [] as Attempt[] } }));
vi.mock('react-native', async () => ({
  ...(await import('../../video-post/__tests__/fake-native')).reactNative,
  FlatList: ({ data, renderItem }: { data: readonly Attempt[]; renderItem: (row: { item: Attempt }) => ReactNode }) => (
    <ul>
      {data.map((item) => (
        <li key={item.id}>{renderItem({ item })}</li>
      ))}
    </ul>
  ),
}));
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../use-library', () => ({ useLibrary: () => ({ clips: library.clips, isLoading: false, hasFailed: false }) }));
vi.mock('../../climb-videos/HostedVideoCard', () => ({ HostedVideoCard: () => null }));
vi.mock('../../climb-videos/use-hosted-on-climb', () => ({ useHostedOnClimb: () => ({ rows: [] }) }));
vi.mock('../../attempts/AttemptStill', () => ({ AttemptStill: () => null }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../../EmptyState', () => ({ EmptyState: () => null }));
vi.mock('../../InsetGroupedActionRow', () => ({ InsetGroupedActionRow: () => null }));
vi.mock('../../InsetGroupedList', () => ({ InsetGroupedList: () => null }));
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock(
  '../../PressableSurface',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.PressableSurface,
);
vi.mock('../../SectionHeader', () => ({ SectionHeader: () => null }));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);

import { attemptDate } from '../../attempts/attempt-view';
import { CompareWithSheet } from '../CompareWithSheet';

afterEach(cleanup);

it('says of another try when it was filmed, or that nobody knows', () => {
  const recordedAt = Date.UTC(2026, 11, 24, 12);
  const asked = saved('asked');
  library.clips = [
    asked,
    saved('dated', { recordedAt }),
    saved('undated', { recordedAt, undated: { sessionId: 'evening' } }),
  ];
  render(
    <CompareWithSheet
      archive={{} as Archive}
      asked={{ attempt: asked, hasTries: true }}
      hasBeta={false}
      visible
      onChoose={() => {}}
      onClose={() => {}}
      onFullyDismissed={() => {}}
    />,
  );
  const tries = screen.getAllByRole('listitem').map((each) => each.textContent ?? '');
  expect(tries).toHaveLength(2);
  expect(tries[0]).toContain(attemptDate(recordedAt, 'en-US'));
  expect(tries[1]).toContain('Filmed time unknown');
  expect(tries[1]).not.toContain('2026');
});
