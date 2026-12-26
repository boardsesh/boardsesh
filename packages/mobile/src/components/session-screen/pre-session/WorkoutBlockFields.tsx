// One block's own settings: the type chips, then a target grade and the count
// steppers for a workout, the warm-up length and what it ramps to for a
// warm-up, or the board angle for a Set angle block, then the block's climb filters, folded. The Record tab shows it under a block card's header; the in-session
// "Add a block" sheet can show it alone with workout types only. It sits in a
// container that already insets it 16pt (a Card does), and the grade rail
// bleeds back out to that container's edges.

import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View, type Insets } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { BoardName, Grade } from '@boardsesh/shared-schema';
import type { GeneratorOptions, WarmUpStageType, WorkoutBlockSpec } from '@boardsesh/playlist-generator';
import { SegmentedControl } from '../../SegmentedControl';
import { Text } from '../../Text';
import { GradeSingleSelectRail } from '../../grade';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { ShowcaseAnchorView } from '../../../lib/showcase-anchor';
import { workoutStageName } from '../../../lib/workout-run-readout';
import { useBoardAngleOptions } from '../../../hooks/use-board-angle-options';
import { Chip, GroupedSteppers, generatorControlStyles, workoutStepperRows } from './generator-controls';
import { WorkoutBlockFiltersView } from './WorkoutBlockFilters';
import { useWorkoutPresentation, type WorkoutPresentation } from './workout-presentation';
import {
  blockType,
  WORKOUT_BLOCK_TYPES,
  type SizeFilterAvailability,
  type WorkoutBlockType,
  type WorkoutFilters,
} from './workout-blocks';

// Chips draw ~34pt tall; this brings each touch target to 44pt.
const CHIP_HIT_SLOP: Insets = { top: 6, bottom: 6 };
const WARM_UP_LENGTHS: readonly WarmUpStageType[] = ['standard', 'extended'];

type Translate = (key: string) => string;

export function warmUpLengthLabel(warmUpType: WarmUpStageType, t: Translate): string {
  switch (warmUpType) {
    case 'standard':
      return t('mobile.session.preGeneratorWarmUpStandard');
    case 'extended':
      return t('mobile.session.preGeneratorWarmUpExtended');
  }
}

/** A block type's chip and card name: Set angle, else its stage's name. */
export function blockTypeName(type: WorkoutBlockType, t: Translate): string {
  return type === 'setAngle' ? t('mobile.session.preGeneratorSetAngle') : workoutStageName(type, t);
}

type BlockTypeChipProps = {
  type: WorkoutBlockType;
  selected: boolean;
  groupLabel: string;
  onTypeChange: (type: WorkoutBlockType) => void;
};

// Memoized: every edit of a block re-renders its fields, and only the chips
// whose selection moved have anything new to draw.
const BlockTypeChip = memo(function BlockTypeChip({ type, selected, groupLabel, onTypeChange }: BlockTypeChipProps) {
  const { t } = useTranslation('session');
  const label = blockTypeName(type, t);
  return (
    // Only the selected chip exposes this optional instrumentation anchor.
    <ShowcaseAnchorView name="workout-type" enabled={selected}>
      <Chip
        label={label}
        selected={selected}
        onPress={() => onTypeChange(type)}
        hitSlop={CHIP_HIT_SLOP}
        accessibilityLabel={t('mobile.session.preGeneratorOptionAccessibilityLabel', {
          group: groupLabel,
          value: label,
        })}
      />
    </ShowcaseAnchorView>
  );
});

export type WorkoutBlockFieldsProps = {
  block: WorkoutBlockSpec;
  boardName: BoardName | null;
  railGrades: readonly Grade[];
  /** Names the chip group for screen readers ("Block 2, Pyramid"). */
  groupLabel: string;
  /** The type chips, in order. Every type on offer by default (`WORKOUT_BLOCK_TYPES`), warm-up first. */
  blockTypes?: readonly WorkoutBlockType[];
  /** For a warm-up: the grade it ramps to (its picked grade, else the automatic one), null when no workout block follows it. */
  warmUpTargetGrade?: number | null;
  /** For a warm-up: the grade the block it ramps to starts on, what Automatic ramps to. */
  warmUpAutomaticGrade?: number | null;
  /** For a warm-up: the 1-based number of the block it ramps to. */
  warmUpTargetBlockNumber?: number | null;
  /** For a warm-up after the last workout block: the grade it eases off from, the block before it's. */
  coolDownFromGrade?: number | null;
  /** For that warm-up: the 1-based number of the block it eases off from. */
  coolDownFromBlockNumber?: number | null;
  /** The block's own climb filters. */
  filters: WorkoutFilters;
  /** Which size filters the board offers. */
  sizeFilters: SizeFilterAvailability;
  onTypeChange: (type: WorkoutBlockType) => void;
  onBlockChange: (block: WorkoutBlockSpec) => void;
  onFiltersChange: (patch: Partial<WorkoutFilters>) => void;
};

export function WorkoutBlockFields(props: WorkoutBlockFieldsProps) {
  const presentation = useWorkoutPresentation();
  return <WorkoutBlockFieldsView {...props} presentation={presentation} />;
}
export function WorkoutBlockFieldsView({
  presentation,
  block,
  boardName,
  railGrades,
  groupLabel,
  blockTypes: blockTypesProp,
  warmUpTargetGrade = null,
  warmUpAutomaticGrade = null,
  warmUpTargetBlockNumber = null,
  coolDownFromGrade = null,
  coolDownFromBlockNumber = null,
  filters,
  sizeFilters,
  onTypeChange,
  onBlockChange,
  onFiltersChange,
}: WorkoutBlockFieldsProps & { presentation: WorkoutPresentation }) {
  const blockTypes = blockTypesProp ?? WORKOUT_BLOCK_TYPES;
  const selectedType = blockType(block);

  const renderBlockFields = () => {
    if (block.kind === 'setAngle') {
      return <SetAngleFields angle={block.angle} boardName={boardName} onBlockChange={onBlockChange} />;
    }
    if (block.kind === 'warmUp') {
      return (
        <WarmUpFields
          formatGradeByDifficultyId={presentation.formatGradeByDifficultyId}
          block={block}
          boardName={boardName}
          railGrades={railGrades}
          targetGrade={warmUpTargetGrade}
          automaticGrade={warmUpAutomaticGrade}
          targetBlockNumber={warmUpTargetBlockNumber}
          coolDownFromGrade={coolDownFromGrade}
          coolDownFromBlockNumber={coolDownFromBlockNumber}
          onBlockChange={onBlockChange}
        />
      );
    }
    return (
      <WorkoutFields
        options={block.options}
        boardName={boardName}
        railGrades={railGrades}
        onBlockChange={onBlockChange}
      />
    );
  };
  return (
    <View style={styles.fields}>
      <View style={generatorControlStyles.chipRow}>
        {blockTypes.map((type) => (
          <BlockTypeChip
            key={type}
            type={type}
            selected={selectedType === type}
            groupLabel={groupLabel}
            onTypeChange={onTypeChange}
          />
        ))}
      </View>

      {renderBlockFields()}

      {/* A Set angle block picks no climbs, so it has no filters to set. */}
      {block.kind === 'setAngle' ? null : (
        <WorkoutBlockFiltersView
          isAuthenticated={presentation.isAuthenticated}
          filters={filters}
          boardName={boardName}
          sizeFilters={sizeFilters}
          onFiltersChange={onFiltersChange}
        />
      )}
    </View>
  );
}

type WorkoutFieldsProps = {
  options: GeneratorOptions;
  boardName: BoardName | null;
  railGrades: readonly Grade[];
  onBlockChange: (block: WorkoutBlockSpec) => void;
};

function WorkoutFields({ options, boardName, railGrades, onBlockChange }: WorkoutFieldsProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const handleOptionsChange = useCallback(
    (nextOptions: GeneratorOptions) => onBlockChange({ kind: 'workout', options: nextOptions }),
    [onBlockChange],
  );
  const handleGradeSelect = useCallback(
    (difficultyId: number | undefined) =>
      handleOptionsChange({ ...options, targetGrade: difficultyId ?? options.targetGrade }),
    [handleOptionsChange, options],
  );
  const stepperRows = useMemo(
    () => workoutStepperRows(options, t, handleOptionsChange),
    [options, t, handleOptionsChange],
  );

  return (
    <>
      {boardName != null ? (
        <View>
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.subsectionLabel}>
            {t('mobile.session.preGeneratorTargetGrade')}
          </Text>
          <View style={styles.railBleed}>
            <GradeSingleSelectRail
              grades={railGrades}
              selectedDifficultyId={options.targetGrade}
              boardName={boardName}
              onSelect={handleGradeSelect}
              allowClear={false}
            />
          </View>
        </View>
      ) : null}

      <GroupedSteppers rows={stepperRows} />
    </>
  );
}

type WarmUpFieldsProps = {
  formatGradeByDifficultyId: WorkoutPresentation['formatGradeByDifficultyId'];
  block: Extract<WorkoutBlockSpec, { kind: 'warmUp' }>;
  boardName: BoardName | null;
  railGrades: readonly Grade[];
  targetGrade: number | null;
  automaticGrade: number | null;
  targetBlockNumber: number | null;
  coolDownFromGrade: number | null;
  coolDownFromBlockNumber: number | null;
  onBlockChange: (block: WorkoutBlockSpec) => void;
};

function WarmUpFields({
  formatGradeByDifficultyId,
  block,
  boardName,
  railGrades,
  targetGrade,
  automaticGrade,
  targetBlockNumber,
  coolDownFromGrade,
  coolDownFromBlockNumber,
  onBlockChange,
}: WarmUpFieldsProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const lengthOptions = useMemo(
    () => WARM_UP_LENGTHS.map((length) => ({ key: length, label: warmUpLengthLabel(length, t) })),
    [t],
  );
  const handleLengthSelect = useCallback(
    (nextWarmUpType: WarmUpStageType) => onBlockChange({ ...block, warmUpType: nextWarmUpType }),
    [block, onBlockChange],
  );
  // No grade, from the Automatic chip or by tapping the picked chip again, means Automatic.
  const handleTargetSelect = useCallback(
    (difficultyId: number | undefined) => {
      const { targetGrade: _previous, ...automatic } = block;
      onBlockChange(difficultyId === undefined ? automatic : { ...block, targetGrade: difficultyId });
    },
    [block, onBlockChange],
  );
  const pickedGrade = block.targetGrade;
  const formatGrade = (difficultyId: number) =>
    formatGradeByDifficultyId(difficultyId, boardName) ?? String(difficultyId);
  let targetNote: string;
  if (targetGrade != null && targetBlockNumber != null && pickedGrade !== undefined) {
    targetNote = t('mobile.session.preGeneratorWarmUpPickedTarget', { grade: formatGrade(targetGrade) });
  } else if (targetGrade != null && targetBlockNumber != null) {
    targetNote = t('mobile.session.preGeneratorWarmUpTarget', {
      grade: formatGrade(targetGrade),
      position: targetBlockNumber,
    });
  } else if (coolDownFromGrade != null && coolDownFromBlockNumber != null) {
    targetNote = t('mobile.session.preGeneratorCoolDownFrom', {
      grade: formatGrade(coolDownFromGrade),
      position: coolDownFromBlockNumber,
    });
  } else {
    targetNote = t('mobile.session.preGeneratorWarmUpNoTarget');
  }

  return (
    <>
      <SegmentedControl
        options={lengthOptions}
        selectedKey={block.warmUpType}
        onSelect={handleLengthSelect}
        accessibilityLabel={t('mobile.session.preGeneratorWarmUp')}
      />
      {boardName != null && targetBlockNumber != null ? (
        <View>
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.subsectionLabel}>
            {t('mobile.session.preGeneratorTargetGrade')}
          </Text>
          <View style={generatorControlStyles.chipRow}>
            <Chip
              label={t('mobile.session.preGeneratorWarmUpAutomatic')}
              selected={pickedGrade === undefined}
              onPress={() => handleTargetSelect(undefined)}
              hitSlop={CHIP_HIT_SLOP}
              accessibilityLabel={t('mobile.session.preGeneratorWarmUpAutomatic')}
            />
          </View>
          <View style={[styles.railBleed, styles.warmUpRail]}>
            <GradeSingleSelectRail
              grades={railGrades}
              selectedDifficultyId={pickedGrade ?? null}
              consensusDifficultyId={automaticGrade}
              boardName={boardName}
              onSelect={handleTargetSelect}
            />
          </View>
        </View>
      ) : null}
      <Text variant="footnote" color={systemColors.secondaryLabel}>
        {targetNote}
      </Text>
    </>
  );
}

type SetAngleFieldsProps = {
  angle: number;
  boardName: BoardName | null;
  onBlockChange: (block: WorkoutBlockSpec) => void;
};

/** The board's angles as chips; every block after this one is picked at the chosen one. */
function SetAngleFields({ angle, boardName, onBlockChange }: SetAngleFieldsProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const angles = useBoardAngleOptions(boardName ?? undefined);
  return (
    <>
      <View style={generatorControlStyles.chipRow}>
        {angles.map((option) => {
          const label = t('mobile.session.preGeneratorSetAngleOption', { angle: option });
          return (
            <Chip
              key={option}
              label={label}
              selected={option === angle}
              onPress={() => onBlockChange({ kind: 'setAngle', angle: option })}
              hitSlop={CHIP_HIT_SLOP}
              accessibilityLabel={label}
            />
          );
        })}
      </View>
      <Text variant="footnote" color={systemColors.secondaryLabel}>
        {t('mobile.session.preGeneratorSetAngleNote', { angle })}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  fields: {
    gap: spacing[3],
  },
  subsectionLabel: {
    marginBottom: spacing[2],
  },
  // The rail insets its own chips 16pt; cancelling the container's inset lets
  // it scroll edge to edge while its first chip lines up with the content.
  railBleed: {
    marginHorizontal: -spacing[4],
  },
  warmUpRail: {
    marginTop: spacing[2],
  },
});
