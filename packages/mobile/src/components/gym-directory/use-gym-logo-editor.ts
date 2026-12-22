import { useCallback, useRef, useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { UPDATE_GYM, type UpdateGymMutationResponse } from '@boardsesh/graphql/operations/gyms';
import { getErrorStatus } from '@boardsesh/offline-sync/error-classification';
import { getConnectivitySnapshot } from '../../lib/connectivity/connectivity-store';
import { reportHandledError } from '../../lib/error-reporting';
import { getHttpClient } from '../../lib/graphql/client';
import { extractGraphqlCode } from '../../lib/graphql/extract-error-message';
import { invalidateGymListingQueries } from '../../lib/graphql/hooks/gym-listing-invalidation';
import { encodeGymLogo, GymLogoUploadError, uploadGymLogo } from '../../lib/gym-logo-upload';
import { useToast } from '../../providers/toast-provider';

/** What the logo row is doing: nothing, sending a new logo, or clearing it. */
export type GymLogoEditorStatus = 'idle' | 'uploading' | 'removing';

/** `updateGym` refusals the climber owns: no edit access any more, a gym that's gone, a bad input. */
const REMOVE_REFUSAL_CODES = new Set(['FORBIDDEN', 'NOT_FOUND', 'BAD_USER_INPUT']);

/**
 * A refusal the server explains (a file it can't read or that is too big, no
 * edit access) is the climber's to fix, not a bug; a timeout is the network's.
 * Only what we can't explain goes on to `reportHandledError`, which also drops
 * transport failures and the offline short-circuit.
 */
function shouldReport(error: unknown): boolean {
  if (error instanceof GymLogoUploadError) {
    return error.reason === 'server' || error.reason === 'unexpected_answer';
  }
  const code = extractGraphqlCode(error);
  if (code !== null && REMOVE_REFUSAL_CODES.has(code)) {
    return false;
  }
  const status = getErrorStatus(error);
  return status === null || status < 400 || status >= 500;
}

function reportLogoFailure(error: unknown, action: 'upload' | 'remove'): void {
  if (shouldReport(error)) {
    reportHandledError(error, { tags: { source: `gym-logo-${action}` } });
  }
}

/**
 * The gym editor's logo actions. Both write straight away, like the web
 * Branding tab: the upload attaches the logo in the same request, and Remove
 * saves `logoUrl: null`. Neither waits for the form's Save. Each refreshes the
 * gym's reads (this screen, the gym page, the gym finder) and stays busy until
 * the gym's own copy has come back, so the row shows the new state when the
 * spinner stops; the finder's lists catch up in the background.
 *
 * Both refuse up front while the app is offline: the upload is a plain REST
 * call the offline gate never sees, so it would land on the server and then
 * have its refetch refused, leaving the screen showing the old logo.
 */
export function useGymLogoEditor(gymUuid: string) {
  const { t } = useTranslation('boards');
  const { t: tCommon } = useTranslation('common');
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<GymLogoEditorStatus>('idle');
  // Status is render state and lags a fast double tap; the ref doesn't.
  const busyRef = useRef(false);

  const chooseLogo = useCallback(async () => {
    if (busyRef.current) {
      return;
    }
    if (getConnectivitySnapshot().effectiveOffline) {
      showToast(tCommon('mobile.connectivity.needsConnection'), 'error');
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
      reportLogoFailure(error, 'upload');
      const tooLarge = error instanceof GymLogoUploadError && error.reason === 'too_large';
      showToast(tooLarge ? t('mobile.gymEdit.logoTooLarge') : t('mobile.gymEdit.logoUploadFailed'), 'error');
    } finally {
      busyRef.current = false;
      setStatus('idle');
    }
  }, [gymUuid, queryClient, showToast, t, tCommon]);

  const removeLogo = useCallback(async () => {
    if (busyRef.current) {
      return;
    }
    if (getConnectivitySnapshot().effectiveOffline) {
      showToast(tCommon('mobile.connectivity.needsConnection'), 'error');
      return;
    }
    busyRef.current = true;
    setStatus('removing');
    try {
      await getHttpClient().request<UpdateGymMutationResponse>(UPDATE_GYM, { input: { gymUuid, logoUrl: null } });
      await invalidateGymListingQueries(queryClient, gymUuid);
    } catch (error) {
      // The server checks edit access; any refusal reads as "try again".
      reportLogoFailure(error, 'remove');
      showToast(t('mobile.gymEdit.logoRemoveFailed'), 'error');
    } finally {
      busyRef.current = false;
      setStatus('idle');
    }
  }, [gymUuid, queryClient, showToast, t, tCommon]);

  return { status, chooseLogo, removeLogo };
}
