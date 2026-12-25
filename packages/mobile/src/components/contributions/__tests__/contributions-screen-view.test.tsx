// @vitest-environment jsdom
// Every body "Your points" can show (#8409), drawn by the real screen, row,
// header, empty state and explainer over stubbed leaf components.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import enContributions from '@boardsesh/i18n/locales/en-US/contributions.json';

type Props = Record<string, unknown> & { children?: ReactNode; testID?: string };
const stack = vi.hoisted(() => ({ options: null as null | Record<string, unknown> }));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (choices: Record<string, unknown>) => choices.ios ?? choices.default },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  View: ({ children, testID, accessibilityElementsHidden }: Props) =>
    createElement(
      'div',
      { 'data-testid': testID, 'aria-hidden': accessibilityElementsHidden ? 'true' : undefined },
      children,
    ),
  RefreshControl: () => null,
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: <Item,>({
    data,
    renderItem,
    keyExtractor,
    ListHeaderComponent,
    ListEmptyComponent,
    ListFooterComponent,
    onEndReached,
    testID,
  }: {
    data: Item[];
    renderItem: (info: { item: Item }) => ReactNode;
    keyExtractor: (item: Item) => string;
    ListHeaderComponent?: ReactNode;
    ListEmptyComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
    onEndReached?: () => void;
    testID?: string;
  }) =>
    createElement(
      'div',
      { 'data-testid': testID },
      ListHeaderComponent,
      data.length === 0
        ? ListEmptyComponent
        : data.map((item) => createElement('div', { key: keyExtractor(item) }, renderItem({ item }))),
      ListFooterComponent,
      createElement('button', { 'data-testid': 'end-reached', onClick: onEndReached }),
    ),
}));
vi.mock('expo-router', () => ({
  Stack: {
    Screen: ({ options }: { options: Record<string, unknown> }) => {
      stack.options = options;
      return null;
    },
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));
vi.mock('../../../hooks/use-native-root-header', () => ({ useNativeRootHeader: () => true }));
vi.mock('../../../hooks/use-stack-screen-options', () => ({ useStackScreenOptions: () => ({}) }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('../../ActivityIndicator', () => ({
  ActivityIndicator: ({ size }: { size: string }) => createElement('div', { 'data-testid': `spinner-${size}` }),
}));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ onPress, accessibilityLabel }: { onPress: () => void; accessibilityLabel: string }) =>
    createElement('button', { onClick: onPress }, accessibilityLabel),
}));
vi.mock('../../OfflineState', () => ({
  OfflineState: ({ reason, onRetry }: { reason: string; onRetry: () => void }) =>
    createElement('button', { 'data-testid': 'offline', onClick: onRetry }, reason),
}));
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title, body, actions }: { title: string; body?: string; actions?: ReactNode }) =>
    createElement('section', { 'data-testid': 'empty-state' }, title, body, actions),
}));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, label),
}));
vi.mock('../../ShelfHeader', () => ({
  ShelfHeader: ({ title, caption }: { title: string; caption: string }) =>
    createElement('h2', null, `${title} | ${caption}`),
}));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ art, title, subtitle, status, accessory, onPress, accessibilityLabel, testID }: Props) =>
    createElement(
      'div',
      { 'data-testid': testID, 'aria-label': accessibilityLabel as string },
      art as ReactNode,
      onPress ? createElement('button', { onClick: onPress as () => void }, title as string) : (title as string),
      subtitle as string,
      status as ReactNode,
      accessory as ReactNode,
    ),
}));
vi.mock('../../StatusPill', () => ({
  StatusPill: ({ label, tone }: { label: string; tone: string }) =>
    createElement('span', { 'data-testid': `pill-${tone}` }, label),
}));
vi.mock('../../ClimbListThumbnail', () => ({
  ClimbListThumbnail: ({ climbUuid }: { climbUuid: string }) =>
    createElement('div', { 'data-testid': `thumb-${climbUuid}` }),
}));
vi.mock('../../Icon', () => ({
  Icon: ({ name }: { name: string }) => createElement('i', { 'data-testid': `glyph-${name}` }),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({ visible, header, children }: { visible: boolean; header: ReactNode; children: ReactNode }) =>
    visible ? createElement('div', { 'data-testid': 'sheet' }, header, children) : null,
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({
    title,
    leading,
    trailing,
  }: {
    title: string;
    leading?: unknown;
    trailing: { label: string; onPress: () => void; testID: string };
  }) =>
    createElement(
      'header',
      { 'data-leading': leading ? 'yes' : 'no' },
      title,
      createElement('button', { 'data-testid': trailing.testID, onClick: trailing.onPress }, trailing.label),
    ),
}));

import {
  STORY_CONTRIBUTIONS_NOW,
  STORY_EMPTY_STANDING,
  STORY_POPULATED_GROUPS,
  STORY_REVOKED_GROUPS,
  STORY_STANDING,
} from '../../../dev/fixtures/contributions';
import {
  buildContributionsBody,
  type ContributionsBody,
  type ContributionsBodyInput,
} from '../contributions-view-model';
import { ContributionsScreenView, type ContributionsScreenViewProps } from '../ContributionsScreenView';

let t: ContributionsBodyInput['t'];

beforeAll(async () => {
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'en-US',
    resources: { 'en-US': { contributions: enContributions } },
    defaultNS: 'contributions',
    interpolation: { escapeValue: false },
  });
  t = (key, options) => instance.t(key, options);
});

afterEach(() => {
  cleanup();
  stack.options = null;
});

function body(overrides: Partial<ContributionsBodyInput> = {}): ContributionsBody {
  return buildContributionsBody({
    signedOut: false,
    blockedReason: null,
    loading: false,
    standing: STORY_STANDING,
    groups: STORY_POPULATED_GROUPS,
    historyComplete: true,
    t,
    locale: 'en-GB',
    now: STORY_CONTRIBUTIONS_NOW,
    ...overrides,
  });
}

function renderView(props: Partial<ContributionsScreenViewProps> & { body: ContributionsBody }) {
  const handlers = {
    onOpenExplainer: vi.fn(),
    onCloseExplainer: vi.fn(),
    onRetry: vi.fn(),
    onSignIn: vi.fn(),
    onEndReached: vi.fn(),
    onOpenClimb: vi.fn(),
  };
  render(createElement(ContributionsScreenView, { explainerVisible: false, paddingBottom: 0, ...handlers, ...props }));
  return handlers;
}

describe('ContributionsScreenView', () => {
  it('pushes with a large title and an explainer button in the bar', () => {
    const handlers = renderView({ body: body() });
    expect(stack.options).toMatchObject({ title: 'screen.title', headerLargeTitle: true, headerShown: true });
    const headerRight = stack.options?.headerRight as () => ReactNode;
    render(createElement('div', null, headerRight()));
    fireEvent.click(screen.getByText('screen.explainA11y'));
    expect(handlers.onOpenExplainer).toHaveBeenCalledTimes(1);
  });

  it('shows a spinner while loading', () => {
    renderView({ body: body({ loading: true }) });
    expect(screen.getByTestId('spinner-large')).toBeTruthy();
    expect(screen.queryByTestId('contributions-list')).toBeNull();
  });

  it('shows the offline placard with its reason and retry', () => {
    const handlers = renderView({ body: body({ blockedReason: 'offline' }) });
    fireEvent.click(screen.getByTestId('offline'));
    expect(screen.getByTestId('offline').textContent).toBe('offline');
    expect(handlers.onRetry).toHaveBeenCalledTimes(1);
  });

  it('asks a signed-out climber to sign in', () => {
    const handlers = renderView({ body: body({ signedOut: true }) });
    expect(screen.getByTestId('empty-state').textContent).toContain('screen.signedOutTitle');
    expect(screen.queryByTestId('spinner-large')).toBeNull();
    fireEvent.click(screen.getByText('common:header.signIn'));
    expect(handlers.onSignIn).toHaveBeenCalledTimes(1);
  });

  it('shows the standing header and month cards, and opens a climb row', () => {
    const handlers = renderView({ body: body() });
    expect(screen.getByTestId('contributions-header').textContent).toContain('Rung 4');
    expect(screen.getByTestId('contributions-header').textContent).toContain('260 points · 240 to Rung 5');
    expect(screen.getByTestId('contributions-header').textContent).toContain(
      'Climbing 150 · Setting 26 · Help 64 · Invites 20',
    );
    // Invites come first, never dated, then the months.
    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
      'All time | 20 points',
      'December | 79 points',
      'November | 26 points',
    ]);
    // Rating groups keep their tile, the one-climb grade group too.
    expect(screen.getAllByTestId('glyph-star.fill')).toHaveLength(1);
    expect(screen.getAllByTestId('glyph-chart.bar')).toHaveLength(1);
    // The one first send, the beta and the readable setting row draw their climb.
    expect(screen.getAllByTestId(/^thumb-/)).toHaveLength(3);
    expect(screen.getByTestId('glyph-calendar')).toBeTruthy();
    expect(screen.getByTestId('glyph-people')).toBeTruthy();
    fireEvent.click(screen.getByText('Crimpy Boi'));
    expect(handlers.onOpenClimb).toHaveBeenCalledWith(expect.objectContaining({ title: 'Crimpy Boi' }));
    // A row with no one angle has no link.
    expect(screen.queryByRole('button', { name: 'Your stars on 4 climbs' })).toBeNull();
  });

  it('asks for the next page at the end and shows a footer spinner while it loads', () => {
    const handlers = renderView({ body: body(), fetchingNextPage: true });
    fireEvent.click(screen.getByTestId('end-reached'));
    expect(handlers.onEndReached).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('spinner-small')).toBeTruthy();
  });

  it('shows a revoked row as a neutral "Taken back" pill and a dash, with the reason read out', () => {
    renderView({ body: body({ groups: STORY_REVOKED_GROUPS }) });
    const pills = screen.getAllByTestId('pill-neutral');
    // The invite that no longer counts and four November rows.
    expect(pills).toHaveLength(5);
    expect(pills.every((pill) => pill.textContent === 'Taken back')).toBe(true);
    const row = screen.getByLabelText('Undercling Ave, First beta, 20 points, taken back. Climb hidden');
    expect(row.textContent).toContain('—');
    expect(row.textContent).not.toContain('+20');
    expect(screen.getByLabelText('Corrected · 10 sends, 30 points, taken back. Corrected')).toBeTruthy();
    expect(
      screen.getByLabelText('A climber you invited started climbing, 10 points, taken back. Invite no longer counts'),
    ).toBeTruthy();
  });

  it('shows the empty state below the first rung, and its action opens the explainer', () => {
    const handlers = renderView({ body: body({ standing: STORY_EMPTY_STANDING, groups: [] }) });
    const empty = screen.getByTestId('contributions-empty');
    expect(empty.textContent).toContain('First rung at 25 points');
    expect(empty.textContent).toContain('empty.title');
    expect(screen.queryByTestId('contributions-header')).toBeNull();
    fireEvent.click(screen.getByText('empty.action'));
    expect(handlers.onOpenExplainer).toHaveBeenCalledTimes(1);
  });

  it('opens the explainer with Done trailing, no leading button and no buttons in its body', () => {
    const handlers = renderView({ body: body(), explainerVisible: true });
    const sheet = screen.getByTestId('sheet');
    expect(sheet.querySelector('header')?.getAttribute('data-leading')).toBe('no');
    expect(screen.getByTestId('how-points-work').querySelectorAll('button')).toHaveLength(0);
    // The science model: your own climbing earns, then help, setting, invites and the weekly limits.
    const explainer = screen.getByTestId('how-points-work').textContent ?? '';
    for (const term of ['climbing', 'setting', 'help', 'invites', 'limits']) {
      expect(explainer).toContain(`explain.${term}.body`);
    }
    expect(explainer.indexOf('explain.climbing.title')).toBeLessThan(explainer.indexOf('explain.setting.title'));
    expect(explainer).not.toContain('explain.ownClimbing');
    fireEvent.click(screen.getByTestId('how-points-work-done'));
    expect(handlers.onCloseExplainer).toHaveBeenCalledTimes(1);
  });
});
