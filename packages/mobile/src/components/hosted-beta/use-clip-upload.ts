import { useCallback, useEffect, useRef, useState } from 'react';
import { launchImageLibraryAsync } from 'expo-image-picker';
import { File } from 'expo-file-system';
import { useTranslation } from 'react-i18next';
import { useConfirm } from '../../providers/dialog-provider';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { extractGraphqlCode } from '../../lib/graphql/extract-error-message';
import { stagePickedClip } from '../../lib/temporary-share-image';
import type { PrivateBetaProps } from './PrivateBetaSection';
import { type ClipCheckpoint, isSupportedClip, uploadClip } from './upload-clip';

type Options = PrivateBetaProps & { generation: number; refresh: () => void };

export function useClipUpload({ generation, target, onUploading, refresh }: Options) {
  const { t } = useTranslation('session');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pausedId, setPausedId] = useState<string | null>(null);
  const pending = useRef<ClipCheckpoint | null>(null);
  const flight = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      flight.current?.abort();
      flight.current = null;
      pending.current?.release(false);
      pending.current = null;
      onUploading(false);
    };
  }, [onUploading]);

  const clearPending = useCallback(() => {
    pending.current?.release(false);
    pending.current = null;
    setPausedId(null);
    setError(null);
  }, []);

  function uploadError(cause: unknown) {
    switch (extractGraphqlCode(cause)) {
      case 'HOSTED_BETA_ACTIVE_UPLOAD':
        return t('mobile.hostedBeta.activeUpload');
      case 'HOSTED_BETA_LIMIT':
        return t('mobile.hostedBeta.limit');
      case 'RATE_LIMITED':
        return t('mobile.hostedBeta.rateLimit');
      default:
        return t('mobile.hostedBeta.uploadError');
    }
  }

  async function start(resumeId?: string) {
    if (flight.current || !isAuthCredentialGenerationCurrent(generation)) {
      return;
    }
    if (resumeId && resumeId !== pending.current?.id) {
      return;
    }
    const controller = new AbortController();
    let attempted = false;
    flight.current = controller;
    const active = () => flight.current === controller && isAuthCredentialGenerationCurrent(generation);
    setError(null);
    onUploading(true);
    try {
      if (!resumeId || !pending.current) {
        // The previous upload may have completed on the server after a
        // network error. Choosing a video must always open a fresh picker.
        clearPending();
        const result = await launchImageLibraryAsync({ mediaTypes: ['videos'], videoMaxDuration: 60 });
        if (result.canceled) {
          return;
        }
        const [asset] = result.assets;
        const staged = stagePickedClip(asset.uri, generation);
        if (!active()) {
          staged?.release(false);
          return;
        }
        if (!staged) {
          throw new Error('Video unavailable');
        }
        pending.current = { ...staged, bytes: 0, etags: [] };
        const bytes = new File(staged.uri).size;
        if (!isSupportedClip(asset, bytes)) {
          clearPending();
          setError(t('mobile.hostedBeta.invalid'));
          return;
        }
        pending.current.bytes = bytes;
        const accepted = await confirm({
          title: t('mobile.hostedBeta.confirmTitle'),
          message: t('mobile.hostedBeta.confirmBody'),
          confirmLabel: t('mobile.hostedBeta.upload'),
          cancelLabel: common('actions.cancel'),
        });
        if (!active()) {
          return;
        }
        if (!accepted) {
          clearPending();
          return;
        }
      }
      setProgress(0);
      attempted = true;
      await uploadClip(target, pending.current, generation, controller.signal, setProgress);
      if (active()) {
        clearPending();
      }
    } catch (cause) {
      if (active()) {
        if (pending.current?.id) {
          setPausedId(pending.current.id);
        } else {
          clearPending();
        }
        if (!controller.signal.aborted) {
          setError(uploadError(cause));
        }
      }
    } finally {
      if (active()) {
        flight.current = null;
        onUploading(false);
        setProgress(null);
        if (attempted) {
          refresh();
        }
      }
    }
  }

  return {
    start,
    pause: () => flight.current?.abort(),
    dismissError: () => setError(null),
    clearPending,
    pausedId,
    progress,
    error,
  };
}
