// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const picker = vi.hoisted(() => ({ launchImageLibraryAsync: vi.fn() }));
const upload = vi.hoisted(() => ({ encodeGymLogo: vi.fn(), uploadGymLogo: vi.fn() }));
const request = vi.hoisted(() => vi.fn());
const invalidate = vi.hoisted(() => vi.fn());
const showToast = vi.hoisted(() => vi.fn());
const reportHandledError = vi.hoisted(() => vi.fn());
const connectivity = vi.hoisted(() => ({ effectiveOffline: false }));

vi.mock('expo-image-picker', () => picker);
vi.mock('../../../lib/gym-logo-upload', async () => {
  // The real error class, so the hook's "report or not" check sees real statuses.
  class GymLogoUploadError extends Error {
    readonly reason: string;
    readonly status: number | null;
    constructor(message: string, reason: string, status: number | null = null) {
      super(message);
      this.reason = reason;
      this.status = status;
    }
  }
  return { ...upload, GymLogoUploadError };
});
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('../../../lib/graphql/hooks/gym-listing-invalidation', () => ({ invalidateGymListingQueries: invalidate }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast }) }));
vi.mock('../../../lib/error-reporting', () => ({ reportHandledError }));
vi.mock('../../../lib/connectivity/connectivity-store', () => ({ getConnectivitySnapshot: () => connectivity }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import { GymLogoUploadError } from '../../../lib/gym-logo-upload';
import { useGymLogoEditor } from '../use-gym-logo-editor';

const GYM_UUID = '11111111-2222-3333-4444-555555555555';
const asset = { uri: 'file:///picked.png', width: 1024, height: 1024, mimeType: 'image/png', fileName: 'mark.png' };
const encoded = { uri: 'file:///cache/logo.png', name: 'logo.png', type: 'image/png' };

function renderEditor() {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  const rendered = renderHook(() => useGymLogoEditor(GYM_UUID), { wrapper });
  return { ...rendered, queryClient };
}

beforeEach(() => {
  vi.clearAllMocks();
  connectivity.effectiveOffline = false;
  picker.launchImageLibraryAsync.mockResolvedValue({ canceled: false, assets: [asset] });
  upload.encodeGymLogo.mockResolvedValue(encoded);
  upload.uploadGymLogo.mockResolvedValue('/static/gym-logos/new.png');
  invalidate.mockResolvedValue(undefined);
  request.mockResolvedValue({ updateGym: { uuid: GYM_UUID, logoUrl: null } });
});

describe('useGymLogoEditor: choose a logo', () => {
  it('opens the library only, uncropped, then encodes, uploads and refreshes the gym', async () => {
    const { result, queryClient } = renderEditor();
    await act(() => result.current.chooseLogo());

    expect(picker.launchImageLibraryAsync).toHaveBeenCalledWith({
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 1,
    });
    expect(upload.encodeGymLogo).toHaveBeenCalledWith(asset);
    expect(upload.uploadGymLogo).toHaveBeenCalledWith(encoded, GYM_UUID);
    expect(invalidate).toHaveBeenCalledWith(queryClient, GYM_UUID);
    expect(showToast).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });

  it('does nothing when the picker is cancelled', async () => {
    picker.launchImageLibraryAsync.mockResolvedValue({ canceled: true, assets: null });
    const { result } = renderEditor();
    await act(() => result.current.chooseLogo());
    expect(upload.encodeGymLogo).not.toHaveBeenCalled();
    expect(upload.uploadGymLogo).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('reads uploading while the logo goes up', async () => {
    let finishUpload: (path: string) => void = () => {};
    upload.uploadGymLogo.mockReturnValue(
      new Promise<string>((resolve) => {
        finishUpload = resolve;
      }),
    );
    const { result } = renderEditor();
    let pending: Promise<void> = Promise.resolve();
    await act(async () => {
      pending = result.current.chooseLogo();
      await Promise.resolve();
    });
    expect(result.current.status).toBe('uploading');
    await act(async () => {
      finishUpload('/static/gym-logos/new.png');
      await pending;
    });
    expect(result.current.status).toBe('idle');
  });

  it('opens the picker once when Choose is tapped twice at once', async () => {
    const { result } = renderEditor();
    await act(async () => {
      await Promise.all([result.current.chooseLogo(), result.current.chooseLogo()]);
    });
    expect(picker.launchImageLibraryAsync).toHaveBeenCalledTimes(1);
    expect(upload.uploadGymLogo).toHaveBeenCalledTimes(1);
  });

  it('says it needs a connection and opens nothing while offline', async () => {
    connectivity.effectiveOffline = true;
    const { result } = renderEditor();
    await act(() => result.current.chooseLogo());
    expect(showToast).toHaveBeenCalledWith('mobile.connectivity.needsConnection', 'error');
    expect(picker.launchImageLibraryAsync).not.toHaveBeenCalled();
    expect(upload.uploadGymLogo).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });

  it('says the upload failed after a timeout, frees the row and reports nothing', async () => {
    upload.uploadGymLogo.mockRejectedValueOnce(new GymLogoUploadError('Gym logo upload timed out', 'timeout'));
    const { result } = renderEditor();
    await act(() => result.current.chooseLogo());
    expect(showToast).toHaveBeenCalledWith('mobile.gymEdit.logoUploadFailed', 'error');
    expect(reportHandledError).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
    // The row is free again: a retry reaches the picker.
    await act(() => result.current.chooseLogo());
    expect(picker.launchImageLibraryAsync).toHaveBeenCalledTimes(2);
  });

  it('says the image is too large when the server refuses its size', async () => {
    upload.uploadGymLogo.mockRejectedValue(new GymLogoUploadError('File size must be less than 2MB', 'too_large', 400));
    const { result } = renderEditor();
    await act(() => result.current.chooseLogo());
    expect(showToast).toHaveBeenCalledWith('mobile.gymEdit.logoTooLarge', 'error');
    expect(reportHandledError).not.toHaveBeenCalled();
  });

  it('says the upload failed, without reporting a refusal the server explained', async () => {
    upload.uploadGymLogo.mockRejectedValue(new GymLogoUploadError('File is not a readable image', 'refused', 400));
    const { result } = renderEditor();
    await act(() => result.current.chooseLogo());
    expect(showToast).toHaveBeenCalledWith('mobile.gymEdit.logoUploadFailed', 'error');
    expect(reportHandledError).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });

  it('hands a server fault, an odd answer or an encoding failure to the handled-error filter', async () => {
    upload.uploadGymLogo.mockRejectedValueOnce(new GymLogoUploadError('Failed to save gym logo', 'server', 500));
    const { result } = renderEditor();
    await act(() => result.current.chooseLogo());
    upload.uploadGymLogo.mockRejectedValueOnce(new GymLogoUploadError('Gym logo upload failed', 'unexpected_answer'));
    await act(() => result.current.chooseLogo());
    const decodeFailure = new Error('decode failed');
    upload.encodeGymLogo.mockRejectedValueOnce(decodeFailure);
    await act(() => result.current.chooseLogo());
    expect(reportHandledError).toHaveBeenCalledTimes(3);
    expect(reportHandledError).toHaveBeenLastCalledWith(decodeFailure, { tags: { source: 'gym-logo-upload' } });
    expect(showToast).toHaveBeenCalledTimes(3);
  });
});

describe('useGymLogoEditor: remove the logo', () => {
  it('saves logoUrl: null and refreshes the gym', async () => {
    const { result, queryClient } = renderEditor();
    await act(() => result.current.removeLogo());
    expect(request).toHaveBeenCalledWith(expect.anything(), { input: { gymUuid: GYM_UUID, logoUrl: null } });
    expect(invalidate).toHaveBeenCalledWith(queryClient, GYM_UUID);
    expect(showToast).not.toHaveBeenCalled();
  });

  it('says it needs a connection and sends nothing while offline', async () => {
    connectivity.effectiveOffline = true;
    const { result } = renderEditor();
    await act(() => result.current.removeLogo());
    expect(showToast).toHaveBeenCalledWith('mobile.connectivity.needsConnection', 'error');
    expect(request).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });

  it('says the removal failed when the server refuses, without reporting the refusal', async () => {
    request.mockRejectedValue(
      Object.assign(new Error('Not authorized to edit this gym'), {
        response: { status: 200, errors: [{ message: 'Not authorized', extensions: { code: 'FORBIDDEN' } }] },
      }),
    );
    const { result } = renderEditor();
    await act(() => result.current.removeLogo());
    expect(showToast).toHaveBeenCalledWith('mobile.gymEdit.logoRemoveFailed', 'error');
    expect(reportHandledError).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });

  it('hands a server fault on remove to the handled-error filter', async () => {
    const serverFault = Object.assign(new Error('Internal server error'), { response: { status: 500 } });
    request.mockRejectedValue(serverFault);
    const { result } = renderEditor();
    await act(() => result.current.removeLogo());
    expect(reportHandledError).toHaveBeenCalledWith(serverFault, { tags: { source: 'gym-logo-remove' } });
    expect(showToast).toHaveBeenCalledWith('mobile.gymEdit.logoRemoveFailed', 'error');
  });
});
