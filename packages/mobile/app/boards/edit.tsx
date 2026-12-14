import { useIsBoardConfigVisible } from '../../src/hooks/use-board-visibility';
import { usePrivacySettings } from '../../src/lib/graphql/hooks/use-privacy';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, View, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { toBoardName } from '@boardsesh/board-config';
import { SHARED_EVENTS, sprayWallResetStarted } from '@boardsesh/analytics';
import type { UserBoard } from '@boardsesh/shared-schema';
import {
  useBoard,
  useProfile,
  useUpdateBoard,
  useLinkBoardToGym,
  useUpdateSprayWall,
} from '../../src/lib/graphql/hooks';
import { useActiveBoard, useSetActiveBoard } from '../../src/lib/graphql/use-active-board';
import {
  extractGraphqlMessage,
  isBoardLimitError,
  isBoardRemovedByGymError,
  isDuplicateBoardError,
  isSprayWallVisibilityOwnerOnlyError,
  readDuplicateBoardError,
} from '../../src/lib/graphql/extract-error-message';
import { track } from '../../src/lib/analytics';
import { useAuth } from '../../src/providers/auth-provider';
import { hapticSelection } from '../../src/lib/haptics';
import { useBoardBuilder, type BoardBuilderSeed } from '../../src/components/board-discovery/use-board-builder';
import { lockedConfigReason } from '../../src/components/board-discovery/locked-config-reason';
import { BoardForm } from '../../src/components/board-discovery/BoardForm';
import { formatDefaultBoardName } from '../../src/components/board-discovery/board-builder-labels';
import { Text } from '../../src/components/Text';
import { Icon } from '../../src/components/Icon';
import { Button } from '../../src/components/Button';
import { ActivityIndicator } from '../../src/components/ActivityIndicator';
import { useTheme } from '../../src/providers/theme-provider';
import { spacing } from '../../src/theme/tokens';
import { sprayResetWizardHref } from '../../src/lib/spray/spray-routes';
import { confirmSprayWallReset } from '../../src/lib/spray/confirm-spray-wall-reset';
import { trackSprayEvent } from '../../src/lib/spray/spray-telemetry';
import { useSprayWallIsArchived } from '../../src/lib/spray/use-spray-wall-archive';
import { useViewerUserId } from '../../src/hooks/use-viewer-user-id';
import { viewerOwnsSprayWall } from '../../src/components/board-discovery/spray-detail-rows';
import { SprayWallBackgroundPicker } from '../../src/components/spray-wall/SprayWallBackgroundPicker';
import { SprayWallTrainingConsentRow } from '../../src/components/spray-wall/SprayWallTrainingConsentRow';
import { SprayWallLedSection } from '../../src/components/spray-wall/SprayWallLedSection';
import { useSprayWallBackgroundEditor } from '../../src/components/spray-wall/use-spray-wall-background-editor';
import { sprayArtRefusalMessageKey } from '../../src/components/spray-wall/spray-background-gate';
import { WhoCanEditBoard } from '../../src/components/report-problem/WhoCanEdit';
import { waitingReports } from '../../src/components/report-problem/report-review-model';
import { useBoardReports } from '../../src/lib/graphql/hooks/use-directory-reports';
import { useToast } from '../../src/providers/toast-provider';

export default function EditBoard() {
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const router = useRouter();
  const { boardUuid } = useLocalSearchParams<{ boardUuid?: string }>();
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();

  const { data: board, isLoading } = useBoard(boardUuid ?? null);
  const boardName = board ? toBoardName(board.boardType) : null;

  if (isLoading) {
    return (
      <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  // Missing (deleted elsewhere / stale link) or an unrenderable board type:
  // there's nothing to edit, so offer a way back rather than a broken form.
  if (!board || !boardName || !isBoardConfigVisible(board)) {
    return (
      <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
        <Icon name="error" size={40} color={systemColors.secondaryLabel} />
        <Text variant="headline" style={styles.stateTitle}>
          {t('mobile.edit.notFound')}
        </Text>
        <Button
          title={t('mobile.edit.back')}
          variant="outlined"
          onPress={() => router.back()}
          style={styles.stateButton}
        />
      </View>
    );
  }

  // The edit affordance is only shown when the viewer can edit, but a direct
  // deep-link can still land here. The server rejects the save regardless, so
  // say who can change this board and what the climber can do instead: report
  // a problem, claim the gym, or go back.
  if (!board.canEdit) {
    return (
      <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
        <WhoCanEditBoard board={board} onBack={() => router.back()} />
      </View>
    );
  }

  // Remount the form per board so the builder seeds (incl. the More-options meta,
  // which only applies via the state initialisers) from a fully-loaded board.
  return <EditBoardForm key={board.uuid} board={board} />;
}

function EditBoardForm({ board }: { board: UserBoard }) {
  const { data: privacySettings } = usePrivacySettings();
  const router = useRouter();
  // Opened from a report's "Fix the setup": a save that changes the setup
  // closes the report server-side, so the toast says the reporters hear.
  const { fromReport } = useLocalSearchParams<{ fromReport?: string }>();
  const { showToast } = useToast();
  // The reports waiting before the save, to tell afterwards whether the save
  // closed any: the server only closes `wrong_setup` reports, and only when a
  // setup field changed.
  const { data: reportsBeforeSave, refetch: refetchReports } = useBoardReports(board.uuid, fromReport === '1');
  const { isAuthenticated } = useAuth();
  const { t } = useTranslation('boards');

  const { data: profile } = useProfile({ enabled: isAuthenticated });
  const { data: activeBoard } = useActiveBoard();
  const setActiveBoard = useSetActiveBoard();
  const updateBoard = useUpdateBoard();
  const linkBoardToGym = useLinkBoardToGym();
  const updateSprayWall = useUpdateSprayWall();

  // Authorized editors (owner, or a community admin/leader for this board type —
  // the server reports this as `canEdit`) may change the config even when the
  // board has ticks: a config change reflects a real physical reconfiguration and
  // the old ticks are preserved server-side. Anyone without edit access keeps the
  // config chips locked.
  //
  // A spray wall is locked for everyone too, however much edit access they have.
  // Its config is not a choice anybody made: the layout row was created when the
  // wall was photographed, its size id IS that layout id, and its one hold set is
  // synthetic. Every climb ever set on the wall points at that
  // `(board_type, layout_id)` partition, so changing it would orphan the lot. The
  // name, gym and visibility rows stay editable — those are what this screen is
  // for on a wall — and holds and photos are changed through their own flows,
  // never here.
  //
  // The REASON travels with the lock, because the permission sentence is false
  // twice over when it is the wall's own owner reading it.
  const configLock = lockedConfigReason(board);
  const lockedConfig = configLock !== null;
  // Not read off `configLock`: that answers "why is the config locked", and it
  // says `permission` first, so a wall somebody else owns would come back
  // `permission` and this would go false on a wall. This is the board TYPE, which
  // is what decides where visibility is saved.
  const isSprayWall = toBoardName(board.boardType) === 'spray';

  // What the wall is drawn on: its photo, or a generated look. Anyone who may
  // edit the wall may change it (the same gate as its look).
  const backgroundEditor = useSprayWallBackgroundEditor({
    wallUuid: board.uuid,
    layoutId: board.layoutId,
    enabled: isSprayWall,
  });
  const saveBackground = backgroundEditor.save;
  const backgroundChanged = backgroundEditor.changed;

  // "Reset wall with a new photo" for a photo too skewed to draw a look from.
  // It is a reset like every other: the owner's alone (the server refuses
  // anyone else), never on an archived wall, and behind the same confirm as the
  // board sheet's. The owner is the profile's id, falling back to the one the
  // signed token carries, as the sheet reads it.
  const viewerUserId = useViewerUserId();
  const wallArchived = useSprayWallIsArchived(board.boardType, board.layoutId);
  const viewerOwnsWall = isSprayWall && viewerOwnsSprayWall(board, viewerUserId);
  const canResetWall = viewerOwnsWall && !wallArchived;
  const resetPendingRef = useRef(false);
  const openRetake = useCallback(() => {
    if (resetPendingRef.current) {
      return;
    }
    resetPendingRef.current = true;
    void (async () => {
      try {
        const confirmed = await confirmSprayWallReset({
          title: t('sprayResetConfirm.title'),
          body: t('sprayResetConfirm.body'),
          start: t('sprayResetConfirm.start'),
          cancel: t('sprayResetConfirm.cancel'),
        });
        if (!confirmed) {
          return;
        }
        trackSprayEvent(sprayWallResetStarted('board_edit'));
        router.push(sprayResetWizardHref(board.uuid));
      } finally {
        resetPendingRef.current = false;
      }
    })();
  }, [router, board.uuid, t]);

  const seed = useMemo<BoardBuilderSeed>(() => {
    const seedBoardName = toBoardName(board.boardType)!;
    return {
      boardName: seedBoardName,
      layoutId: board.layoutId,
      sizeId: board.sizeId,
      setIds: board.setIds,
      angle: board.angle,
      name: board.name,
      isOwned: board.isOwned,
      isPublic: board.isPublic,
      isUnlisted: board.isUnlisted,
      hideLocation: board.hideLocation,
      isAngleAdjustable: board.isAngleAdjustable,
      hasLeds: board.hasLeds,
      litByWallDevice: board.litByWallDevice,
      locationName: board.locationName ?? undefined,
      latitude: board.latitude ?? undefined,
      longitude: board.longitude ?? undefined,
      serialNumber: board.serialNumber ?? undefined,
      timerName: board.timerName ?? undefined,
      gymUuid: board.gymUuid,
      gymName: board.gymName,
    };
  }, [board]);

  const builder = useBoardBuilder(seed);

  const selectedSize = useMemo(
    () => builder.sizes.find((size) => size.id === builder.sizeId) ?? null,
    [builder.sizes, builder.sizeId],
  );
  const defaultName = useMemo(
    () =>
      formatDefaultBoardName({
        // The board OWNER's name: an admin or gym staff member editing
        // somebody's board must not rename it after themselves (#5960).
        userName: board.ownerDisplayName ?? profile?.displayName,
        boardName: builder.boardName,
        layoutName: builder.rawLayoutName,
        size: selectedSize,
      }),
    [board.ownerDisplayName, profile?.displayName, builder.boardName, builder.rawLayoutName, selectedSize],
  );

  const [submitting, setSubmitting] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);

  // `Alert.alert`'s confirm fires long after `handleUpdate` returns, so the
  // "save anyway" retry can't call `handleUpdate` from inside its own body. The
  // ref always points at the current one, and by the time the user taps,
  // `submitting` has been cleared so the retry isn't swallowed by the guard.
  const handleUpdateRef = useRef<((options?: { allowDuplicateConfig?: boolean }) => Promise<void>) | null>(null);

  const handleUpdate = useCallback(
    async (options?: { allowDuplicateConfig?: boolean }) => {
      if (submitting) {
        return;
      }
      const input = builder.buildUpdateInput(board.uuid, {
        lockedConfig,
        fallbackName: defaultName,
        currentConfig: { layoutId: board.layoutId, sizeId: board.sizeId, setIds: board.setIds },
      });
      if (!input) {
        return;
      }
      // Visibility on a wall does NOT ride `updateBoard`: the server refuses a
      // visibility change on a spray board there (SPRAY_WALL_VISIBILITY_ELSEWHERE)
      // because it is not a board-row edit — it publishes the wall's photo and
      // starts pushing its climbs into feeds, and only the owner may do it. So the
      // two flags are stripped here and sent through `updateSprayWall` below.
      // Stripping rather than leaving them alone matters: the builder seeds them
      // from the board, so an unchanged pair would still be on the wire and the
      // guard would fire on a save that changed nothing but the name.
      const nextIsPublic = builder.isPublic;
      const nextIsUnlisted = builder.isUnlisted;
      const visibilityChanged =
        !privacySettings?.enabled &&
        isSprayWall &&
        (nextIsPublic !== board.isPublic || nextIsUnlisted !== board.isUnlisted);
      if (privacySettings?.enabled) {
        delete input.hideLocation;
      }
      if (isSprayWall || privacySettings?.enabled) {
        delete input.isPublic;
        delete input.isUnlisted;
      }
      setSubmitting(true);
      setUpdateError(null);
      hapticSelection();
      try {
        const updated = await updateBoard.mutateAsync({
          ...input,
          allowDuplicateConfig: options?.allowDuplicateConfig,
        });

        // The wall's own mutation, reported on its own terms like the gym link
        // below: the name and the gym DID save, and a moderator who may edit the
        // wall but not share it should see which half was refused rather than a
        // blanket failure.
        let visibilityError: string | null = null;
        let visibilityApplied = false;
        if (visibilityChanged) {
          try {
            await updateSprayWall.mutateAsync({ uuid: board.uuid, isPublic: nextIsPublic, isUnlisted: nextIsUnlisted });
            visibilityApplied = true;
          } catch (error) {
            if (isSprayWallVisibilityOwnerOnlyError(error)) {
              visibilityError = t('mobile.sprayVisibility.ownerOnlyError');
            } else {
              visibilityError = extractGraphqlMessage(error) ?? t('mobile.sprayVisibility.updateError');
            }
          }
        }

        // The background is part of the wall's look, its own mutation again.
        // Saved whatever happened to visibility above, and its refusal is said
        // beside that one rather than swallowed by it.
        if (isSprayWall && backgroundChanged) {
          const saved = await saveBackground();
          const resolveBackgroundError = () => {
            if (saved.outcome === 'refused') {
              return t(`sprayBackground.${sprayArtRefusalMessageKey(saved.reason)}`);
            }
            if (saved.outcome === 'failed') {
              return t('sprayBackground.saveFailed');
            }
            return null;
          };
          const backgroundError = resolveBackgroundError();
          if (backgroundError) {
            visibilityError = visibilityError ? `${visibilityError} ${backgroundError}` : backgroundError;
          }
        }

        // `UpdateBoardInput` carries no gym, so a changed gym is its own mutation.
        // It can be rejected on its own terms (too far from a gym the user doesn't
        // run), so it's reported separately rather than failing the whole save.
        const nextGymUuid = builder.selectedGym?.uuid ?? null;
        let gymLinkError: string | null = null;
        let gymLinked = false;
        if (nextGymUuid !== (board.gymUuid ?? null)) {
          try {
            await linkBoardToGym.mutateAsync({ boardUuid: board.uuid, gymUuid: nextGymUuid });
            gymLinked = true;
          } catch (error) {
            // The gym's staff took this board off their listing, and only they
            // can put it back: say so in the climber's language.
            gymLinkError = isBoardRemovedByGymError(error)
              ? t('gymBoards.removedByGymError')
              : (extractGraphqlMessage(error) ?? t('mobile.gymPicker.linkError'));
          }
        }

        // The active board is a denormalised AsyncStorage copy — re-persist it so
        // the rename / angle / visibility change reaches BLE + the play drawer.
        // This runs even when the gym link failed: the rest of the edit DID save,
        // and bailing early left the stored copy stale against the server.
        //
        // The gym link is its own mutation and runs AFTER `updateBoard`, so
        // `updated` still answers with the pre-link gym, and `linkBoardToGym`
        // invalidates `['board']` / `['myBoards']` — never the `['activeBoard']`
        // snapshot, whose query is `staleTime: Infinity`. Persisting `updated`
        // unchanged therefore leaves the stored board on the old venue until the
        // user re-picks it, across relaunches: the boards tab shows the new gym
        // while the play drawer and every analytics event still name the old one.
        if (activeBoard?.uuid === updated.uuid) {
          // `updated` answers with the PRE-visibility wall too — `updateBoard` no
          // longer carries those flags on spray — so a stored copy taken straight
          // from it would keep saying "private" after the wall went public.
          await setActiveBoard({
            ...updated,
            ...(gymLinked ? { gymUuid: nextGymUuid, gymName: builder.selectedGym?.name ?? null } : {}),
            ...(visibilityApplied ? { isPublic: nextIsPublic, isUnlisted: nextIsUnlisted } : {}),
          });
        }

        if (visibilityError || gymLinkError) {
          setUpdateError(visibilityError ?? gymLinkError);
          setSubmitting(false);
          return;
        }
        if (fromReport === '1') {
          const waitingBefore = reportsBeforeSave ? waitingReports(reportsBeforeSave).length : null;
          let reportsClosed = false;
          if (waitingBefore !== null) {
            const { data: reportsAfterSave } = await refetchReports();
            reportsClosed = !!reportsAfterSave && waitingReports(reportsAfterSave).length < waitingBefore;
          }
          showToast(t(reportsClosed ? 'reportReview.fixedToast' : 'reportReview.savedToast'), 'success');
        }
        router.back();
        // Navigated away on success — leave `submitting` set (unmounting).
      } catch (error) {
        // A duplicate config is a question, not a failure: the same wall really
        // can exist twice (home and gym), so ask before refusing the edit. Not
        // BoardDuplicatePromptSheet — its "use that board instead" is a create
        // -flow escape hatch, and there is nothing to switch to when the user is
        // editing a board they already have open.
        if (isDuplicateBoardError(error)) {
          // Null whenever the editor is not the board's owner — the server
          // withholds the colliding board's name and place from gym admins and
          // moderators, so the prompt has to work without them.
          const duplicate = readDuplicateBoardError(error);
          track(SHARED_EVENTS.BoardDuplicatePrompted, {
            boardType: board.boardType,
            source: 'mobile_edit',
            hasLocation: !!input.locationName,
          });
          setSubmitting(false);
          const resolveHandleUpdate = () => {
            if (duplicate?.boardName) {
              if (duplicate.locationName) {
                return t('mobile.edit.duplicate.bodyWithLocation', {
                  name: duplicate.boardName,
                  location: duplicate.locationName,
                });
              }
              return t('mobile.edit.duplicate.body', {
                name: duplicate.boardName,
              });
            }
            return t('mobile.edit.duplicate.bodyGeneric');
          };
          Alert.alert(t('mobile.edit.duplicate.title'), resolveHandleUpdate(), [
            { text: t('mobile.edit.duplicate.keepEditing'), style: 'cancel' },
            {
              text: t('mobile.edit.duplicate.saveAnyway'),
              onPress: () => void handleUpdateRef.current?.({ allowDuplicateConfig: true }),
            },
          ]);
          return;
        }
        // Restoring a soft-deleted board while the owner is already at the
        // 50-board cap adds a live board, so the server can reject an edit the
        // same way it rejects a create. Same actionable copy as create's cap
        // message — the fix is the same (delete one you don't use) — rather
        // than the raw server message.
        if (isBoardLimitError(error)) {
          setUpdateError(t('mobile.create.limitReached'));
          setSubmitting(false);
          return;
        }
        // Covers the config-locked race and everything else the server enforces
        // authoritatively. Inline, not a toast: this is a `presentation: 'modal'`
        // route and the toast overlay draws behind it.
        setUpdateError(extractGraphqlMessage(error) ?? t('mobile.edit.updateError'));
        setSubmitting(false);
      }
    },
    [
      submitting,
      builder,
      board.uuid,
      board.gymUuid,
      board.boardType,
      board.isPublic,
      privacySettings?.enabled,
      board.isUnlisted,
      isSprayWall,
      updateSprayWall,
      board.layoutId,
      board.sizeId,
      board.setIds,
      lockedConfig,
      defaultName,
      updateBoard,
      linkBoardToGym,
      activeBoard?.uuid,
      setActiveBoard,
      router,
      t,
      backgroundChanged,
      saveBackground,
      fromReport,
      reportsBeforeSave,
      refetchReports,
      showToast,
    ],
  );
  handleUpdateRef.current = handleUpdate;

  return (
    <BoardForm
      builder={builder}
      defaultName={defaultName}
      submitting={submitting}
      errorMessage={updateError}
      onSubmit={() => void handleUpdate()}
      submitLabel={t('mobile.edit.save')}
      lockedConfig={lockedConfig}
      lockedConfigReason={configLock ?? undefined}
      currentBoardUuid={board.uuid}
      sprayLedSection={
        isSprayWall && !wallArchived ? (
          <SprayWallLedSection
            wallUuid={board.uuid}
            disabled={submitting}
            canInstall={viewerOwnsWall}
            wallName={board.name}
          />
        ) : undefined
      }
      sprayTrainingSection={viewerOwnsWall ? <SprayWallTrainingConsentRow wallUuid={board.uuid} isOwner /> : undefined}
      sprayBackgroundSection={
        isSprayWall ? (
          <SprayWallBackgroundPicker
            gate={backgroundEditor.gate}
            art={backgroundEditor.art}
            value={backgroundEditor.value}
            onChange={backgroundEditor.onChange}
            disabled={submitting}
            onRetakePhoto={canResetWall ? openRetake : undefined}
            previewSource={backgroundEditor.previewSource}
          />
        ) : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[8],
  },
  stateTitle: {
    marginTop: spacing[3],
    textAlign: 'center',
  },
  stateButton: {
    marginTop: spacing[4],
  },
});
