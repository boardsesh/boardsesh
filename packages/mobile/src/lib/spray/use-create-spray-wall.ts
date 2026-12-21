// The mutations the add-a-wall flow makes (epic #5346, SW-09), plus the reset
// that opens the same flow on a clone of a published wall.
//
// One hook each rather than one hook for the flow, because the flow retries them
// at different granularities: a failed upload re-sends the photo against the
// wall that already exists, and a failed publish re-publishes the version that
// already exists. Bundling them would make every retry a retry of all three,
// which is how a climber tapping "Try again" three times ends up with three
// walls against a cap of ten.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CREATE_SPRAY_WALL,
  CREATE_SPRAY_WALL_VERSION,
  DELETE_SPRAY_WALL,
  DISCARD_SPRAY_WALL_VERSION,
  GET_MY_SPRAY_WALL_LIFECYCLE,
  GET_MY_SPRAY_WALLS,
  GET_SPRAY_WALL_WITH_VERSIONS,
  PUBLISH_SPRAY_WALL_VERSION,
  RESET_SPRAY_WALL,
  SET_SPRAY_WALL_RENDER_SETTINGS,
  UPDATE_SPRAY_WALL,
  UPDATE_SPRAY_WALL_DETAILS,
  type GetMySprayWallLifecycleQueryResponse,
  type SprayWallLifecycleRow,
} from '@boardsesh/graphql/operations/spray-walls';
import type {
  CreateSprayWallInput,
  CreateSprayWallVersionInput,
  SprayWall,
  SprayWallVersion,
  UpdateSprayWallInput,
} from '@boardsesh/graphql/generated/graphql';
import type { UserBoard } from '@boardsesh/shared-schema';
import { getHttpClient } from '../graphql/client';
import { invalidateGymFinderQueries } from '../graphql/hooks/directory-invalidation';
import { normalizeSprayHoldWriteError } from './spray-hold-write-error';
import type { BoardRenderDefault } from '../board-render-settings';
import { clearSprayWallPrivateCaches } from './spray-privacy-cleanup';
import { primeSprayWallLook } from './spray-wall-loader';
import type { SprayWallBackground } from './spray-wall-background';

/** The owner's wall list, invalidated the moment a wall becomes one. */
export const mySprayWallsQueryKey = ['mySprayWalls'] as const;

/**
 * The narrow lifecycle list (`GET_MY_SPRAY_WALL_LIFECYCLE`). Under the
 * `mySprayWalls` prefix on purpose: every invalidation of the owner's walls
 * reaches it too.
 */
export const mySprayWallLifecycleQueryKey = ['mySprayWalls', 'lifecycle'] as const;

/** How long the lifecycle list is taken at face value. Archiving is rare; pull to refresh asks at once. */
export const MY_SPRAY_WALL_LIFECYCLE_STALE_TIME_MS = 5 * 60 * 1000;

/** One wall with its version history, as the hold editor reads it. */
export const sprayWallWithVersionsQueryKey = (wallUuid: string | null) => ['sprayWallWithVersions', wallUuid] as const;

/**
 * The wall, with its board row typed the way the rest of the app types a board.
 *
 * codegen gives `SprayWall.board` the generated `UserBoard`, whose nullable
 * fields are `Maybe<T>` where the hand-written `UserBoard` every board surface
 * takes uses `T | undefined`. The wire values are the same; the two declarations
 * are not assignable. Narrowing here — exactly as `CreateBoardMutationResponse`
 * does for `createBoard` — keeps the cast out of the screen, which needs a real
 * `UserBoard` to hand to `useActivateBoard`.
 */
export type CreatedSprayWall = Omit<SprayWall, 'board'> & { board: UserBoard };

/**
 * The details-step fields `updateSprayWall` takes, each one sent only when it
 * changed. Null clears a gym, a location name or a point (latitude and
 * longitude always travel together). Picked from the schema's own input, so a
 * field the backend does not take fails to compile rather than as a refused
 * request.
 */
export type SprayWallDetailsUpdate = Pick<
  UpdateSprayWallInput,
  'name' | 'angle' | 'gymUuid' | 'locationName' | 'latitude' | 'longitude' | 'hideLocation' | 'isPublic' | 'isUnlisted'
>;

type CreateWallResponse = { createSprayWall: CreatedSprayWall };
type ResetWallResponse = { resetSprayWall: CreatedSprayWall };
type DiscardVersionResponse = { discardSprayWallVersion: boolean };
type MySprayWallsResponse = { mySprayWalls: SprayWall[] };
type SprayWallWithVersionsResponse = { sprayWall: CreatedSprayWall | null };
type CreateVersionResponse = { createSprayWallVersion: SprayWallVersion };
type PublishResponse = { publishSprayWallVersion: SprayWallVersion };
type UpdateWallResponse = { updateSprayWall: CreatedSprayWall };
type SetRenderSettingsResult = Pick<SprayWall, 'uuid' | 'renderSettings'>;
type SetRenderSettingsResponse = { setSprayWallRenderSettings: SetRenderSettingsResult };

/**
 * Create the wall row, its catalogue layout and its size.
 *
 * Called once per flow, BEFORE the photo is uploaded, because the upload handler
 * authorises against the wall it is for — a photograph of somebody's home is
 * never accepted without one. The wall that comes back has no version yet, so it
 * is not drawable and is not in anybody's board list until the first version
 * publishes.
 */
export function useCreateSprayWall() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateSprayWallInput): Promise<CreatedSprayWall> => {
      const response = await getHttpClient().request<CreateWallResponse>(CREATE_SPRAY_WALL, { input });
      return response.createSprayWall;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: mySprayWallsQueryKey });
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['sprayImportProgress'] });
    },
  });
}

/**
 * Start a reset: clone a published wall's settings into a new, unfinished wall.
 *
 * Owner only, and idempotent on the server: while a clone is unfinished every
 * call returns that same clone, so the wizard can call this on every open and
 * a retry after a lost response never mints a second one. The clone carries the
 * old wall's name, angle, location and look but no photo, version or hold, so
 * the wizard rejoins it at the photo step. The old wall stays live until the
 * clone's first publish archives it (`docs/product/spray-walls.md`, "Archive and reset").
 */
export function useResetSprayWall() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (wallUuid: string): Promise<CreatedSprayWall> => {
      const response = await getHttpClient().request<ResetWallResponse>(RESET_SPRAY_WALL, { input: { wallUuid } });
      return response.resetSprayWall;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: mySprayWallsQueryKey });
    },
  });
}

/**
 * Adopt an uploaded photo as the wall's draft version.
 *
 * Refused while another draft is open (`docs/product/spray-walls.md`, "One open draft
 * per wall"), which is exactly what a climber who abandoned a flow yesterday
 * will hit today — so the screen shows the server's own message rather than a
 * generic failure: it names the draft that is in the way.
 */
export function useCreateSprayWallVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateSprayWallVersionInput): Promise<SprayWallVersion> => {
      const response = await getHttpClient().request<CreateVersionResponse>(CREATE_SPRAY_WALL_VERSION, { input });
      return response.createSprayWallVersion;
    },
    onSuccess: (_version, input) => {
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['sprayImportProgress'] });
      return queryClient.invalidateQueries({
        queryKey: sprayWallWithVersionsQueryKey(input.wallUuid),
      });
    },
  });
}

/**
 * The caller's own walls, asked for once when the add-a-wall flow opens.
 *
 * Its whole job is finding an unfinished wall to offer back (`resume-draft.ts`).
 * `staleTime: 0` on purpose: a wall abandoned five minutes ago on this very
 * device must be found, and a cached list from before that is exactly what would
 * hide it and let the flow mint a second wall beside the first.
 */
export function useMySprayWalls(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: mySprayWallsQueryKey,
    queryFn: async (): Promise<SprayWall[]> => {
      const response = await getHttpClient().request<MySprayWallsResponse>(GET_MY_SPRAY_WALLS);
      return response.mySprayWalls;
    },
    enabled: options?.enabled ?? true,
    staleTime: 0,
  });
}

/**
 * The owner's walls with their archive facts and nothing that costs a presigned
 * URL: My Boards' Archived section, and the add-a-wall resume check (which must
 * not offer a reset's unfinished clone as a new wall).
 *
 * Fail-soft by construction: on a backend that does not serve the archive fields
 * this one query fails and nothing else does, after one retry; the data stays
 * undefined, which every reader takes as "no archived walls, no clones known"
 * (the resume check then asks about its one candidate directly).
 */
export function useMySprayWallLifecycle(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: mySprayWallLifecycleQueryKey,
    queryFn: async (): Promise<SprayWallLifecycleRow[]> => {
      const response = await getHttpClient().request<GetMySprayWallLifecycleQueryResponse>(GET_MY_SPRAY_WALL_LIFECYCLE);
      return response.mySprayWalls;
    },
    enabled: options?.enabled ?? true,
    staleTime: MY_SPRAY_WALL_LIFECYCLE_STALE_TIME_MS,
    // One retry, for a dropped connection; a backend without the fields fails
    // twice and stops. The resume check asks per wall when the list has nothing.
    retry: 1,
  });
}

/** One wall WITH its version history — the only query that can see an open draft. */
export async function fetchSprayWallVersions(uuid: string): Promise<CreatedSprayWall | null> {
  const response = await getHttpClient().request<SprayWallWithVersionsResponse>(GET_SPRAY_WALL_WITH_VERSIONS, {
    uuid,
  });
  return response.sprayWall;
}

/**
 * Throw away an abandoned attempt: discard its open draft, then delete the wall.
 *
 * Order matters and is stated in `startOverPlan`. Both calls are best-effort at
 * the call site — a start-over that cannot reach the server must still let the
 * climber build their wall — so this hook reports rather than blocks, and a
 * stray row is left for the SW-17 cleanup job.
 */
export function useDiscardSprayWallDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      versionId,
      wallUuid,
      layoutId,
    }: {
      versionId: string | null;
      wallUuid: string;
      layoutId: number;
    }): Promise<void> => {
      const client = getHttpClient();
      if (versionId) {
        await client.request(DISCARD_SPRAY_WALL_VERSION, { input: { versionId } });
      }
      await client.request(DELETE_SPRAY_WALL, { uuid: wallUuid });
      // Initial drafts stay registered between editor and look steps. Explicit
      // Start over deletes that wall, so withdraw its geometry and erase its
      // private caches at this boundary.
      clearSprayWallPrivateCaches(layoutId);
    },
    onSuccess: async (_result, { wallUuid }) => {
      // A draft read still in flight is disowned, not only its cached payload
      // erased: its late response must not seed the next attempt's editor.
      await queryClient.cancelQueries({ queryKey: ['sprayWallRenderData', wallUuid] });
      queryClient.removeQueries({ queryKey: ['sprayWallRenderData', wallUuid] });
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['sprayImportProgress'] });
      await queryClient.invalidateQueries({ queryKey: mySprayWallsQueryKey });
    },
  });
}

/**
 * Share a wall that was created private.
 *
 * Every wall is created private whatever the climber chose, because
 * `searchBoards` filters on `is_public` / `is_unlisted` alone and would list a
 * wall with no version, no photo and no holds as a board other people could try
 * to climb on. This is the second half: run it once the first version publishes,
 * which is the first moment there is anything to see. Idempotent, so a retry
 * after a failed board bind may run it again.
 */
export function useUpdateSprayWallVisibility() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { uuid: string; isPublic: boolean; isUnlisted: boolean }): Promise<CreatedSprayWall> => {
      const response = await getHttpClient().request<UpdateWallResponse>(UPDATE_SPRAY_WALL, { input });
      return response.updateSprayWall;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: mySprayWallsQueryKey });
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['sprayImportProgress'] });
      // A shared wall now lists on its gym.
      invalidateGymFinderQueries(queryClient);
    },
  });
}

/**
 * Save the add-a-wall wizard's details step: name, angle, gym, location and
 * visibility, in ONE `updateSprayWall` that carries only the fields that changed
 * (`useSprayWallBuilder().buildDetailsUpdate`).
 *
 * One call rather than one per field, so a save that fails fails whole and Save
 * sends the same set again. The location rides with the gym on purpose: the
 * server checks a nearby public gym against the coordinates this same call sets.
 * On a wall that has never been published the visibility is held for the first
 * publish, which applies it, so nobody is shown the wall before there is
 * something to see.
 */
export function useUpdateSprayWallDetails() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: UpdateSprayWallInput): Promise<CreatedSprayWall> => {
      const response = await getHttpClient().request<UpdateWallResponse>(UPDATE_SPRAY_WALL_DETAILS, { input });
      return response.updateSprayWall;
    },
    onSuccess: (_wall, { uuid }) => {
      void queryClient.invalidateQueries({ queryKey: mySprayWallsQueryKey });
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['sprayImportProgress'] });
      void queryClient.invalidateQueries({ queryKey: sprayWallWithVersionsQueryKey(uuid) });
      // The gym, angle or visibility may have changed, and gym rows list their walls.
      invalidateGymFinderQueries(queryClient);
    },
  });
}

/**
 * Publish the draft: the wall's holds become the generation climbers see, and
 * the wall becomes a board that can be browsed, queued and climbed on.
 *
 * Invalidates `mySprayWalls` so the wall list the owner comes back to includes
 * it without waiting for a refetch window.
 */
export function usePublishSprayWallVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (versionId: string): Promise<SprayWallVersion> => {
      try {
        const response = await getHttpClient().request<PublishResponse>(PUBLISH_SPRAY_WALL_VERSION, {
          input: { versionId, preserveClimbLinks: true },
        });
        return response.publishSprayWallVersion;
      } catch (error) {
        throw normalizeSprayHoldWriteError(error);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: mySprayWallsQueryKey });
      void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
      void queryClient.invalidateQueries({ queryKey: ['sprayImportProgress'] });
      // A first publish makes the wall listable on its gym.
      invalidateGymFinderQueries(queryClient);
    },
  });
}

/**
 * Store the wall's default look — the one a climber who never picked a render
 * mode sees on it. The add-a-wall flow's look step writes it once, before the
 * publish, so the wall's first climbers already get it.
 *
 * Idempotent (the last write wins), so a retry after a lost response is safe.
 * On success the look goes straight into the look cache and the registry, so the
 * wall draws it now rather than after the cache's window runs out.
 */
export function useSetSprayWallRenderSettings() {
  return useMutation({
    mutationFn: async ({
      uuid,
      renderSettings,
    }: {
      layoutId: number;
      uuid: string;
      // `background` only when the owner picked a generated look, or is
      // changing away from one: a backend older than generated looks validates
      // this object strictly and refuses a key it does not know.
      renderSettings: BoardRenderDefault & { background?: SprayWallBackground };
    }): Promise<SetRenderSettingsResult> => {
      const response = await getHttpClient().request<SetRenderSettingsResponse>(SET_SPRAY_WALL_RENDER_SETTINGS, {
        input: { uuid, renderSettings },
      });
      return response.setSprayWallRenderSettings;
    },
    onSuccess: (_result, { layoutId, uuid, renderSettings }) => {
      primeSprayWallLook(layoutId, uuid, renderSettings);
    },
  });
}

/**
 * Abandon a published wall's open draft, and keep the wall.
 *
 * Not `useDiscardSprayWallDraft`, which also DELETES the wall: right for an
 * add-a-wall attempt nobody finished, wrong for a live wall that carries climbs.
 * The one caller is the hold editor meeting a new-photo draft that the retired
 * in-place reset left behind; discarding it is the only way back to a wall the
 * editor can open.
 *
 * `discardSprayWallVersion` deletes the row, so the cached history drops it at
 * once rather than waiting for a refetch that can pause offline.
 */
export function useDiscardSprayWallVersion(wallUuid: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (versionId: string): Promise<boolean> => {
      const response = await getHttpClient().request<DiscardVersionResponse>(DISCARD_SPRAY_WALL_VERSION, {
        input: { versionId },
      });
      return response.discardSprayWallVersion;
    },
    onSuccess: async (_discarded, versionId) => {
      await queryClient.cancelQueries({
        queryKey: ['sprayWallRenderData', wallUuid],
        predicate: (query) => typeof query.queryKey[2] === 'number',
      });
      queryClient.removeQueries({
        queryKey: ['sprayWallRenderData', wallUuid],
        predicate: (query) => typeof query.queryKey[2] === 'number',
      });
      const versionsKey = sprayWallWithVersionsQueryKey(wallUuid);
      await queryClient.cancelQueries({ queryKey: versionsKey });
      queryClient.setQueryData<SprayWall | null>(versionsKey, (cachedWall) =>
        cachedWall?.versions
          ? { ...cachedWall, versions: cachedWall.versions.filter((version) => version.id !== versionId) }
          : cachedWall,
      );
      void queryClient.invalidateQueries({ queryKey: versionsKey });
    },
  });
}
