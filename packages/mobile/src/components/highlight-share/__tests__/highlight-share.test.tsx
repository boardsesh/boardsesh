// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HighlightTarget } from '../../../hooks/use-highlight-share';
import type { SheetTopBarTrailing } from '../../SheetTopBar';
import type { ButtonProps } from '../../Button.types';
import type { SegmentedControlProps } from '../../SegmentedControl.types';

const calls = vi.hoisted(() => ({
  copySticker: vi.fn(),
  request: vi.fn(),
  available: vi.fn(),
  share: vi.fn(),
  pick: vi.fn(),
  copy: vi.fn(),
  write: vi.fn(),
  release: vi.fn(),
  stage: vi.fn(),
  track: vi.fn(),
  finish: vi.fn(),
  current: true,
  authChanged: () => {},
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ActivityIndicator: () => <div>loading</div>,
  Image: ({ source }: { source: { uri: string } }) => <span>{source.uri}</span>,
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ height: 800 }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').at(-1) }) }));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: calls.pick }));
vi.mock('expo-clipboard', () => ({ setStringAsync: calls.copy, setImageAsync: calls.copySticker }));
vi.mock('../../Button', () => ({
  Button: ({ title, disabled, onPress, variant }: ButtonProps) => (
    <button data-variant={variant} disabled={disabled} onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock('../../SegmentedControl', () => ({
  SegmentedControl: ({ options, onSelect }: SegmentedControlProps) =>
    options.map(({ key, label }) => (
      <button key={key} onClick={() => onSelect(key)}>
        {label}
      </button>
    )),
}));
vi.mock('../../navigation/ScrollableTabs', async () => ({
  ScrollableTabs: (await import('../../SegmentedControl')).SegmentedControl,
}));
vi.mock('../../Text', () => ({ Text: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ trailing }: { trailing: SheetTopBarTrailing }) => (
    <button disabled={trailing.disabled} onClick={trailing.onPress} aria-label={trailing.accessibilityLabel}>
      {trailing.label}
    </button>
  ),
}));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({
    visible,
    header,
    children,
    onFullyDismissed,
  }: {
    visible: boolean;
    header: ReactNode;
    children: ReactNode;
    onFullyDismissed: () => void;
  }) => {
    useEffect(() => {
      if (!visible) {
        onFullyDismissed();
      }
    }, [visible, onFullyDismissed]);
    return visible ? (
      <div>
        {header}
        {children}
      </div>
    ) : null;
  },
}));
vi.mock('../../sheet-snap-points', () => ({ LARGE_SNAP_POINTS: ['90%'] }));
vi.mock('../../../theme/tokens', () => ({ cardCorners: {}, spacing: {} }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'font' }) }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: calls.request }) }));
vi.mock('../../../lib/analytics', () => ({ track: calls.track }));
vi.mock('../../../lib/instagram-share', () => ({
  isBetaReelAvailable: calls.available,
  isInstagramAvailable: calls.available,
  shareInstagramArtwork: calls.share,
  hasInstagramShareModule: () => true,
}));
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: () => calls.current,
  captureAuthCredentialGeneration: () => 1,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    calls.authChanged = listener;
    return () => {};
  },
}));
vi.mock('../../../lib/temporary-share-image', () => ({
  stagePickedClip: calls.stage,
  validateShareImage: vi.fn(),
  withTemporaryShareImage: calls.write,
}));

import HighlightShareSheet from '../HighlightShareSheet';
import BetaReelLauncher from '../BetaReelLauncher';
import { HighlightShareProvider } from '../../../providers/highlight-share-provider';
import { useHighlightShare } from '../../../hooks/use-highlight-share';
import { HighlightShareHost } from '../HighlightShareHost';

const target = { kind: 'session', id: 'session-1', scope: 'both' } as const;
const climb = {
  kind: 'climb',
  id: 'climb-1',
  angle: 40,
  boardType: 'kilter',
  layoutId: 1,
  sizeId: 7,
  setIds: '1,20',
  mirrored: true,
} as const;
const url = 'https://www.boardsesh.com/session/session-1';
const preview = { createInstagramArtwork: 'preview-png' };
const filename = '8d41c561-1f90-4e25-8b26-96a9aa67c9bd.mp4';
const clip = { uri: `file:///cache/ImagePicker/${filename}`, duration: 9100 };
const stagedUri = `file:///cache/boardsesh-reel-clips/${filename}`;
const click = (text: string) => fireEvent.click(screen.getByText(text));
function sheet(subject: HighlightTarget = target) {
  return render(<HighlightShareSheet request={{ target: subject, url }} generation={1} onFinish={calls.finish} />);
}

beforeEach(() => {
  vi.resetAllMocks();
  calls.current = true;
  calls.available.mockResolvedValue(true);
  calls.request.mockResolvedValue(preview);
  calls.pick.mockResolvedValue({ canceled: false, assets: [clip] });
  calls.stage.mockReturnValue({ uri: stagedUri, release: calls.release });
  calls.copy.mockResolvedValue(true);
  calls.write.mockImplementation(async (_png: string, _generation: number, send: (uri: string) => Promise<void>) =>
    send('file:///image.png'),
  );
});
afterEach(cleanup);

describe('Share your beta', () => {
  const caption = 'Mighty Morphin V8 @ 40°';
  function launcher(actionVariant: 'filled' | 'outlined') {
    return (
      <BetaReelLauncher
        target={climb}
        caption={caption}
        cameraButton={<button>camera</button>}
        actionVariant={actionVariant}
      />
    );
  }
  function beta() {
    return render(launcher('filled'));
  }

  it('keeps the selected sticker when the link becomes the primary action', async () => {
    const sheet = beta();
    await screen.findByText('preview-png');
    click('textSticker');
    await screen.findByText('preview-png');
    expect(screen.getByText('chooseClip').getAttribute('data-variant')).toBe('filled');
    sheet.rerender(launcher('outlined'));
    expect(screen.getByText('chooseClip').getAttribute('data-variant')).toBe('outlined');
    expect(screen.getByText('preview-png')).toBeTruthy();
    expect(calls.request).toHaveBeenCalledTimes(2);
    expect(calls.request.mock.calls.at(-1)?.[0].variables.input.style).toBe('text');
  });

  it.each(['beta', 'text'])('opens a Reel with the %s sticker and a pasteable caption', async (style) => {
    beta();
    await screen.findByText('preview-png');
    expect(calls.request.mock.calls[0][0].variables.input).toMatchObject({ ...climb, style: 'beta' });
    if (style === 'text') {
      click('textSticker');
      await screen.findByText('preview-png');
    }
    click('chooseClip');
    await waitFor(() =>
      expect(calls.share).toHaveBeenCalledWith({
        action: 'reel',
        sticker: true,
        imageUri: 'file:///image.png',
        videoUri: stagedUri,
        caption,
      }),
    );
    expect(calls.request.mock.calls.at(-1)?.[0].variables.input).toMatchObject({
      ...climb,
      gradeFormat: 'font',
      style,
      branded: true,
    });
    expect(JSON.stringify(calls.request.mock.calls)).not.toContain(caption);
    expect(calls.track).toHaveBeenCalledWith('Beta Instagram Opened', expect.objectContaining({ opened: true }));
    expect(screen.getByText('chooseClip')).toBeTruthy();
  });

  it('keeps the camera path without generating a sticker when the native handoff is unavailable', async () => {
    calls.available.mockResolvedValue(false);
    beta();
    await screen.findByText('camera');
    expect(screen.queryByText('chooseClip')).toBeNull();
    expect(calls.request).not.toHaveBeenCalled();
  });

  it('lets the climber opt out or retry when the artwork is unavailable', async () => {
    calls.request.mockRejectedValueOnce(new Error('offline'));
    beta();
    await screen.findByText('stickerFailed');
    click('retry');
    await screen.findByText('preview-png');
    click('noSticker');
    expect(screen.getByText('camera')).toBeTruthy();
    expect(screen.queryByText('preview-png')).toBeNull();
    expect(calls.request).toHaveBeenCalledTimes(2);
    expect(calls.pick).not.toHaveBeenCalled();
  });

  it('leaves the clipboard alone when the clip picker is cancelled or the composer closes', async () => {
    const picker = Promise.withResolvers<unknown>();
    calls.pick.mockResolvedValueOnce({ canceled: true }).mockReturnValueOnce(picker.promise);
    const composer = beta();
    await screen.findByText('preview-png');
    await act(async () => {
      click('chooseClip');
    });
    click('chooseClip');
    composer.unmount();
    await act(async () => picker.resolve({ canceled: false, assets: [clip] }));
    expect(calls.release).toHaveBeenCalledWith(false);
    expect(calls.share).not.toHaveBeenCalled();
    expect(calls.copy).not.toHaveBeenCalled();
    expect(calls.track).not.toHaveBeenCalled();
  });
});

describe('highlight share sheet', () => {
  it('shows only the latest clipboard confirmation when alternating a sticker and link', async () => {
    sheet(climb);
    click('text');
    await screen.findByText('preview-png');
    calls.request.mockResolvedValue({ createInstagramArtwork: 'data:image/png;base64,UE5H' });
    click('copySticker');
    await screen.findByText('copiedSticker');
    click('copy');
    await screen.findByText('copied');
    expect(screen.queryByText('copiedSticker')).toBeNull();
    click('copySticker');
    await screen.findByText('copiedSticker');
    expect(screen.queryByText('copied')).toBeNull();
    expect(calls.copySticker).toHaveBeenCalledTimes(2);
    expect(calls.copy).toHaveBeenCalledWith(url);
  });

  it.each(['beta', 'text'])('copies the %s climb sticker as PNG bytes for an existing video', async (style) => {
    sheet(climb);
    await screen.findByText('preview-png');
    click(style);
    await screen.findByText('preview-png');
    calls.request.mockResolvedValueOnce({ createInstagramArtwork: 'data:image/png;base64,UE5H' });
    expect(screen.getByRole('button', { name: 'saveSticker' })).toBeTruthy();
    click('copySticker');
    await screen.findByText('copiedSticker');
    expect(calls.copySticker).toHaveBeenCalledWith('UE5H');
    expect(calls.request.mock.calls.at(-1)?.[0].variables.input).toMatchObject({
      style,
      mirrored: true,
      angle: 40,
      branded: true,
    });
    expect(calls.pick).not.toHaveBeenCalled();
    expect(calls.share).not.toHaveBeenCalled();
    expect(screen.getByText('reel')).toBeTruthy();
  });

  it('keeps copy and system share available before the first image arrives', async () => {
    calls.request.mockReturnValue(new Promise(() => {}));
    sheet();
    click('copy');
    await screen.findByText('copied');
    expect(calls.copy).toHaveBeenCalledWith(url);
    click('link');
    expect(calls.finish).toHaveBeenCalledWith('more');
    expect(calls.share).not.toHaveBeenCalled();
  });

  it('retries a failed preview and saves a branded card without Instagram', async () => {
    calls.available.mockResolvedValue(false);
    calls.request.mockRejectedValueOnce(new Error('offline'));
    sheet();
    await screen.findByText('unavailable');
    expect(screen.queryByText('story')).toBeNull();
    click('retry');
    await screen.findByText('preview-png');
    expect(screen.getByRole('button', { name: 'saveCard' })).toBeTruthy();
    click('save');
    await screen.findByText('saved');
    expect(calls.request.mock.calls.at(-1)?.[0].variables.input).toEqual({
      kind: 'session',
      id: 'session-1',
      crew: false,
      style: 'card',
      branded: true,
      gradeFormat: 'font',
    });
    expect(calls.share).toHaveBeenCalledWith(expect.objectContaining({ action: 'save', sticker: false }));
  });

  it('rechecks crew access and omits the wordmark on direct Stories', async () => {
    sheet();
    await screen.findByText('preview-png');
    expect(screen.queryByText('reel')).toBeNull();
    expect(screen.queryByText('beta')).toBeNull();
    expect(screen.queryByText('text')).toBeNull();
    click('crew');
    await screen.findByText('preview-png');
    click('story');
    await waitFor(() => expect(calls.finish).toHaveBeenCalledWith('opened'));
    expect(calls.request.mock.calls.at(-1)?.[0].variables.input).toMatchObject({
      crew: true,
      style: 'card',
      branded: false,
    });
    expect(calls.share).toHaveBeenCalledWith(expect.objectContaining({ action: 'story', sticker: false }));
  });

  it('offers members without personal ticks the crew image only', async () => {
    sheet({ ...target, scope: 'crew' });
    await screen.findByText('preview-png');
    expect(screen.queryByText('personal')).toBeNull();
    expect(calls.request.mock.calls[0][0].variables.input.crew).toBe(true);
  });

  it.each(['visual', 'minimal', 'beta', 'text'])(
    'hands a %s sticker and a separate local clip to Reels',
    async (style) => {
      sheet(style === 'text' || style === 'beta' ? climb : target);
      await screen.findByText('preview-png');
      click(style);
      await screen.findByText('preview-png');
      click('reel');
      await waitFor(() =>
        expect(calls.share).toHaveBeenCalledWith({
          action: 'reel',
          sticker: true,
          videoUri: stagedUri,
          imageUri: 'file:///image.png',
        }),
      );
      expect(calls.pick).toHaveBeenCalledWith(expect.objectContaining({ mediaTypes: ['videos'] }));
      expect(calls.request.mock.calls.at(-1)?.[0].variables.input).toMatchObject({ style, branded: true });
      expect(JSON.stringify(calls.request.mock.calls)).not.toContain(clip.uri);
      expect(JSON.stringify(calls.request.mock.calls)).not.toContain(stagedUri);
      expect(calls.release).toHaveBeenCalledWith(true);
    },
  );

  it('does not hand off a cached image if access was revoked after preview', async () => {
    sheet();
    await screen.findByText('preview-png');
    calls.request.mockResolvedValueOnce({ createInstagramArtwork: null });
    click('story');
    await screen.findByText('failed');
    expect(calls.write).not.toHaveBeenCalled();
    expect(calls.share).not.toHaveBeenCalled();
  });

  it('ignores stale styles even when the server finishes after abort', async () => {
    const late = Promise.withResolvers<typeof preview>();
    calls.request.mockReturnValueOnce(late.promise);
    sheet();
    click('visual');
    await screen.findByText('preview-png');
    await act(async () => late.resolve({ createInstagramArtwork: 'old-card' }));
    expect(screen.queryByText('old-card')).toBeNull();
    expect(calls.request.mock.calls[0][0].signal.aborted).toBe(true);
  });

  it.each([undefined, 0, 1024])(
    'rejects oversized staged clips before rendering despite picker size %s',
    async (fileSize) => {
      calls.pick.mockResolvedValueOnce({ canceled: false, assets: [{ ...clip, fileSize }] });
      calls.stage.mockReturnValueOnce(undefined);
      sheet();
      click('minimal');
      await screen.findByText('preview-png');
      calls.request.mockClear();
      click('reel');
      await screen.findByText('clip');
      expect(calls.stage).toHaveBeenCalledWith(clip.uri, 1);
      expect(calls.request).not.toHaveBeenCalled();
      expect(calls.share).not.toHaveBeenCalled();
    },
  );

  it('stays in the preview on cancellation and discards overlong clips', async () => {
    calls.pick
      .mockResolvedValueOnce({ canceled: true })
      .mockResolvedValueOnce({ canceled: false, assets: [{ ...clip, duration: 60_001 }] });
    sheet();
    click('minimal');
    await screen.findByText('preview-png');
    await act(async () => {
      click('reel');
    });
    expect(calls.finish).not.toHaveBeenCalled();
    click('reel');
    await screen.findByText('clip');
    expect(calls.release).toHaveBeenCalledWith(false);
    expect(calls.share).not.toHaveBeenCalled();
  });

  it('uses a valid staged file when the picker reports a larger original video', async () => {
    calls.pick.mockResolvedValueOnce({ canceled: false, assets: [{ ...clip, fileSize: 80_000_000 }] });
    sheet();
    click('visual');
    await screen.findByText('preview-png');
    click('reel');
    await waitFor(() => expect(calls.share).toHaveBeenCalledWith(expect.objectContaining({ videoUri: stagedUri })));
    expect(calls.release).toHaveBeenCalledWith(true);
  });

  it('checks each destination independently', async () => {
    calls.available.mockImplementation(async (editor: string) => editor === 'story');
    sheet();
    click('minimal');
    await screen.findByText('preview-png');
    expect(screen.queryByText('reel')).toBeNull();
    expect(screen.getByText('story')).toBeTruthy();
  });

  it('rejects a stale login after the video picker returns', async () => {
    const picker = Promise.withResolvers<unknown>();
    calls.pick.mockReturnValue(picker.promise);
    sheet();
    click('visual');
    await screen.findByText('preview-png');
    click('reel');
    calls.current = false;
    await act(async () => picker.resolve({ canceled: false, assets: [clip] }));
    expect(calls.share).not.toHaveBeenCalled();
    expect(calls.release).toHaveBeenCalledWith(false);
  });

  it('presents an outer menu inside the active modal and clears it on logout', async () => {
    function OuterMenu() {
      const open = useHighlightShare();
      return <button onClick={() => void open?.({ target, url }).then(calls.finish)}>menu</button>;
    }
    render(
      <HighlightShareProvider>
        <OuterMenu />
        <section aria-label="player">
          <HighlightShareHost />
        </section>
      </HighlightShareProvider>,
    );
    click('menu');
    const image = await screen.findByText('preview-png');
    expect(screen.getByRole('region').contains(image)).toBe(true);
    await act(async () => {
      calls.authChanged();
    });
    expect(calls.finish).toHaveBeenCalledWith('dismissed');
    expect(screen.queryByText('preview-png')).toBeNull();
  });
});
