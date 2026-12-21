// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { STORY_CONSOLE_IDLE, STORY_CONSOLE_LIVE, STORY_CONSOLE_SUGGEST_NEXT } from '../../../dev/fixtures/comp-console';

type Children = { children?: ReactNode };
type ActionRowProps = { label: string; onPress: () => void; disabled?: boolean; testID?: string };

vi.mock('react-native', () => ({
  View: ({ children }: Children) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { board?: string }) => (options?.board ? `${key}:${options.board}` : key),
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../Text', () => ({
  Text: ({ children, testID }: Children & { testID?: string }) =>
    createElement('span', { 'data-testid': testID }, children),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../ArtRow', () => ({
  ArtRow: ({ title, testID }: { title: string; testID?: string }) =>
    createElement('li', { 'data-testid': testID }, title),
}));
vi.mock('../../InsetGroupedActionRow', () => ({
  InsetGroupedActionRow: ({ label, onPress, disabled, testID }: ActionRowProps) =>
    createElement('button', { type: 'button', onClick: onPress, disabled, 'data-testid': testID }, label),
}));
vi.mock('../../SwitchRow', () => ({
  SwitchRow: ({
    label,
    value,
    onValueChange,
  }: {
    label: string;
    value: boolean;
    onValueChange: (next: boolean) => void;
  }) =>
    createElement('input', {
      type: 'checkbox',
      'aria-label': label,
      checked: value,
      onChange: () => onValueChange(!value),
    }),
}));
vi.mock('../../comp-setup/CompFormParts', () => ({
  CompFormScroll: ({ children }: Children) => createElement('main', null, children),
  CompGroup: ({ children, footnote }: Children & { footnote?: string }) =>
    createElement('section', null, children, footnote ? createElement('small', null, footnote) : null),
  CompGroupLabel: ({ children }: Children) => createElement('h2', null, children),
  CompFootnote: ({ children }: Children) => createElement('small', null, children),
}));
vi.mock('../../comp-setup/CompStatusPill', () => ({ CompCategoryStatusPill: () => null }));
vi.mock('../judge-pad-copy', () => ({
  padName: (_t: unknown, entrant: { name: string | null }) => entrant.name ?? 'climber',
  climbLabel: (_t: unknown, climb: { position: number }) => `climb ${climb.position}`,
}));

import { CompConsoleView, type CompConsoleViewProps } from '../CompConsoleView';
import { CompFollowerCard, type CompFollowerCardProps } from '../CompFollowerCard';

afterEach(cleanup);

function renderConsole(overrides: Partial<CompConsoleViewProps>) {
  const props: CompConsoleViewProps = {
    rows: STORY_CONSOLE_LIVE,
    isHost: true,
    pendingMove: null,
    notice: null,
    onMove: vi.fn(),
    onOpenPad: vi.fn(),
    follower: createElement('aside', { 'data-testid': 'follower' }),
    ...overrides,
  };
  render(createElement(CompConsoleView, props));
  return props;
}

const moveButtons = () =>
  screen.queryAllByRole('button').filter((button) => button.dataset.testid?.startsWith('comp-console-') ?? false);

describe('CompConsoleView', () => {
  it('gives a host every move of the live category, and the lighting card', () => {
    const props = renderConsole({});
    const open = STORY_CONSOLE_LIVE[0];
    for (const move of open.moves) {
      expect(screen.getByTestId(`comp-console-${move}-${open.categoryUuid}`)).toBeTruthy();
    }
    expect(screen.getByTestId('follower')).toBeTruthy();
    fireEvent.click(screen.getByTestId(`comp-console-pauseCompCategory-${open.categoryUuid}`));
    expect(props.onMove).toHaveBeenCalledWith(open, 'pauseCompCategory');
  });

  it('shows a judge the same categories without a single move, and the pad link', () => {
    const props = renderConsole({ isHost: false });
    expect(screen.getByText('Open')).toBeTruthy();
    expect(moveButtons().map((button) => button.dataset.testid)).toEqual(['comp-console-open-pad']);
    expect(screen.queryByTestId('follower')).toBeNull();
    expect(screen.getByText('console.judgeNote')).toBeTruthy();
    fireEvent.click(screen.getByTestId('comp-console-open-pad'));
    expect(props.onOpenPad).toHaveBeenCalled();
  });

  it('leads with the suggested move and says why', () => {
    renderConsole({ rows: STORY_CONSOLE_SUGGEST_NEXT });
    const open = STORY_CONSOLE_SUGGEST_NEXT[0];
    const first = moveButtons().find((button) => button.dataset.testid?.endsWith(open.categoryUuid));
    expect(first?.dataset.testid).toBe(`comp-console-advanceCompRung-${open.categoryUuid}`);
    expect(screen.getByText('console.suggestNext')).toBeTruthy();
  });

  it('shows the conflict line it is given', () => {
    renderConsole({ notice: 'console.conflict' });
    expect(screen.getByTestId('comp-console-notice').textContent).toBe('console.conflict');
  });

  it('holds every other move while one is in flight', () => {
    const open = STORY_CONSOLE_IDLE[0];
    renderConsole({
      rows: STORY_CONSOLE_IDLE,
      pendingMove: { categoryUuid: open.categoryUuid, move: 'startCompCategory' },
    });
    const youth = STORY_CONSOLE_IDLE[1];
    expect(
      (screen.getByTestId(`comp-console-startCompCategory-${youth.categoryUuid}`) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

function renderCard(overrides: Partial<CompFollowerCardProps>) {
  const props: CompFollowerCardProps = {
    marked: true,
    phase: 'following',
    onCompBoard: true,
    boardName: 'Kilter Original',
    onToggle: vi.fn(),
    onRetake: vi.fn(),
    ...overrides,
  };
  render(createElement(CompFollowerCard, props));
  return props;
}

describe('CompFollowerCard', () => {
  it('says the board was taken and offers one button to take it back', () => {
    const props = renderCard({ phase: 'taken' });
    // The switch stays on: this phone is still the lighting phone, and the line says so.
    expect((screen.getByLabelText('follower.switch') as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText('follower.taken')).toBeTruthy();
    fireEvent.click(screen.getByText('follower.takeBack'));
    expect(props.onRetake).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('offers Light it once the drive was stopped, and nothing while following', () => {
    renderCard({ phase: 'stopped' });
    expect(screen.getByText('follower.lightIt')).toBeTruthy();
    cleanup();
    renderCard({ phase: 'following' });
    expect(screen.getByText('follower.following')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('asks for the comp board when another board is open', () => {
    renderCard({ phase: 'off', onCompBoard: false });
    expect(screen.getByText('follower.otherBoard:Kilter Original')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('toggles the mark and shows no status while it is off', () => {
    const props = renderCard({ marked: false, phase: 'off' });
    expect(screen.queryByText(/^follower\.(idle|following|taken)/)).toBeNull();
    fireEvent.click(screen.getByLabelText('follower.switch'));
    expect(props.onToggle).toHaveBeenCalledWith(true);
  });
});
