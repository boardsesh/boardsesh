// @vitest-environment jsdom
// A server without everyone's logs: the Climbers section leaves the player whole.
import { createElement, type ReactNode } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';

type SectionStubProps = { title?: string; children?: ReactNode; onHeaderLayout?: (height: number) => void };

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('expo-haptics', () => ({ selectionAsync: vi.fn() }));
vi.mock('@boardsesh/board-react', () => ({ useLogbook: () => ({ logbook: [], isLoading: false }) }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../CollapsibleSection', () => ({
  CollapsibleSection: ({ title, children, onHeaderLayout }: SectionStubProps) => {
    onHeaderLayout?.(44);
    return createElement('section', { 'data-title': title }, children);
  },
}));
vi.mock('../climbers/ClimbersSection', () => ({
  ClimbersSection: ({ onHeaderLayout }: SectionStubProps) => {
    onHeaderLayout?.(44);
    return createElement('section', { 'data-title': 'mobile.climberLogs.title' });
  },
}));
vi.mock('../LogbookSection', () => ({ LogbookSection: () => null }));
vi.mock('../../attempts/AttemptEntry', () => ({ ProjectEntry: () => null }));
vi.mock('../../video-compare/CompareOffer', () => ({ CompareOffer: () => null }));
vi.mock('../CommunitySection', () => ({ CommunitySection: () => null }));
vi.mock('../BetaVideosCard', () => ({ BetaVideosCard: () => null }));
vi.mock('../SimilarClimbsSection', () => ({ SimilarClimbsSection: () => null }));
vi.mock('../SimilarClimbsPeekRequest', () => ({ SimilarClimbsPeekRequest: () => null }));
vi.mock('../BoardseshGradeSection', () => ({ BoardseshGradeSection: () => null }));
vi.mock('../SetterNotesSection', () => ({ SetterNotesSection: () => null }));
vi.mock('../ActiveHoldsSection', () => ({ ActiveHoldsSection: () => null }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: false }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useBoardseshGradeEnabled: () => false }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ brandColors: { primary: '#000' } }) }));
vi.mock('../../../hooks/use-deferred-after-interactions', () => ({ useDeferredAfterInteractions: () => true }));
vi.mock('../../../hooks/use-climb-settled', () => ({ useClimbSettled: () => true }));
vi.mock('../../../hooks/use-is-offline', () => ({ useIsOffline: () => false }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v_grade' }) }));
vi.mock('../../../lib/section-expand-store', () => ({
  useSectionExpanded: () => ({ expanded: undefined, loaded: true }),
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useBetaLinks: () => ({ data: undefined }),
  useBoardseshGrade: () => ({ data: undefined }),
  useClimbStatsHistory: () => ({ data: undefined }),
  useFollowingClimbLogs: () => ({ data: undefined }),
}));
vi.mock('../../../lib/graphql/hooks/use-followed-authors', () => ({
  useFollowedAuthorsSnapshot: () => ({ data: undefined, isError: false }),
}));

import { DeferredSections } from '../DeferredSections';
import { rememberClimbLogsSupport, resetClimbLogsSupportForTests } from '../../../lib/graphql/hooks/climb-logs-support';

const climb = {
  uuid: 'climb-1',
  userAscents: 0,
  userAttempts: 0,
  quality_average: '3',
  ascensionist_count: 0,
} as Climb;

afterEach(() => {
  act(() => resetClimbLogsSupportForTests());
});

describe('Climbers on a server without the list', () => {
  it('goes away, header and all, once the server says it has no such list', () => {
    const onFirstSectionHeaderLayout = vi.fn();
    const { container } = render(
      <DeferredSections
        climb={climb}
        boardName="kilter"
        layoutId={1}
        sizeId={10}
        setIds="1,2"
        angle={40}
        enabled
        contentEnabled
        order={['climberLogs', 'logbook', 'community']}
        onFirstSectionHeaderLayout={onFirstSectionHeaderLayout}
        onSimilarClimbPress={vi.fn()}
      />,
    );
    const sectionTitles = () =>
      [...container.querySelectorAll('section')].map((section) => section.getAttribute('data-title'));
    expect(sectionTitles()[0]).toBe('mobile.climberLogs.title');
    onFirstSectionHeaderLayout.mockClear();

    act(() => rememberClimbLogsSupport('none'));
    expect(sectionTitles()).not.toContain('mobile.climberLogs.title');
    expect(sectionTitles()[0]).toBe('mobile.logbook.title');
    // The header under the board is the next section's, not an empty one's.
    expect(onFirstSectionHeaderLayout).toHaveBeenCalled();
  });
});
