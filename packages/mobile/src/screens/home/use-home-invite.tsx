import { useCallback, useEffect, useState } from 'react';
import { InviteSheet } from '../../components/session-screen/InviteSheet';

/** The invite sheet Home opens from the Climbing now rail. */
export function useHomeInvite() {
  // The invite sheet for the viewer's own solo session on the rail. Mounted on
  // the first request and kept mounted; opening waits one frame so the native
  // sheet has committed before the coordinator presents it.
  const [inviteSessionId, setInviteSessionId] = useState<string | null>(null);
  const [inviteRequest, setInviteRequest] = useState(0);
  const [inviteOpen, setInviteOpen] = useState(false);
  const handleOpenInvite = useCallback((sessionId: string) => {
    setInviteSessionId(sessionId);
    setInviteRequest((request) => request + 1);
  }, []);
  useEffect(() => {
    if (inviteRequest === 0) {
      return;
    }
    const frame = requestAnimationFrame(() => setInviteOpen(true));
    return () => cancelAnimationFrame(frame);
  }, [inviteRequest]);
  const handleDismissInvite = useCallback(() => setInviteOpen(false), []);

  const inviteSheet = inviteSessionId ? (
    <InviteSheet visible={inviteOpen} onDismiss={handleDismissInvite} sessionId={inviteSessionId} />
  ) : null;

  return { handleOpenInvite, inviteSheet };
}
