// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DELETE_HOSTED_BETA_VIDEO,
  HOSTED_BETA_ENABLED,
  HOSTED_BETA_PLAYBACK,
  HOSTED_BETA_VIDEOS,
  MY_HOSTED_BETA_VIDEOS,
  type HostedBetaVideo,
} from '@boardsesh/graphql/operations/hosted-beta';
import PrivateBetaSection from '../PrivateBetaSection';

const mocks = vi.hoisted(() => ({
  signedIn: true,
  hasPlayer: true,
  playerImported: vi.fn(),
  generation: 1,
  accountChanged: () => {},
  request: vi.fn(),
  confirm: vi.fn(),
  picker: vi.fn(),
  release: vi.fn(),
  uploadClip: vi.fn(),
  player: vi.fn(),
  onUploading: vi.fn(),
}));

vi.mock('react-native', () => ({
  ActivityIndicator: () => null,
  View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('../../Button', () => ({
  Button: ({ disabled, title, onPress }: { disabled: boolean; title: string; onPress: () => void }) => (
    <button disabled={disabled} onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en-US' }, t: (key: string) => key }) }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: mocks.signedIn, isLoading: false }),
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => mocks.confirm }));
vi.mock('../../../theme/tokens', () => ({ borderRadius: {}, spacing: {} }));
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => mocks.generation,
  subscribeAuthCredentialGenerationChanges: (callback: () => void) => {
    mocks.accountChanged = callback;
    return () => {};
  },
  isAuthCredentialGenerationCurrent: (generation: number) => generation === mocks.generation,
}));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../../lib/temporary-share-image', () => ({
  stagePickedClip: () => ({ uri: 'file://staged', release: mocks.release }),
}));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => (mocks.hasPlayer ? {} : null) }));
vi.mock('expo-file-system', () => ({
  File: class {
    size = 128;
  },
}));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: mocks.picker }));
vi.mock('expo-video', () => {
  mocks.playerImported();
  return {
    useVideoPlayer: mocks.player,
    VideoView: () => <span>native player</span>,
  };
});
vi.mock('../upload-clip', () => ({
  isSupportedClip: () => true,
  uploadClip: mocks.uploadClip,
}));

const target = { boardName: 'tension', climbUuid: 'climb', angle: 35, isMirror: true };
const video: HostedBetaVideo = {
  id: 'private',
  createdAt: '2026-12-10T01:20:00Z',
  status: 'READY',
  angle: 35,
  isMirror: true,
  bytes: 1024 * 1024,
};

function mount() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <PrivateBetaSection target={target} onUploading={mocks.onUploading} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.generation = 1;
  mocks.signedIn = true;
  mocks.hasPlayer = true;
  mocks.confirm.mockResolvedValue(false);
  mocks.picker.mockResolvedValue({ canceled: false, assets: [{ uri: 'file://picked' }] });
  mocks.request.mockReset();
});
afterEach(cleanup);

describe('private beta section', () => {
  it('keeps OTA builds without ExpoVideo away from native imports and the server', () => {
    mocks.hasPlayer = false;
    const sheet = mount();
    expect(sheet.container.textContent).toBe('');
    expect(mocks.request).not.toHaveBeenCalled();
    expect(mocks.playerImported).not.toHaveBeenCalled();
  });

  it('does not request the server flag when signed out', () => {
    mocks.signedIn = false;
    const sheet = mount();
    expect(sheet.container.textContent).toBe('');
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('leaves the sheet unchanged if the server denies access', async () => {
    mocks.request.mockResolvedValue({ hostedBetaEnabled: false });
    const sheet = mount();
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith(HOSTED_BETA_ENABLED));
    expect(sheet.container.textContent).toBe('');
    expect(mocks.request).toHaveBeenCalledOnce();
  });

  it('hides the feature on old servers that reject the flag query', async () => {
    mocks.request.mockRejectedValue(new Error('Unknown hostedBetaEnabled field'));
    const sheet = mount();
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith(HOSTED_BETA_ENABLED));
    expect(sheet.container.textContent).toBe('');
    expect(mocks.request).toHaveBeenCalledOnce();
    expect(mocks.playerImported).not.toHaveBeenCalled();
  });

  it('releases a cancelled selection and uploads only after confirmation', async () => {
    mocks.request
      .mockResolvedValueOnce({ hostedBetaEnabled: true })
      .mockResolvedValueOnce({ hostedBetaVideos: [] })
      .mockResolvedValue({ hostedBetaVideos: [{ ...video, status: 'PROCESSING' }] });
    const sheet = mount();
    const choose = await sheet.findByText('mobile.hostedBeta.choose');
    expect(mocks.request).toHaveBeenCalledWith(HOSTED_BETA_VIDEOS, { boardName: 'tension', climbUuid: 'climb' });
    fireEvent.click(choose);
    await waitFor(() => expect(mocks.release).toHaveBeenCalledWith(false));
    expect(mocks.uploadClip).not.toHaveBeenCalled();
    mocks.confirm.mockResolvedValueOnce(true);
    fireEvent.click(choose);
    await sheet.findByText('mobile.hostedBeta.processing');
    expect(mocks.uploadClip).toHaveBeenCalledWith(
      target,
      expect.objectContaining({ uri: 'file://staged', bytes: 128 }),
      1,
      expect.anything(),
      expect.any(Function),
    );
    expect(mocks.release).toHaveBeenCalledTimes(2);
    expect(mocks.onUploading).toHaveBeenLastCalledWith(false);
    expect(sheet.queryByText('mobile.hostedBeta.play')).toBeNull();
  });

  it.each([
    ['HOSTED_BETA_ACTIVE_UPLOAD', 'activeUpload'],
    ['HOSTED_BETA_LIMIT', 'limit'],
    ['RATE_LIMITED', 'rateLimit'],
  ])('explains %s and releases an unreserved clip', async (code, message) => {
    mocks.request.mockResolvedValueOnce({ hostedBetaEnabled: true }).mockResolvedValue({ hostedBetaVideos: [] });
    mocks.confirm.mockResolvedValueOnce(true);
    mocks.uploadClip.mockRejectedValueOnce({ response: { errors: [{ extensions: { code } }] } });
    const sheet = mount();
    fireEvent.click(await sheet.findByText('mobile.hostedBeta.choose'));
    await sheet.findByText('mobile.hostedBeta.' + message);
    expect(mocks.release).toHaveBeenCalledWith(false);
    expect(mocks.onUploading).toHaveBeenLastCalledWith(false);
  });

  it('aborts in-flight work and cleans up the staged file when dismissed', async () => {
    mocks.request.mockResolvedValueOnce({ hostedBetaEnabled: true }).mockResolvedValue({ hostedBetaVideos: [] });
    mocks.confirm.mockResolvedValueOnce(true);
    mocks.uploadClip.mockImplementationOnce(() => new Promise(() => {}));
    const sheet = mount();
    fireEvent.click(await sheet.findByText('mobile.hostedBeta.choose'));
    await sheet.findByText('mobile.hostedBeta.pause');
    const signal = mocks.uploadClip.mock.calls[0][3] as AbortSignal;
    sheet.unmount();
    expect(signal.aborted).toBe(true);
    expect(mocks.release).toHaveBeenCalledWith(false);
    expect(mocks.onUploading).toHaveBeenLastCalledWith(false);
  });

  it('protects a local retry while the list still shows the empty state from before the PUT', async () => {
    let showPending: () => void = () => {};
    mocks.request
      .mockResolvedValueOnce({ hostedBetaEnabled: true })
      .mockResolvedValueOnce({ hostedBetaVideos: [] })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            showPending = () => resolve({ hostedBetaVideos: [{ ...video, status: 'UPLOADING' }] });
          }),
      );
    mocks.confirm.mockResolvedValueOnce(true);
    mocks.uploadClip.mockImplementationOnce(async (_target, clip) => {
      clip.id = video.id;
      throw new Error('Network interrupted');
    });
    const sheet = mount();
    fireEvent.click(await sheet.findByText('mobile.hostedBeta.choose'));
    await sheet.findByText('mobile.hostedBeta.uploadError');
    expect(sheet.queryByText('mobile.hostedBeta.choose')).toBeNull();
    expect(mocks.release).not.toHaveBeenCalled();
    act(showPending);
    await sheet.findByText('mobile.hostedBeta.resume');
  });

  it('offers deletion only for the all-climb inventory and confirms with the clip details', async () => {
    mocks.request
      .mockResolvedValueOnce({ hostedBetaEnabled: true })
      .mockResolvedValueOnce({ hostedBetaVideos: [] })
      .mockResolvedValueOnce({ myHostedBetaVideos: [video] })
      .mockResolvedValueOnce({ deleteHostedBetaVideo: true })
      .mockResolvedValueOnce({ myHostedBetaVideos: [] });
    const sheet = mount();
    await sheet.findByText('mobile.hostedBeta.choose');
    fireEvent.click(sheet.getByText('mobile.hostedBeta.manage'));
    const remove = await sheet.findByText('actions.delete');
    expect(mocks.request).toHaveBeenCalledWith(MY_HOSTED_BETA_VIDEOS);
    expect(sheet.queryByText('mobile.hostedBeta.play')).toBeNull();
    expect(sheet.queryByText('mobile.hostedBeta.choose')).toBeNull();
    mocks.confirm.mockResolvedValueOnce(true);
    fireEvent.click(remove);
    await sheet.findByText('mobile.hostedBeta.empty');
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        destructive: true,
        message: expect.stringContaining('35°'),
      }),
    );
    expect(mocks.request).toHaveBeenCalledWith(DELETE_HOSTED_BETA_VIDEO, { id: video.id });
  });

  it('releases the staged recording when polling confirms a lost finish response', async () => {
    mocks.request
      .mockResolvedValueOnce({ hostedBetaEnabled: true })
      .mockResolvedValueOnce({ hostedBetaVideos: [] })
      .mockResolvedValueOnce({ hostedBetaVideos: [{ ...video, status: 'PROCESSING' }] });
    mocks.confirm.mockResolvedValueOnce(true);
    mocks.uploadClip.mockImplementationOnce(async (_target, clip) => {
      clip.id = video.id;
      throw new Error('Finish response lost');
    });
    const sheet = mount();
    fireEvent.click(await sheet.findByText('mobile.hostedBeta.choose'));
    await sheet.findByText('mobile.hostedBeta.processing');
    await waitFor(() => expect(mocks.release).toHaveBeenCalledWith(false));
    expect(sheet.queryByText('mobile.hostedBeta.uploadError')).toBeNull();
  });

  it('refreshes failed playback on demand and drops the player at account switch', async () => {
    mocks.request
      .mockResolvedValueOnce({ hostedBetaEnabled: true })
      .mockResolvedValueOnce({ hostedBetaVideos: [video] })
      .mockRejectedValueOnce(new Error('expired'))
      .mockResolvedValueOnce({ hostedBetaPlayback: { url: 'https://video.example/grant/index.m3u8' } })
      .mockResolvedValue({ hostedBetaEnabled: false });
    mocks.player.mockReturnValue({ status: 'readyToPlay', addListener: () => ({ remove: vi.fn() }) });
    const sheet = mount();
    const play = await sheet.findByText('mobile.hostedBeta.play');
    expect(mocks.request).toHaveBeenCalledTimes(2);
    fireEvent.click(play);
    fireEvent.click(await sheet.findByText('mobile.betaVideos.retry'));
    await sheet.findByText('native player');
    expect(mocks.request).toHaveBeenNthCalledWith(4, HOSTED_BETA_PLAYBACK, { id: video.id });
    expect(mocks.player).toHaveBeenCalledWith(
      { uri: 'https://video.example/grant/index.m3u8', contentType: 'hls', useCaching: false },
      expect.any(Function),
    );
    act(() => {
      mocks.generation++;
      mocks.accountChanged();
    });
    expect(sheet.container.textContent).toBe('');
    expect(mocks.request).toHaveBeenLastCalledWith(HOSTED_BETA_ENABLED);
  });

  it('requires confirmation to delete abandoned clips before uploading another', async () => {
    mocks.request
      .mockResolvedValueOnce({ hostedBetaEnabled: true })
      .mockResolvedValueOnce({ hostedBetaVideos: [{ ...video, status: 'UPLOADING' }] })
      .mockResolvedValueOnce({ deleteHostedBetaVideo: true })
      .mockResolvedValueOnce({ hostedBetaVideos: [] });
    const sheet = mount();
    await sheet.findByText('mobile.hostedBeta.abandoned');
    expect(sheet.queryByText('mobile.hostedBeta.choose')).toBeNull();
    const remove = sheet.getByText('actions.delete') as HTMLButtonElement;
    fireEvent.click(remove);
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ destructive: true }));
    await waitFor(() => expect(remove.disabled).toBe(false));
    expect(mocks.request).toHaveBeenCalledTimes(2);
    mocks.confirm.mockResolvedValueOnce(true);
    fireEvent.click(remove);
    await sheet.findByText('mobile.hostedBeta.choose');
    expect(mocks.request).toHaveBeenCalledWith(DELETE_HOSTED_BETA_VIDEO, { id: video.id });
  });
});
