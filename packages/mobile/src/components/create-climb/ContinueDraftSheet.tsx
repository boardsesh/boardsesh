import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { BoardName, Climb } from '@boardsesh/shared-schema';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { InsetGroupedList } from '../InsetGroupedList';
import { ArtRow } from '../ArtRow';
import { ART_SLOTS } from '../art-slot';
import { AppMenu } from '../AppMenu';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { formatRelativeTime } from '../../lib/format-relative-time';
import type { PhoneOnlyDraft } from '../../lib/create-climb-draft-store';
import { countHolds } from './draft-format';
import { InlineConfirmBanner } from './InlineConfirmBanner';
import type { CreateClimbBoard } from './use-create-climb-screen';

/** One row in the list: a draft in the account, or a working copy on this phone. */
export type ContinueDraftEntry = { kind: 'server'; climb: Climb } | { kind: 'phone'; draft: PhoneOnlyDraft };

type ContinueDraftSheetProps = {
  visible: boolean;
  board: CreateClimbBoard;
  serverDrafts: Climb[];
  phoneDrafts: PhoneOnlyDraft[];
  onClose: () => void;
  /** Delivered once the sheet has gone, so the editor swap never runs under it. */
  onOpen: (entry: ContinueDraftEntry) => void;
  onDeleteServerDraft: (climb: Climb) => void;
  onDeletePhoneDraft: (draft: PhoneOnlyDraft) => void;
};

function entryKey(entry: ContinueDraftEntry): string {
  return entry.kind === 'server' ? `server:${entry.climb.uuid}` : `phone:${entry.draft.boardKey}`;
}

/**
 * "Continue a draft": the climber's drafts for this board, the account's and
 * this phone's. A row opens the draft in the editor. Delete lives in each row's
 * ⋯ menu and asks inline (never a dialog: `useConfirm` raised from inside the
 * editor is invisible on Android, #4811).
 */
export function ContinueDraftSheet({
  visible,
  board,
  serverDrafts,
  phoneDrafts,
  onClose,
  onOpen,
  onDeleteServerDraft,
  onDeletePhoneDraft,
}: ContinueDraftSheetProps) {
  const { t } = useTranslation('climbs');
  const { systemColors } = useTheme();
  const pickedRef = useRef<ContinueDraftEntry | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ContinueDraftEntry | null>(null);

  const entries = useMemo<ContinueDraftEntry[]>(
    () => [
      ...phoneDrafts.map((draft) => ({ kind: 'phone' as const, draft })),
      ...serverDrafts.map((climb) => ({ kind: 'server' as const, climb })),
    ],
    [phoneDrafts, serverDrafts],
  );

  const handleOpen = useCallback(
    (entry: ContinueDraftEntry) => {
      pickedRef.current = entry;
      setPendingDelete(null);
      onClose();
    },
    [onClose],
  );
  const handleFullyDismissed = useCallback(() => {
    const picked = pickedRef.current;
    pickedRef.current = null;
    setPendingDelete(null);
    if (picked) onOpen(picked);
  }, [onOpen]);

  const confirmDelete = useCallback(() => {
    const entry = pendingDelete;
    setPendingDelete(null);
    if (!entry) return;
    if (entry.kind === 'server') onDeleteServerDraft(entry.climb);
    else onDeletePhoneDraft(entry.draft);
  }, [pendingDelete, onDeleteServerDraft, onDeletePhoneDraft]);
  const cancelDelete = useCallback(() => setPendingDelete(null), []);

  const pendingName = pendingDelete ? entryTitle(pendingDelete, t) : '';

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      onFullyDismissed={handleFullyDismissed}
      scrollable
      enablePanDownToClose
      header={
        <SheetTopBar
          title={t('mobile.create.wizard.continueDraft.title')}
          leading={{ kind: 'close', onPress: onClose }}
        />
      }
    >
      <View style={styles.body} testID="continue-draft-sheet">
        {pendingDelete ? (
          <InlineConfirmBanner
            title={t('mobile.create.wizard.continueDraft.deleteConfirmTitle', { name: pendingName })}
            message={t('mobile.create.wizard.continueDraft.deleteConfirmMessage')}
            confirmLabel={t('mobile.create.wizard.continueDraft.delete')}
            cancelLabel={t('mobile.create.wizard.continueDraft.keep')}
            onConfirm={confirmDelete}
            onCancel={cancelDelete}
          />
        ) : null}
        {entries.length === 0 ? (
          <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.empty}>
            {t('mobile.create.wizard.continueDraft.empty')}
          </Text>
        ) : (
          <InsetGroupedList separatorInset="regular">
            {entries.map((entry) => (
              <ContinueDraftRow
                key={entryKey(entry)}
                entry={entry}
                board={board}
                onOpen={handleOpen}
                onRequestDelete={setPendingDelete}
              />
            ))}
          </InsetGroupedList>
        )}
      </View>
    </ModalSheet>
  );
}

type Translate = ReturnType<typeof useTranslation>['t'];

function entryTitle(entry: ContinueDraftEntry, t: Translate): string {
  const name = entry.kind === 'server' ? entry.climb.name : entry.draft.draft.name;
  return name.trim() || t('createClimbForm.draftBadge');
}

const ContinueDraftRow = memo(function ContinueDraftRow({
  entry,
  board,
  onOpen,
  onRequestDelete,
}: {
  entry: ContinueDraftEntry;
  board: CreateClimbBoard;
  onOpen: (entry: ContinueDraftEntry) => void;
  onRequestDelete: (entry: ContinueDraftEntry) => void;
}) {
  const { t } = useTranslation('climbs');
  const { systemColors } = useTheme();
  const title = entryTitle(entry, t);
  const subtitle = useMemo(() => {
    if (entry.kind === 'server') {
      const parts = [
        t('mobile.create.drafts.holds', { count: countHolds(entry.climb.frames) }),
        formatRelativeTime(entry.climb.created_at),
      ].filter(Boolean);
      return parts.join(' · ');
    }
    return [
      t('mobile.create.wizard.continueDraft.onPhone'),
      t('mobile.create.wizard.subtitle.angle', { angle: entry.draft.angle }),
    ].join(' · ');
  }, [entry, t]);

  const menuActions = useMemo(
    () => [{ label: t('mobile.create.wizard.continueDraft.delete'), systemIcon: 'trash', destructive: true }],
    [t],
  );
  const handleMenu = useCallback(
    (index: number) => {
      if (index === 0) onRequestDelete(entry);
    },
    [entry, onRequestDelete],
  );
  const handlePress = useCallback(() => onOpen(entry), [entry, onOpen]);
  const accessibilityActions = useMemo(
    () => [{ name: 'delete', label: t('mobile.create.wizard.continueDraft.delete') }] as const,
    [t],
  );
  const handleAccessibilityAction = useCallback(
    (event: { nativeEvent: { actionName: string } }) => {
      if (event.nativeEvent.actionName === 'delete') onRequestDelete(entry);
    },
    [entry, onRequestDelete],
  );

  const art =
    entry.kind === 'server' ? (
      <ClimbListThumbnail
        frames={entry.climb.frames}
        boardName={board.boardName as BoardName}
        layoutId={board.layoutId}
        sizeId={board.sizeId}
        setIds={board.setIds}
        size={ART_SLOTS.regular}
      />
    ) : (
      <View style={[styles.phoneArt, { backgroundColor: systemColors.fill }]}>
        <Icon name="edit" size={22} color={systemColors.secondaryLabel} />
      </View>
    );

  return (
    <ArtRow
      testID={`continue-draft-row-${entryKey(entry)}`}
      art={art}
      artSize="regular"
      title={title}
      subtitle={subtitle}
      onPress={handlePress}
      onLongPress={() => onRequestDelete(entry)}
      longPressAccessibilityLabel={t('mobile.create.wizard.continueDraft.delete')}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={handleAccessibilityAction}
      accessory={
        <AppMenu
          iconName="more"
          actions={menuActions}
          onSelectIndex={handleMenu}
          accessibilityLabel={t('mobile.create.wizard.continueDraft.more', { name: title })}
        />
      }
    />
  );
});

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[4],
    gap: spacing[3],
  },
  empty: {
    textAlign: 'center',
    paddingVertical: spacing[6],
  },
  phoneArt: {
    width: ART_SLOTS.regular.width,
    height: ART_SLOTS.regular.height,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
