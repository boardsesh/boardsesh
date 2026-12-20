import { deleteSecureValue, readSecureValue, writeSecureValue } from './secure-store-io';
import { CREATED_SESSION_ID_KEY, SESSION_ID_KEY, SESSION_VISIBILITY_KEY } from './session-store-keys';
import { parseStoredSessionVisibility, serializeSessionVisibility } from './session-visibility-value';
import type { UserStorageOwner } from './user-storage-owner';

// Session identity/provenance writes share one intent-ordered lane. A delayed
// teardown must not overwrite the stored identity of a later join or start.
let sessionIdentityWriteQueue: Promise<void> = Promise.resolve();

function enqueueSessionIdentityWrite(write: () => Promise<void>): Promise<void> {
  const operation = sessionIdentityWriteQueue.then(write, write);
  sessionIdentityWriteQueue = operation.catch(() => undefined);
  return operation;
}

export async function getStoredSessionId(
  _owner?: UserStorageOwner | null,
  options?: { requireReadable?: boolean },
): Promise<string | null> {
  try {
    return await readSecureValue(SESSION_ID_KEY);
  } catch (error) {
    if (options?.requireReadable) {
      throw error;
    }
    return null;
  }
}

export async function setStoredSessionId(sessionId: string, _owner?: UserStorageOwner | null): Promise<void> {
  await enqueueSessionIdentityWrite(() => writeSecureValue(SESSION_ID_KEY, sessionId));
}

export async function clearStoredSessionId(_owner?: UserStorageOwner | null): Promise<void> {
  await enqueueSessionIdentityWrite(() => deleteSecureValue(SESSION_ID_KEY));
}

/**
 * Id of the session THIS DEVICE started (as opposed to joined). Written by
 * createSessionWithConfig, cleared at the clearSession teardown boundary.
 *
 * Device provenance is the only signal that tells the phone which started a
 * party apart from the same climber's second phone. It deliberately is NOT
 * derived from the roster: the backend keys participants by
 * `client.userId || connectionId`, so one signed-in climber on two devices
 * collapses into a single participant row — every roster-derived signal
 * (`SessionUser.isLeader`, `connectionState`, distinct-user counts) is
 * participant-scoped and structurally blind to the second device. The
 * per-connection `Session.isLeader` from the JOIN response looks like the free
 * answer but historically was not: `upsertLocalParticipant` ORs leadership
 * across a participant's connections (sticky true), and the
 * SessionRosterSnapshot handler used to re-derive our own top-level flag from
 * that participant row, so the second device was told `isLeader: true` by its
 * very first roster snapshot (#3502's follow-up, fixed for the top-level flag
 * in #3952). The roster row itself (`SessionUser.isLeader`) is still
 * participant-scoped by design and stays structurally blind to which device is
 * which — this provenance-based approach remains the right one for device-level
 * UI.
 *
 * This drives EMPHASIS ONLY — which action a confirmation sheet leads with —
 * never whether an action is available. That is what makes losing it harmless:
 * a reinstall wipes SecureStore, the creator's original phone falls back to
 * leading with Leave, and End is still one tap away. A signal that degrades
 * toward offering the destructive action would be worse than no signal at all.
 */
export async function getStoredCreatedSessionId(): Promise<string | null> {
  try {
    return await readSecureValue(CREATED_SESSION_ID_KEY);
  } catch {
    return null;
  }
}

export async function setStoredCreatedSessionId(sessionId: string): Promise<void> {
  await enqueueSessionIdentityWrite(() => writeSecureValue(CREATED_SESSION_ID_KEY, sessionId));
}

export async function clearStoredCreatedSessionId(): Promise<void> {
  await enqueueSessionIdentityWrite(() => deleteSecureValue(CREATED_SESSION_ID_KEY));
}

/**
 * The creator's last known "Show this session live" value for `sessionId`, or
 * null when this device doesn't know it. Written when this device starts a
 * session and after every save the server confirms.
 *
 * It exists because the server can't always say: the `session` query returns
 * null while the live roster is empty (right after Start, or mid-reconnect), and
 * a switch that guesses "on" then would tell the creator of a private session
 * that it is live.
 *
 * One slot keyed by session id, so it needs no teardown: a value left over from
 * an earlier session never matches the next one.
 */
export async function getStoredSessionVisibility(sessionId: string): Promise<boolean | null> {
  try {
    return parseStoredSessionVisibility(await readSecureValue(SESSION_VISIBILITY_KEY), sessionId);
  } catch {
    return null;
  }
}

export async function setStoredSessionVisibility(sessionId: string, isPublic: boolean): Promise<void> {
  await writeSecureValue(SESSION_VISIBILITY_KEY, serializeSessionVisibility(sessionId, isPublic));
}
