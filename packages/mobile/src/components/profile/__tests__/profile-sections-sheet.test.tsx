// @vitest-environment jsdom
// Edit sections lists Points (#8409) only when the server shows the climber
// points: nobody may switch on a row that draws nothing. A move past the
// left-out row still moves the row on screen. The footer says hiding a
// section only changes what you see: the sheet is your own Profile's alone.
import { act, cleanup, render } from '@testing-library/react';
import { createElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SectionLayoutRowModel, SectionMoveHandler } from '../../section-layout/SectionLayoutList';

const sheet = vi.hoisted(() => ({
  rows: [] as Array<SectionLayoutRowModel<string>>,
  onMove: null as SectionMoveHandler<string> | null,
  footer: null as ReactElement<{ guidance: string; note?: string }> | null,
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../section-layout/SectionLayoutSheet', () => ({
  SectionLayoutSheetFrame: ({ visible, children }: { visible: boolean; children?: ReactNode }) =>
    visible ? createElement('div', null, children) : null,
  SectionLayoutSheetList: ({
    rows,
    onMove,
    ListFooterComponent,
  }: {
    rows: Array<SectionLayoutRowModel<string>>;
    onMove: SectionMoveHandler<string>;
    ListFooterComponent?: ReactElement<{ guidance: string; note?: string }>;
  }) => {
    sheet.rows = rows;
    sheet.onMove = onMove;
    sheet.footer = ListFooterComponent ?? null;
    return null;
  },
  SectionLayoutSheetIntro: () => null,
  SectionLayoutSheetFooter: () => null,
  sectionLayoutSheetStyles: { listIntro: {} },
}));

import { profileSectionsStore } from '../../../lib/profile-sections';
import { ProfileSectionsSheet } from '../ProfileSectionsSheet';

beforeEach(() => {
  profileSectionsStore.restoreDefaults();
});

afterEach(() => {
  cleanup();
  sheet.rows = [];
  sheet.onMove = null;
  sheet.footer = null;
});

describe('ProfileSectionsSheet and Points', () => {
  it('leaves the Points row out while the server shows no points', () => {
    render(createElement(ProfileSectionsSheet, { visible: true, onClose: () => {} }));
    expect(sheet.rows.map((row) => row.id)).not.toContain('points');
  });

  it('lists Points under Logbook, titled as the shelf, once the server shows points', () => {
    render(createElement(ProfileSectionsSheet, { visible: true, onClose: () => {}, pointsAvailable: true }));
    const ids = sheet.rows.map((row) => row.id);
    expect(ids.indexOf('points')).toBe(ids.indexOf('logbook') + 1);
    expect(sheet.rows.find((row) => row.id === 'points')?.label).toBe('shelf.title');
  });

  it('says under the list that hiding a section only changes what you see', () => {
    render(createElement(ProfileSectionsSheet, { visible: true, onClose: () => {}, pointsAvailable: true }));
    expect(sheet.footer?.props.guidance).toBe('mobile.settings.homeSections.footer');
    expect(sheet.footer?.props.note).toBe('mobile.profileSummary.edit.footnote');
  });

  it('moves Logbook past the left-out Points row in one tap', () => {
    render(createElement(ProfileSectionsSheet, { visible: true, onClose: () => {} }));
    let moved: boolean | void = false;
    act(() => {
      moved = sheet.onMove?.('logbook', 1);
    });
    expect(moved).toBe(true);
    const listed = sheet.rows.map((row) => row.id);
    expect(listed.indexOf('benchmarks')).toBe(listed.indexOf('logbook') - 1);
  });
});
