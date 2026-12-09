import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CREATE_SPRAY_WALL_VERSION, PUBLISH_SPRAY_WALL_VERSION } from '@boardsesh/graphql/operations/spray-walls';
import type { SprayWallVersion } from '@boardsesh/graphql/generated/graphql';
import { Text } from '../Text';
import type { SprayHoldPersistence } from '../outline-editor/use-spray-hold-autosave';
import { useSprayWizardLeaveGuard } from './use-spray-wizard-leave-guard';
import { Button } from '../Button';
import { ActivityIndicator } from '../ActivityIndicator';
import { SprayHoldEditorScreen, confirmDiscardSprayEdits } from '../outline-editor/SprayHoldEditorScreen';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { getHttpClient } from '../../lib/graphql/client';
import {
  extractGraphqlCode,
  extractGraphqlMessage,
  isGraphqlValidationFailedError,
  sprayWallLifecycleRefusal,
  sprayWallRefusalMeansStaleWall,
} from '../../lib/graphql/extract-error-message';
import { sprayWallLifecycleMessage } from '../../lib/spray/spray-lifecycle-copy';
import {
  fetchSprayWallVersions,
  mySprayWallsQueryKey,
  sprayWallWithVersionsQueryKey,
  useDiscardSprayWallVersion,
} from '../../lib/spray/use-create-spray-wall';
import { refreshPublishedSprayClimbs } from '../../lib/spray/refresh-published-spray-climbs';
import { askBeforeRemovingUsedHolds } from '../../lib/spray/spray-hold-usage';
import { BIND_STAGE_DEADLINE_MS, withDeadline } from '../../lib/spray/post-publish-bind';
import {
  fetchSprayWallArchive,
  fetchSprayWallRenderData,
  invalidateSprayWallRenderData,
  registerRenderData,
} from '../../lib/spray/spray-wall-loader';
import {
  findRegisteredSprayWallByUuid,
  refreshSprayWall,
  sprayWallRemovalGeneration,
  sprayWallViewerGeneration,
} from '../../lib/spray/spray-wall-registry';
import {
  prepareSprayHoldDraft,
  publishSprayHoldDraft,
  SprayHoldMaintenanceError,
  type PreparedSprayHoldDraft,
  type SprayHoldMaintenanceTransport,
} from '../../lib/spray/spray-hold-maintenance';

const maintenanceTransport: SprayHoldMaintenanceTransport = {
  // The wall and, from its own query, whether it is archived. Asked fresh every
  // time: this is the gate in front of the editor and its Publish. Fail-soft
  // like every other reader of that query: an unknown answer reads as live, and
  // the server refuses a write to an archived wall anyway.
  fetchWall: async (wallUuid) => {
    const [wall, archive] = await Promise.all([
      fetchSprayWallVersions(wallUuid),
      fetchSprayWallArchive(wallUuid, { force: true }),
    ]);
    if (!wall) {
      return null;
    }
    return { ...wall, archivedAt: archive?.archivedAt ?? null };
  },
  createDraft: async (input) => {
    const response = await getHttpClient().request<{ createSprayWallVersion: SprayWallVersion }>(
      CREATE_SPRAY_WALL_VERSION,
      { input },
    );
    return response.createSprayWallVersion;
  },
  publishDraft: async (input) => {
    const response = await getHttpClient().request<{ publishSprayWallVersion: SprayWallVersion }>(
      PUBLISH_SPRAY_WALL_VERSION,
      { input },
    );
    return response.publishSprayWallVersion;
  },
};

type MaintenanceStatus = 'preparing' | 'editing' | 'publishing' | 'refreshing' | 'failed';

/**
 * A refusal that no retry can fix: the wall is archived. The screen explains it
 * and offers only the way back.
 */
function isFinalRefusal(failure: unknown): boolean {
  if (failure instanceof SprayHoldMaintenanceError) {
    return failure.reason === 'archived';
  }
  return sprayWallRefusalMeansStaleWall(sprayWallLifecycleRefusal(failure));
}

/**
 * Editing keeps the active board and visibility intact; leaving keeps its draft.
 *
 * Refuses an archived wall before any draft is opened (`prepareSprayHoldDraft`),
 * so a deep link or a sheet that rendered before the archive cannot reach the
 * editor.
 */
export function SprayWallHoldsScreen({ wallUuid, entry }: { wallUuid: string; entry?: 'climb-editor' }) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const queryClient = useQueryClient();
  const router = useRouter();
  // A param update must not repoint edits already in progress to a different wall.
  const requestedWallUuidRef = useRef(wallUuid);
  const [status, setStatus] = useState<MaintenanceStatus>('preparing');
  const [draft, setDraft] = useState<PreparedSprayHoldDraft | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [editorDirty, setEditorDirty] = useState(false);
  const [editorHandingOver, setEditorHandingOver] = useState(false);
  const [finished, setFinished] = useState(false);
  const draftRef = useRef<PreparedSprayHoldDraft | null>(null);
  const publishedRef = useRef(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(false);
  const editorDirtyRef = useRef(false);
  const editorPersistenceRef = useRef<SprayHoldPersistence | null>(null);
  const onPersistenceReady = useCallback((persistence: SprayHoldPersistence | null) => {
    editorPersistenceRef.current = persistence;
  }, []);
  const editorHandingOverRef = useRef(false);

  const returnToBoards = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/boards');
    }
  }, [router]);

  // The wall's registry entry, refreshed when the server says this device's
  // picture of the wall is out of date (archived since).
  const refreshRegisteredWall = useCallback((failure: unknown) => {
    const stale =
      failure instanceof SprayHoldMaintenanceError
        ? failure.reason === 'archived'
        : sprayWallRefusalMeansStaleWall(sprayWallLifecycleRefusal(failure));
    if (!stale) {
      return;
    }
    const registered = findRegisteredSprayWallByUuid(requestedWallUuidRef.current);
    if (registered) {
      refreshSprayWall(registered.layoutId);
    }
  }, []);

  const prepare = useCallback(async () => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setFailure(null);
    setStatus('preparing');
    try {
      const prepared = await prepareSprayHoldDraft(requestedWallUuidRef.current, maintenanceTransport);
      if (!mountedRef.current) {
        return;
      }
      draftRef.current = prepared;
      setDraft(prepared);
      setStatus('editing');
    } catch (error) {
      refreshRegisteredWall(error);
      if (!mountedRef.current) {
        return;
      }
      setFailure(error);
      setStatus('failed');
    } finally {
      busyRef.current = false;
    }
  }, [refreshRegisteredWall]);

  useEffect(() => {
    mountedRef.current = true;
    void prepare();
    return () => {
      mountedRef.current = false;
    };
  }, [prepare]);

  const publishAndRefresh = useCallback(async () => {
    const prepared = draftRef.current;
    if (!prepared || busyRef.current) {
      return;
    }
    busyRef.current = true;
    const removalGeneration = sprayWallRemovalGeneration(prepared.layoutId);
    setFailure(null);
    try {
      if (!publishedRef.current) {
        setStatus('publishing');
        await publishSprayHoldDraft(prepared, maintenanceTransport);
        // Latched before refresh: a failed reload never retries this mutation.
        publishedRef.current = true;
      }
      if (!mountedRef.current) {
        return;
      }
      setStatus('refreshing');
      // Under one ceiling, in the same order as ever. While this runs the leave
      // guard holds every way out (`busyRef`), and both awaits can sit on a
      // query whose refetch is paused offline, so without a deadline the
      // "refreshing" spinner had no end and no exit. Past it the screen fails
      // into Retry (which skips the publish, latched above) and Back.
      const { renderData: publishedRenderData, viewerGeneration } = await withDeadline(
        (async () => {
          await invalidateSprayWallRenderData(queryClient, prepared.wallUuid, prepared.layoutId);
          // Noted before the fetch: the payload says whether THIS account can
          // edit the wall, and a registration that cannot say whose answer it
          // holds is registered as "cannot edit", which would take Edit off the
          // owner's own climbs for the rest of the revalidation window.
          const viewerGeneration = sprayWallViewerGeneration();
          const renderData = await fetchSprayWallRenderData(queryClient, prepared.wallUuid, viewerGeneration);
          return { renderData, viewerGeneration };
        })(),
        BIND_STAGE_DEADLINE_MS,
        () => new Error('Published wall refresh timed out'),
      );
      // Publishing preserves the draft's number. A later published version is
      // also valid if another editor publishes while this reload is in flight.
      if (
        !publishedRenderData ||
        publishedRenderData.wall.uuid !== prepared.wallUuid ||
        publishedRenderData.versionNumber < prepared.versionNumber ||
        !registerRenderData(prepared.layoutId, publishedRenderData, undefined, viewerGeneration, removalGeneration)
      ) {
        throw new Error('Published wall refresh was unavailable');
      }
      // Started, not awaited: the wall is published and registered above, so
      // nothing left here decides whether the climber may leave. These are
      // invalidations over queries with live subscribers, and under
      // `offlineFirst` a refetch whose first try fails offline pauses its
      // retries — and this promise with them — until the app is back online.
      // None of them rejects: `invalidateQueries` never throws by default and
      // `refreshPublishedSprayClimbs` reports its own failures.
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: sprayWallWithVersionsQueryKey(prepared.wallUuid) }),
        queryClient.invalidateQueries({ queryKey: mySprayWallsQueryKey }),
        refreshPublishedSprayClimbs(queryClient, prepared.layoutId),
      ]);
      if (!mountedRef.current) {
        return;
      }
      setFinished(true);
    } catch (error) {
      refreshRegisteredWall(error);
      if (!mountedRef.current) {
        return;
      }
      setFailure(error);
      setStatus('failed');
    } finally {
      busyRef.current = false;
    }
  }, [queryClient, refreshRegisteredWall]);

  const finish = useCallback(() => {
    if (busyRef.current) {
      return Promise.resolve();
    }
    const runCommit = editorPersistenceRef.current?.runCommit;
    return runCommit ? runCommit(publishAndRefresh) : publishAndRefresh();
  }, [publishAndRefresh]);

  // An open draft this screen cannot edit: a new-photo draft the retired
  // in-place reset left. Discarding it keeps the wall and its climbs; only the
  // draft goes. Only ever on a tap.
  const discardLeftover = useDiscardSprayWallVersion(wallUuid);
  const discardLeftoverAsync = discardLeftover.mutateAsync;
  const [discardFailed, setDiscardFailed] = useState(false);
  const discardOpenDraft = useCallback(
    async (versionId: string) => {
      if (busyRef.current) {
        return;
      }
      busyRef.current = true;
      setDiscardFailed(false);
      try {
        await discardLeftoverAsync(versionId);
      } catch {
        if (mountedRef.current) {
          setDiscardFailed(true);
        }
        busyRef.current = false;
        return;
      }
      busyRef.current = false;
      if (mountedRef.current) {
        void prepare();
      }
    },
    [discardLeftoverAsync, prepare],
  );

  const onDirtyChange = useCallback((dirty: boolean) => {
    editorDirtyRef.current = dirty;
    setEditorDirty(dirty);
  }, []);
  const onHandoverChange = useCallback((handingOver: boolean) => {
    editorHandingOverRef.current = handingOver;
    setEditorHandingOver(handingOver);
  }, []);
  // A live wall's holds stay editable, published climbs or not. Before a save
  // takes off holds that published climbs use, the owner is told what it costs.
  const confirmHoldRemoval = useCallback(
    (holdIds: readonly number[]) => askBeforeRemovingUsedHolds(requestedWallUuidRef.current, holdIds, t),
    [t],
  );
  const onCommitted = useCallback(() => {
    // Publish even if this save changes no holds: a resumed draft can already
    // contain the edits to publish, so save counts do not gate completion.
    editorDirtyRef.current = false;
    setEditorDirty(false);
    void finish();
  }, [finish]);

  useSprayWizardLeaveGuard(
    (continueLeaving) => {
      if (busyRef.current || editorHandingOverRef.current) {
        return;
      }
      if (editorPersistenceRef.current) {
        if (editorPersistenceRef.current.recoveryPending) {
          continueLeaving();
          return;
        }
        void editorPersistenceRef.current
          .flush()
          .then(() => {
            if (!busyRef.current && !editorHandingOverRef.current) {
              continueLeaving();
            }
          })
          .catch(() =>
            confirmDiscardSprayEdits(
              true,
              () => {
                if (!busyRef.current && !editorHandingOverRef.current) {
                  continueLeaving();
                }
              },
              {
                title: t('sprayEditor.draft.leaveTitle'),
                message: t('sprayEditor.draft.leaveBody'),
                keep: t('sprayMaintenance.leave.stay'),
                discard: t('sprayEditor.draft.leaveAnyway'),
              },
            ),
          );
        return;
      }
      confirmDiscardSprayEdits(
        editorDirtyRef.current,
        () => {
          // A Save started while the dialog was up still owns the screen.
          if (busyRef.current || editorHandingOverRef.current) {
            return;
          }
          continueLeaving();
        },
        {
          title: t('sprayMaintenance.leave.title'),
          message: t('sprayMaintenance.leave.body'),
          keep: t('sprayMaintenance.leave.stay'),
          discard: t('sprayMaintenance.leave.discard'),
        },
      );
    },
    !finished &&
      (status === 'editing' ||
        status === 'preparing' ||
        status === 'publishing' ||
        status === 'refreshing' ||
        editorDirty ||
        editorHandingOver),
  );

  useEffect(() => {
    // Let native-stack remove its dismissal guard before requesting the pop.
    if (finished) {
      returnToBoards();
    }
  }, [finished, returnToBoards]);

  const editorNode = draft ? (
    <SprayHoldEditorScreen
      {...draft}
      hostPaused={status !== 'editing'}
      primaryLabel={entry === 'climb-editor' ? t('sprayMaintenance.publishAndReturn') : t('sprayMaintenance.publish')}
      initialMode={entry === 'climb-editor' ? 'add' : undefined}
      onPersistenceReady={onPersistenceReady}
      onCommitted={onCommitted}
      onDirtyChange={onDirtyChange}
      onHandoverChange={onHandoverChange}
      confirmHoldRemoval={confirmHoldRemoval}
    />
  ) : null;

  const graphqlMessage = extractGraphqlMessage(failure);
  const lifecycleRefusal = sprayWallLifecycleRefusal(failure);
  // Yoga input-coercion errors have no code and can include request variables.
  // Only coded backend guidance is suitable for displaying verbatim.
  const schemaOrUncodedError =
    isGraphqlValidationFailedError(failure) || (graphqlMessage !== null && extractGraphqlCode(failure) === null);
  const resolveFailureText = () => {
    if (failure instanceof SprayHoldMaintenanceError) {
      return maintenanceFailureText(failure.reason, t);
    }
    if (lifecycleRefusal) {
      return sprayWallLifecycleMessage(lifecycleRefusal, t);
    }
    if (schemaOrUncodedError) {
      return t('sprayMaintenance.temporarilyUnavailable');
    }
    const resolveMaintenanceFailureMessage = () => {
      if (draft) {
        if (publishedRef.current) {
          return t('sprayMaintenance.refreshFailed');
        } else {
          return t('sprayMaintenance.publishFailed');
        }
      } else {
        return t('sprayMaintenance.loadFailed');
      }
    };
    return graphqlMessage ?? resolveMaintenanceFailureMessage();
  };
  const failureText = resolveFailureText();
  const resolveWorkingText = () => {
    if (status === 'preparing') {
      return t('sprayMaintenance.preparing');
    }
    if (status === 'publishing') {
      return t('sprayMaintenance.publishing');
    }
    return t('sprayMaintenance.refreshing');
  };
  const workingText = resolveWorkingText();
  const leftoverVersionId =
    failure instanceof SprayHoldMaintenanceError && failure.reason === 'leftoverPhotoDraft'
      ? failure.leftoverVersionId
      : null;
  const finalRefusal = isFinalRefusal(failure);

  const renderMaintenanceRecoveryAction = () => {
    if (leftoverVersionId) {
      return (
        <Button
          title={t('sprayMaintenance.discardLeftover')}
          onPress={() => void discardOpenDraft(leftoverVersionId)}
          loading={discardLeftover.isPending}
          disabled={discardLeftover.isPending}
        />
      );
    }
    if (finalRefusal) {
      return null;
    }
    return <Button title={t('sprayMaintenance.retry')} onPress={() => void (draft ? finish() : prepare())} />;
  };
  return (
    <View style={styles.screen}>
      {editorNode ? <View style={status === 'editing' ? styles.screen : styles.hidden}>{editorNode}</View> : null}
      {status !== 'editing' ? (
        <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
          {status === 'failed' ? (
            <>
              <Text variant="headline" style={styles.message}>
                {failureText}
              </Text>
              {discardFailed ? (
                <Text variant="subheadline" style={styles.message}>
                  {t('sprayMaintenance.discardLeftoverFailed')}
                </Text>
              ) : null}
              {renderMaintenanceRecoveryAction()}
              <Button title={t('sprayWizard.back')} variant="text" onPress={returnToBoards} />
            </>
          ) : (
            <>
              <ActivityIndicator size="large" />
              <Text variant="subheadline" style={styles.message}>
                {workingText}
              </Text>
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

/** The sentence for each maintenance failure. Literal keys, for the i18n orphan check. */
function maintenanceFailureText(reason: SprayHoldMaintenanceError['reason'], t: (key: string) => string): string {
  switch (reason) {
    case 'unavailable':
      return t('sprayMaintenance.unavailable');
    case 'nothingPublished':
      return t('sprayMaintenance.nothingPublished');
    case 'archived':
      return t('sprayWallErrors.archived');
    case 'leftoverPhotoDraft':
      return t('sprayMaintenance.leftoverPhoto');
    case 'draftUnavailable':
      return t('sprayMaintenance.draftUnavailable');
  }
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  hidden: { display: 'none' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[4], padding: spacing[6] },
  message: { textAlign: 'center' },
});
