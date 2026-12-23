// @vitest-environment jsdom
vi.mock('../AccessibleBottomSheetTextInput', async () => {
  const { BottomSheetTextInput } = await import('@expo/ui/community/bottom-sheet');
  return { AccessibleBottomSheetTextInput: BottomSheetTextInput };
});
vi.mock('../../providers/dialog-provider', () => ({ useConfirm: () => hosted.confirm }));
vi.mock('../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
import { act, fireEvent, render } from '@testing-library/react';
import { createElement, type ReactNode, type ComponentProps } from 'react';
import type PrivateBetaSection from '../hosted-beta/PrivateBetaSection';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));
const hosted = vi.hoisted(() => ({ enabled: false, section: vi.fn(), confirm: vi.fn(async () => false) }));
vi.mock('../../providers/feature-flag-context', () => ({
  useFeatureFlag: (key: string) => (key === 'hosted-beta' && hosted.enabled ? true : undefined),
}));
vi.mock('../hosted-beta/PrivateBetaSection', () => ({
  default: (props: ComponentProps<typeof PrivateBetaSection>) => {
    hosted.section(props);
    return props.launcher
      ? createElement('button', { onClick: props.launcher.onOpen, disabled: props.launcher.disabled }, 'private beta')
      : createElement('button', { onClick: () => props.onUploadChange('paused') }, 'private clip list');
  },
}));
const highlight = vi.hoisted(() => ({ enabled: false, launcher: vi.fn() }));
vi.mock('../../hooks/use-highlight-share', () => ({ useHighlightShare: () => (highlight.enabled ? vi.fn() : null) }));
vi.mock('../highlight-share/BetaReelLauncher', () => ({
  default: (props: { caption: string }) => {
    highlight.launcher(props);
    return createElement('div', null, 'reel sticker');
  },
}));

// The attach mutation. `mutate` synchronously invokes the success callback so
// the component's onSuccess (where the analytics fire) runs inline in the test.
const attach = vi.hoisted(() => ({
  isPending: false,
  mutate: vi.fn((_variables: unknown, callbacks: { onSuccess?: () => void; onError?: (error: Error) => void }) => {
    callbacks.onSuccess?.();
  }),
}));

// Capture the paste field handler so the test can type a URL without a real
// renderer; the submit is the top bar's trailing action (copy / open-Instagram
// are <Button>s, which we mock out below).
const captured = vi.hoisted(() => ({
  onChangeText: null as ((text: string) => void) | null,
  buttons: {} as Record<string, (() => Promise<void>) | undefined>,
}));

const clipboard = vi.hoisted(() => ({ setStringAsync: vi.fn(async (_text: string) => {}) }));

vi.mock('../../lib/analytics', () => ({ track: analytics.track }));

vi.mock('react-native', () => ({
  ActivityIndicator: () => null,
  Platform: { OS: 'ios' },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));

// The paste field is a gorhom `BottomSheetTextInput` (so the host sheet lifts it
// above the keyboard). Mock it here to capture onChangeText and to keep the real
// module — which pulls in reanimated — out of the jsdom run.
vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetTextInput: ({ onChangeText }: { onChangeText?: (text: string) => void }) => {
    captured.onChangeText = onChangeText ?? null;
    return createElement('input');
  },
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('expo-clipboard', () => ({ setStringAsync: clipboard.setStringAsync }));
vi.mock('expo-haptics', () => ({
  notificationAsync: vi.fn(async () => {}),
  selectionAsync: vi.fn(async () => {}),
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));
vi.mock('../ModalSheet', () => ({
  // Render both slots: the submit lives in the `header` top bar.
  ModalSheet: ({
    children,
    header,
    scrollable,
    enablePanDownToClose,
  }: {
    children?: ReactNode;
    header?: ReactNode;
    scrollable: boolean;
    enablePanDownToClose: boolean;
  }) =>
    createElement(
      'div',
      { 'data-testid': 'sheet', 'data-scrollable': scrollable, 'data-pan': enablePanDownToClose },
      header,
      children,
    ),
}));
vi.mock('../SheetTopBar', async () => (await import('../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../sheet-scroll-into-view', () => ({ useSheetScrollIntoView: () => null }));
vi.mock('../Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../Icon', () => ({ Icon: () => null }));
vi.mock('../Button', () => ({
  Button: ({ title, onPress, variant }: { title?: string; onPress?: () => Promise<void>; variant?: string }) => {
    if (title) {
      captured.buttons[title] = onPress;
    }
    return createElement('button', { 'data-variant': variant }, title);
  },
}));
vi.mock('../../lib/instagram', () => ({ openInstagram: vi.fn(async () => ({ opened: true, usedFallback: false })) }));
vi.mock('../../lib/graphql/hooks', () => ({ useAttachBetaLink: () => attach }));
vi.mock('../../lib/graphql/extract-error-message', () => ({ extractGraphqlMessage: () => null }));
vi.mock('../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../providers/theme-provider', () => ({
  useTheme: () => ({
    brandColors: { primary: '#000', primaryFill: '#000', onPrimary: '#fff', error: '#C81E1E' },
    systemColors: { separator: '#ccc', secondaryLabel: '#666', tertiaryLabel: '#999', label: '#000' },
  }),
}));
vi.mock('../../theme/tokens', () => ({ spacing: {}, borderRadius: {} }));

import { AddBetaVideoSheet } from '../AddBetaVideoSheet';

const CLIMB = {
  uuid: 'climb-1',
  name: 'Test Climb',
  difficulty: 'V4',
  setter_username: 'someone',
} as unknown as Parameters<typeof AddBetaVideoSheet>[0]['climb'];

beforeEach(() => {
  hosted.enabled = false;
  hosted.section.mockClear();
  hosted.confirm.mockClear();
  highlight.enabled = false;
  highlight.launcher.mockClear();
  analytics.track.mockClear();
  attach.mutate.mockClear();
  attach.isPending = false;
  clipboard.setStringAsync.mockClear();
  captured.onChangeText = null;
  captured.buttons = {};
});

let rendered: ReturnType<typeof render> | null = null;
function renderSheet() {
  rendered = render(
    createElement(AddBetaVideoSheet, {
      visible: true,
      climb: CLIMB,
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 7,
      setIds: '1,20',
      angle: 40,
      onClose: vi.fn(),
    }),
  );
  return rendered;
}

// Type a URL (flushing the setState re-render so the submit closure sees it),
// then press submit.
function typeAndSubmit(url: string) {
  act(() => captured.onChangeText?.(url));
  act(() => {
    (rendered?.container.querySelector('[data-testid="sheet-top-bar-trailing"]') as HTMLButtonElement | null)?.click();
  });
}

describe('AddBetaVideoSheet attach analytics', () => {
  it('keeps the private video section unmounted until explicitly enabled', async () => {
    const sheet = renderSheet();
    expect(sheet.queryByText('private beta')).toBeNull();
    expect(hosted.section).not.toHaveBeenCalled();
    sheet.unmount();
    hosted.enabled = true;
    const enabledSheet = renderSheet();
    await enabledSheet.findByText('private beta');
    expect(hosted.section).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { boardName: 'kilter', climbUuid: 'climb-1', angle: 40, isMirror: false },
      }),
    );
  });

  it('uses one scroll owner per step and keeps a pasted link when returning from videos', async () => {
    hosted.enabled = true;
    const sheet = renderSheet();
    const url = 'https://www.instagram.com/reel/ABC123/';
    act(() => captured.onChangeText?.(url));
    const modal = sheet.getByTestId('sheet');
    expect(modal.getAttribute('data-scrollable')).toBe('true');
    fireEvent.click(await sheet.findByText('private beta'));
    expect(modal.getAttribute('data-scrollable')).toBe('false');
    expect(sheet.queryByText('mobile.betaVideos.pasteSectionLabel')).toBeNull();
    expect(sheet.getByText('private clip list')).toBeTruthy();
    fireEvent.click(sheet.getByTestId('sheet-top-bar-leading'));
    expect(hosted.confirm).not.toHaveBeenCalled();
    expect(modal.getAttribute('data-scrollable')).toBe('true');
    fireEvent.click(sheet.getByTestId('sheet-top-bar-trailing'));
    expect(attach.mutate).toHaveBeenCalledWith(expect.objectContaining({ link: url }), expect.anything());
  });

  it('guards both a swipe and the back button while an upload is paused', async () => {
    hosted.enabled = true;
    const sheet = renderSheet();
    fireEvent.click(await sheet.findByText('private beta'));
    fireEvent.click(sheet.getByText('private clip list'));
    expect(sheet.getByTestId('sheet').getAttribute('data-pan')).toBe('false');
    const back = sheet.getByTestId('sheet-top-bar-leading');
    await act(async () => {
      fireEvent.click(back);
    });
    expect(hosted.confirm).toHaveBeenCalledOnce();
    expect(sheet.getByText('private clip list')).toBeTruthy();
    hosted.confirm.mockResolvedValueOnce(true);
    await act(async () => {
      fireEvent.click(back);
    });
    expect(sheet.getByText('mobile.betaVideos.pasteSectionLabel')).toBeTruthy();
  });

  it('keeps manual caption copy before the camera when stickers are unavailable', async () => {
    const sheet = renderSheet();
    const copy = sheet.getByText('mobile.betaVideos.copyCaption');
    const camera = sheet.getByText('mobile.betaVideos.openInstagram');
    expect(copy.compareDocumentPosition(camera)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await act(async () => {
      await captured.buttons['mobile.betaVideos.copyCaption']?.();
    });
    expect(clipboard.setStringAsync).toHaveBeenCalledWith(sheet.getByText(/Test Climb/).textContent);
  });

  it('keeps Instagram secondary while a link is being entered', () => {
    const sheet = renderSheet();
    const camera = sheet.getByText('mobile.betaVideos.openInstagram');
    expect(camera.getAttribute('data-variant')).toBe('filled');
    act(() => captured.onChangeText?.('https://www.instagram.com/reel/ABC123/'));
    expect(camera.getAttribute('data-variant')).toBe('outlined');
    act(() => captured.onChangeText?.('  '));
    expect(camera.getAttribute('data-variant')).toBe('filled');
  });

  it('passes the pinned climb and caption into the sticker picker and still accepts the posted link', async () => {
    highlight.enabled = true;
    const sheet = renderSheet();
    await sheet.findByText('reel sticker');
    expect(highlight.launcher).toHaveBeenCalledWith(
      expect.objectContaining({
        caption: expect.stringContaining('Test Climb'),
        target: {
          kind: 'climb',
          id: 'climb-1',
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 7,
          setIds: '1,20',
          angle: 40,
          mirrored: false,
        },
      }),
    );
    act(() => captured.onChangeText?.('https://www.instagram.com/reel/ABC123/'));
    expect(highlight.launcher).toHaveBeenLastCalledWith(expect.objectContaining({ actionVariant: 'outlined' }));
    typeAndSubmit('https://www.instagram.com/reel/ABC123/');
    expect(attach.mutate).toHaveBeenCalledWith(
      { boardType: 'kilter', climbUuid: 'climb-1', angle: 40, link: 'https://www.instagram.com/reel/ABC123/' },
      expect.anything(),
    );
  });

  it('fires "Beta Video Added" with platform "TikTok" on a successful submit', () => {
    renderSheet();
    typeAndSubmit('https://www.tiktok.com/@user/video/123');

    expect(attach.mutate).toHaveBeenCalledTimes(1);
    expect(analytics.track).toHaveBeenCalledWith('Beta Video Added', {
      boardType: 'kilter',
      climbUuid: 'climb-1',
      platform: 'TikTok',
    });
  });

  it('classifies an Instagram URL as platform "Instagram"', () => {
    renderSheet();
    typeAndSubmit('https://www.instagram.com/reel/abc/');

    expect(analytics.track).toHaveBeenCalledWith('Beta Video Added', {
      boardType: 'kilter',
      climbUuid: 'climb-1',
      platform: 'Instagram',
    });
  });

  it('does not fire for an invalid (non-beta) URL', () => {
    renderSheet();
    typeAndSubmit('not a url');

    expect(attach.mutate).not.toHaveBeenCalled();
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('keeps a failed link editable and displays the error until retry', () => {
    attach.mutate.mockImplementationOnce((_variables, callbacks) => callbacks.onError?.(new Error('offline')));
    const screen = renderSheet();
    typeAndSubmit('https://www.instagram.com/reel/ABC123/');
    expect(screen.getByText('mobile.betaVideos.attachError')).toBeTruthy();
    expect(analytics.track).not.toHaveBeenCalled();
    act(() => captured.onChangeText?.('https://www.instagram.com/reel/XYZ456/'));
    expect(screen.queryByText('mobile.betaVideos.attachError')).toBeNull();
    typeAndSubmit('https://www.instagram.com/reel/XYZ456/');
    expect(attach.mutate).toHaveBeenCalledTimes(2);
  });

  // Regression guard for the decoupled copy/open flow: "Open Instagram" must copy
  // the caption itself, so a user who skips "Copy caption" still arrives in the
  // camera with it on the clipboard (PR #2846 review finding #1).
  it('copies the caption when opening Instagram, even if Copy was skipped', async () => {
    renderSheet();
    await act(async () => {
      await captured.buttons['mobile.betaVideos.openInstagram']?.();
    });

    expect(clipboard.setStringAsync).toHaveBeenCalledTimes(1);
    expect(clipboard.setStringAsync.mock.calls[0]?.[0]).toContain('Test Climb');
    expect(analytics.track).toHaveBeenCalledWith('Beta Instagram Opened', {
      boardType: 'kilter',
      climbUuid: 'climb-1',
      opened: true,
      usedFallback: false,
    });
  });
});
