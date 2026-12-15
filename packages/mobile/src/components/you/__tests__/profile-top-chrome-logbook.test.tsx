// @vitest-environment jsdom
// The one-scroll Profile's Logbook bar button (#8682): before Share in every variant, a native bar item
// on iOS 26 glass, a glass island action without native items, the bare glyph button on Material, and
// nothing at all on the tabbed Profile, which passes no handler.
vi.mock('../../chrome/use-root-bar-items', () => import('../../../../test/use-root-bar-items-stub'));
import { fireEvent, render } from '@testing-library/react';
import type { NativeStackHeaderItem } from 'expo-router';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileTopChromeViewProps } from '../ProfileTopChromeView';

const ctrl = vi.hoisted(() => ({
  variant: 'liquidGlass' as 'liquidGlass' | 'material',
  nativeBarItems: false,
  isPrivate: false,
  view: undefined as ProfileTopChromeViewProps | undefined,
  shared: 0,
}));

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ variant: ctrl.variant, systemColors: { label: '#000' } }),
}));
vi.mock('../../../hooks/use-native-root-bar-items', () => ({ useNativeRootBarItems: () => ctrl.nativeBarItems }));
vi.mock('../../../lib/graphql/hooks', () => ({ useProfile: () => ({ data: { id: 'me', displayName: 'Sam' } }) }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: { isPrivate: ctrl.isPrivate } }),
}));
vi.mock('../../../hooks/use-profile-share-options', () => ({
  useProfileShareOptions: () => ({ url: ctrl.isPrivate ? null : 'https://share', accessibilityLabel: 'share' }),
}));
vi.mock('../../../hooks/use-share-link-action', () => ({ useShareLinkAction: () => () => (ctrl.shared += 1) }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: () => undefined }));
vi.mock('../../ShareIconButton', () => ({
  ShareIconButton: () => createElement('button', { 'data-action': 'share' }),
}));
vi.mock('../../user-drawer/UserAvatarToolbarAction', () => ({ UserAvatarToolbarAction: () => null }));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('span', { 'data-icon': name }) }));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ icon, onPress }: { icon: string; onPress: () => void }) =>
    createElement('button', { 'data-action': icon, onClick: onPress }),
}));
vi.mock('../../chrome', () => ({
  GlassActionToolbar: ({ children, actionCount }: { children?: ReactNode; actionCount: number }) =>
    createElement('div', { 'data-toolbar': actionCount }, children),
}));
vi.mock('../../chrome/GlassActionToolbar', () => ({
  GlassToolbarAction: ({ children, onPress }: { children?: ReactNode; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, children),
  toolbarGlyphSize: () => 22,
  useToolbarActionSize: () => 44,
}));
vi.mock('../ProfileTopChromeView', () => ({
  ProfileTopChromeView: (props: ProfileTopChromeViewProps) => {
    ctrl.view = props;
    return createElement('div', { 'data-trailing': 'true' }, props.trailingActions);
  },
}));

import { ProfileTopChrome } from '../ProfileTopChrome';

const BASE = { hideTabs: true, activeTab: 'progress' as const, onSelectTab: vi.fn(), onHeightChange: vi.fn() };

function nativeItems(): Array<NativeStackHeaderItem & { identifier?: string; onPress?: () => void }> {
  const factory = ctrl.view?.rightItems as (() => NativeStackHeaderItem[]) | undefined;
  return (factory?.() ?? []) as Array<NativeStackHeaderItem & { identifier?: string; onPress?: () => void }>;
}

beforeEach(() => {
  ctrl.variant = 'liquidGlass';
  ctrl.nativeBarItems = false;
  ctrl.isPrivate = false;
  ctrl.view = undefined;
  ctrl.shared = 0;
});

describe('ProfileTopChrome Logbook button', () => {
  it('is a native bar item before Share on iOS 26 glass', () => {
    ctrl.nativeBarItems = true;
    const onOpenLogbook = vi.fn();
    render(<ProfileTopChrome {...BASE} onOpenLogbook={onOpenLogbook} />);
    const items = nativeItems();
    expect(items.map((item) => item.identifier)).toEqual(['root.profileLogbook', 'root.shareProfile']);
    expect(items[0]).toMatchObject({ label: 'tabs.logbook', icon: { type: 'sfSymbol', name: 'text.book.closed' } });
    items[0].onPress?.();
    expect(onOpenLogbook).toHaveBeenCalledTimes(1);
    expect(ctrl.view?.trailingActions).toBeUndefined();
  });

  it('stays alone when the profile is private and has no share link', () => {
    ctrl.nativeBarItems = true;
    ctrl.isPrivate = true;
    render(<ProfileTopChrome {...BASE} onOpenLogbook={vi.fn()} />);
    expect(nativeItems().map((item) => item.identifier)).toEqual(['root.profileLogbook']);
  });

  it('leaves the tabbed Profile with Share only', () => {
    ctrl.nativeBarItems = true;
    render(<ProfileTopChrome {...BASE} />);
    expect(nativeItems().map((item) => item.identifier)).toEqual(['root.shareProfile']);
  });

  it('shares one glass island with Share when there are no native items', () => {
    const onOpenLogbook = vi.fn();
    const { container } = render(<ProfileTopChrome {...BASE} onOpenLogbook={onOpenLogbook} />);
    expect(container.querySelector('[data-toolbar]')?.getAttribute('data-toolbar')).toBe('2');
    const glyphs = [...container.querySelectorAll('[data-icon]')].map((node) => node.getAttribute('data-icon'));
    expect(glyphs).toEqual(['logbook', 'share']);
    fireEvent.click(container.querySelectorAll('button')[0]);
    fireEvent.click(container.querySelectorAll('button')[1]);
    expect(onOpenLogbook).toHaveBeenCalledTimes(1);
    expect(ctrl.shared).toBe(1);
  });

  it('keeps the tabbed Profile on its one-slot Share island', () => {
    const { container } = render(<ProfileTopChrome {...BASE} />);
    expect(container.querySelector('[data-toolbar]')?.getAttribute('data-toolbar')).toBe('1');
    expect(container.querySelector('[data-icon="logbook"]')).toBeNull();
  });

  it('is the bare glyph button before Share on Material', () => {
    ctrl.variant = 'material';
    const onOpenLogbook = vi.fn();
    const { container } = render(<ProfileTopChrome {...BASE} onOpenLogbook={onOpenLogbook} />);
    const actions = [...container.querySelectorAll('[data-action]')].map((node) => node.getAttribute('data-action'));
    expect(actions).toEqual(['logbook', 'share']);
    fireEvent.click(container.querySelector('[data-action="logbook"]') as HTMLElement);
    expect(onOpenLogbook).toHaveBeenCalledTimes(1);
  });

  it('keeps Material Share alone on the tabbed Profile', () => {
    ctrl.variant = 'material';
    const { container } = render(<ProfileTopChrome {...BASE} />);
    const actions = [...container.querySelectorAll('[data-action]')].map((node) => node.getAttribute('data-action'));
    expect(actions).toEqual(['share']);
  });
});
