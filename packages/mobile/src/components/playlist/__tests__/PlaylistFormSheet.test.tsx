// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

function serializeStyle(style: unknown): string {
  return JSON.stringify(Object.assign({}, ...[style].flat(10).filter(Boolean)));
}

type ContainerProps = { children?: ReactNode; style?: unknown };
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: ({ light }: { light: string }) => light,
  View: ({ children, style }: ContainerProps) =>
    createElement('div', { 'data-style': serializeStyle(style) }, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('../../../hooks/use-unsaved-sheet-guard', () => ({
  useUnsavedSheetGuard: () => ({ requestClose: vi.fn(), enablePanDownToClose: true }),
}));
const createAudience = vi.hoisted(() => ({
  enabled: true,
  loading: false,
  publication: { audience: 'public', privacyRevision: 5 } as
    | { audience: 'public' | 'followers' | 'only_me'; privacyRevision: number }
    | undefined,
}));
vi.mock('../use-playlist-create-audience', () => ({
  usePlaylistCreateAudience: () => ({
    loading: createAudience.loading,
    canChange: true,
    audience: createAudience.publication?.audience ?? 'only_me',
    options: ['public', 'followers', 'only_me'],
    chooseAudience: vi.fn(),
    confirmPublic: false,
    revisionChanged: false,
    publication: createAudience.publication,
    enabled: createAudience.enabled,
  }),
}));
vi.mock('../PlaylistAudienceCaption', () => ({
  PlaylistAudienceCaption: ({ board }: { board?: { boardType: string; layoutId: number } | null }) =>
    createElement('span', { 'data-testid': 'audience-caption' }, board ? `${board.boardType}-${board.layoutId}` : ''),
}));
const audienceSaved = vi.hoisted(() => ({
  handler: undefined as ((audience: string, previous: string) => void) | undefined,
}));
vi.mock('../../privacy/ContentAudienceControl', () => ({
  ContentAudienceControl: ({ onAudienceSaved }: { onAudienceSaved?: (audience: string, previous: string) => void }) => {
    audienceSaved.handler = onAudienceSaved;
    return createElement('span', { 'data-testid': 'saved-audience' });
  },
}));
const { trackMock } = vi.hoisted(() => ({ trackMock: vi.fn() }));
vi.mock('../../../lib/analytics', () => ({ track: trackMock }));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({ children, header }: ContainerProps & { header?: ReactNode }) =>
    createElement('div', null, header, children),
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ trailing }: { trailing: { label: string; onPress: () => void } }) =>
    createElement('button', { onClick: trailing.onPress }, trailing.label),
}));
vi.mock('../../SwitchRow', () => ({ SwitchRow: () => null }));
vi.mock('../PlaylistPreviewSquare', () => ({ PlaylistPreviewSquare: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({
  Text: ({ children, style }: ContainerProps) =>
    createElement('span', { 'data-style': serializeStyle(style) }, children),
}));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: ({ children, style, onPress }: ContainerProps & { onPress?: () => void }) =>
    createElement('button', { onClick: onPress, 'data-style': serializeStyle(style) }, children),
}));
vi.mock('../../AccessibleBottomSheetTextInput', () => ({
  AccessibleBottomSheetTextInput: ({
    value,
    style,
    accessibilityLabel,
    onChangeText,
  }: {
    value?: string;
    style?: unknown;
    accessibilityLabel?: string;
    onChangeText?: (text: string) => void;
  }) =>
    createElement('input', {
      value,
      'aria-label': accessibilityLabel,
      'data-style': serializeStyle(style),
      onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
    }),
}));

import { PlaylistFormSheet } from '../PlaylistFormSheet';

describe('PlaylistFormSheet enlarged text', () => {
  it('lets the emoji field and translated remove action grow and wrap', () => {
    const { getByLabelText, getByText } = render(
      <PlaylistFormSheet mode="create" visible onClose={vi.fn()} onSubmit={vi.fn()} />,
    );
    const emojiField = getByLabelText('edit.fields.icon');
    const emojiStyle = JSON.parse(emojiField.getAttribute('data-style') ?? '{}');
    expect(emojiStyle).toMatchObject({ minWidth: 56, minHeight: 56, maxWidth: '100%' });
    expect(emojiStyle).not.toHaveProperty('width');
    expect(emojiStyle).not.toHaveProperty('height');
    expect(JSON.parse(emojiField.parentElement?.getAttribute('data-style') ?? '{}')).toMatchObject({
      flexWrap: 'wrap',
    });

    fireEvent.change(emojiField, { target: { value: '🔥' } });
    const removeLabel = getByText('edit.fields.removeIcon');
    expect(JSON.parse(removeLabel.getAttribute('data-style') ?? '{}')).toMatchObject({ flexShrink: 1 });
    const removeStyle = JSON.parse(removeLabel.parentElement?.getAttribute('data-style') ?? '{}');
    expect(removeStyle).toMatchObject({ minHeight: 40, maxWidth: '100%' });
    expect(removeStyle.paddingVertical).toBeGreaterThan(0);
    expect(removeStyle).not.toHaveProperty('height');
    fireEvent.click(removeLabel);
    expect((emojiField as HTMLInputElement).value).toBe('');
  });
});

const playlist = {
  id: '1',
  uuid: 'p-1',
  name: 'Hard Crimps',
  description: null,
  color: null,
  icon: undefined,
  climbCount: 3,
  isPublic: false,
  boardType: 'tension',
  layoutId: 9,
  followerCount: 0,
  isFollowedByMe: false,
  isPinnedByMe: false,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
} as unknown as NonNullable<Parameters<typeof PlaylistFormSheet>[0]['playlist']>;

describe('PlaylistFormSheet audience', () => {
  beforeEach(() => {
    createAudience.enabled = true;
    createAudience.loading = false;
    createAudience.publication = { audience: 'public', privacyRevision: 5 };
    audienceSaved.handler = undefined;
    trackMock.mockClear();
  });

  it('creates with the account default audience and shows it under the name', () => {
    const onSubmit = vi.fn();
    const { getByLabelText, getByTestId, getByText } = render(
      <PlaylistFormSheet
        mode="create"
        visible
        createBoard={{ boardType: 'kilter', layoutId: 1 }}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    expect(getByTestId('audience-caption').textContent).toBe('kilter-1');
    fireEvent.change(getByLabelText('create.fields.name'), { target: { value: 'Projects' } });
    fireEvent.click(getByText('create.submit'));
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'Projects',
      description: undefined,
      color: undefined,
      icon: undefined,
      privacy: { audience: 'public', privacyRevision: 5 },
    });
  });

  it('creates with the same default when the privacy controls are off', () => {
    createAudience.enabled = false;
    const onSubmit = vi.fn();
    const { getByLabelText, getByText } = render(
      <PlaylistFormSheet mode="create" visible onClose={vi.fn()} onSubmit={onSubmit} />,
    );
    fireEvent.change(getByLabelText('create.fields.name'), { target: { value: 'Projects' } });
    fireEvent.click(getByText('create.submit'));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ privacy: { audience: 'public', privacyRevision: 5 } });
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('isPublic');
  });

  it('does not create while the account settings are still loading', () => {
    createAudience.loading = true;
    createAudience.publication = undefined;
    const onSubmit = vi.fn();
    const { getByLabelText, getByText } = render(
      <PlaylistFormSheet mode="create" visible onClose={vi.fn()} onSubmit={onSubmit} />,
    );
    fireEvent.change(getByLabelText('create.fields.name'), { target: { value: 'Projects' } });
    fireEvent.click(getByText('create.submit'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('tracks Playlist Made Public when the saved audience moves to Public in edit', () => {
    render(<PlaylistFormSheet mode="edit" visible playlist={playlist} onClose={vi.fn()} onSubmit={vi.fn()} />);
    audienceSaved.handler?.('followers', 'only_me');
    expect(trackMock).not.toHaveBeenCalled();
    audienceSaved.handler?.('public', 'followers');
    expect(trackMock).toHaveBeenCalledWith('Playlist Made Public', { source: 'edit', boardType: 'tension' });
  });
});
