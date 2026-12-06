// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: ({ light }: { light: string }) => light,
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key}:${String(values.board)}` : key),
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    createElement('button', { onClick: onPress }, label),
}));
vi.mock('../../privacy/AudiencePicker', () => ({
  AudiencePicker: ({
    options,
    onChange,
    onExpandedChange,
  }: {
    options: readonly PrivacyAudience[];
    onChange: (audience: PrivacyAudience) => void;
    onExpandedChange?: (expanded: boolean) => void;
  }) =>
    createElement(
      'div',
      { 'data-testid': 'picker' },
      options.map((option) =>
        createElement(
          'button',
          {
            key: option,
            onClick: () => {
              onChange(option);
              onExpandedChange?.(false);
            },
          },
          `pick:${option}`,
        ),
      ),
    ),
}));

import { PlaylistAudienceCaption, playlistAudienceCaption } from '../PlaylistAudienceCaption';
import type { PlaylistCreateAudience } from '../use-playlist-create-audience';

const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key}:${String(values.board)}` : key) as unknown as TFunction<'playlists'>;

function audience(overrides: Partial<PlaylistCreateAudience> = {}): PlaylistCreateAudience {
  return {
    loading: false,
    canChange: true,
    audience: 'public',
    options: ['public', 'followers', 'only_me'],
    chooseAudience: vi.fn(),
    confirmPublic: false,
    revisionChanged: false,
    publication: { audience: 'public', privacyRevision: 1 },
    enabled: true,
    ...overrides,
  };
}

describe('playlistAudienceCaption', () => {
  it('names the layout a public playlist is found on', () => {
    expect(playlistAudienceCaption(t, 'public', { boardType: 'kilter', layoutId: 1 })).toBe(
      'create.audience.public:Kilter Original',
    );
    expect(playlistAudienceCaption(t, 'public', { boardType: 'moonboard', layoutId: 2 })).toBe(
      'create.audience.public:MoonBoard 2016',
    );
  });

  it('falls back to "this board" for a layout it cannot name, and says Spraywall for a spray wall', () => {
    expect(playlistAudienceCaption(t, 'public', { boardType: 'kilter', layoutId: 999 })).toBe(
      'create.audience.publicThisBoard',
    );
    expect(playlistAudienceCaption(t, 'public', null)).toBe('create.audience.publicThisBoard');
    expect(playlistAudienceCaption(t, 'public', { boardType: 'spray', layoutId: 12345 })).toBe(
      'create.audience.publicSpraywall',
    );
  });

  it('says in plain words when only followers or only the climber can see it', () => {
    expect(playlistAudienceCaption(t, 'followers', { boardType: 'kilter', layoutId: 1 })).toBe(
      'create.audience.followers',
    );
    expect(playlistAudienceCaption(t, 'only_me', { boardType: 'kilter', layoutId: 1 })).toBe('create.audience.onlyMe');
  });
});

describe('PlaylistAudienceCaption', () => {
  it('opens the audience picker from Change and folds back after a choice', () => {
    const value = audience();
    const view = render(<PlaylistAudienceCaption audience={value} board={{ boardType: 'kilter', layoutId: 1 }} />);
    expect(view.getByText('create.audience.public:Kilter Original')).toBeTruthy();
    fireEvent.click(view.getByText('create.audience.change'));
    fireEvent.click(view.getByText('pick:only_me'));
    expect(value.chooseAudience).toHaveBeenCalledWith('only_me');
    expect(view.queryByTestId('picker')).toBeNull();
  });

  it('shows no Change when the audience cannot be changed', () => {
    const view = render(
      <PlaylistAudienceCaption
        audience={audience({ canChange: false, audience: 'only_me', publication: undefined })}
        board={{ boardType: 'kilter', layoutId: 1 }}
      />,
    );
    expect(view.getByText('create.audience.onlyMe')).toBeTruthy();
    expect(view.queryByText('create.audience.change')).toBeNull();
  });

  it('renders nothing while the account settings load', () => {
    const view = render(
      <PlaylistAudienceCaption audience={audience({ loading: true })} board={{ boardType: 'kilter', layoutId: 1 }} />,
    );
    expect(view.container.textContent).toBe('');
  });
});
