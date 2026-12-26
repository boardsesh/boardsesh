// @vitest-environment jsdom
vi.mock('../../AccessibleBottomSheetTextInput', async () => {
  const { BottomSheetTextInput } = await import('@expo/ui/community/bottom-sheet');
  return { AccessibleBottomSheetTextInput: BottomSheetTextInput };
});
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../comments/use-comment-actions', () => ({ useCommentActions: () => ({ act: () => {}, sheets: null }) }));
vi.mock('../../comments/CommentOptions', () => ({ CommentOptions: () => null }));
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me' }) }));
vi.mock('../../video-post/use-video-rules', () => ({
  useVideoRules: () => ({ ask: () => {}, sheet: null, isOpen: false }),
}));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../lib/connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: false }),
}));
vi.mock('../../../lib/comments/comment-cache', () => ({
  putIn: () => {},
  refreshThread: () => {},
  refreshAfterComment: () => {},
  commentsHere: () => [],
  hasNewest: () => true,
}));
vi.mock('../../../lib/comments/comment-requests', () => ({ readComments: async () => ({ comments: [] }) }));
vi.mock('../../video-comments/use-comment-thread', async () => (await import('./idle-thread')).idleThread);
vi.mock('../../comments/use-count-comments', () => ({ useCountComments: () => () => () => {} }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
vi.mock('../../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const addComment = vi.hoisted(() => ({ mutateAsync: vi.fn() }));
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

vi.mock('../../../lib/graphql/hooks', () => ({
  useComments: () => ({ data: { comments: [] }, isPending: false }),
  useAddComment: () => addComment,
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => toast }));
vi.mock('../../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    systemColors: { fill: '#eee', label: '#000', tertiaryLabel: '#999' },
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

// Sheet renders its children + footer so the composer is interactable, and a
// close control standing in for the swipe-down.
vi.mock('../../Sheet', () => ({
  Sheet: ({ children, footer, onClose }: { children?: ReactNode; footer?: ReactNode; onClose?: () => void }) =>
    createElement(
      'div',
      null,
      children,
      footer,
      createElement('button', { 'data-testid': 'close-sheet', onClick: onClose }),
    ),
}));
vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetTextInput: ({
    value,
    onChangeText,
    placeholder,
  }: {
    value?: string;
    onChangeText?: (text: string) => void;
    placeholder?: string;
  }) =>
    createElement('input', {
      'data-testid': 'comment-input',
      value: value ?? '',
      placeholder,
      onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
    }),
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

function renderSheet() {
  const sheetRef = { current: null };
  return render(<CommentSheet sheetRef={sheetRef} entityId="entity-1" entityType="session" onClose={() => {}} />);
}

describe('CommentSheet draft across close and reopen', () => {
  // SessionsTab clears the comment target on close and sets it again on reopen;
  // the sheet stays mounted, so a half-typed comment is still there (#7596 A4,
  // the revert of #7554, which dropped it on every close).
  it('keeps a typed draft when the sheet closes and reopens on the same session', () => {
    const sheetRef = { current: null };
    const onClose = vi.fn();
    const sheetFor = (entityId: string | null) => (
      <CommentSheet sheetRef={sheetRef} entityId={entityId} entityType="session" onClose={onClose} />
    );
    const { getByTestId, rerender } = render(sheetFor('entity-1'));
    fireEvent.change(getByTestId('comment-input'), { target: { value: 'half a thought' } });

    fireEvent.click(getByTestId('close-sheet'));
    expect(onClose).toHaveBeenCalledOnce();
    rerender(sheetFor(null));
    rerender(sheetFor('entity-1'));

    expect((getByTestId('comment-input') as HTMLInputElement).value).toBe('half a thought');
  });
});

describe('CommentSheet draft and the thread it belongs to', () => {
  // The log thread stays mounted while the climber opens one log after another.
  it('does not carry half a reply over to another log', () => {
    const onClose = vi.fn();
    const sheetFor = (entityId: string) => (
      <CommentSheet visible entityId={entityId} entityType="tick" onClose={onClose} />
    );
    const { getByTestId, rerender } = render(sheetFor('log-1'));
    fireEvent.change(getByTestId('comment-input'), { target: { value: 'for Mika' } });
    rerender(sheetFor('log-2'));
    expect((getByTestId('comment-input') as HTMLInputElement).value).toBe('');
    rerender(sheetFor('log-1'));
    expect((getByTestId('comment-input') as HTMLInputElement).value).toBe('for Mika');
  });
});

describe('CommentSheet submit error handling', () => {
  beforeEach(() => {
    addComment.mutateAsync.mockReset();
    toast.showToast.mockReset();
  });

  it('clears the draft only after the comment posts successfully', async () => {
    addComment.mutateAsync.mockResolvedValue({ uuid: 'c' });

    const { getByTestId } = renderSheet();
    const input = getByTestId('comment-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'nice send' } });
    fireEvent.click(getByTestId('send'));

    expect(addComment.mutateAsync).toHaveBeenCalledOnce();
    await waitFor(() => expect(input.value).toBe(''));
    expect(toast.showToast).not.toHaveBeenCalled();
  });

  it('keeps the draft and shows a persistent inline error when posting fails', async () => {
    addComment.mutateAsync.mockRejectedValue(new Error('network down'));

    const { getByTestId } = renderSheet();
    const input = getByTestId('comment-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'nice send' } });
    fireEvent.click(getByTestId('send'));

    expect(addComment.mutateAsync).toHaveBeenCalledOnce();
    // Draft must survive so the user's text isn't silently lost.
    expect(input.value).toBe('nice send');
    await waitFor(() => expect(document.body.textContent).toContain('mobile.comments.sendError'));
    expect(toast.showToast).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'nice send again' } });
    expect(document.body.textContent).not.toContain('mobile.comments.sendError');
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
