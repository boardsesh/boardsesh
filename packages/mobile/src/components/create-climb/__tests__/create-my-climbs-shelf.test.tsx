// @vitest-environment jsdom
// The creator's "My climbs" shelf: one closed row with the draft count, opened
// in place into the recent drafts and "See all in My climbs".
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  StyleSheet: { create: <T,>(styles: T): T => styles, hairlineWidth: 0.5 },
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('div', { 'data-testid': testID }, children),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number; angle?: number }) => {
      if (options?.count !== undefined) {
        return `${key}:${options.count}`;
      }
      return options?.angle !== undefined ? `${options.angle}°` : key;
    },
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { accent: 'accent', secondaryLabel: 'grey', tertiaryLabel: 'grey', fill: 'fill' } }),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    onPress,
    testID,
    accessibilityState,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
    accessibilityState?: { expanded?: boolean };
  }) =>
    createElement(
      'button',
      {
        'data-testid': testID,
        'aria-expanded': accessibilityState?.expanded === undefined ? undefined : String(accessibilityState.expanded),
        onClick: onPress,
      },
      children,
    ),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => createElement('progress') }));
vi.mock('../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: ({ boardName }: { boardName: string }) => createElement('img', { 'data-board': boardName }),
}));
vi.mock('../../InsetGroupedList', () => ({
  InsetGroupedList: ({ children, testID }: { children?: ReactNode; testID?: string }) =>
    createElement('ul', { 'data-testid': testID }, children),
  insetGroupedRowStyles: { row: {} },
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({
    title,
    subtitle,
    onPress,
    testID,
    art,
  }: {
    title: string;
    subtitle?: string;
    onPress?: () => void;
    testID?: string;
    art?: ReactNode;
  }) => createElement('li', { 'data-testid': testID, onClick: onPress }, art, title, ' | ', subtitle),
}));
vi.mock('../creator-draft-board', () => ({
  creatorDraftRowBoard: (_climb: unknown, board: unknown) => board,
}));
vi.mock('../../../lib/format-relative-time', () => ({ formatRelativeTime: () => '3 days ago' }));

import { CreateMyClimbsShelf, CreateMyClimbsStatusLine } from '../CreateMyClimbsShelf';
import type { CreatorMyClimbs } from '../use-creator-my-climbs';

const editorBoard = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 40 };

function shelf(overrides: Partial<CreatorMyClimbs> = {}): CreatorMyClimbs {
  return {
    visible: true,
    draftCount: 3,
    entries: [],
    body: { kind: 'empty' },
    expanded: false,
    toggle: vi.fn(),
    ...overrides,
  } as CreatorMyClimbs;
}

function renderShelf(
  model: CreatorMyClimbs,
  handlers: Partial<Pick<Parameters<typeof CreateMyClimbsShelf>[0], 'onOpenDraft' | 'onSeeAll' | 'onToggled'>> = {},
) {
  const props: Parameters<typeof CreateMyClimbsShelf>[0] = {
    shelf: model,
    editorBoard,
    onOpenDraft: handlers.onOpenDraft ?? vi.fn(),
    onSeeAll: handlers.onSeeAll ?? vi.fn(),
    onToggled: handlers.onToggled ?? vi.fn(),
    onRowHeight: vi.fn(),
    onLayout: vi.fn(),
  };
  return { ...render(createElement(CreateMyClimbsShelf, props)), props };
}

afterEach(cleanup);

describe('CreateMyClimbsShelf', () => {
  it('reads "My climbs · 3 drafts" closed, with nothing else showing', () => {
    const { getByTestId, queryByTestId } = renderShelf(shelf());
    const toggle = getByTestId('create-my-climbs-toggle');
    expect(toggle.textContent).toBe('mobile.create.wizard.myClimbs.titleWithDrafts:3');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(queryByTestId('create-my-climbs-list')).toBeNull();
  });

  it('reads plain "My climbs" with no count', () => {
    const { getByTestId } = renderShelf(shelf({ draftCount: null }));
    expect(getByTestId('create-my-climbs-toggle').textContent).toBe('mobile.create.wizard.myClimbs.title');
  });

  it('opens on a tap and says it opened', () => {
    const model = shelf();
    const onToggled = vi.fn();
    const { getByTestId } = renderShelf(model, { onToggled });
    fireEvent.click(getByTestId('create-my-climbs-toggle'));
    expect(model.toggle).toHaveBeenCalledTimes(1);
    expect(onToggled).toHaveBeenCalledWith(true);
  });

  it('lists the drafts open, and one tap hands the draft over', () => {
    const accountEntry = {
      kind: 'account' as const,
      key: 'account:draft-1',
      climb: { uuid: 'draft-1', name: 'Crimp line', boardType: 'kilter', frames: 'p1r12', updated_at: '2026-12-10' },
    };
    const phoneEntry = {
      kind: 'phone' as const,
      key: 'phone:kilter:1:10:1,2:25',
      draft: {
        boardKey: 'kilter:1:10:1,2:25',
        board: { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 25 },
        draft: { name: '' },
      },
    };
    const onOpenDraft = vi.fn();
    const { getByTestId } = renderShelf(
      shelf({
        expanded: true,
        body: { kind: 'rows' },
        entries: [phoneEntry, accountEntry] as CreatorMyClimbs['entries'],
      }),
      { onOpenDraft },
    );
    const accountRow = getByTestId('create-my-climbs-row-account:draft-1');
    expect(accountRow.textContent).toBe('Crimp line | Kilter · 3 days ago');
    const phoneRow = getByTestId('create-my-climbs-row-phone:kilter:1:10:1,2:25');
    expect(phoneRow.textContent).toBe(
      'createClimbForm.draftBadge | mobile.create.wizard.myClimbs.onPhone · Kilter · 25°',
    );

    fireEvent.click(accountRow);
    expect(onOpenDraft).toHaveBeenCalledWith(accountEntry);
  });

  it('ends on "See all in My climbs"', () => {
    const onSeeAll = vi.fn();
    const { getByTestId } = renderShelf(shelf({ expanded: true }), { onSeeAll });
    const seeAll = getByTestId('create-my-climbs-see-all');
    expect(seeAll.textContent).toContain('mobile.create.wizard.myClimbs.seeAll');
    fireEvent.click(seeAll);
    expect(onSeeAll).toHaveBeenCalledTimes(1);
  });

  it('says so in one line when there are no drafts yet', () => {
    const { getByTestId } = renderShelf(shelf({ expanded: true, draftCount: null, body: { kind: 'empty' } }));
    expect(getByTestId('create-my-climbs-line-empty').textContent).toBe('mobile.create.wizard.myClimbs.empty');
    expect(getByTestId('create-my-climbs-see-all')).toBeTruthy();
  });

  it('says why offline when nothing is cached', () => {
    const { getByTestId } = renderShelf(shelf({ expanded: true, body: { kind: 'blocked', reason: 'offline' } }));
    expect(getByTestId('create-my-climbs-line-blocked').textContent).toBe('mobile.create.wizard.myClimbs.offline');
  });

  it("lists this phone's copies, then says why the account's drafts are missing", () => {
    const phoneEntry = {
      kind: 'phone' as const,
      key: 'phone:kilter:1:10:1,2:25',
      draft: {
        boardKey: 'kilter:1:10:1,2:25',
        board: { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 25 },
        draft: { name: 'Pinches' },
      },
    };
    const { getByTestId } = renderShelf(
      shelf({
        expanded: true,
        draftCount: null,
        entries: [phoneEntry] as CreatorMyClimbs['entries'],
        body: { kind: 'blocked', reason: 'backend_unreachable' },
      }),
    );
    expect(getByTestId('create-my-climbs-row-phone:kilter:1:10:1,2:25')).toBeTruthy();
    expect(getByTestId('create-my-climbs-line-blocked').textContent).toBe('mobile.create.wizard.myClimbs.serverDown');
    expect(getByTestId('create-my-climbs-toggle').textContent).toBe('mobile.create.wizard.myClimbs.title');
  });
});

describe('CreateMyClimbsStatusLine', () => {
  it('reads "My climbs · N" and opens the shelf on a tap', () => {
    const onPress = vi.fn();
    const { getByTestId } = render(createElement(CreateMyClimbsStatusLine, { draftCount: 4, onPress }));
    const line = getByTestId('create-my-climbs-status-line');
    expect(line.textContent).toBe('mobile.create.wizard.myClimbs.titleWithDrafts:4');
    fireEvent.click(line);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
