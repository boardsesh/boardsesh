export type RuntimeSessionUser = {
  id: string;
  username: string;
  isLeader: boolean;
  avatarUrl?: string | null;
  userId?: string | null;
  connectionState?: string | null;
};

export type RuntimeSessionState<TUser extends RuntimeSessionUser = RuntimeSessionUser> = {
  users: TUser[];
  isLeader: boolean;
  /** This connection's WebSocket connection id (the JOIN response's `clientId`). */
  clientId: string;
  /**
   * This connection's stable participant id — the key roster entries are
   * identified by. For authenticated users it's their database user UUID; for
   * anonymous users it equals `clientId` (the connection id). Roster
   * `RuntimeSessionUser.id` is this participant id, NOT the connection id, so
   * self-matching against a roster (e.g. the snapshot handler) must compare
   * against `participantId`, not `clientId` — those diverge for signed-in users.
   */
  participantId: string;
  lastConnectedBoardSerial: string | null;
  boardPath: string;
};

export type RuntimeSessionEvent<TUser extends RuntimeSessionUser = RuntimeSessionUser> =
  | { __typename: 'SessionRosterSnapshot'; users: TUser[]; boardPath?: string | null }
  | { __typename: 'UserJoined'; user: TUser }
  | { __typename: 'UserPresenceChanged'; user: TUser }
  | { __typename: 'UserLeft'; userId: string }
  | { __typename: 'LeaderChanged'; leaderId: string; leaderConnectionId?: string | null }
  | { __typename: 'WallDisconnected'; disconnectedByParticipantId?: string | null }
  | { __typename: 'SessionBoardSerialChanged'; lastConnectedBoardSerial?: string | null }
  | { __typename: 'SessionBoardPathChanged'; boardPath: string; changedByParticipantId?: string | null }
  | { __typename: 'SessionEnded'; reason?: string | null; newPath?: string | null };

export type ApplySessionRuntimeEventOptions<TUser extends RuntimeSessionUser, TEventUser extends RuntimeSessionUser> = {
  coerceUser?: (user: TEventUser) => TUser;
};

export function applySessionRuntimeEvent<
  TUser extends RuntimeSessionUser,
  TEventUser extends RuntimeSessionUser,
  TSession extends RuntimeSessionState<TUser>,
>(
  prev: TSession | null,
  event: RuntimeSessionEvent<TEventUser>,
  options: ApplySessionRuntimeEventOptions<TUser, TEventUser> = {},
): TSession | null {
  if (!prev) {
    return prev;
  }

  switch (event.__typename) {
    case 'SessionRosterSnapshot': {
      // REPLACE, not merge: this is an authoritative full roster, so members
      // who dropped while we weren't watching are gone and new members appear.
      const snapshotUsers = event.users.map((user) => coerceRuntimeUser(user, options));
      // Re-inject our own row if the snapshot was computed a beat before the
      // backend registered our JOIN — otherwise a fresh subscribe would erase us
      // from our own crew list until the next delta. Match on `participantId`,
      // NOT `clientId`: roster entries are keyed by participant id, which equals
      // the connection id only for anonymous users. Matching by `clientId` here
      // silently failed for every signed-in session (their participant id is a
      // user UUID, distinct from the connection id), so self was never found —
      // the bug this fixes (PR #3907 Codex thread).
      const selfInSnapshot = snapshotUsers.find((user) => user.id === prev.participantId);
      const selfRow = prev.users.find((user) => user.id === prev.participantId);
      const users = selfInSnapshot || !selfRow ? snapshotUsers : [...snapshotUsers, selfRow];
      // The roster is participant-scoped: for a signed-in user, upsertLocalParticipant
      // ORs leadership sticky-true across every device that participant has open, so
      // the snapshot's self row carries no connection-scoped information for that user
      // — it can't tell us whether THIS device is the leader, only whether ANY of their
      // devices is. Only trust it when this connection's participant id IS the
      // connection id (anonymous users, where participant and connection coincide);
      // otherwise leave top-level isLeader alone and let the JOIN response and
      // LeaderChanged — both genuinely connection-scoped — remain the sole authorities.
      const snapshotSpeaksForThisConnection = prev.participantId === prev.clientId;
      return {
        ...prev,
        users,
        isLeader: selfInSnapshot && snapshotSpeaksForThisConnection ? selfInSnapshot.isLeader : prev.isLeader,
        // Falsy (empty/absent) boardPath keeps the current one — a real boardPath
        // is always a non-empty route, so `||` only ever falls through on the
        // unreachable session-vanished-mid-subscribe case the seed guards.
        boardPath: event.boardPath || prev.boardPath,
      };
    }
    case 'UserJoined':
    case 'UserPresenceChanged':
      return {
        ...prev,
        users: upsertRuntimeSessionUser(prev.users, coerceRuntimeUser(event.user, options)),
      };
    case 'UserLeft':
      return { ...prev, users: prev.users.filter((user) => user.id !== event.userId) };
    case 'LeaderChanged': {
      const localEntry = prev.users.find((user) => user.id === prev.clientId);
      const isAnonymous = localEntry !== undefined && !localEntry.userId;
      const effectiveLeaderConnectionId = event.leaderConnectionId ?? (isAnonymous ? event.leaderId : null);
      return {
        ...prev,
        isLeader: effectiveLeaderConnectionId === prev.clientId,
        users: prev.users.map((user) => ({
          ...user,
          isLeader: user.id === event.leaderId,
        })),
      };
    }
    case 'SessionBoardSerialChanged':
      return { ...prev, lastConnectedBoardSerial: event.lastConnectedBoardSerial ?? null };
    case 'SessionBoardPathChanged':
      return { ...prev, boardPath: event.boardPath };
    case 'WallDisconnected':
      // Transient wall-control signal — turning the lightbulb off is handled by
      // the client UI layer, not the durable session roster. No session-state
      // change here (the current climb is intentionally preserved).
      return prev;
    case 'SessionEnded':
      return prev;
    default: {
      // Exhaustiveness guard — its value is the COMPILE-TIME trap: a new
      // RuntimeSessionEvent member that a mapper can emit but this switch doesn't
      // handle fails to typecheck here (the `never` assignment), so an unhandled
      // event can't slip through. At runtime this default just returns prev
      // unchanged — the same safe no-op both call sites already fall back to on
      // the null path — so it's belt-and-suspenders; the compile error is the
      // real protection.
      const unhandled: never = event;
      void unhandled;
      return prev;
    }
  }
}

function coerceRuntimeUser<TUser extends RuntimeSessionUser, TEventUser extends RuntimeSessionUser>(
  user: TEventUser,
  options: ApplySessionRuntimeEventOptions<TUser, TEventUser>,
): TUser {
  return options.coerceUser ? options.coerceUser(user) : (user as unknown as TUser);
}

export function upsertRuntimeSessionUser<TUser extends RuntimeSessionUser>(users: TUser[], user: TUser): TUser[] {
  const existingIndex = users.findIndex((existingUser) => existingUser.id === user.id);
  if (existingIndex === -1) {
    return [...users, user];
  }

  const nextUsers = [...users];
  nextUsers[existingIndex] = {
    ...nextUsers[existingIndex],
    ...user,
  };
  return nextUsers;
}
