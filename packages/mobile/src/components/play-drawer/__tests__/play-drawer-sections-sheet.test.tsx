// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type {
  BelowFoldSectionId,
  PlayDrawerSectionId,
  PlayDrawerSectionsVisibility,
} from '../../../lib/play-drawer-sections-preference';

const DEFAULT_ORDER: BelowFoldSectionId[] = [
  'activeHolds',
  'logbook',
  'climberLogs',
  'setterNotes',
  'betaVideos',
  'boardseshGrade',
  'community',
  'similarClimbs',
];

const preferences = vi.hoisted(() => ({
  sections: {
    activeHolds: false,
    logbook: true,
    climberLogs: true,
    setterNotes: true,
    betaVideos: true,
    boardseshGrade: true,
    community: true,
    similarClimbs: true,
  } as PlayDrawerSectionsVisibility,
  order: [] as BelowFoldSectionId[],
  ready: true,
  setSection: vi.fn(),
  setAll: vi.fn(),
  move: vi.fn(),
  restoreDefaults: vi.fn(),
}));
const accessibility = vi.hoisted(() => ({ announce: vi.fn() }));
const playerButtons = vi.hoisted(() => ({
  buttons: {
    order: ['mirror', 'angle', 'favorite', 'share', 'queue'],
    visible: { mirror: true, favorite: true, queue: true, share: true, angle: true },
  } as { order: string[]; visible: Record<string, boolean> },
  previousNext: false,
  position: 'below' as 'below' | 'above',
  boardControl: 'wallButton' as 'wallButton' | 'lightbulb',
  mirrorBadge: true,
  setBoardControl: vi.fn(),
  setMirrorBadge: vi.fn(),
  setVisible: vi.fn(),
  move: vi.fn(),
  setPreviousNext: vi.fn(),
  setPosition: vi.fn(),
  restoreDefaults: vi.fn(),
}));
vi.mock('../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 0 }));
vi.mock('../../../lib/player-buttons-preference', () => ({
  usePlayerButtonsEditor: () => playerButtons,
  isDefaultPlayerButtons: ({
    buttons,
    previousNext,
    position,
    boardControl,
    mirrorBadge,
  }: {
    buttons: { order: string[]; visible: Record<string, boolean> };
    previousNext: boolean;
    position: string;
    boardControl: string;
    mirrorBadge: boolean;
  }) =>
    !previousNext &&
    mirrorBadge &&
    position === 'below' &&
    boardControl === 'wallButton' &&
    buttons.order.join() === 'mirror,angle,favorite,share,queue' &&
    buttons.visible.mirror &&
    buttons.visible.favorite &&
    buttons.visible.queue &&
    buttons.visible.share &&
    buttons.visible.angle,
}));
const miniPlayer = vi.hoisted(() => ({
  buttons: {
    order: ['next', 'previous', 'mirror', 'favorite', 'queue', 'share', 'angle'],
    visible: { next: true, previous: true, mirror: true, favorite: false, queue: false, share: false, angle: false },
  } as { order: string[]; visible: Record<string, boolean> },
  isDefault: true,
  setVisible: vi.fn(),
  move: vi.fn(),
  restoreDefaults: vi.fn(),
}));
vi.mock('../../../lib/mini-player-buttons-preference', () => ({
  useMiniPlayerButtonsEditor: () => miniPlayer,
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
const tabChrome = vi.hoisted(() => ({
  miniPlayerHost: 'nativeAccessory' as 'nativeAccessory' | 'materialCard' | null,
}));
vi.mock('../../../hooks/use-mini-player-host', () => ({ useMiniPlayerHost: () => tabChrome.miniPlayerHost }));
const deviceLayout = vi.hoisted(() => ({ isTablet: false, phoneSplit: false }));
vi.mock('../../../hooks/use-device-layout', () => ({ useDeviceLayout: () => deviceLayout }));
vi.mock('../../queue-control/MiniPlayerButtonsPreview', () => ({
  MiniPlayerButtonsPreview: ({
    wide,
    board,
    host,
  }: {
    wide: boolean;
    board: { supportsMirroring: boolean };
    host: string;
  }) =>
    createElement('figure', {
      'data-testid': 'mini-player-buttons-preview',
      'data-wide': String(wide),
      'data-host': host,
      'data-mirror': String(board.supportsMirroring),
    }),
}));
vi.mock('../../player-buttons/PlayerButtonsPreview', () => ({
  PlayerButtonsPreview: ({ position, board }: { position: string; board: { supportsMirroring: boolean } }) =>
    createElement('figure', {
      'data-testid': 'player-buttons-preview',
      'data-position': position,
      'data-mirror': String(board.supportsMirroring),
    }),
}));
vi.mock('../../SegmentedControl', () => ({
  SegmentedControl: ({
    options,
    selectedKey,
    onSelect,
    accessibilityLabel,
  }: {
    options: { key: string; label: string }[];
    selectedKey: string;
    onSelect: (key: string) => void;
    accessibilityLabel: string;
  }) =>
    createElement(
      'div',
      { role: 'radiogroup', 'aria-label': accessibilityLabel },
      ...options.map((option) =>
        createElement(
          'button',
          {
            key: option.key,
            role: 'radio',
            'aria-checked': option.key === selectedKey,
            onClick: () => onSelect(option.key),
          },
          option.label,
        ),
      ),
    ),
}));
const presentation = vi.hoisted(() => ({
  platform: 'web',
  iosBackgroundStyle: undefined as { backgroundColor: string } | undefined,
}));
vi.mock('../../use-ios-sheet-background-style', () => ({
  useIosSheetBackgroundStyle: () => presentation.iosBackgroundStyle,
}));
vi.mock('../../../lib/play-drawer-sections-preference', () => {
  const order = [
    'activeHolds',
    'logbook',
    'climberLogs',
    'setterNotes',
    'betaVideos',
    'boardseshGrade',
    'community',
    'similarClimbs',
  ];
  return {
    PLAY_DRAWER_SECTION_IDS: order,
    // Active holds starts off; every section below the climb starts on.
    isDefaultPlayDrawerLayout: ({ sections, order: current }: { sections: Record<string, boolean>; order: string[] }) =>
      Object.entries(sections).every(([sectionId, visible]) => visible === (sectionId !== 'activeHolds')) &&
      current.join() === order.join(),
    usePlayDrawerSectionsPreference: () => preferences,
  };
});
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
// Active holds is listed only while the active board is a MoonBoard.
const activeBoard = vi.hoisted(() => ({ isMoonboard: true }));
vi.mock('../../../hooks/use-active-board-is-moonboard', () => ({
  useActiveBoardIsMoonboard: () => activeBoard.isMoonboard,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
  }),
}));
vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: accessibility.announce },
  FlatList: () => null,
  Platform: {
    get OS() {
      return presentation.platform;
    },
  },
  View: ({ children, style }: { children?: ReactNode; style?: unknown }) =>
    createElement('div', { 'data-style': JSON.stringify(style) }, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({
    brandColors: { primary: 'brand' },
    systemColors: {
      secondaryLabel: 'secondary',
      tertiaryLabel: 'tertiary',
      secondaryBackground: 'surface',
      groupedBackground: 'grouped',
      separator: 'separator',
    },
  }),
}));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({ header, children, scrollable }: { header?: ReactNode; children?: ReactNode; scrollable?: boolean }) =>
    createElement('div', { 'data-sheet': 'true', 'data-scrollable': String(scrollable) }, header, children),
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ title, leading }: { title: string; leading: { kind: string; onPress: () => void } }) =>
    createElement(
      'header',
      null,
      title,
      createElement('button', { onClick: leading.onPress, 'aria-label': leading.kind }, leading.kind),
    ),
}));
vi.mock('../../Button', () => ({
  Button: ({
    title,
    onPress,
    disabled,
    variant,
    minHeight,
    testID,
    style,
  }: {
    title: string;
    onPress: () => void;
    disabled: boolean;
    variant: string;
    minHeight: number;
    testID: string;
    style?: unknown;
  }) =>
    createElement(
      'button',
      {
        onClick: onPress,
        disabled,
        'data-testid': testID,
        'data-variant': variant,
        'data-min-height': minHeight,
        'data-style': JSON.stringify(style),
      },
      title,
    ),
}));
vi.mock('../../Icon', () => ({
  Icon: ({ name, color }: { name: string; color: string }) =>
    createElement('i', { 'data-icon': name, 'data-color': color }),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
    testID,
  }: {
    children?: ReactNode;
    onPress: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
    testID?: string;
  }) =>
    createElement(
      'button',
      { onClick: onPress, disabled, 'aria-label': accessibilityLabel, 'data-testid': testID },
      children,
    ),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => createElement('p', null, children) }));
vi.mock('../../SwitchRow', () => ({
  SwitchRow: ({
    label,
    value,
    onValueChange,
    disabled,
  }: {
    label: string;
    value: boolean;
    onValueChange: (enabled: boolean) => void;
    disabled: boolean;
  }) =>
    createElement('input', {
      type: 'checkbox',
      role: 'switch',
      'aria-label': label,
      checked: value,
      disabled,
      onChange: () => onValueChange(!value),
    }),
}));
vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetFlatList: ({
    data,
    renderItem,
    ListHeaderComponent,
    ListFooterComponent,
    style,
  }: {
    data: Array<{ id: PlayDrawerSectionId }>;
    renderItem: (entry: { item: { id: PlayDrawerSectionId }; index: number }) => ReactNode;
    ListHeaderComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
    style?: unknown;
  }) =>
    createElement(
      'section',
      { 'data-sheet-list': 'true', 'data-style': JSON.stringify(style) },
      createElement('header', { 'data-list-header': 'true' }, ListHeaderComponent),
      ...data.map((item, index) => createElement('div', { key: item.id }, renderItem({ item, index }))),
      createElement('footer', null, ListFooterComponent),
    ),
}));

import { PlayDrawerSectionsSheet } from '../PlayDrawerSectionsSheet';

const TENSION_PREVIEW = { supportsMirroring: true, angleAvailable: true, angle: 40, showLightbulb: true };
function sheet(props: { onClose?: () => void; previewBoard?: typeof TENSION_PREVIEW } = {}) {
  return createElement(PlayDrawerSectionsSheet, {
    visible: true,
    onClose: props.onClose ?? vi.fn(),
    previewBoard: props.previewBoard ?? TENSION_PREVIEW,
  });
}

beforeEach(() => {
  presentation.platform = 'web';
  presentation.iosBackgroundStyle = undefined;
  preferences.sections = {
    activeHolds: false,
    logbook: true,
    climberLogs: true,
    setterNotes: true,
    betaVideos: true,
    boardseshGrade: true,
    community: true,
    similarClimbs: true,
  };
  preferences.order = [...DEFAULT_ORDER];
  preferences.ready = true;
  preferences.setAll.mockClear();
  activeBoard.isMoonboard = true;
  preferences.setSection.mockClear();
  preferences.move.mockClear();
  preferences.restoreDefaults.mockClear();
  accessibility.announce.mockClear();
  playerButtons.buttons = {
    order: ['mirror', 'angle', 'favorite', 'share', 'queue'],
    visible: { mirror: true, favorite: true, queue: true, share: true, angle: true },
  };
  playerButtons.previousNext = false;
  playerButtons.position = 'below';
  playerButtons.boardControl = 'wallButton';
  playerButtons.mirrorBadge = true;
  miniPlayer.buttons = {
    order: ['next', 'previous', 'mirror', 'favorite', 'queue', 'share', 'angle'],
    visible: { next: true, previous: true, mirror: true, favorite: false, queue: false, share: false, angle: false },
  };
  miniPlayer.isDefault = true;
  deviceLayout.isTablet = false;
  deviceLayout.phoneSplit = false;
  tabChrome.miniPlayerHost = 'nativeAccessory';
  for (const action of [miniPlayer.setVisible, miniPlayer.move, miniPlayer.restoreDefaults]) {
    action.mockClear();
  }
  for (const action of [
    playerButtons.setVisible,
    playerButtons.setBoardControl,
    playerButtons.move,
    playerButtons.setPreviousNext,
    playerButtons.setPosition,
    playerButtons.restoreDefaults,
  ]) {
    action.mockClear();
  }
});
afterEach(cleanup);

describe('PlayDrawerSectionsSheet', () => {
  it('leaves broad content grounds unpainted on native Apple iOS sheets, retaining the inset group surface', () => {
    presentation.platform = 'ios';
    const screen = render(sheet());
    const controlsGround = screen.getByRole('radiogroup', {
      name: 'mobile.settings.climbDrawer.sheetTitle',
    }).parentElement;
    const list = screen.container.querySelector('[data-sheet-list]');
    expect(controlsGround?.getAttribute('data-style')).not.toContain('backgroundColor');
    expect(list?.getAttribute('data-style')).not.toContain('backgroundColor');
    expect(screen.getAllByRole('switch')[0]?.closest('[data-style*=\'"backgroundColor":"surface"\']')).not.toBeNull();
  });

  it.each([
    { platform: 'ios', iosBackgroundStyle: { backgroundColor: 'material-sheet' } },
    { platform: 'ios', iosBackgroundStyle: { backgroundColor: 'reduce-transparency-sheet' } },
    { platform: 'android', iosBackgroundStyle: undefined },
    { platform: 'web', iosBackgroundStyle: undefined },
  ])('preserves grouped content for opaque iOS fallbacks and other platforms: %j', (mode) => {
    presentation.platform = mode.platform;
    presentation.iosBackgroundStyle = mode.iosBackgroundStyle;
    const screen = render(sheet());
    const controlsGround = screen.getByRole('radiogroup', {
      name: 'mobile.settings.climbDrawer.sheetTitle',
    }).parentElement;
    expect(controlsGround?.getAttribute('data-style')).toContain('"backgroundColor":"grouped"');
    expect(screen.container.querySelector('[data-sheet-list]')?.getAttribute('data-style')).toContain(
      '"backgroundColor":"grouped"',
    );
  });

  it('scrolls the description, equal text bulk actions and group title above the virtualized switches', () => {
    const screen = render(sheet());
    expect(screen.getByText('mobile.settings.climbDrawer.sheetTitle')).toBeTruthy();
    const listHeader = screen.container.querySelector('[data-list-header]');
    expect(listHeader).not.toBeNull();
    expect(screen.getByText('mobile.settings.climbDrawer.description').closest('[data-list-header]')).toBe(listHeader);
    expect(screen.getByText('mobile.settings.climbDrawer.groupTitle').closest('[data-list-header]')).toBe(listHeader);
    const showAll = screen.getByTestId('play-drawer-sections-show-all');
    const hideAll = screen.getByTestId('play-drawer-sections-hide-all');
    expect(showAll.closest('[data-list-header]')).toBe(listHeader);
    expect(hideAll.closest('[data-list-header]')).toBe(listHeader);
    expect(
      screen.getByRole('radiogroup', { name: 'mobile.settings.climbDrawer.sheetTitle' }).closest('[data-sheet-list]'),
    ).toBeNull();
    expect(showAll.parentElement?.nextElementSibling).toBe(hideAll.parentElement);
    for (const button of [showAll, hideAll]) {
      expect(button.getAttribute('data-variant')).toBe('text');
      expect(button.getAttribute('data-min-height')).toBe('44');
      expect(button.getAttribute('data-style')).toContain('"width":"100%"');
      expect(button.parentElement?.getAttribute('data-style')).toContain('"flex":1');
    }
    expect(screen.getAllByRole('switch')).toHaveLength(8);
    expect(screen.container.querySelector('[data-sheet]')?.getAttribute('data-scrollable')).toBe('false');
    expect(screen.getByText('mobile.settings.climbDrawer.footer').closest('footer')).toBeTruthy();
  });

  it('disables redundant bulk actions and enables both for mixed choices', () => {
    preferences.sections = { ...preferences.sections, activeHolds: true };
    const screen = render(sheet());
    const showAll = screen.getByTestId('play-drawer-sections-show-all') as HTMLButtonElement;
    const hideAll = screen.getByTestId('play-drawer-sections-hide-all') as HTMLButtonElement;
    expect(showAll.disabled).toBe(true);
    expect(hideAll.disabled).toBe(false);
    preferences.sections = { ...preferences.sections, logbook: false };
    screen.rerender(sheet());
    expect(showAll.disabled).toBe(false);
    expect(hideAll.disabled).toBe(false);
    preferences.sections = {
      activeHolds: false,
      logbook: false,
      climberLogs: false,
      setterNotes: false,
      betaVideos: false,
      boardseshGrade: false,
      community: false,
      similarClimbs: false,
    };
    screen.rerender(sheet());
    expect(showAll.disabled).toBe(false);
    expect(hideAll.disabled).toBe(true);
  });

  it('applies individual and bulk choices immediately, with close only dismissing the sheet', () => {
    preferences.sections = { ...preferences.sections, logbook: false };
    const onClose = vi.fn();
    const screen = render(sheet({ onClose }));
    fireEvent.click(screen.getByRole('switch', { name: 'mobile.settings.climbDrawer.sections.logbook' }));
    expect(preferences.setSection).toHaveBeenCalledWith('logbook', true);
    fireEvent.click(screen.getByTestId('play-drawer-sections-show-all'));
    fireEvent.click(screen.getByTestId('play-drawer-sections-hide-all'));
    expect(preferences.setAll.mock.calls).toEqual([
      [true, DEFAULT_ORDER],
      [false, DEFAULT_ORDER],
    ]);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps switches and both bulk actions inert until preferences are ready', () => {
    preferences.ready = false;
    const screen = render(sheet());
    expect(screen.getAllByRole('switch').every((control) => (control as HTMLInputElement).disabled)).toBe(true);
    for (const action of ['show-all', 'hide-all']) {
      const button = screen.getByTestId(`play-drawer-sections-${action}`) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
    }
    expect(preferences.setAll).not.toHaveBeenCalled();
  });

  it('lists the rows in the saved order, Active holds among them, each with a pair of arrows', () => {
    preferences.order = ['similarClimbs', ...DEFAULT_ORDER.filter((sectionId) => sectionId !== 'similarClimbs')];
    const screen = render(sheet());
    expect(screen.getAllByRole('switch').map((control) => control.getAttribute('aria-label'))).toEqual(
      preferences.order.map((sectionId) => `mobile.settings.climbDrawer.sections.${sectionId}`),
    );
    expect(screen.getByTestId('section-layout-move-up-activeHolds')).toBeTruthy();
    expect(screen.container.querySelectorAll('[data-icon="arrow.up"]')).toHaveLength(8);
    expect(screen.container.querySelectorAll('[data-icon="arrow.down"]')).toHaveLength(8);
  });

  it('disables the arrows that would leave the list, and moves on the others', () => {
    const screen = render(sheet());
    const firstUp = screen.getByTestId('section-layout-move-up-activeHolds') as HTMLButtonElement;
    const lastDown = screen.getByTestId('section-layout-move-down-similarClimbs') as HTMLButtonElement;
    expect(firstUp.disabled).toBe(true);
    expect(lastDown.disabled).toBe(true);
    fireEvent.click(firstUp);
    fireEvent.click(lastDown);
    expect(preferences.move).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('section-layout-move-up-similarClimbs'));
    fireEvent.click(screen.getByTestId('section-layout-move-down-logbook'));
    expect(preferences.move.mock.calls).toEqual([
      ['similarClimbs', -1],
      ['logbook', 1],
    ]);
  });

  it('names each arrow after its section and says where a moved section landed', () => {
    const screen = render(sheet());
    const moveUp = screen.getByTestId('section-layout-move-up-community');
    expect(moveUp.getAttribute('aria-label')).toBe(
      'mobile.settings.sectionLayout.moveUp {"section":"mobile.settings.climbDrawer.sections.community"}',
    );
    fireEvent.click(moveUp);
    expect(accessibility.announce).toHaveBeenCalledWith(
      'mobile.settings.sectionLayout.moved {"section":"mobile.settings.climbDrawer.sections.community","position":6,"count":8}',
    );
  });

  it('switches Active holds on and off like any other section', () => {
    const screen = render(sheet());
    const activeHolds = screen.getByRole('switch', { name: 'mobile.settings.climbDrawer.sections.activeHolds' });
    expect((activeHolds as HTMLInputElement).checked).toBe(false);
    fireEvent.click(activeHolds);
    expect(preferences.setSection).toHaveBeenCalledWith('activeHolds', true);
  });

  it('offers Restore defaults under the list only once something differs from the defaults', () => {
    const screen = render(sheet());
    const restore = screen.getByTestId('play-drawer-sections-restore-defaults') as HTMLButtonElement;
    expect(restore.closest('footer')).toBeTruthy();
    expect(restore.disabled).toBe(true);
    // Active holds on is a change from the defaults too.
    preferences.sections = { ...preferences.sections, activeHolds: true };
    screen.rerender(sheet());
    expect(restore.disabled).toBe(false);
    preferences.sections = { ...preferences.sections, activeHolds: false };
    screen.rerender(sheet());
    expect(restore.disabled).toBe(true);
    preferences.order = ['activeHolds', 'logbook', 'setterNotes', 'climberLogs', ...DEFAULT_ORDER.slice(4)];
    screen.rerender(sheet());
    expect(restore.disabled).toBe(false);
    fireEvent.click(restore);
    expect(preferences.restoreDefaults).toHaveBeenCalledTimes(1);
  });

  it('keeps the arrows and Restore defaults inert until preferences are ready', () => {
    preferences.ready = false;
    preferences.order = ['similarClimbs', ...DEFAULT_ORDER.slice(0, 7)];
    const screen = render(sheet());
    const arrows = [...screen.container.querySelectorAll('[data-testid^="section-layout-move"]')];
    expect(arrows.every((arrow) => (arrow as HTMLButtonElement).disabled)).toBe(true);
    expect((screen.getByTestId('play-drawer-sections-restore-defaults') as HTMLButtonElement).disabled).toBe(true);
  });

  it('opens on Below the climb, with a Buttons tab beside it', () => {
    const screen = render(sheet());
    const tabs = screen.getByRole('radiogroup', { name: 'mobile.settings.climbDrawer.sheetTitle' });
    expect(
      [...tabs.querySelectorAll('[role="radio"]')].map((tab) => [tab.textContent, tab.getAttribute('aria-checked')]),
    ).toEqual([
      ['mobile.settings.climbDrawer.tabs.sections', 'true'],
      ['mobile.settings.climbDrawer.tabs.buttons', 'false'],
      ['mobile.settings.climbDrawer.tabs.miniPlayer', 'false'],
    ]);
    expect(screen.queryByTestId('player-buttons-preview')).toBeNull();
  });

  it('shows the buttons tab: a pinned preview, Board control, position, Previous and next, and the five buttons with arrows', () => {
    const screen = render(sheet());
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.buttons' }));

    const preview = screen.getByTestId('player-buttons-preview');
    expect(preview.closest('[data-sheet-list]')).toBeNull();
    expect(preview.getAttribute('data-mirror')).toBe('true');
    expect(screen.queryByTestId('play-drawer-sections-show-all')).toBeNull();

    const position = screen.getByRole('radiogroup', { name: 'mobile.settings.playerButtons.position.label' });
    expect(position.closest('[data-list-header]')).not.toBeNull();
    expect(screen.getAllByRole('switch').map((control) => control.getAttribute('aria-label'))).toEqual([
      'mobile.settings.playerButtons.previousNext',
      'mobile.settings.playerButtons.mirrorBadge',
      'mobile.settings.playerButtons.buttons.mirror',
      'mobile.settings.playerButtons.buttons.angle',
      'mobile.settings.playerButtons.buttons.favorite',
      'mobile.settings.playerButtons.buttons.share',
      'mobile.settings.playerButtons.buttons.queue',
    ]);
    expect(screen.container.querySelectorAll('[data-icon="arrow.up"]')).toHaveLength(5);
    // The board control is always there; the climber picks how it looks (#7000).
    const boardControl = screen.getByRole('radiogroup', { name: 'mobile.settings.playerButtons.boardControl.label' });
    expect(boardControl.closest('[data-list-header]')).not.toBeNull();
    expect(screen.getByRole('radio', { name: 'mobile.settings.playerButtons.boardControl.wallButton' })).toHaveProperty(
      'ariaChecked',
      'true',
    );
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.playerButtons.boardControl.lightbulb' }));
    expect(playerButtons.setBoardControl).toHaveBeenCalledWith('lightbulb');
    expect(screen.getByText('mobile.settings.playerButtons.footer').closest('footer')).toBeTruthy();
  });

  it('applies button choices at once: switches, arrows, position and Previous and next', () => {
    const screen = render(sheet());
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.buttons' }));

    fireEvent.click(screen.getByRole('switch', { name: 'mobile.settings.playerButtons.buttons.favorite' }));
    expect(playerButtons.setVisible).toHaveBeenCalledWith('favorite', false);
    fireEvent.click(screen.getByTestId('section-layout-move-up-queue'));
    expect(playerButtons.move).toHaveBeenCalledWith('queue', -1);
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.playerButtons.position.above' }));
    expect(playerButtons.setPosition).toHaveBeenCalledWith('above');
    fireEvent.click(screen.getByRole('switch', { name: 'mobile.settings.playerButtons.previousNext' }));
    expect(playerButtons.setPreviousNext).toHaveBeenCalledWith(true);
  });

  it('offers the mirror badge switch on a board that mirrors, and flips it', () => {
    const screen = render(sheet());
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.buttons' }));
    fireEvent.click(screen.getByRole('switch', { name: 'mobile.settings.playerButtons.mirrorBadge' }));
    expect(playerButtons.setMirrorBadge).toHaveBeenCalledWith(false);
  });

  it('leaves the mirror badge switch out on a board that cannot mirror', () => {
    const screen = render(sheet({ previewBoard: { ...TENSION_PREVIEW, supportsMirroring: false } }));
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.buttons' }));
    expect(screen.queryByRole('switch', { name: 'mobile.settings.playerButtons.mirrorBadge' })).toBeNull();
  });

  it('lists the buttons in their saved order and draws the chosen position', () => {
    playerButtons.buttons = { ...playerButtons.buttons, order: ['queue', 'mirror', 'favorite', 'share', 'angle'] };
    playerButtons.position = 'above';
    const screen = render(sheet());
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.buttons' }));
    expect(screen.getAllByRole('switch')[2]?.getAttribute('aria-label')).toBe(
      'mobile.settings.playerButtons.buttons.queue',
    );
    expect(screen.getByTestId('player-buttons-preview').getAttribute('data-position')).toBe('above');
  });

  it("offers the buttons' Restore defaults once anything differs, and leaves the sections alone", () => {
    const screen = render(sheet());
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.buttons' }));
    const restore = screen.getByTestId('player-buttons-restore-defaults') as HTMLButtonElement;
    expect(restore.disabled).toBe(true);

    playerButtons.previousNext = true;
    screen.rerender(sheet());
    expect(restore.disabled).toBe(false);
    fireEvent.click(restore);
    expect(playerButtons.restoreDefaults).toHaveBeenCalledTimes(1);
    expect(preferences.restoreDefaults).not.toHaveBeenCalled();
  });

  it('shows the Mini player tab: a pinned preview, the seven buttons with arrows, the fixed pair in a note', () => {
    const screen = render(sheet());
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.miniPlayer' }));

    const preview = screen.getByTestId('mini-player-buttons-preview');
    expect(preview.closest('[data-sheet-list]')).toBeNull();
    expect(preview.getAttribute('data-mirror')).toBe('true');
    expect(preview.getAttribute('data-wide')).toBe('false');
    expect(screen.queryByTestId('player-buttons-preview')).toBeNull();
    expect(screen.getAllByRole('switch').map((control) => control.getAttribute('aria-label'))).toEqual([
      'mobile.settings.miniPlayer.buttons.next',
      'mobile.settings.miniPlayer.buttons.previous',
      'mobile.settings.playerButtons.buttons.mirror',
      'mobile.settings.playerButtons.buttons.favorite',
      'mobile.settings.playerButtons.buttons.queue',
      'mobile.settings.playerButtons.buttons.share',
      'mobile.settings.playerButtons.buttons.angle',
    ]);
    expect(screen.container.querySelectorAll('[data-icon="arrow.up"]')).toHaveLength(7);
    expect(screen.getByText('mobile.settings.miniPlayer.description').closest('[data-list-header]')).not.toBeNull();
    expect(screen.getByText('mobile.settings.miniPlayer.fixedNote').closest('footer')).toBeTruthy();
    expect(screen.getByText('mobile.settings.miniPlayer.footer').closest('footer')).toBeTruthy();
  });

  it('offers the Mini player tab on the Material card and previews the card', () => {
    tabChrome.miniPlayerHost = 'materialCard';
    const screen = render(sheet());
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.miniPlayer' }));
    expect(screen.getByTestId('mini-player-buttons-preview').getAttribute('data-host')).toBe('materialCard');
  });

  it('has no Mini player tab where no MiniPlayer bar draws it', () => {
    tabChrome.miniPlayerHost = null;
    const screen = render(sheet());
    expect(screen.queryByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.miniPlayer' })).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
  });

  it('falls back to Below the climb when the accessory goes away under the Mini player tab', () => {
    const screen = render(sheet());
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.miniPlayer' }));
    expect(screen.getByTestId('mini-player-buttons-preview')).toBeTruthy();
    tabChrome.miniPlayerHost = null;
    screen.rerender(sheet());
    expect(screen.queryByTestId('mini-player-buttons-preview')).toBeNull();
    expect(screen.getByTestId('play-drawer-sections-show-all')).toBeTruthy();
  });

  it('draws the wide bar on an iPad and on the open Duo', () => {
    deviceLayout.isTablet = true;
    const screen = render(sheet());
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.miniPlayer' }));
    expect(screen.getByTestId('mini-player-buttons-preview').getAttribute('data-wide')).toBe('true');
    expect(screen.getByText('mobile.settings.miniPlayer.footerWide')).toBeTruthy();
    expect(screen.queryByText('mobile.settings.miniPlayer.footer')).toBeNull();
    deviceLayout.isTablet = false;
    deviceLayout.phoneSplit = true;
    screen.rerender(sheet());
    expect(screen.getByTestId('mini-player-buttons-preview').getAttribute('data-wide')).toBe('true');
  });

  it('applies Mini player choices at once: switches and arrows', () => {
    const screen = render(sheet());
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.miniPlayer' }));
    fireEvent.click(screen.getByRole('switch', { name: 'mobile.settings.playerButtons.buttons.share' }));
    expect(miniPlayer.setVisible).toHaveBeenCalledWith('share', true);
    fireEvent.click(screen.getByTestId('section-layout-move-up-queue'));
    expect(miniPlayer.move).toHaveBeenCalledWith('queue', -1);
    expect(playerButtons.setVisible).not.toHaveBeenCalled();
  });

  it("offers the Mini player's Restore defaults once anything differs, and leaves the other tabs alone", () => {
    const screen = render(sheet());
    fireEvent.click(screen.getByRole('radio', { name: 'mobile.settings.climbDrawer.tabs.miniPlayer' }));
    const restore = screen.getByTestId('mini-player-buttons-restore-defaults') as HTMLButtonElement;
    expect(restore.disabled).toBe(true);

    miniPlayer.isDefault = false;
    screen.rerender(sheet());
    expect(restore.disabled).toBe(false);
    fireEvent.click(restore);
    expect(miniPlayer.restoreDefaults).toHaveBeenCalledTimes(1);
    expect(playerButtons.restoreDefaults).not.toHaveBeenCalled();
    expect(preferences.restoreDefaults).not.toHaveBeenCalled();
  });

  describe('on a board other than a MoonBoard', () => {
    it('lists no Active holds switch, and Show all leaves it alone', () => {
      activeBoard.isMoonboard = false;
      preferences.sections = { ...preferences.sections, logbook: false };
      const screen = render(sheet());
      const labels = screen.getAllByRole('switch').map((control) => control.getAttribute('aria-label'));
      expect(labels).toHaveLength(7);
      expect(labels).not.toContain('mobile.settings.climbDrawer.sections.activeHolds');
      fireEvent.click(screen.getByTestId('play-drawer-sections-show-all'));
      expect(preferences.setAll).toHaveBeenCalledWith(
        true,
        DEFAULT_ORDER.filter((sectionId) => sectionId !== 'activeHolds'),
      );
    });

    it('lists Active holds on a MoonBoard climb shown on another active board, and Hide all turns it off', () => {
      activeBoard.isMoonboard = false;
      preferences.sections = { ...preferences.sections, activeHolds: true };
      const screen = render(
        createElement(PlayDrawerSectionsSheet, {
          visible: true,
          onClose: vi.fn(),
          previewBoard: TENSION_PREVIEW,
          listsActiveHolds: true,
        }),
      );
      expect(screen.getByRole('switch', { name: 'mobile.settings.climbDrawer.sections.activeHolds' })).toBeTruthy();
      fireEvent.click(screen.getByTestId('play-drawer-sections-hide-all'));
      expect(preferences.setAll).toHaveBeenCalledWith(false, DEFAULT_ORDER);
    });

    it('moves a row past the unlisted Active holds, so each arrow moves it one place on screen', () => {
      activeBoard.isMoonboard = false;
      preferences.order = [
        'logbook',
        'activeHolds',
        ...DEFAULT_ORDER.filter((sectionId) => !['logbook', 'activeHolds'].includes(sectionId)),
      ];
      preferences.move.mockReturnValue(true);
      const screen = render(sheet());
      fireEvent.click(screen.getByTestId('section-layout-move-down-logbook'));
      expect(preferences.move.mock.calls).toEqual([
        ['logbook', 1],
        ['logbook', 1],
      ]);
      preferences.move.mockReset();
    });
  });
});
