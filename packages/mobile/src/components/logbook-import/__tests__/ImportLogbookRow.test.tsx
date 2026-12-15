// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const mocks = vi.hoisted(() => ({ push: vi.fn(), enabled: false }));

vi.mock('../../../lib/routing/scoped-navigation', () => ({ scopedRouter: { push: mocks.push } }));
vi.mock('../../../lib/logbook-import/logbook-import-flag', () => ({
  useLogbookImportOnboardingEnabled: () => mocks.enabled,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

type Props = { children?: ReactNode };
vi.mock('react-native', () => ({ View: ({ children }: Props) => createElement('div', {}, children) }));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children }: Props) => createElement('div', {}, children),
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ title, onPress }: { title: string; onPress: () => void }) =>
    createElement('button', { 'data-row': title, onClick: onPress }, title),
}));
vi.mock('../logbook-import-chrome', () => ({ IconTile: () => null }));

import { ImportLogbookRow } from '../ImportLogbookRow';

describe('ImportLogbookRow', () => {
  beforeEach(() => {
    mocks.push.mockReset();
    mocks.enabled = false;
  });

  it('leaves Connected apps as it was while the flag is off', () => {
    const { container } = render(<ImportLogbookRow />);
    expect(container.textContent).toBe('');
  });

  it('leads Connected apps with "Bring your logbook" while the flag is on', () => {
    mocks.enabled = true;
    const { container } = render(<ImportLogbookRow />);
    const row = container.querySelector('[data-row="importLogbook.settingsRow.title"]') as HTMLButtonElement;
    fireEvent.click(row);
    expect(mocks.push).toHaveBeenCalledWith({ pathname: '/import-logbook', params: { entry: 'connected_apps' } });
  });
});
