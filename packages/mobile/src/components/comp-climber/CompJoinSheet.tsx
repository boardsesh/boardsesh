import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Comp, JoinCompInput } from '@boardsesh/graphql/operations';
import { firstDivisionUuid } from '../../lib/comps/comp-join-rules';
import { screenNameCounter, screenNameProblem } from '../../lib/comps/comp-screen-name';
import { useTheme } from '../../providers/theme-provider';
import { useTypographyStyles, type TypographyScale } from '../../hooks/use-typography-styles';
import { borderRadius, spacing } from '../../theme/tokens';
import { AccessibleBottomSheetTextInput as BottomSheetTextInput } from '../AccessibleBottomSheetTextInput';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { SwitchRow } from '../SwitchRow';
import { Text } from '../Text';
import { LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { CompGroup, CompMenuRow } from '../comp-setup/CompFormParts';

type CompCategory = Comp['categories'][number];

export type CompJoinSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** Categories still taking entries, in order (`joinableCategories`). */
  categories: readonly CompCategory[];
  /** A starting name: the climber's display name, cut to the limit (`suggestedScreenName`). */
  initialScreenName: string;
  onJoin: (input: JoinCompInput) => void;
  joining: boolean;
  /** The last join's failure, in words. */
  error: string | null;
};

/**
 * "I'm in": pick a category and a division, the name for the gym's screens
 * (16 characters at most) and whether it shows. One line says what joining
 * means: the judges log the climber's goes and they land in their logbook.
 * Join sits in the top bar, Cancel leading.
 */
export const CompJoinSheet = memo(function CompJoinSheet({
  visible,
  onClose,
  categories,
  initialScreenName,
  onJoin,
  joining,
  error,
}: CompJoinSheetProps) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const fieldStyles = useTypographyStyles(createFieldStyles);
  const [categoryUuid, setCategoryUuid] = useState<string | null>(categories[0]?.uuid ?? null);
  const category = categories.find((candidate) => candidate.uuid === categoryUuid) ?? categories[0];
  const divisions = useMemo(() => [...(category?.divisions ?? [])].sort((a, b) => a.position - b.position), [category]);
  const [divisionUuid, setDivisionUuid] = useState<string | null>(firstDivisionUuid(category));
  const division = divisions.find((candidate) => candidate.uuid === divisionUuid) ?? divisions[0];
  const [screenName, setScreenName] = useState(initialScreenName);
  const [nameConsent, setNameConsent] = useState(true);

  // A fresh open starts from the first open category and the climber's name;
  // a snapshot landing mid-edit leaves the form alone.
  const wasVisible = useRef(false);
  useEffect(() => {
    if (visible && !wasVisible.current) {
      setCategoryUuid(categories[0]?.uuid ?? null);
      setDivisionUuid(firstDivisionUuid(categories[0]));
      setScreenName(initialScreenName);
    }
    wasVisible.current = visible;
  }, [visible, categories, initialScreenName]);

  const problem = screenNameProblem(screenName);
  const counter = screenNameCounter(screenName);
  const canJoin = Boolean(category && division) && problem === null && !joining;
  const nameError = problem === 'too_long' ? t('climber.join.nameTooLong') : null;
  const join = () => {
    // The keyboard's return key calls this too: never a second join while one is out.
    if (!canJoin || !category || !division) {
      return;
    }
    onJoin({ categoryUuid: category.uuid, divisionUuid: division.uuid, screenName: screenName.trim(), nameConsent });
  };

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      enablePanDownToClose={!joining}
      // A form opens large: at medium the name-on-screens row and the consent
      // line sat under the fold, and 90% fits the whole form on a 667pt iPhone SE.
      snapPoints={LARGE_SNAP_POINTS}
      androidContentSized
      scrollable
      header={
        <SheetTopBar
          title={t('climber.join.title')}
          leading={{ kind: 'cancel', onPress: onClose, label: t('climber.join.cancel'), disabled: joining }}
          trailing={{
            kind: 'confirm',
            label: t('climber.join.join'),
            onPress: join,
            loading: joining,
            disabled: !canJoin,
            prominent: true,
            testID: 'comp-join-submit',
          }}
          error={error}
        />
      }
    >
      <View style={styles.content} testID="comp-join-sheet">
        {categories.length === 0 ? (
          <Text variant="body" color={systemColors.secondaryLabel}>
            {t('climber.join.noOpenCategory')}
          </Text>
        ) : (
          <>
            <CompGroup>
              <CompMenuRow
                label={t('climber.join.category')}
                value={category ? t('climber.categoryLine', { name: category.name, angle: category.angle }) : ''}
                actions={categories.map((option) => ({
                  label: t('climber.categoryLine', { name: option.name, angle: option.angle }),
                  selected: option.uuid === category?.uuid,
                }))}
                onSelectIndex={(index) => {
                  const picked = categories[index];
                  setCategoryUuid(picked?.uuid ?? null);
                  setDivisionUuid(firstDivisionUuid(picked));
                }}
                testID="comp-join-category"
              />
              {divisions.length > 1 ? (
                <CompMenuRow
                  label={t('climber.join.division')}
                  value={division?.name ?? ''}
                  actions={divisions.map((option) => ({
                    label: option.name,
                    selected: option.uuid === division?.uuid,
                  }))}
                  onSelectIndex={(index) => setDivisionUuid(divisions[index]?.uuid ?? null)}
                  testID="comp-join-division"
                />
              ) : null}
            </CompGroup>
            <View style={styles.field}>
              <View style={styles.labelRow}>
                <Text variant="footnote" color={systemColors.secondaryLabel}>
                  {t('climber.join.screenName')}
                </Text>
                <Text variant="footnote" color={counter.over ? systemColors.error : systemColors.secondaryLabel}>
                  {`${counter.used}/${counter.max}`}
                </Text>
              </View>
              <BottomSheetTextInput
                value={screenName}
                onChangeText={setScreenName}
                accessibilityLabel={t('climber.join.screenName')}
                autoCapitalize="words"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={join}
                style={[
                  fieldStyles.input,
                  {
                    color: systemColors.label,
                    backgroundColor: systemColors.secondaryBackground,
                    borderColor: nameError ? systemColors.error : systemColors.separator,
                  },
                ]}
                testID="comp-join-name"
              />
              <Text variant="footnote" color={nameError ? systemColors.error : systemColors.secondaryLabel}>
                {nameError ?? (problem === 'empty' ? t('climber.join.nameEmpty') : t('climber.join.screenNameHint'))}
              </Text>
            </View>
            <CompGroup>
              <SwitchRow
                label={t('climber.join.showName')}
                description={t('climber.join.showNameBody')}
                wrapDescription
                value={nameConsent}
                onValueChange={setNameConsent}
              />
            </CompGroup>
            <Text variant="subheadline" testID="comp-join-consent">
              {t('climber.join.consent')}
            </Text>
          </>
        )}
      </View>
    </ModalSheet>
  );
});

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[4], paddingTop: spacing[4], paddingBottom: spacing[6], gap: spacing[4] },
  field: { gap: spacing[1] },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between' },
});

const createFieldStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    input: {
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: borderRadius.md,
      paddingHorizontal: spacing[3],
      paddingVertical: spacing[3],
      fontSize: textStyles.body.fontSize,
    },
  });
