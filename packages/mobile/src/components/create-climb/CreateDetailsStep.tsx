import { memo, useEffect, useMemo, useRef } from 'react';
import { Platform, ScrollView, StyleSheet, View, type TextInputInstance, type TextStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { BoardName } from '@boardsesh/shared-schema';
import { useTheme } from '../../providers/theme-provider';
import { cardCorners, spacing } from '../../theme/tokens';
import { AccessibleTextInput as TextInput } from '../AccessibleTextInput';
import { InsetGroupedList } from '../InsetGroupedList';
import { ArtRow } from '../ArtRow';
import { ART_SLOTS } from '../art-slot';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { SheetTopBar } from '../SheetTopBar';
import { SwitchRow } from '../SwitchRow';
import { Text } from '../Text';
import { useKeyboardHeight } from '../../hooks/use-keyboard-height';
import { NameRequiredHint } from './NameRequiredHint';
import { offersNoKickboardRule } from './spray-climb-rules';
import type { CreateClimbBoard } from './use-create-climb-screen';

const NAME_MAX = 80;
const DESCRIPTION_MAX = 500;

export type CreateDetailsStepProps = {
  board: CreateClimbBoard;
  /** The current frame's holds, for the preview thumbnail. */
  frames: string;
  holdCount: number;
  name: string;
  onChangeName: (next: string) => void;
  /** Bumped by the controller to pull focus into the name field (Public with no name). */
  focusNameSignal: number;
  nameMissingHint: boolean;
  nameMissingTick: number;
  description: string;
  onChangeDescription: (next: string) => void;
  noMatch: boolean;
  onChangeNoMatch: (next: boolean) => void;
  noKickboard: boolean;
  onChangeNoKickboard: (next: boolean) => void;
  campus: boolean;
  onChangeCampus: (next: boolean) => void;
  anyFeet: boolean;
  onChangeAnyFeet: (next: boolean) => void;
  /** False while the climb's MoonBoard method already forbids feet. */
  anyFeetAvailable: boolean;
  /** Back to the board. Everything typed here stays. */
  onBack: () => void;
  /** Opens the Save sheet. */
  onSave: () => void;
  saveDisabled: boolean;
  saving: boolean;
  /** Pads the top for the status bar when the editor fills the screen. */
  topInset: number;
  bottomInset: number;
};

/**
 * Step 2 of the editor: the climb's name, description and rules, under a
 * preview of the holds. Pushed over the board (which stays mounted, so ‹ comes
 * back to exactly where the climber left it). One action: Save, which opens the
 * Save sheet to pick who sees the climb.
 *
 * Grouped React Native rows rather than a SwiftUI Form: the name and
 * description fields need the app's own text inputs, and a Form cannot scroll a
 * row into view for the name hint (see swiftui-form notes in the design docs).
 */
export const CreateDetailsStep = memo(function CreateDetailsStep({
  board,
  frames,
  holdCount,
  name,
  onChangeName,
  focusNameSignal,
  nameMissingHint,
  nameMissingTick,
  description,
  onChangeDescription,
  noMatch,
  onChangeNoMatch,
  noKickboard,
  onChangeNoKickboard,
  campus,
  onChangeCampus,
  anyFeet,
  onChangeAnyFeet,
  anyFeetAvailable,
  onBack,
  onSave,
  saveDisabled,
  saving,
  topInset,
  bottomInset,
}: CreateDetailsStepProps) {
  const { t } = useTranslation('climbs');
  const { systemColors, textStyles } = useTheme();
  const nameRef = useRef<TextInputInstance>(null);
  // Android never shrinks the editor for the keyboard (edge to edge), so the
  // scroll pads by it; iOS adjusts the insets natively.
  const keyboardPad = useKeyboardHeight(Platform.OS === 'android');

  useEffect(() => {
    if (focusNameSignal > 0) {
      nameRef.current?.focus();
    }
  }, [focusNameSignal]);

  const inputStyle = useMemo<TextStyle>(
    () => ({
      backgroundColor: systemColors.fill,
      color: systemColors.label,
      ...cardCorners,
      paddingHorizontal: spacing[4],
      paddingVertical: spacing[3],
      ...textStyles.callout,
    }),
    [systemColors, textStyles],
  );

  const title = name.trim() || t('mobile.create.header.newClimb');
  const previewSubtitle = `${t('mobile.create.drafts.holds', { count: holdCount })} · ${t(
    'mobile.create.wizard.subtitle.angle',
    { angle: board.angle },
  )}`;
  const thumbnailSize = ART_SLOTS.regular;

  return (
    <View
      testID="create-details-step"
      style={[styles.root, { paddingTop: topInset, backgroundColor: systemColors.secondaryBackground }]}
    >
      <SheetTopBar
        title={t('mobile.create.wizard.detailsTitle')}
        leading={{ kind: 'back', onPress: onBack, accessibilityLabel: t('mobile.create.wizard.back') }}
        trailing={{
          label: t('mobile.create.wizard.save'),
          kind: 'forward',
          prominent: true,
          onPress: onSave,
          disabled: saveDisabled,
          loading: saving,
        }}
      />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: bottomInset + spacing[6] + keyboardPad }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
      >
        <InsetGroupedList separatorInset="regular" testID="create-details-preview">
          <ArtRow
            artSize="regular"
            art={
              <ClimbListThumbnail
                frames={frames}
                boardName={board.boardName as BoardName}
                layoutId={board.layoutId}
                sizeId={board.sizeId}
                setIds={board.setIds}
                size={thumbnailSize}
              />
            }
            title={title}
            subtitle={previewSubtitle}
          />
        </InsetGroupedList>

        <View style={styles.field}>
          <Text tone="secondary" variant="footnote">
            {t('mobile.create.wizard.name.label')}
          </Text>
          <TextInput
            ref={nameRef}
            testID="create-details-name"
            accessibilityLabel={t('mobile.create.wizard.name.label')}
            value={name}
            onChangeText={onChangeName}
            placeholder={t('mobile.create.wizard.name.placeholder')}
            placeholderTextColor={systemColors.secondaryLabel}
            maxLength={NAME_MAX}
            returnKeyType="done"
            style={inputStyle}
          />
          {nameMissingHint ? <NameRequiredHint announceKey={nameMissingTick} /> : null}
        </View>

        <View style={styles.field}>
          <Text tone="secondary" variant="footnote">
            {t('mobile.create.wizard.description.label')}
          </Text>
          <TextInput
            testID="create-details-description"
            accessibilityLabel={t('mobile.create.wizard.description.label')}
            value={description}
            onChangeText={onChangeDescription}
            placeholder={t('mobile.create.wizard.description.placeholder')}
            placeholderTextColor={systemColors.secondaryLabel}
            maxLength={DESCRIPTION_MAX}
            multiline
            style={[inputStyle, styles.multiline]}
          />
        </View>

        <View style={styles.field}>
          <Text tone="secondary" variant="footnote">
            {t('mobile.create.wizard.rules.title')}
          </Text>
          <InsetGroupedList separatorInset="gutter" testID="create-climb-rules">
            <SwitchRow
              label={t('mobile.create.settings.noMatchLabel')}
              description={t('mobile.create.wizard.rules.noMatch')}
              value={noMatch}
              onValueChange={onChangeNoMatch}
            />
            {/* A spray wall has no kickboard, so the rule has nothing to say there. */}
            {offersNoKickboardRule(board.boardName) ? (
              <SwitchRow
                label={t('mobile.create.settings.noKickboardLabel')}
                description={t('mobile.create.wizard.rules.noKickboard')}
                value={noKickboard}
                onValueChange={onChangeNoKickboard}
              />
            ) : null}
            {/* The two feet rules sit together because they answer the same
                question; the controller keeps them mutually exclusive. */}
            {anyFeetAvailable ? (
              <SwitchRow
                label={t('mobile.create.settings.anyFeetLabel')}
                description={t('mobile.create.wizard.rules.anyFeet')}
                value={anyFeet}
                onValueChange={onChangeAnyFeet}
              />
            ) : null}
            <SwitchRow
              label={t('mobile.create.settings.campusLabel')}
              description={t('mobile.create.wizard.rules.campus')}
              value={campus}
              onValueChange={onChangeCampus}
            />
          </InsetGroupedList>
        </View>

        <Text tone="secondary" variant="footnote" style={styles.footer}>
          {t('mobile.create.wizard.footer')}
        </Text>
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFill,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
    gap: spacing[6],
  },
  field: {
    gap: spacing[2],
  },
  multiline: {
    minHeight: 88,
    textAlignVertical: 'top',
  },
  footer: {
    paddingHorizontal: spacing[4],
  },
});
