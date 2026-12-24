// Controls the workout block cards and the climb filters share: the filled
// chip, the grouped stepper card, the per-type count steppers and rest rows, and
// the grade helpers.

import { useCallback, useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type Insets, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { Chip as PaperChip } from 'react-native-paper';
import type { BoardName, Grade } from '@boardsesh/shared-schema';
import { getGradesForBoard } from '@boardsesh/board-config';
import {
  MAX_STAGE_REPS_PER_SET,
  MAX_STAGE_SETS,
  MIN_STAGE_INTERVAL_SECONDS,
  MIN_STAGE_REPS_PER_SET,
  type GeneratorOptions,
} from '@boardsesh/playlist-generator';
import { Stepper } from '../../Stepper';
import { SwitchRow } from '../../SwitchRow';
import { RestLengthPicker } from '../../queue-control/RestLengthPicker';
import { Text } from '../../Text';
import { MaterialDesignIcon } from '../../MaterialDesignIcon';
import { useTheme } from '../../../providers/theme-provider';
import { createVariantComponent, selectByVariant } from '../../../theme/variants';
import { hapticSelection } from '../../../lib/haptics';
import { borderRadius, opacity, spacing } from '../../../theme/tokens';
import { springs } from '../../../theme/animations';
// Aliased: the selected chip is a FILL with white text that must stay legible in
// both schemes, so it reads the static brand set (mirrors ClimbFilterSheet).
import { brandColors as staticBrandColors } from '../../../theme/colors';
import { iosSystemColors } from '../../../theme/ios-colors';

type Translate = (key: string) => string;

export function getDefaultTargetGrade(boardName: BoardName | null): number {
  if (!boardName) {
    return 15;
  }
  const grades = getGradesForBoard(boardName);
  if (grades.length === 0) {
    return 15;
  }
  return grades[Math.floor(grades.length / 2)].difficulty_id;
}

// Map the board-config grade table (snake_case BoulderGrade) onto the GraphQL
// Grade shape GradeSingleSelectRail consumes.
export function toRailGrades(boardName: BoardName | null): Grade[] {
  if (!boardName) {
    return [];
  }
  return getGradesForBoard(boardName).map((grade) => ({
    difficultyId: grade.difficulty_id,
    name: grade.difficulty_name,
  }));
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type ChipProps = {
  label: string;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
  /** Grows the touch target past the drawn pill, e.g. to 44pt in a dense row. */
  hitSlop?: Insets;
  /** Dimmed and not pressable, for a choice that does not apply here; say why next to the row. */
  disabled?: boolean;
};

// Filled-rest-state chip (no faint border), matching the ClimbFilterSheet
// `Chip`: the selected chip is a static-brand FILL with white text; the rest
// state is the system fill so unselected chips stay legible. On Material it
// routes to the Paper M3 filter chip (secondaryContainer + checkmark when
// selected) so it reads as a native M3 filter chip rather than an iOS pill.
// Split into two sub-components (rather than an early return) so the glass
// branch's reanimated hooks stay unconditional across a runtime variant flip.
export const Chip = createVariantComponent('Chip', { liquidGlass: ChipGlass, material: ChipMaterial });

// Paper animates a chip's elevation from JS on every press, on a flat chip from
// 0 to 0. Each frame of that commits the whole mounted view tree, hidden tabs
// included, while the tap's own work waits. The ripple is native and stays.
const NO_ELEVATION_ANIMATION = { animation: { scale: 0 } };

function ChipMaterial({ label, selected, onPress, accessibilityLabel, hitSlop, disabled = false }: ChipProps) {
  const { m3 } = useTheme();
  return (
    <PaperChip
      theme={NO_ELEVATION_ANIMATION}
      mode="flat"
      selected={selected}
      // Paper's automatic selected check bypasses its configured icon renderer.
      showSelectedCheck={false}
      icon={
        selected
          ? ({ size }) => (
              <MaterialDesignIcon
                name="check"
                size={size}
                color={disabled ? m3.onSurfaceDisabled : m3.onSecondaryContainer}
                aria-hidden
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              />
            )
          : undefined
      }
      disabled={disabled}
      hitSlop={hitSlop}
      onPress={() => {
        hapticSelection();
        onPress();
      }}
      accessibilityLabel={accessibilityLabel ?? label}
    >
      {label}
    </PaperChip>
  );
}

function ChipGlass({ label, selected, onPress, accessibilityLabel, hitSlop, disabled = false }: ChipProps) {
  const { systemColors } = useTheme();
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const chipStyle: ViewStyle = {
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: 20,
    backgroundColor: selected ? staticBrandColors.primary : systemColors.fill,
    opacity: disabled ? opacity.disabled : 1,
  };
  return (
    <AnimatedPressable
      disabled={disabled}
      onPress={() => {
        hapticSelection();
        onPress();
      }}
      onPressIn={() => {
        scale.value = withSpring(0.95, springs.snappy);
      }}
      onPressOut={() => {
        scale.value = withSpring(1, springs.snappy);
      }}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled }}
      accessibilityLabel={accessibilityLabel ?? label}
      hitSlop={hitSlop}
      style={[animatedStyle, chipStyle]}
    >
      <Text
        variant="footnote"
        color={selected ? iosSystemColors.white : undefined}
        style={generatorControlStyles.chipText}
      >
        {label}
      </Text>
    </AnimatedPressable>
  );
}

export type StepperRow = { key: string; node: ReactNode };

// A grouped iOS inset card of stepper rows (label left, value + −/+ trailing),
// hairline-divided between rows, matching the ClimbFilterSheet groupedCard
// pattern. Rows carry stable keys (the option field name), so no index keys.
export function GroupedSteppers({ rows }: { rows: StepperRow[] }) {
  const { systemColors, variant, m3 } = useTheme();
  const isMaterial = selectByVariant(variant, { material: true, liquidGlass: false });
  // Material: a filled tonal card (surfaceVariant) with outlineVariant dividers,
  // instead of the iOS `systemColors.fill` inset-table look.
  return (
    <View
      style={[
        generatorControlStyles.groupedCard,
        { backgroundColor: isMaterial ? m3.surfaceVariant : systemColors.fill },
      ]}
    >
      {rows.map((row, index) => (
        <View key={row.key}>
          {index > 0 ? (
            <View
              style={[
                generatorControlStyles.groupDivider,
                { backgroundColor: isMaterial ? m3.outlineVariant : systemColors.separator },
              ]}
            />
          ) : null}
          {row.node}
        </View>
      ))}
    </View>
  );
}

function stepperRow(
  label: string,
  fieldKey: string,
  value: number,
  min: number,
  max: number,
  onValue: (next: number) => void,
): StepperRow {
  return { key: fieldKey, node: <Stepper label={label} value={value} min={min} max={max} onChange={onValue} /> };
}

type RestRowProps = {
  label: string;
  /** Whole seconds. For a stage rest, 0 is no rest and shows as Off. */
  seconds: number;
  /** False for an interval, which cannot be Off. */
  allowOff: boolean;
  onSeconds: (next: number) => void;
};

// A rest length in the stepper card: the rest timer's own pill and slider, with
// the stepper row's gutter and height so the card reads as one list.
function RestRow({ label, seconds, allowOff, onSeconds }: RestRowProps) {
  const { systemColors, variant } = useTheme();
  const isMaterial = selectByVariant(variant, { material: true, liquidGlass: false });
  // The picker hands its callback to the slider's gesture, which rebuilds when
  // the callback's identity changes; the rows are rebuilt on every options change.
  const onSecondsRef = useRef(onSeconds);
  onSecondsRef.current = onSeconds;
  const handleChange = useCallback(
    (next: number | null) => onSecondsRef.current(next ?? (allowOff ? 0 : MIN_STAGE_INTERVAL_SECONDS)),
    [allowOff],
  );
  return (
    <View style={[generatorControlStyles.restRow, isMaterial && generatorControlStyles.restRowMaterial]}>
      <RestLengthPicker
        label={
          <Text variant="body" color={systemColors.label} style={generatorControlStyles.restLabel}>
            {label}
          </Text>
        }
        value={allowOff && seconds <= 0 ? null : seconds}
        allowOff={allowOff}
        accessibilityName={label}
        onChange={handleChange}
      />
    </View>
  );
}

/** A stage rest: Off is no rest, which the timer runs as the short changeover. */
function restRow(label: string, fieldKey: string, seconds: number, onSeconds: (next: number) => void): StepperRow {
  return { key: fieldKey, node: <RestRow label={label} seconds={seconds} allowOff onSeconds={onSeconds} /> };
}

/** An on-the-minute interval: always a length, never Off. */
function intervalRow(label: string, fieldKey: string, seconds: number, onSeconds: (next: number) => void): StepperRow {
  return { key: fieldKey, node: <RestRow label={label} seconds={seconds} allowOff={false} onSeconds={onSeconds} /> };
}

/**
 * The count steppers for one workout: the primary count (volume's main-set
 * climbs, pyramid/ladder's steps, grade focus's climbs) then each shape's
 * secondary knob (volume's grade spread, pyramid/ladder's climbs per step).
 * The timed types follow their counts with their rest rows.
 * Labels are literal `t()` keys so the i18n key analyser sees each one.
 *
 * A 4x4 set is one climb done for every rep, so its sets are its climbs: one
 * queue item each, and never the same climb on two of the player's pages.
 */
export function workoutStepperRows(
  options: GeneratorOptions,
  t: Translate,
  onOptionsChange: (options: GeneratorOptions) => void,
): StepperRow[] {
  switch (options.type) {
    case 'volume':
      return [
        stepperRow(
          t('mobile.session.preGeneratorMainSetClimbs'),
          'mainSetClimbs',
          options.mainSetClimbs,
          1,
          50,
          (mainSetClimbs) => onOptionsChange({ ...options, mainSetClimbs }),
        ),
        stepperRow(
          t('mobile.session.preGeneratorMainSetVariability'),
          'mainSetVariability',
          options.mainSetVariability,
          0,
          5,
          (mainSetVariability) => onOptionsChange({ ...options, mainSetVariability }),
        ),
      ];
    case 'pyramid':
      return [
        stepperRow(
          t('mobile.session.preGeneratorNumberOfSteps'),
          'numberOfSteps',
          options.numberOfSteps,
          3,
          15,
          (numberOfSteps) => onOptionsChange({ ...options, numberOfSteps }),
        ),
        stepperRow(
          t('mobile.session.preGeneratorClimbsPerStep'),
          'climbsPerStep',
          options.climbsPerStep,
          1,
          5,
          (climbsPerStep) => onOptionsChange({ ...options, climbsPerStep }),
        ),
        {
          key: 'repeatOnWayDown',
          node: (
            <SwitchRow
              label={t('mobile.session.preGeneratorSameClimbsDown')}
              description={t('mobile.session.preGeneratorSameClimbsDownDescription')}
              value={options.repeatOnWayDown === true}
              onValueChange={(repeatOnWayDown) => onOptionsChange({ ...options, repeatOnWayDown })}
            />
          ),
        },
      ];
    case 'ladder':
      return [
        stepperRow(
          t('mobile.session.preGeneratorNumberOfSteps'),
          'numberOfSteps',
          options.numberOfSteps,
          3,
          15,
          (numberOfSteps) => onOptionsChange({ ...options, numberOfSteps }),
        ),
        stepperRow(
          t('mobile.session.preGeneratorClimbsPerStep'),
          'climbsPerStep',
          options.climbsPerStep,
          1,
          5,
          (climbsPerStep) => onOptionsChange({ ...options, climbsPerStep }),
        ),
        {
          key: 'descending',
          node: (
            <SwitchRow
              label={t('mobile.session.preGeneratorHardestFirst')}
              description={t('mobile.session.preGeneratorHardestFirstDescription')}
              value={options.descending === true}
              onValueChange={(descending) => onOptionsChange({ ...options, descending })}
            />
          ),
        },
      ];
    case 'gradeFocus':
      return [
        stepperRow(
          t('mobile.session.preGeneratorNumberOfClimbs'),
          'numberOfClimbs',
          options.numberOfClimbs,
          1,
          50,
          (numberOfClimbs) => onOptionsChange({ ...options, numberOfClimbs }),
        ),
      ];
    case 'onTheMinute':
      return [
        stepperRow(
          t('mobile.session.preGeneratorNumberOfClimbs'),
          'numberOfClimbs',
          options.numberOfClimbs,
          1,
          40,
          (numberOfClimbs) => onOptionsChange({ ...options, numberOfClimbs }),
        ),
        intervalRow(
          t('mobile.session.preGeneratorInterval'),
          'intervalSeconds',
          options.intervalSeconds,
          (intervalSeconds) => onOptionsChange({ ...options, intervalSeconds }),
        ),
      ];
    // A set is one climb done for every rep, so the sets are the climbs. Reps
    // come first, sets second, as everywhere a 4x4 is described.
    case 'fourByFour':
      return [
        stepperRow(
          t('mobile.session.preGeneratorRepsPerSet'),
          'repsPerSet',
          options.repsPerSet,
          MIN_STAGE_REPS_PER_SET,
          MAX_STAGE_REPS_PER_SET,
          (repsPerSet) => onOptionsChange({ ...options, repsPerSet }),
        ),
        stepperRow(t('mobile.session.preGeneratorSets'), 'sets', options.sets, 1, MAX_STAGE_SETS, (sets) =>
          onOptionsChange({ ...options, sets }),
        ),
        restRow(
          t('mobile.session.preGeneratorRestBetweenReps'),
          'restBetweenRepsSeconds',
          options.restBetweenRepsSeconds,
          (restBetweenRepsSeconds) => onOptionsChange({ ...options, restBetweenRepsSeconds }),
        ),
        restRow(
          t('mobile.session.preGeneratorRestBetweenSets'),
          'restBetweenSetsSeconds',
          options.restBetweenSetsSeconds,
          (restBetweenSetsSeconds) => onOptionsChange({ ...options, restBetweenSetsSeconds }),
        ),
      ];
    case 'limitBouldering':
      return [
        stepperRow(
          t('mobile.session.preGeneratorNumberOfClimbs'),
          'numberOfClimbs',
          options.numberOfClimbs,
          1,
          10,
          (numberOfClimbs) => onOptionsChange({ ...options, numberOfClimbs }),
        ),
        restRow(
          t('mobile.session.preGeneratorRestAfterEachAttempt'),
          'restSeconds',
          options.restSeconds,
          (restSeconds) => onOptionsChange({ ...options, restSeconds }),
        ),
      ];
  }
}

export const generatorControlStyles = StyleSheet.create({
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  chipText: {
    fontWeight: '500',
  },
  groupedCard: {
    borderRadius: borderRadius.lg,
    overflow: 'hidden',
  },
  groupDivider: {
    height: StyleSheet.hairlineWidth,
    marginStart: spacing[4],
  },
  // The stepper row's gutter and height (Stepper.tsx), so a rest row lines up with the counts.
  restRow: {
    justifyContent: 'center',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    minHeight: 44,
  },
  restRowMaterial: {
    minHeight: 48,
  },
  restLabel: {
    flex: 1,
    minWidth: 0,
  },
});
