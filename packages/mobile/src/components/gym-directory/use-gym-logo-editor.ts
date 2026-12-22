import { useCallback, useRef, useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { UPDATE_GYM, type UpdateGymMutationResponse } from '@boardsesh/graphql/operations/gyms';
import { reportError } from '../../lib/error-reporting';
import { getHttpClient } from '../../lib/graphql/client';
import { invalidateGymListingQueries } from '../../lib/graphql/hooks/gym-listing-invalidation';
import { encodeGymLogo, GymLogoUploadError, uploadGymLogo } from '../../lib/gym-logo-upload';
import { useToast } from '../../providers/toast-provider';

/** What the logo row is doing: nothing, sending a new logo, or clearing it. */
export type GymLogoEditorStatus = 'idle' | 'uploading' | 'removing';

/**
 * A refusal the server explains (a file it can't read, no edit access) is the
 * climber's to fix, not a bug; report only what we can't explain.
 */
function shouldReport(error: unknown): boolean {
  return !(error instanceof GymLogoUploadError) || error.status === null || error.status >= 500;
}

/**
 * The gym editor's logo actions. Both write straight away, like the web
 * Branding tab: the upload attaches the logo in the same request, and Remove
 * saves `logoUrl: null`. Neither waits for the form's Save. Each refreshes the
 * gym's reads (this screen, the gym page, the gym finder) and stays busy until
 * the screen's own copy has come back, so the row shows the new state when the
 * spinner stops.
 */
export function useGymLogoEditor(gymUuid: string) {
  const { t } = useTranslation('boards');
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<GymLogoEditorStatus>('idle');
  // Status is render state and lags a fast double tap; the ref doesn't.
  const busyRef = useRef(false);

  const chooseLogo = useCallback(async () => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    try {
      // The library only, uncropped: the system picker needs no permission
      // (#5957), and a crop would come back as a flattened JPEG.
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 1,
      });
      const asset = result.canceled ? undefined : result.assets[0];
      if (!asset) {
        return;
      }
      setStatus('uploading');
      const image = await encodeGymLogo(asset);
      await uploadGymLogo(image, gymUuid);
      await invalidateGymListingQueries(queryClient, gymUuid);
    } catch (error) {
      if (shouldReport(error)) {
        reportError(error, { tags: { source: 'gym-logo-upload' } });
      }
      showToast(t('mobile.gymEdit.logoUploadFailed'), 'error');
    } finally {
      busyRef.current = false;
      setStatus('idle');
    }
  }, [gymUuid, queryClient, showToast, t]);

  const removeLogo = useCallback(async () => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setStatus('removing');
    try {
      await getHttpClient().request<UpdateGymMutationResponse>(UPDATE_GYM, { input: { gymUuid, logoUrl: null } });
      await invalidateGymListingQueries(queryClient, gymUuid);
    } catch {
      // The server checks edit access; any refusal reads as "try again".
      showToast(t('mobile.gymEdit.logoRemoveFailed'), 'error');
    } finally {
      busyRef.current = false;
      setStatus('idle');
    }
  }, [gymUuid, queryClient, showToast, t]);

  return { status, chooseLogo, removeLogo };
}
