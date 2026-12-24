// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HighlightTarget } from '../../../hooks/use-highlight-share';
import { hasPickedVideos } from '../../../lib/picked-videos';
import { calls } from './highlight-share-mocks';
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
  calls.platform.OS = 'ios';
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
        captionCard={<button>copyCaption</button>}
        cameraButton={<button>camera</button>}
        actionVariant={actionVariant}
      />
    );
  }
  function beta() {
    return render(launcher('filled'));
  }

  function actionOrder() {
    return screen
      .getAllByRole('button')
      .slice(-2)
      .map((button) => button.textContent);
  }

  it('keeps the Android copy hint with the video action first', async () => {
    calls.platform.OS = 'android';
    beta();
    await screen.findByText('stickerHint');
    expect(screen.queryByText('stickerHintIos')).toBeNull();
    expect(actionOrder()).toEqual(['chooseClip', 'copyCaption']);
  });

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

  it.each(['beta', 'text'])('shows Copy after the %s sticker action on iOS', async (style) => {
    beta();
    await screen.findByText('preview-png');
    expect(calls.request.mock.calls[0][0].variables.input).toMatchObject({ ...climb, style: 'beta' });
    if (style === 'text') {
      click('textSticker');
      await screen.findByText('preview-png');
    }
    expect(screen.getByText('stickerHintIos')).toBeTruthy();
    expect(screen.queryByText('stickerHint')).toBeNull();
    expect(actionOrder()).toEqual(['chooseClip', 'copyCaption']);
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
    expect(actionOrder()).toEqual(['copyCaption', 'camera']);
    expect(screen.queryByText('stickerHintIos')).toBeNull();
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
    expect(actionOrder()).toEqual(['copyCaption', 'camera']);
    expect(screen.queryByText('stickerHintIos')).toBeNull();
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
  it('starts with destinations, then previews only the requested style without local climb metadata', async () => {
    render(
      <HighlightShareSheet
        request={{ target: climb, url, climbFrames: 'p1145r15' }}
        generation={1}
        onFinish={calls.finish}
      />,
    );
    await screen.findByText('reel');
    expect(screen.getByRole('button', { name: 'story' }).textContent).toBe('shortStory');
    expect(screen.getByRole('button', { name: 'instagramReel' }).textContent).toBe('reel');
    expect(screen.queryByText('loading')).toBeNull();
    expect(screen.queryByText('card')).toBeNull();
    expect(calls.request).not.toHaveBeenCalled();
    click('shortStory');
    await screen.findByText('preview-png');
    expect(calls.request).toHaveBeenCalledTimes(1);
    expect(calls.request.mock.calls[0][0].variables.input).toEqual({
      ...climb,
      style: 'card',
      branded: false,
      gradeFormat: 'font',
    });
    expect(screen.queryByText('copySticker')).toBeNull();
    click('back');
    click('reel');
    await screen.findByText('preview-png');
    expect(screen.getByRole('button', { name: 'board' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('card')).toBeNull();
    expect(calls.request.mock.calls[1][0].variables.input).toMatchObject({ style: 'beta', branded: true });
  });

  it('cancels a pending preview on Back and keeps link actions usable', async () => {
    const pending = Promise.withResolvers<typeof preview>();
    calls.request.mockReturnValueOnce(pending.promise);
    sheet(climb);
    click('exportClimb');
    expect(screen.getByText('loading')).toBeTruthy();
    expect(calls.snap).toHaveBeenLastCalledWith(1);
    click('back');
    expect(calls.snap).toHaveBeenLastCalledWith(0);
    expect(calls.request.mock.calls[0][0].signal.aborted).toBe(true);
    await act(async () => pending.resolve(preview));
    expect(screen.queryByText('preview-png')).toBeNull();
    click('copy');
    await screen.findByText('copied');
    expect(calls.finish).not.toHaveBeenCalled();
  });

  it('only offers sticker copy on Board and Text in climb export', async () => {
    calls.available.mockResolvedValue(false);
    sheet(climb);
    click('exportClimb');
    await screen.findByText('preview-png');
    expect(screen.getByText('copySticker')).toBeTruthy();
    click('card');
    await screen.findByText('preview-png');
    expect(screen.queryByText('copySticker')).toBeNull();
    expect(screen.getByText('copyHint')).toBeTruthy();
    click('back');
    expect(screen.queryByText('shortStory')).toBeNull();
    expect(screen.queryByText('reel')).toBeNull();
    expect(screen.getByText('copy')).toBeTruthy();
  });

  it('retains the system menu fallback for recaps with no URL', async () => {
    render(
      <HighlightShareSheet
        request={{ target: { kind: 'year', period: '2026', timeZone: 'UTC' } }}
        generation={1}
        onFinish={calls.finish}
      />,
    );
    await screen.findByText('shortStory');
    expect(screen.queryByText('copy')).toBeNull();
    click('more');
    expect(calls.finish).toHaveBeenCalledWith('more');
  });

  it('shows only the latest clipboard confirmation when alternating a sticker and link', async () => {
    sheet(climb);
    click('exportClimb');
    click('text');
    await screen.findByText('preview-png');
    calls.request.mockResolvedValue({ createInstagramArtwork: 'data:image/png;base64,UE5H' });
    click('copySticker');
    await screen.findByText('copiedSticker');
    click('back');
    click('copy');
    await screen.findByText('copied');
    expect(screen.queryByText('copiedSticker')).toBeNull();
    click('exportClimb');
    await screen.findByText('data:image/png;base64,UE5H');
    click('copySticker');
    await screen.findByText('copiedSticker');
    expect(screen.queryByText('copied')).toBeNull();
    expect(calls.copySticker).toHaveBeenCalledTimes(2);
    expect(calls.copy).toHaveBeenCalledWith(url);
  });

  it.each(['beta', 'text'])('copies the %s climb sticker as PNG bytes for an existing video', async (style) => {
    sheet(climb);
    click('exportClimb');
    click(style === 'beta' ? 'board' : style);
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
    click('back');
    expect(await screen.findByText('reel')).toBeTruthy();
  });

  it('keeps copy and system share available before the first image arrives', async () => {
    calls.request.mockReturnValue(new Promise(() => {}));
    sheet();
    expect(calls.request).not.toHaveBeenCalled();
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
    click('saveImage');
    await screen.findByText('unavailable');
    expect(screen.queryByText('shortStory')).toBeNull();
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
    fireEvent.click(await screen.findByText('shortStory'));
    await screen.findByText('preview-png');
    expect(calls.request.mock.calls[0][0].variables.input.branded).toBe(false);
    expect(screen.queryByText('reel')).toBeNull();
    expect(screen.queryByText('board')).toBeNull();
    expect(screen.queryByText('text')).toBeNull();
    click('crew');
    await screen.findByText('preview-png');
    click('open');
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
    click('saveImage');
    await screen.findByText('preview-png');
    expect(screen.queryByText('personal')).toBeNull();
    expect(calls.request.mock.calls[0][0].variables.input.crew).toBe(true);
  });

  it.each(['visual', 'minimal', 'beta', 'text'])(
    'hands a %s sticker and a separate local clip to Reels',
    async (style) => {
      sheet(style === 'text' || style === 'beta' ? climb : target);
      fireEvent.click(await screen.findByText('reel'));
      expect(screen.queryByText('card')).toBeNull();
      click(style === 'beta' ? 'board' : style);
      await screen.findByText('preview-png');
      click('chooseVideo');
      await waitFor(() =>
        expect(calls.share).toHaveBeenCalledWith({
          action: 'reel',
          sticker: true,
          videoUri: stagedUri,
          imageUri: 'file:///image.png',
        }),
      );
      expect(calls.pick).toHaveBeenCalledWith(expect.objectContaining({ mediaTypes: ['videos'] }));
      expect(hasPickedVideos()).toBe(true);
      expect(calls.request.mock.calls.at(-1)?.[0].variables.input).toMatchObject({ style, branded: true });
      expect(JSON.stringify(calls.request.mock.calls)).not.toContain(clip.uri);
      expect(JSON.stringify(calls.request.mock.calls)).not.toContain(stagedUri);
      expect(calls.release).toHaveBeenCalledWith(true);
    },
  );

  it('does not hand off a cached image if access was revoked after preview', async () => {
    sheet();
    fireEvent.click(await screen.findByText('shortStory'));
    await screen.findByText('preview-png');
    calls.request.mockResolvedValueOnce({ createInstagramArtwork: null });
    click('open');
    await screen.findByText('failed');
    expect(calls.write).not.toHaveBeenCalled();
    expect(calls.share).not.toHaveBeenCalled();
  });

  it('ignores stale styles even when the server finishes after abort', async () => {
    const late = Promise.withResolvers<typeof preview>();
    calls.request.mockReturnValueOnce(late.promise);
    sheet();
    click('saveImage');
    click('visual');
    await screen.findByText('preview-png');
    await act(async () => late.resolve({ createInstagramArtwork: 'old-card' }));
    expect(screen.queryByText('old-card')).toBeNull();
    expect(calls.request.mock.calls[0][0].signal.aborted).toBe(true);
  });

  it.each([undefined, 0, 1024])(
    'stops before rendering when staging fails despite picker size %s',
    async (fileSize) => {
      calls.pick.mockResolvedValueOnce({ canceled: false, assets: [{ ...clip, fileSize }] });
      calls.stage.mockReturnValueOnce(undefined);
      sheet();
      fireEvent.click(await screen.findByText('reel'));
      click('minimal');
      await screen.findByText('preview-png');
      calls.request.mockClear();
      click('chooseVideo');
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
    fireEvent.click(await screen.findByText('reel'));
    click('minimal');
    await screen.findByText('preview-png');
    await act(async () => {
      click('chooseVideo');
    });
    expect(calls.finish).not.toHaveBeenCalled();
    click('chooseVideo');
    await screen.findByText('clip');
    expect(calls.release).toHaveBeenCalledWith(false);
    expect(calls.share).not.toHaveBeenCalled();
  });

  it('uses a valid staged file when the picker reports a larger original video', async () => {
    calls.pick.mockResolvedValueOnce({ canceled: false, assets: [{ ...clip, fileSize: 80_000_000 }] });
    sheet();
    fireEvent.click(await screen.findByText('reel'));
    click('visual');
    await screen.findByText('preview-png');
    click('chooseVideo');
    await waitFor(() => expect(calls.share).toHaveBeenCalledWith(expect.objectContaining({ videoUri: stagedUri })));
    expect(calls.release).toHaveBeenCalledWith(true);
  });

  it('checks each destination independently', async () => {
    calls.available.mockImplementation(async (editor: string) => editor === 'story');
    sheet();
    expect(await screen.findByText('shortStory')).toBeTruthy();
    expect(screen.queryByText('reel')).toBeNull();
    expect(calls.request).not.toHaveBeenCalled();
  });

  it('rejects a stale login after the video picker returns', async () => {
    const picker = Promise.withResolvers<unknown>();
    calls.pick.mockReturnValue(picker.promise);
    sheet();
    fireEvent.click(await screen.findByText('reel'));
    click('visual');
    await screen.findByText('preview-png');
    click('chooseVideo');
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
    fireEvent.click(await screen.findByText('saveImage'));
    const image = await screen.findByText('preview-png');
    expect(screen.getByRole('region').contains(image)).toBe(true);
    await act(async () => {
      calls.authChanged();
    });
    expect(calls.finish).toHaveBeenCalledWith('dismissed');
    expect(screen.queryByText('preview-png')).toBeNull();
  });
});
