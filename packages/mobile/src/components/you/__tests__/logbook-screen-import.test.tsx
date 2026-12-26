// @vitest-environment jsdom
// Importing videos on the pushed Logbook: in the list, so it scrolls away with the rows, with and without
// session headers. Never pinned with the capsules, where the rows ran under it.
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

type View = { controls: ReactNode; importEntry?: ReactNode };
const screen = vi.hoisted(() => ({ sessionMode: false }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../hooks/use-header-search-field', () => ({ useHeaderSearchField: () => undefined }));
vi.mock('../../../hooks/use-today', () => ({ useToday: () => '2026-12-27' }));
vi.mock('../../../lib/logbook-pinned-chips-store', () => ({
  useLogbookPinnedChips: () => ({ pinned: [], isPinned: () => true }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: {} }));
vi.mock('../../attempts/ImportEntry', () => ({ ImportEntry: () => <i data-testid="import-entry" /> }));
vi.mock('../../ChromeIconButton', () => ({ ChromeIconButton: () => null }));
vi.mock('../BoardLinkPrompt', () => ({ BoardLinkPrompt: () => null }));
vi.mock('../LogbookControls', () => ({ LogbookControls: () => <i data-testid="capsules" /> }));
vi.mock('../LogbookScreenView', () => ({
  LogbookScreenView: ({ controls, importEntry }: View) => (
    <>
      <div data-testid="pinned">{controls}</div>
      <div data-testid="list">{importEntry}</div>
    </>
  ),
}));
// The controls are the first row of this list, so all of them scroll.
vi.mock('../logbook-sessions/LogbookSessionsScreenView', () => ({
  LogbookSessionsScreenView: ({ controls }: View) => <div data-testid="list">{controls}</div>,
}));
vi.mock('../logbook-sessions/LogbookViewOptionsSheet', () => ({ LogbookViewOptionsSheet: () => null }));
vi.mock('../logbook-sessions/use-logbook-session-list', () => ({ useLogbookSessionList: () => ({}) }));
vi.mock('../logbook-capsules', () => ({ countLogbookFilters: () => 0 }));
vi.mock('../logbook-scope-pins', () => ({ logbookPinsWithScope: () => [] }));
vi.mock('../use-logbook-board-options', () => ({ useLogbookBoardOptions: () => [] }));
vi.mock('../use-logbook-feed', () => ({ useLogbookFeed: () => ({ sessionMode: screen.sessionMode }) }));
vi.mock('../use-logbook-filter-surfaces', () => ({ useLogbookFilterSurfaces: () => ({}) }));
vi.mock('../use-logbook-filters', () => ({ useLogbookFilters: () => ({}) }));
vi.mock('../use-logbook-grade-scale', () => ({ useLogbookGradeScale: () => ({}) }));
vi.mock('../use-logbook-list', () => ({ useLogbookList: () => ({}) }));

import { LogbookScreenBody } from '../LogbookScreenBody';

afterEach(cleanup);

it.each([false, true])('scrolls with the rows, session headers: %s', (sessionMode) => {
  screen.sessionMode = sessionMode;
  const page = render(<LogbookScreenBody userId="alex" own preset={null} />);
  expect(page.getAllByTestId('import-entry')).toHaveLength(1);
  expect(page.getByTestId('list').contains(page.getByTestId('import-entry'))).toBe(true);
  expect(page.getByTestId('capsules')).toBeTruthy();
});

it.each([false, true])('is not on the logbook of somebody else, session headers: %s', (sessionMode) => {
  screen.sessionMode = sessionMode;
  const page = render(<LogbookScreenBody userId="kim" own={false} preset={null} />);
  expect(page.queryByTestId('import-entry')).toBeNull();
});
