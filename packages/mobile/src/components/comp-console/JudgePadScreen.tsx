import { useCallback, useMemo, useState } from 'react';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { CompLiveCategory } from '@boardsesh/graphql/operations/comp-live';
import { useHeaderActions } from '../../hooks/use-header-actions';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { consoleControls } from '../../lib/comps/comp-console-model';
import type { JudgePadModel, PadEntrant, PadTapRow } from '../../lib/comps/comp-judge-pad-model';
import { useCompControl } from '../../lib/comps/use-comp-control';
import { useJudgePad } from '../../lib/comps/use-judge-pad';
import { CompHeaderAction } from '../comp-setup/CompHeaderAction';
import { CompSetupScreenState } from '../comp-setup/CompSetupScreenState';
import { confirmCompAction } from '../comp-setup/comp-confirm';
import { useCompSetupScreen } from '../comp-setup/use-comp-setup-screen';
import { padName } from './judge-pad-copy';
import { JudgePadView, type PadUndoNotice } from './JudgePadView';
import { confirmControlMove } from './comp-control-confirm';

/**
 * The judge pad route (epic #8916, slice 6): opened from the console or the
 * comp's setup, with `compUuid` and optionally `categoryUuid` (without one it
 * follows the category that is running). Close leads the top bar; a host also
 * gets Next climb trailing. Swipe-back is off so a judge's hurried thumb at
 * the edge never leaves the pad mid-go.
 */
export default function JudgePadScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const screenOptions = useStackScreenOptions();
  const pad = useJudgePad(screen.params.compUuid ?? null, screen.params.categoryUuid ?? null, {
    enabled: screen.enabled,
  });
  const { router } = screen;
  const close = useCallback(() => router.back(), [router]);
  useHeaderActions({ leading: { kind: 'close', onPress: close, accessibilityLabel: t('pad.close') } });

  const title = pad.model?.categoryName ?? t('pad.title');
  return (
    <>
      <Stack.Screen
        options={{ ...screenOptions, title, headerShown: true, headerBackVisible: false, gestureEnabled: false }}
      />
      {pad.model ? (
        <JudgePad pad={pad} model={pad.model} isHost={screen.isHost} compUuid={screen.params.compUuid ?? null} />
      ) : (
        <CompSetupScreenState
          loading={screen.enabled && (pad.isWaiting || screen.query.isLoading)}
          failed={screen.query.isError}
          onRetry={() => void screen.query.refetch()}
        />
      )}
    </>
  );
}

function JudgePad({
  pad,
  model,
  isHost,
  compUuid,
}: {
  pad: ReturnType<typeof useJudgePad>;
  model: JudgePadModel;
  isHost: boolean;
  compUuid: string | null;
}) {
  const { t } = useTranslation('comps');
  const { actions, snapshot, applySnapshot } = pad;
  const [undoNotice, setUndoNotice] = useState<PadUndoNotice | null>(null);
  const control = useCompControl(compUuid, applySnapshot);

  const showUndo = useCallback((tapId: string | null, message: string) => {
    if (tapId) {
      setUndoNotice({ tapId, message, nonce: Date.now() });
    }
  }, []);
  const upNow = model.upNow;
  const upNowName = upNow ? padName(t, upNow) : '';
  const onFell = useCallback(
    () => showUndo(actions.score('fall'), t('pad.tapped.fall', { name: upNowName })),
    [actions, showUndo, t, upNowName],
  );
  const onSent = useCallback(
    () => showUndo(actions.score('top'), t('pad.tapped.top', { name: upNowName })),
    [actions, showUndo, t, upNowName],
  );
  const withdraw = useCallback(
    async (entrant: PadEntrant) => {
      const name = padName(t, entrant);
      const confirmed = await confirmCompAction({
        title: t('pad.withdrawTitle', { name }),
        body: t('pad.withdrawBody'),
        confirm: t('pad.withdrawConfirm'),
        cancel: t('pad.keep'),
        destructive: true,
      });
      if (confirmed) {
        showUndo(actions.withdraw(entrant.entrantUuid), t('pad.tapped.withdraw', { name }));
      }
    },
    [actions, showUndo, t],
  );
  const onWithdraw = useCallback((entrant: PadEntrant) => void withdraw(entrant), [withdraw]);
  const onUndoTap = useCallback(
    (row: PadTapRow) => {
      actions.undo(row.id);
      setUndoNotice((current) => (current?.tapId === row.id ? null : current));
    },
    [actions],
  );
  // The snackbar only voids the tap it names while that tap is still the one an
  // Undo would void: a later tap (here or on another phone) moved it on.
  const visibleNotice = undoNotice && undoNotice.tapId === model.lastUndoableEventId ? undoNotice : null;
  const onUndoNotice = useCallback(() => {
    if (visibleNotice) {
      actions.undo(visibleNotice.tapId);
    }
    setUndoNotice(null);
  }, [actions, visibleNotice]);
  const onDismissUndo = useCallback(() => setUndoNotice(null), []);
  const discard = useCallback(async () => {
    const confirmed = await confirmCompAction({
      title: t('pad.discardTitle'),
      // Taps that left the phone may have counted without an answer: re-tapping
      // them would count those goes twice.
      body: pad.waitingSent ? t('pad.discardBodySent') : t('pad.discardBody'),
      confirm: t('pad.discardConfirm'),
      cancel: t('pad.keep'),
      destructive: true,
    });
    if (confirmed) {
      actions.discardWaiting();
    }
  }, [actions, t, pad.waitingSent]);
  const onDiscard = useCallback(() => void discard(), [discard]);

  // The server's own view of the category, not the optimistic one: a control
  // move names the revision the server last sent.
  const liveCategory: CompLiveCategory | null = useMemo(
    () => snapshot?.categories.find((category) => category.categoryUuid === model.categoryUuid) ?? null,
    [snapshot, model.categoryUuid],
  );
  const canAdvance =
    isHost &&
    liveCategory !== null &&
    consoleControls({
      status: liveCategory.status,
      liveRung: liveCategory.liveRung ?? null,
      anotherCategoryRunning: false,
      compIsDraft: false,
      spareAvailable: false,
    }).includes('advanceCompRung');
  const advance = useCallback(async () => {
    if (!liveCategory || !(await confirmControlMove(t, 'advanceCompRung', liveCategory, model.categoryName))) {
      return;
    }
    await control.run('advanceCompRung', liveCategory);
  }, [liveCategory, t, model.categoryName, control]);

  let controlNotice: string | null = null;
  if (control.notice) {
    controlNotice = control.notice.kind === 'conflict' ? t('console.conflict') : control.notice.message;
  }
  return (
    <>
      {canAdvance ? (
        <CompHeaderAction
          kind="forward"
          label={t('pad.next')}
          onPress={() => void advance()}
          loading={control.pending?.move === 'advanceCompRung'}
          // Taps still waiting would be turned down once the climb moves on.
          disabled={pad.waitingCount > 0}
          prominent={model.hostPrompt === 'next_rung'}
        />
      ) : null}
      <JudgePadView
        model={model}
        waitingCount={pad.waitingCount}
        blocked={pad.blocked}
        signedIn={pad.signedIn}
        undoNotice={visibleNotice}
        controlNotice={controlNotice}
        onFell={onFell}
        onSent={onSent}
        onWithdraw={onWithdraw}
        onUndoTap={onUndoTap}
        onUndoNotice={onUndoNotice}
        onDismissUndo={onDismissUndo}
        onDismissRefusal={actions.dismissRefusal}
        onRetry={actions.retry}
        onDiscard={onDiscard}
      />
    </>
  );
}
