import { AccessibleBottomSheetTextInput as BottomSheetTextInput } from '../AccessibleBottomSheetTextInput';
import { useTypographyStyles, type TypographyScale } from '../../hooks/use-typography-styles';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { ResourcePrivacyControl } from '../privacy/ResourcePrivacyControl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, type TextInputInstance } from 'react-native';

import { useTranslation } from 'react-i18next';
import { SESSION_NAME_MAX_LENGTH, SESSION_NOTES_MAX_LENGTH } from '@boardsesh/shared-schema';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { Sheet } from '../Sheet';
import { Text } from '../Text';
import { SheetTopBar } from '../SheetTopBar';
import { useTheme } from '../../providers/theme-provider';
import { useUpdateSession } from '../../lib/graphql/hooks';
import { track } from '../../lib/analytics';
import { hapticSuccess } from '../../lib/haptics';
import { spacing, borderRadius } from '../../theme/tokens';

// After a successful save the sheet shows the "Session updated" line briefly, then
// closes — long enough to register, short enough not to stall the flow.
const SAVED_CLOSE_DELAY_MS = 1200;

type SessionEditSheetProps = {
  /** Controlled visibility. */
  visible: boolean;
  /** The session being edited; null disables the save. */
  sessionId: string | null;
  /** Current server title (seeds the name field). */
  currentName?: string | null;
  /** Current server recap (seeds the recap field). */
  currentNotes?: string | null;
  /** Open with the keyboard on the name field (the Logbook's Rename). */
  focusName?: boolean;
  onClose: () => void;
};

// Normalize a field to its canonical value: a trimmed non-empty string, or null.
// Used both to detect a change and to build the mutation payload (null clears).
function normalize(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Owner-only post-hoc editing of a past session's name and recap on the detail
 * screen. Seeds both fields from the server values on each open, saves only the
 * fields that actually changed (the `updateSession` input distinguishes an
 * omitted field from an explicit null), and shows inline success / failure — a
 * toast would render behind the native sheet. The mutation hook invalidates the
 * session's detail + feeds, so the screen refreshes on its own.
 */
export function SessionEditSheet({
  visible,
  sessionId,
  currentName,
  currentNotes,
  focusName = false,
  onClose,
}: SessionEditSheetProps) {
  const styles = useTypographyStyles(createStyles);
  const { t } = useTranslation('session');
  const { systemColors, brandColors } = useTheme();
  const updateSession = useUpdateSession();

  const [name, setName] = useState('');
  const [recap, setRecap] = useState('');
  const [justSaved, setJustSaved] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  // Seed both fields from the server values on each closed→open transition.
  const wasVisibleRef = useRef(false);
  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      setName(currentName ?? '');
      setRecap(currentNotes ?? '');
      setJustSaved(false);
      updateSession.reset();
    }
    wasVisibleRef.current = visible;
  }, [visible, currentName, currentNotes, updateSession]);

  useEffect(() => clearCloseTimer, [clearCloseTimer]);

  // autoFocus would fire while the sheet is still off screen, so focus once it has presented.
  const nameInputRef = useRef<TextInputInstance | null>(null);
  const handlePresented = useCallback(() => {
    if (focusName) {
      nameInputRef.current?.focus();
    }
  }, [focusName]);

  const handleChangeName = useCallback(
    (text: string) => {
      if (updateSession.isError) {
        updateSession.reset();
      }
      setName(text);
    },
    [updateSession],
  );

  const handleChangeRecap = useCallback(
    (text: string) => {
      if (updateSession.isError) {
        updateSession.reset();
      }
      setRecap(text);
    },
    [updateSession],
  );

  const handleSave = useCallback(() => {
    if (!sessionId) {
      return;
    }
    const nextName = normalize(name);
    const nextNotes = normalize(recap);
    const nameChanged = nextName !== normalize(currentName ?? '');
    const notesChanged = nextNotes !== normalize(currentNotes ?? '');

    // Nothing to persist — just dismiss.
    if (!nameChanged && !notesChanged) {
      onClose();
      return;
    }

    // Only send the fields that changed: an omitted field is left untouched
    // server-side, while an explicit null clears it.
    const input: { sessionId: string; name?: string | null; notes?: string | null } = { sessionId };
    if (nameChanged) {
      input.name = nextName;
    }
    if (notesChanged) {
      input.notes = nextNotes;
    }

    updateSession.mutate(
      { input },
      {
        onSuccess: () => {
          hapticSuccess();
          if (nameChanged) {
            track(SHARED_EVENTS.SessionRenamed, {
              source: 'session_detail',
              nameLength: nextName?.length ?? 0,
            });
          }
          setJustSaved(true);
          clearCloseTimer();
          closeTimerRef.current = setTimeout(() => {
            closeTimerRef.current = null;
            onClose();
          }, SAVED_CLOSE_DELAY_MS);
        },
      },
    );
  }, [sessionId, name, recap, currentName, currentNotes, updateSession, onClose, clearCloseTimer]);

  const header = (
    <SheetTopBar
      title={t('detail.editSession')}
      leading={{ kind: 'cancel', onPress: onClose, accessibilityLabel: t('detail.editCancel') }}
      trailing={{
        kind: 'confirm',
        label: t('detail.editSave'),
        onPress: handleSave,
        loading: updateSession.isPending,
        disabled: !sessionId || justSaved,
        prominent: true,
      }}
    />
  );

  const renderSaveFeedback = () => {
    if (justSaved) {
      return (
        <Text variant="footnote" color={brandColors.success} style={styles.feedback}>
          {t('detail.editSaved')}
        </Text>
      );
    }
    if (updateSession.isError) {
      return (
        <Text variant="footnote" color={brandColors.error} style={styles.feedback}>
          {t('detail.editSaveFailed')}
        </Text>
      );
    }
    return null;
  };
  return (
    <Sheet
      visible={visible}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      scrollable
      onClose={onClose}
      onPresented={handlePresented}
      header={header}
    >
      <View style={styles.body}>
        {sessionId ? <ResourcePrivacyControl kind="session" resourceId={sessionId} /> : null}
        <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.label}>
          {t('detail.editNameLabel')}
        </Text>
        <BottomSheetTextInput
          value={name}
          onChangeText={handleChangeName}
          placeholder={t('creation.form.sessionNamePlaceholder')}
          placeholderTextColor={systemColors.tertiaryLabel}
          maxLength={SESSION_NAME_MAX_LENGTH}
          style={[styles.input, { backgroundColor: systemColors.fill, color: systemColors.label }]}
          returnKeyType="done"
          ref={nameInputRef}
        />

        <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.label}>
          {t('detail.editRecapLabel')}
        </Text>
        <BottomSheetTextInput
          value={recap}
          onChangeText={handleChangeRecap}
          placeholder={t('summary.commentPlaceholder')}
          placeholderTextColor={systemColors.tertiaryLabel}
          maxLength={SESSION_NOTES_MAX_LENGTH}
          multiline
          style={[styles.input, styles.multiline, { backgroundColor: systemColors.fill, color: systemColors.label }]}
        />
        <Text variant="caption2" color={systemColors.secondaryLabel} style={styles.counter}>
          {t('summary.commentHelper', { count: recap.length, max: SESSION_NOTES_MAX_LENGTH })}
        </Text>

        {renderSaveFeedback()}
      </View>
    </Sheet>
  );
}

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    body: {
      paddingHorizontal: spacing[4],
      paddingTop: spacing[2],
      paddingBottom: spacing[4],
      gap: spacing[2],
    },
    label: {
      fontWeight: '600',
      marginTop: spacing[2],
    },
    input: {
      borderRadius: borderRadius.lg,
      paddingHorizontal: spacing[3],
      paddingVertical: spacing[3],
      fontSize: textStyles.callout.fontSize,
    },
    multiline: {
      minHeight: 96,
      textAlignVertical: 'top',
    },
    counter: {
      textAlign: 'right',
      marginTop: -spacing[1],
    },
    feedback: {
      marginTop: spacing[2],
    },
  });
