import { useCallback, useEffect, useState } from 'react';
import type { PrivacyAudience, PrivacyPublicationInput } from '@boardsesh/graphql/operations/privacy';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';

/**
 * A deliberate audience choice is bound to the settings revision when made. `chosenBefore` is one from an earlier
 * visit: when the settings changed since, `revisionChanged` says so, as for a choice made here.
 */
export function usePublicationAudience(
  identity: string,
  active = true,
  chosenBefore: PrivacyPublicationInput | null = null,
) {
  const { data: settings } = usePrivacySettings();
  const [selection, setSelection] = useState(chosenBefore && { identity, publication: chosenBefore });
  useEffect(() => {
    if (!active) {
      setSelection(null);
    }
  }, [active]);
  const choice = selection?.identity === identity ? selection.publication : undefined;
  const audience: PrivacyAudience = choice?.audience ?? (settings?.isPrivate ? 'followers' : 'public');
  const chooseAudience = useCallback(
    (next: PrivacyAudience) => {
      if (!settings?.enabled) {
        return;
      }
      setSelection({ identity, publication: { audience: next, privacyRevision: settings.privacyRevision } });
    },
    [identity, settings],
  );
  return {
    enabled: settings?.enabled === true,
    isPrivate: settings?.isPrivate === true,
    revisionChanged: !!choice && !!settings && choice.privacyRevision !== settings.privacyRevision,
    audience,
    chooseAudience,
    // The server validates this revision before publishing; stale queued choices
    // can never override an account that became private on another device.
    publication: settings?.enabled ? (choice ?? { audience, privacyRevision: settings.privacyRevision }) : undefined,
  };
}
