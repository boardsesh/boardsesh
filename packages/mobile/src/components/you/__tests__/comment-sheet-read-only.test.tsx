// @vitest-environment jsdom
vi.mock('../../AccessibleBottomSheetTextInput', async () => {
  const { BottomSheetTextInput } = await import('@expo/ui/community/bottom-sheet');
  return { AccessibleBottomSheetTextInput: BottomSheetTextInput };
});
vi.mock('../../AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../comments/use-comment-actions', () => ({ useCommentActions: () => ({ act: () => {}, sheets: null }) }));
vi.mock('../../comments/CommentOptions', () => ({ CommentOptions: () => null }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me' }) }));
vi.mock('../../comments/use-write-comment', () => ({
  useWriteComment: () => ({ send: () => {}, isSending: false, trouble: null, clearTrouble: () => {}, sheet: null }),
}));
vi.mock('../../video-comments/use-comment-thread', async () => (await import('./idle-thread')).idleThread);
vi.mock('../../comments/use-count-comments', () => ({ useCountComments: () => () => () => {} }));
vi.mock('../../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const toast = vi.hoisted(() => ({ showToast: vi.fn() }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useComments: () => ({ data: { comments: [], totalCount: 0 }, isPending: false }),
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => toast }));
vi.mock('../../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    systemColors: { fill: '#eee', label: '#000', tertiaryLabel: '#999', secondaryLabel: '#666' },
    brandColors: { primary: '#6D28D9' },
  }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
// CommentSheet calls the mobile wrapper (`lib/format-relative-time.ts`), which
// itself imports these from @boardsesh/profile-stats — tickTimeMs only gates
// the empty-string guard, so any finite return keeps it a no-op.
vi.mock('@boardsesh/profile-stats', () => ({ formatTickRelativeTime: () => 'now', tickTimeMs: () => 0 }));

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Pressable: ({ children, onPress, disabled }: { children?: ReactNode; onPress?: () => void; disabled?: boolean }) =>
    createElement('button', { onClick: onPress, disabled, 'data-testid': 'send' }, children),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: unknown) => styles,
  },
}));
vi.mock('../../Sheet', () => ({
  Sheet: ({
    header,
    children,
    footer,
    snapPoints,
  }: {
    header?: ReactNode;
    children?: ReactNode;
    footer?: ReactNode;
    snapPoints?: string[];
  }) => createElement('div', { 'data-snap-points': snapPoints?.join(',') }, header, children, footer),
}));
vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetTextInput: () => createElement('input', { 'data-testid': 'comment-input' }),
}));
vi.mock('../../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../PressableAvatar', () => ({ PressableAvatar: () => createElement('div', null) }));
vi.mock('../../Icon', () => ({ Icon: () => createElement('i', null) }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => createElement('div', null) }));

const { CommentSheet } = await import('../CommentSheet');

const sheetRef = { current: null };

describe('CommentSheet about one log', () => {
  const thread = {
    visible: true,
    entityId: 'log-1',
    entityType: 'tick' as const,
    header: createElement('h1', null, 'Replies'),
    lead: createElement('p', null, 'Heel hook.'),
    emptyText: 'No replies yet.',
    onClose: () => {},
  };

  it('names itself in the top bar, and puts the log over the replies', () => {
    const { container } = render(<CommentSheet {...thread} />);
    expect(container.textContent).toMatch(/^RepliesHeel hook\.No replies yet\./);
    // The title in the body would say it twice.
    expect(container.textContent).not.toContain('mobile.comments.title');
  });

  it('opens tall enough for the first reply under the log, and at half height without one', () => {
    const detents = (element: React.ReactElement) =>
      render(element).container.querySelector('[data-snap-points]')?.getAttribute('data-snap-points');
    expect(detents(<CommentSheet {...thread} />)).toBe('90%');
    expect(detents(<CommentSheet sheetRef={sheetRef} entityId="session-1" onClose={() => {}} />)).toBe('50%,90%');
  });

  it('makes the sign-in line a way to sign in when there is one', () => {
    const onSignIn = vi.fn();
    const { getByRole } = render(
      <CommentSheet {...thread} canComment={false} signInPrompt="Sign in to reply." onSignIn={onSignIn} />,
    );
    fireEvent.click(getByRole('button'));
    expect(onSignIn).toHaveBeenCalledOnce();
  });
});

describe('CommentSheet read-only mode', () => {
  it('swaps the composer for a sign-in prompt when canComment is false', () => {
    const { queryByTestId, container } = render(
      <CommentSheet
        sheetRef={sheetRef}
        entityId="playlist-1:_all"
        entityType="playlist_climb"
        canComment={false}
        onClose={() => {}}
      />,
    );

    expect(container.textContent).toContain('comment.signInPrompt');
    expect(queryByTestId('comment-input')).toBeNull();
    expect(queryByTestId('send')).toBeNull();
  });

  it('keeps the composer by default so the session/tick call sites are unchanged', () => {
    const { queryByTestId, container } = render(
      <CommentSheet sheetRef={sheetRef} entityId="session-1" onClose={() => {}} />,
    );

    expect(queryByTestId('comment-input')).not.toBeNull();
    expect(queryByTestId('send')).not.toBeNull();
    expect(container.textContent).not.toContain('comment.signInPrompt');
  });
});

// This suite exercises the existing flow before the server privacy rollout.
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({ usePrivacySettings: () => ({ data: undefined }) }));
vi.mock('../../privacy/PublicationAudiencePicker', () => ({
  PublicationAudiencePicker: () => null,
  SESSION_AUDIENCES: ['public', 'followers', 'invite_only'],
}));
vi.mock('../../privacy/ContentAudienceControl', () => ({
  ContentAudienceControl: () => null,
  SESSION_AUDIENCES: ['public', 'followers', 'invite_only'],
}));
vi.mock('../../privacy/ResourcePrivacyControl', () => ({
  ResourcePrivacyControl: () => null,
  SESSION_AUDIENCES: ['public', 'followers', 'invite_only'],
}));
vi.mock('../../privacy/AudiencePicker', () => ({
  AudiencePicker: () => null,
  SESSION_AUDIENCES: ['public', 'followers', 'invite_only'],
}));
vi.mock('../../privacy/use-publication-audience', () => ({
  usePublicationAudience: () => ({
    enabled: false,
    isPrivate: false,
    audience: 'public',
    publication: undefined,
    chooseAudience: () => {},
  }),
}));
