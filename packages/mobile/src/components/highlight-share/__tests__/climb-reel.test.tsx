// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { calls, climb, url, clip, stagedUri } from './highlight-share-mocks';
import HighlightShareSheet from '../HighlightShareSheet';
import BetaReelLauncher from '../BetaReelLauncher';

const click = (text: string) => fireEvent.click(screen.getByText(text));

describe('Share your beta', () => {
  const caption = 'Mighty Morphin V8 @ 40°';
  function beta() {
    return render(
      <BetaReelLauncher
        target={climb}
        climbFrames="p1145r15"
        caption={caption}
        parentSheetId="add-beta"
        fallback={<button>camera</button>}
        actionVariant="filled"
        disabled={false}
      />,
    );
  }

  function share() {
    return render(
      <HighlightShareSheet
        request={{ target: climb, url, reelCaption: caption }}
        generation={1}
        onFinish={calls.finish}
      />,
    );
  }

  it('opens the same full Reel editor inside Add Beta and returns to the form', async () => {
    beta();
    fireEvent.click(await screen.findByText('reelTitle'));
    const image = await screen.findByText('preview-png');
    expect(image.closest('[data-parent="add-beta"]')?.getAttribute('data-group')).toBe('beta-reel:add-beta');
    expect(calls.available.mock.calls).toEqual([['reel']]);
    expect(screen.queryByText('shortStory')).toBeNull();
    expect(screen.getByText('chooseVideo')).toBeTruthy();
    expect(screen.getByText('copyCaption')).toBeTruthy();
    expect(screen.getByText('visual')).toBeTruthy();
    expect(calls.request.mock.calls[0][0].variables.input).toMatchObject({ ...climb, style: 'beta' });
    click('back');
    expect(screen.queryByText('copyCaption')).toBeNull();
    expect(screen.queryByText('reel')).toBeNull();
    expect(screen.getByText('reelTitle')).toBeTruthy();
  });

  it('keeps the camera fallback without rendering artwork when Reels are unavailable', async () => {
    calls.available.mockResolvedValue(false);
    beta();
    await screen.findByText('camera');
    expect(screen.queryByText('reelTitle')).toBeNull();
    expect(calls.request).not.toHaveBeenCalled();
  });

  it.each(['ios', 'android'])('keeps the caption ready to copy after opening Instagram on %s', async (os) => {
    calls.platform.OS = os;
    share();
    fireEvent.click(await screen.findByText('reel'));
    await screen.findByText('preview-png');
    expect(screen.getByText(os === 'ios' ? 'stickerHintIos' : 'stickerHint')).toBeTruthy();
    expect(screen.getByText(caption)).toBeTruthy();
    click('text');
    await screen.findByText('preview-png');
    click('chooseVideo');
    await waitFor(() => expect(calls.release).toHaveBeenCalledWith(true));
    expect(calls.share).toHaveBeenCalledWith({
      action: 'reel',
      sticker: true,
      imageUri: 'file:///image.png',
      videoUri: stagedUri,
      caption,
    });
    expect(calls.request.mock.calls.at(-1)?.[0].variables.input).toMatchObject({
      ...climb,
      style: 'text',
      branded: true,
    });
    expect(JSON.stringify(calls.request.mock.calls)).not.toContain(caption);
    expect(calls.track).toHaveBeenCalledWith('Beta Instagram Opened', expect.objectContaining({ opened: true }));
    expect(calls.finish).not.toHaveBeenCalled();
    click('copyCaption');
    await screen.findByText('captionCopied');
    expect(calls.copy).toHaveBeenCalledWith(caption);
    expect(calls.track).toHaveBeenCalledWith('Beta Caption Copied', { boardType: 'kilter', climbUuid: 'climb-1' });
    click('back');
    click('close');
    expect(calls.finish).toHaveBeenCalledWith('opened');
  });

  it('offers the Instagram camera without a sticker even if artwork fails', async () => {
    calls.request.mockRejectedValueOnce(new Error('offline'));
    share();
    fireEvent.click(await screen.findByText('reel'));
    await screen.findByText('unavailable');
    click('noSticker');
    expect(screen.queryByText('chooseVideo')).toBeNull();
    expect(screen.queryByText('loading')).toBeNull();
    expect(screen.queryByText('stickerHintIos')).toBeNull();
    click('openInstagram');
    await waitFor(() => expect(calls.camera).toHaveBeenCalledOnce());
    expect(calls.copy).toHaveBeenCalledWith(caption);
    expect(calls.pick).not.toHaveBeenCalled();
    expect(calls.request).toHaveBeenCalledOnce();
    click('board');
    await screen.findByText('preview-png');
    expect(screen.getByText('chooseVideo')).toBeTruthy();
  });

  it('lets older builds share without automatic copy, then copy manually', async () => {
    calls.platform.OS = 'android';
    calls.canCopyCaption.mockReturnValue(false);
    share();
    fireEvent.click(await screen.findByText('reel'));
    await screen.findByText('preview-png');
    expect(screen.queryByText('stickerHint')).toBeNull();
    click('chooseVideo');
    await waitFor(() => expect(calls.release).toHaveBeenCalledWith(true));
    expect(calls.share.mock.calls[0][0].caption).toBeUndefined();
    click('copyCaption');
    await screen.findByText('captionCopied');
    expect(calls.copy).toHaveBeenCalledWith(caption);
  });

  it('still opens the camera when clipboard access is denied and offers another copy attempt', async () => {
    calls.copy.mockResolvedValueOnce(false);
    share();
    fireEvent.click(await screen.findByText('reel'));
    click('noSticker');
    click('openInstagram');
    await screen.findByText('instagramCopyFailed');
    expect(calls.camera).toHaveBeenCalledOnce();
    expect(calls.track).not.toHaveBeenCalledWith('Beta Caption Copied', expect.anything());
    click('copyCaption');
    await screen.findByText('captionCopied');
    expect(calls.copy).toHaveBeenCalledWith(caption);
    expect(calls.camera).toHaveBeenCalledOnce();
  });

  it('can copy offline, reports failures and only tracks successful writes', async () => {
    calls.request.mockRejectedValueOnce(new Error('offline'));
    calls.copy.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('clipboard'));
    share();
    fireEvent.click(await screen.findByText('reel'));
    await screen.findByText('unavailable');
    for (let attempt = 0; attempt < 2; attempt++) {
      click('copyCaption');
      await screen.findByText('instagramCopyFailed');
      expect(calls.track).not.toHaveBeenCalled();
    }
    click('copyCaption');
    await screen.findByText('captionCopied');
    expect(calls.copy).toHaveBeenCalledTimes(3);
    click('retry');
    await screen.findByText('preview-png');
    expect(screen.queryByText('captionCopied')).toBeNull();
  });

  it('does not offer a Reel caption for link, Story or export actions', async () => {
    share();
    await screen.findByText('reel');
    expect(screen.queryByText('copyCaption')).toBeNull();
    click('exportClimb');
    await screen.findByText('preview-png');
    expect(screen.queryByText('copyCaption')).toBeNull();
    expect(screen.queryByText('noSticker')).toBeNull();
    click('back');
    click('shortStory');
    await screen.findByText('preview-png');
    expect(screen.queryByText('copyCaption')).toBeNull();
    click('open');
    await waitFor(() => expect(calls.finish).toHaveBeenCalledWith('opened'));
    expect(calls.share.mock.calls[0][0].caption).toBeUndefined();
  });

  it('leaves the clipboard alone when the video picker is cancelled or the editor closes', async () => {
    const picker = Promise.withResolvers<unknown>();
    calls.pick.mockResolvedValueOnce({ canceled: true }).mockReturnValueOnce(picker.promise);
    share();
    fireEvent.click(await screen.findByText('reel'));
    await screen.findByText('preview-png');
    await act(async () => {
      click('chooseVideo');
    });
    click('chooseVideo');
    click('copyCaption');
    click('back');
    await act(async () => picker.resolve({ canceled: false, assets: [clip] }));
    expect(calls.release).toHaveBeenCalledWith(false);
    expect(calls.share).not.toHaveBeenCalled();
    expect(calls.copy).not.toHaveBeenCalled();
    expect(calls.track).not.toHaveBeenCalled();
  });
});
