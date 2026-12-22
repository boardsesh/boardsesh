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
const reportError = vi.hoisted(() => vi.fn());

vi.mock('expo-image-picker', () => picker);
vi.mock('../../../lib/gym-logo-upload', async () => {
  // The real error class, so the hook's "report or not" check sees real statuses.
  class GymLogoUploadError extends Error {
    readonly status: number | null;
    constructor(message: string, status: number | null) {
      super(message);
      this.status = status;
    }
  }
  return { ...upload, GymLogoUploadError };
});
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('../../../lib/graphql/hooks/gym-listing-invalidation', () => ({ invalidateGymListingQueries: invalidate }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast }) }));
vi.mock('../../../lib/error-reporting', () => ({ reportError }));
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

  it('says the upload failed, without reporting a refusal the server explained', async () => {
    upload.uploadGymLogo.mockRejectedValue(new GymLogoUploadError('File is not a readable image', 400));
    const { result } = renderEditor();
    await act(() => result.current.chooseLogo());
    expect(showToast).toHaveBeenCalledWith('mobile.gymEdit.logoUploadFailed', 'error');
    expect(reportError).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });

  it('reports a server fault or an encoding failure', async () => {
    upload.uploadGymLogo.mockRejectedValueOnce(new GymLogoUploadError('Failed to save gym logo', 500));
    const { result } = renderEditor();
    await act(() => result.current.chooseLogo());
    upload.encodeGymLogo.mockRejectedValueOnce(new Error('decode failed'));
    await act(() => result.current.chooseLogo());
    expect(reportError).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenCalledTimes(2);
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

  it('says the removal failed when the server refuses', async () => {
    request.mockRejectedValue(new Error('FORBIDDEN'));
    const { result } = renderEditor();
    await act(() => result.current.removeLogo());
    expect(showToast).toHaveBeenCalledWith('mobile.gymEdit.logoRemoveFailed', 'error');
    expect(invalidate).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });
});
