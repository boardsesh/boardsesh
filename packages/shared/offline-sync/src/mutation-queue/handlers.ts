import type { PendingMutation } from './queue';
import { graphqlErrorRejectsUnknownInputField } from './error-classification';

export type GraphQLFetch = <T>(
  query: string,
  variables?: Record<string, unknown>,
  options?: { offlineWriteDeliveryId?: string },
) => Promise<T>;

const MUTATIONS: Record<string, string> = {
  SaveClimb: `mutation SaveClimb($input: SaveClimbInput!) { saveClimb(input: $input) { uuid } }`,
  UpdateClimb: `mutation UpdateClimb($input: UpdateClimbInput!) { updateClimb(input: $input) { uuid } }`,
  SaveTick: `mutation SaveTick($input: SaveTickInput!) { saveTick(input: $input) { uuid } }`,
  UpdateTick: `mutation UpdateTick($uuid: ID!, $input: UpdateTickInput!) { updateTick(uuid: $uuid, input: $input) { uuid } }`,
  DeleteTick: `mutation DeleteTick($uuid: ID!) { deleteTick(uuid: $uuid) }`,
  AddFavorite: `mutation AddFavorite($input: AddFavoriteInput!) { addFavorite(input: $input) }`,
  RemoveFavorite: `mutation RemoveFavorite($input: RemoveFavoriteInput!) { removeFavorite(input: $input) }`,
  AddClimbLater: `mutation AddClimbLater($input: AddClimbLaterInput!) { addClimbLater(input: $input) }`,
  RemoveClimbLater: `mutation RemoveClimbLater($input: RemoveClimbLaterInput!) { removeClimbLater(input: $input) }`,
  CreatePlaylist: `mutation CreatePlaylist($input: CreatePlaylistInput!) { createPlaylist(input: $input) { uuid } }`,
  UpdatePlaylist: `mutation UpdatePlaylist($input: UpdatePlaylistInput!) { updatePlaylist(input: $input) { uuid } }`,
  DeletePlaylist: `mutation DeletePlaylist($playlistId: ID!) { deletePlaylist(playlistId: $playlistId) }`,
  AddClimbToPlaylist: `mutation AddClimbToPlaylist($input: AddClimbToPlaylistInput!) { addClimbToPlaylist(input: $input) { id } }`,
  RemoveClimbFromPlaylist: `mutation RemoveClimbFromPlaylist($input: RemoveClimbFromPlaylistInput!) { removeClimbFromPlaylist(input: $input) }`,
  FollowUser: `mutation FollowUser($input: FollowInput!) { followUser(input: $input) }`,
  UnfollowUser: `mutation UnfollowUser($input: FollowInput!) { unfollowUser(input: $input) }`,
  FollowSetter: `mutation FollowSetter($input: FollowSetterInput!) { followSetter(input: $input) }`,
  UnfollowSetter: `mutation UnfollowSetter($input: FollowSetterInput!) { unfollowSetter(input: $input) }`,
  FollowPlaylist: `mutation FollowPlaylist($input: FollowPlaylistInput!) { followPlaylist(input: $input) }`,
  UnfollowPlaylist: `mutation UnfollowPlaylist($input: FollowPlaylistInput!) { unfollowPlaylist(input: $input) }`,
  PinPlaylist: `mutation PinPlaylist($input: PinPlaylistInput!) { pinPlaylist(input: $input) }`,
  UnpinPlaylist: `mutation UnpinPlaylist($input: PinPlaylistInput!) { unpinPlaylist(input: $input) }`,
  SavePlaylist: `mutation SavePlaylist($input: SavePlaylistInput!) { savePlaylist(input: $input) }`,
  UnsavePlaylist: `mutation UnsavePlaylist($input: SavePlaylistInput!) { unsavePlaylist(input: $input) }`,
  RecordSessionWorkout: `mutation RecordSessionWorkout($input: RecordSessionWorkoutInput!) { recordSessionWorkout(input: $input) }`,
};

type MutationDispatch = {
  mutationName: string;
  variables: Record<string, unknown>;
};

// UpdateTickInput's exact field set (shared-schema ticks.ts). Queued payloads
// carry the camelCase GraphQL input shape, so no case mapping is needed.
// Drift is caught at typecheck time by the assertion in handlers.test.ts
// (this runtime package deliberately has no dependencies, so the type-only
// check lives with the tests).
export const UPDATE_TICK_INPUT_FIELDS = [
  'privacy',
  'boardUuid',
  'status',
  'attemptCount',
  'quality',
  'difficulty',
  'qualityEdited',
  'difficultyEdited',
  'opinionAt',
  'qualityOpinionAt',
  'opinionAngle',
  'isBenchmark',
  'comment',
  'climbedAt',
  'reportingTime',
  'angle',
] as const;

/**
 * Input fields a queued mutation may carry that the server can do without.
 *
 * A queued write can outlive the backend it was written for in one direction
 * only: the app updates over the air, and a rollback or a slow deploy can put
 * it in front of a backend that does not know a field yet. GraphQL rejects an
 * unknown input field outright, the rejection is permanent, and the write
 * dead-letters. For a tick that means a lost send.
 *
 * A field belongs here only when leaving it out gives a correct write:
 * `SaveTickInput.climbRevision` is optional, and without it the server stores
 * the version that was live when the climb was climbed (#6023). The app no
 * longer sends it, but a tick queued by an earlier bundle still carries it in
 * its stored payload and is replayed as stored, so the entry stays until no
 * such outbox row can be left. Reporting time certifies optional analytics
 * precision; the original climbedAt still saves correctly on an older server.
 */
const DROPPABLE_INPUT_FIELDS: Record<string, readonly string[]> = {
  // Older servers store the raw tick fields even if they cannot update a vote.
  SaveTick: ['climbRevision', 'reportingTime', 'qualityEdited', 'difficultyEdited', 'opinionAt', 'qualityOpinionAt'],
  UpdateTick: ['reportingTime', 'qualityEdited', 'difficultyEdited', 'opinionAt', 'qualityOpinionAt'],
};

/**
 * The same variables without the droppable fields this rejection names, or
 * null when the rejection is about something else (or nothing was dropped), in
 * which case the original error stands.
 */
function withoutRejectedInputFields(
  mutationName: string,
  variables: Record<string, unknown>,
  error: unknown,
): Record<string, unknown> | null {
  const droppable = DROPPABLE_INPUT_FIELDS[mutationName];
  const input = variables.input;
  if (!droppable || input === null || typeof input !== 'object') {
    return null;
  }
  const rejected = droppable.filter((field) => field in input && graphqlErrorRejectsUnknownInputField(error, field));
  if (rejected.length === 0) {
    return null;
  }
  const trimmedInput: Record<string, unknown> = { ...(input as Record<string, unknown>) };
  for (const field of rejected) {
    delete trimmedInput[field];
  }
  if (rejected.includes('qualityEdited') && rejected.includes('difficultyEdited')) {
    delete trimmedInput.opinionAngle;
  }
  if (rejected.includes('qualityOpinionAt') && !rejected.includes('qualityEdited')) {
    // An older server understands only one decision time. Keep the tick's
    // historical stars without casting them as a new vote at grade-edit time.
    trimmedInput.qualityEdited = false;
  }
  return { ...variables, input: trimmedInput };
}

function buildDispatch(mutation: PendingMutation): MutationDispatch {
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(mutation.payload) as Record<string, unknown>;
  } catch {
    // A corrupt payload dead-letters (no status → non-retryable), so this
    // message IS the dead-letter row's last_error — carry enough context to
    // debug it without the row in hand.
    throw new Error(
      `Corrupt queued payload for ${mutation.table_name}/${mutation.operation} (id=${mutation.id}, key=${mutation.idempotency_key}): not valid JSON`,
    );
  }

  switch (mutation.table_name) {
    case 'board_climbs':
      switch (mutation.operation) {
        case 'create':
          return { mutationName: 'SaveClimb', variables: { input: payload } };
        case 'update':
          return {
            mutationName: 'UpdateClimb',
            variables: {
              input: { ...payload, clientMutationId: mutation.idempotency_key.replace(/^climb:update:/, '') },
            },
          };
        default:
          throw new Error(`Unknown operation "${mutation.operation}" for table "${mutation.table_name}"`);
      }
    case 'boardsesh_ticks':
      switch (mutation.operation) {
        case 'create':
          return {
            mutationName: 'SaveTick',
            variables: { input: { uuid: mutation.idempotency_key, ...payload } },
          };
        case 'update': {
          // UpdateTickInput has no `uuid` field — it rides as a separate
          // variable — and GraphQL rejects unknown input fields, dead-lettering
          // the mutation. Copy only UpdateTickInput's exact field set instead
          // of spreading the payload, so stray keys (uuid, local timestamps)
          // never reach the server.
          const updateInput: Record<string, unknown> = {};
          for (const field of UPDATE_TICK_INPUT_FIELDS) {
            if (payload[field] !== undefined) {
              updateInput[field] = payload[field];
            }
          }
          // The outbox needs an angle to route local votes. Only a move
          // changes the server angle, which another device may have edited.
          if (payload.previousAngle === payload.angle) {
            delete updateInput.angle;
            if (payload.qualityEdited || payload.difficultyEdited) {
              updateInput.opinionAngle ??= payload.angle;
            }
          }
          return {
            mutationName: 'UpdateTick',
            variables: { uuid: payload.uuid, input: updateInput },
          };
        }
        case 'delete':
          return {
            mutationName: 'DeleteTick',
            variables: { uuid: payload.uuid },
          };
        default:
          throw new Error(`Unknown operation "${mutation.operation}" for table "${mutation.table_name}"`);
      }

    case 'user_favorites':
      switch (mutation.operation) {
        case 'create':
          return {
            mutationName: 'AddFavorite',
            variables: { input: payload },
          };
        case 'delete':
          return {
            mutationName: 'RemoveFavorite',
            variables: { input: payload },
          };
        default:
          throw new Error(`Unknown operation "${mutation.operation}" for table "${mutation.table_name}"`);
      }

    case 'user_climb_later':
      switch (mutation.operation) {
        case 'create':
          return {
            mutationName: 'AddClimbLater',
            variables: { input: payload },
          };
        case 'delete':
          return {
            mutationName: 'RemoveClimbLater',
            variables: { input: payload },
          };
        default:
          throw new Error(`Unknown operation "${mutation.operation}" for table "${mutation.table_name}"`);
      }

    case 'playlists':
      switch (mutation.operation) {
        case 'create':
          return {
            mutationName: 'CreatePlaylist',
            variables: { input: { uuid: mutation.idempotency_key, ...payload } },
          };
        case 'update':
          return {
            mutationName: 'UpdatePlaylist',
            variables: { input: payload },
          };
        case 'delete':
          return {
            mutationName: 'DeletePlaylist',
            variables: { playlistId: payload.uuid },
          };
        default:
          throw new Error(`Unknown operation "${mutation.operation}" for table "${mutation.table_name}"`);
      }

    case 'playlist_climbs':
      switch (mutation.operation) {
        case 'create':
          return {
            mutationName: 'AddClimbToPlaylist',
            variables: { input: payload },
          };
        case 'delete':
          return {
            mutationName: 'RemoveClimbFromPlaylist',
            variables: { input: payload },
          };
        default:
          throw new Error(`Unknown operation "${mutation.operation}" for table "${mutation.table_name}"`);
      }

    case 'user_follows':
      switch (mutation.operation) {
        case 'create':
          return {
            mutationName: 'FollowUser',
            variables: { input: { userId: payload.followingId } },
          };
        case 'delete':
          return {
            mutationName: 'UnfollowUser',
            variables: { input: { userId: payload.followingId } },
          };
        default:
          throw new Error(`Unknown operation "${mutation.operation}" for table "${mutation.table_name}"`);
      }

    case 'setter_follows':
      switch (mutation.operation) {
        case 'create':
          return {
            mutationName: 'FollowSetter',
            variables: { input: { setterUsername: payload.setterUsername } },
          };
        case 'delete':
          return {
            mutationName: 'UnfollowSetter',
            variables: { input: { setterUsername: payload.setterUsername } },
          };
        default:
          throw new Error(`Unknown operation "${mutation.operation}" for table "${mutation.table_name}"`);
      }

    case 'playlist_follows':
      switch (mutation.operation) {
        case 'create':
          return {
            mutationName: 'FollowPlaylist',
            variables: { input: { playlistUuid: payload.playlistUuid } },
          };
        case 'delete':
          return {
            mutationName: 'UnfollowPlaylist',
            variables: { input: { playlistUuid: payload.playlistUuid } },
          };
        default:
          throw new Error(`Unknown operation "${mutation.operation}" for table "${mutation.table_name}"`);
      }

    // Save (#8387) writes the same pin row, so it shares this table and the
    // server books it there too. A Save write carries `via: 'save'`: its delete
    // must run UnsavePlaylist, which also drops a follow an older app left, or
    // the playlist would stay saved. A row without the marker is a plain pin
    // write (queued by an older bundle) and keeps its pin mutations.
    case 'user_playlist_pins': {
      const viaSave = payload.via === 'save';
      switch (mutation.operation) {
        case 'create':
          return {
            mutationName: viaSave ? 'SavePlaylist' : 'PinPlaylist',
            variables: { input: { playlistUuid: payload.playlistUuid } },
          };
        case 'delete':
          return {
            mutationName: viaSave ? 'UnsavePlaylist' : 'UnpinPlaylist',
            variables: { input: { playlistUuid: payload.playlistUuid } },
          };
        default:
          throw new Error(`Unknown operation "${mutation.operation}" for table "${mutation.table_name}"`);
      }
    }

    // The workout a climber followed in a session (#6903). The payload is the
    // whole RecordSessionWorkoutInput; the server writes it only when its
    // revision beats the stored one, so a replay is a no-op.
    //
    // A bundle from before this table (only after an OTA rollback across it,
    // with a write still queued) throws `Unknown table` here: a plain Error, so
    // retryable. The row sits at the head of the outbox, and every write
    // behind it (ticks included) waits while it spends its 10 retries (about
    // two drain cycles: one cycle tries up to 7 times within a minute or so);
    // then it dead-letters and shows in Sync issues, and sign-out counts it as
    // unsent until then. An older bundle cannot be taught to skip the row. A
    // smaller budget would shorten that wait, but on this bundle it would
    // dead-letter the End write on one bad minute of resolver errors.
    case 'session_workouts':
      switch (mutation.operation) {
        case 'create':
          return {
            mutationName: 'RecordSessionWorkout',
            variables: { input: payload },
          };
        default:
          throw new Error(`Unknown operation "${mutation.operation}" for table "${mutation.table_name}"`);
      }

    default:
      throw new Error(`Unknown table "${mutation.table_name}"`);
  }
}

export async function processMutation(mutation: PendingMutation, graphqlFetch: GraphQLFetch): Promise<void> {
  const { mutationName, variables } = buildDispatch(mutation);
  const query = MUTATIONS[mutationName];
  if (!query) {
    throw new Error(`No GraphQL mutation defined for "${mutationName}"`);
  }
  const requestOptions = mutation.delivery_id ? { offlineWriteDeliveryId: mutation.delivery_id } : undefined;
  try {
    if (requestOptions) {
      await graphqlFetch(query, variables, requestOptions);
    } else {
      await graphqlFetch(query, variables);
    }
  } catch (error) {
    // One retry, without the optional field the server said it does not know.
    // Any other failure, and a failure of the retry, is thrown as it came so
    // the drainer classifies it the way it always has.
    const trimmedVariables = withoutRejectedInputFields(mutationName, variables, error);
    if (!trimmedVariables) {
      throw error;
    }
    if (requestOptions) {
      await graphqlFetch(query, trimmedVariables, requestOptions);
    } else {
      await graphqlFetch(query, trimmedVariables);
    }
  }
}
