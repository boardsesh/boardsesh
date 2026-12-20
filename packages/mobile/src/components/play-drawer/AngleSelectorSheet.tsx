import { useTypographyStyles, type TypographyScale } from '../../hooks/use-typography-styles';
import { PressableSurface } from '../PressableSurface';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { BottomSheetModal, BottomSheetView } from '../sheet-presentation';
import { useTranslation } from 'react-i18next';
import type { BoardName } from '@boardsesh/shared-schema';
import { Text } from '../Text';
import { SheetTopBar } from '../SheetTopBar';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { useBoardAngleOptions } from '../../hooks/use-board-angle-options';
import { useBoardAngleState } from '../../hooks/use-board-angle-state';
import { androidSafeSnapPoints } from '../sheet-snap-points';
import { useClimbStatsHistory } from '../../lib/graphql/hooks';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { buildAngleStatsMap, type AngleStats } from './community-utils';
import { AngleBoardDiagram } from './AngleBoardDiagram';
import { AngleSlider } from './AngleSlider';
import { iosSystemColors } from '../../theme/ios-colors';
import { spacing, sheetStyles } from '../../theme/tokens';
import { useTheme } from '../../providers/theme-provider';
import { useManagedSheet } from '../../providers/sheet-presentation-provider';
import { useSheetBackgroundStyle } from '../use-sheet-background-style';

type AngleSelectorSheetProps = {
  visible: boolean;
  onClose: () => void;
  boardName: string;
  layoutId: number;
  /** Current climb, used to show the per-angle grade/quality/sends preview. */
  climbUuid?: string;
  currentAngle: number;
  onAngleChange: (angle: number) => void;
};

export const AngleSelectorSheet = memo(function AngleSelectorSheet({
  visible,
  onClose,
  boardName,
  layoutId,
  climbUuid,
  currentAngle,
  onAngleChange,
}: AngleSelectorSheetProps) {
  const styles = useTypographyStyles(createStyles);
  const { t } = useTranslation('session');
  const { t: tCommon } = useTranslation('common');
  const { t: tBoards } = useTranslation('boards');
  const { systemColors, selection } = useTheme();
  const sheetBackgroundStyle = useSheetBackgroundStyle();
  // The window's inset, not the mount point's: a sheet covers the tab bar (#3776).
  const windowInsetBottom = useWindowBottomInset();
  const { gradeFormat } = useGradeFormat();
  const sheetRef = useRef<BottomSheetModal>(null);

  // Single large snap point so the sheet always opens at full "big" size with
  // room for the diagram, stats and slider above the home indicator.
  // (androidSafeSnapPoints leaves a >= 75% detent as-is, so Android keeps this big.)
  const snapPoints = useMemo(() => androidSafeSnapPoints(['90%']), []);

  const bundledAngles = useBoardAngleOptions(boardName as BoardName);
  const {
    angles,
    snapAngles,
    ready: angleOptionsAvailable,
    loading: anglesLoading,
  } = useBoardAngleState(boardName as BoardName, { layoutId, enabled: visible, bundledAngles, currentAngle });

  // Live preview angle. Applied to the board only when "Done" is pressed; the
  // diagram, grade, stars and sends all reflect this as the user slides.
  const [selectedAngle, setSelectedAngle] = useState(currentAngle);

  // The sheet stays mounted as a PlayDrawer sibling (imperative present()/dismiss()
  // model), so gate the stats-history fetch on the sheet actually
  // being presented — otherwise CLIMB_STATS_HISTORY would fire for every climb the
  // user swipes through in the drawer, even when they never open the angle selector
  // (mirrors the QueueList active-gate). React Query's 5-min staleTime keeps stats
  // warm across re-opens and still dedupes with CommunitySection's below-fold query.
  const { data: statsHistory } = useClimbStatsHistory(boardName, visible ? (climbUuid ?? null) : null);
  const statsByAngle = useMemo(
    () => buildAngleStatsMap(statsHistory, gradeFormat, boardName),
    [statsHistory, gradeFormat, boardName],
  );
  const stats: AngleStats | undefined = statsByAngle.get(selectedAngle);
  const quality = stats?.quality ?? 0;

  const currentAngleRef = useRef(currentAngle);
  currentAngleRef.current = currentAngle;

  // Reset the preview to the board's actual angle each time the sheet opens.
  useEffect(() => {
    if (visible) {
      setSelectedAngle(currentAngleRef.current);
    }
  }, [visible]);

  useEffect(() => {
    if (!visible || !angleOptionsAvailable) {
      return;
    }
    setSelectedAngle((previewAngle) => (angles.includes(previewAngle) ? previewAngle : angles[0]));
  }, [visible, boardName, layoutId, angleOptionsAvailable, angles]);

  // Present/dismiss route through the coordinator (serialized, no overlapping
  // native transitions). The sheet stays mounted as a PlayDrawer sibling, so no
  // onFullyDismissed is needed; `onClose` fires on a user pan-down / backdrop —
  // which does NOT apply the previewed angle (that only happens via "Done").
  const managed = useManagedSheet({ open: visible, sheetRef, onClose });

  const handleDone = useCallback(() => {
    if (!angleOptionsAvailable || !angles.includes(selectedAngle)) {
      return;
    }
    onAngleChange(selectedAngle);
    onClose();
  }, [angleOptionsAvailable, angles, onAngleChange, selectedAngle, onClose]);

  return (
    <BottomSheetModal
      ref={sheetRef}
      index={0}
      snapPoints={snapPoints}
      enablePanDownToClose
      onChange={managed.onChange}
      onFullyDismissed={managed.onFullyDismissed}
      handleIndicatorStyle={sheetStyles.indicator}
      backgroundStyle={sheetBackgroundStyle}
    >
      {/* The sheet's single child: the top bar and the body share it. */}
      <BottomSheetView style={{ paddingBottom: windowInsetBottom + spacing[4] }}>
        <SheetTopBar
          title={t('mobile.angleSelector.title')}
          leading={{ kind: 'close', onPress: onClose }}
          trailing={{
            kind: 'confirm',
            label: tCommon('actions.done'),
            onPress: handleDone,
            prominent: true,
            disabled: !angleOptionsAvailable,
          }}
        />
        <View style={styles.container}>
          {angleOptionsAvailable ? (
            <>
              <AngleBoardDiagram
                angle={selectedAngle}
                size={150}
                accessibilityLabel={t('mobile.angleSelector.diagramAria', { angle: selectedAngle })}
              />

              <Text emphasized variant="largeTitle" numeric style={[styles.angleValue, { color: systemColors.label }]}>
                {selectedAngle}°
              </Text>

              {stats?.gradeName ? (
                <Text variant="headline" style={[styles.grade, { color: stats.color }]}>
                  {stats.gradeName}
                </Text>
              ) : null}

              {quality > 0 ? (
                <View style={styles.stars} accessibilityLabel={`★ ${quality.toFixed(1)}`}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Text
                      key={n}
                      variant="body"
                      style={[
                        styles.star,
                        { color: quality >= n ? iosSystemColors.starGold : systemColors.secondaryLabel },
                      ]}
                    >
                      {quality >= n ? '★' : '☆'}
                    </Text>
                  ))}
                </View>
              ) : null}

              {stats && stats.sends > 0 ? (
                <Text variant="caption1" style={[styles.ascents, { color: systemColors.secondaryLabel }]}>
                  {t('mobile.community.ascensionists', { count: stats.sends })}
                </Text>
              ) : null}

              <Text variant="caption2" style={[styles.hint, { color: systemColors.secondaryLabel }]}>
                {t('mobile.angleSelector.fromVerticalHint')}
              </Text>

              {snapAngles.length > 0 ? (
                <View style={styles.snapRow}>
                  {snapAngles.map((angle) => {
                    const isSelected = angle === selectedAngle;
                    return (
                      <PressableSurface
                        key={angle}
                        onPress={() => setSelectedAngle(angle)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        accessibilityLabel={t('mobile.angleSelector.snapToAngle', { angle })}
                        style={({ pressed }) => [
                          styles.snapButton,
                          {
                            backgroundColor: isSelected ? selection.fill : systemColors.fill,
                            borderColor: isSelected ? selection.checkmark : 'transparent',
                          },
                          pressed && styles.snapButtonPressed,
                        ]}
                      >
                        <Text variant="headline" emphasized color={selection.text}>
                          {angle}°
                        </Text>
                      </PressableSurface>
                    );
                  })}
                </View>
              ) : null}

              <View style={styles.sliderWrap}>
                <AngleSlider angles={angles} value={selectedAngle} onChange={setSelectedAngle} />
              </View>
            </>
          ) : (
            <Text variant="body" color={systemColors.secondaryLabel}>
              {anglesLoading
                ? tBoards('mobile.create.catalogAnglesLoading')
                : tBoards('mobile.create.catalogAnglesUnavailable')}
            </Text>
          )}
        </View>
      </BottomSheetView>
    </BottomSheetModal>
  );
});

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    container: {
      paddingHorizontal: spacing[5],
      paddingTop: spacing[4],
      alignItems: 'center',
    },
    angleValue: {
      marginTop: spacing[2],
    },
    grade: {
      marginTop: spacing[1],
    },
    stars: {
      flexDirection: 'row',
      gap: spacing[1],
      marginTop: spacing[1],
    },
    star: {
      fontSize: textStyles.body.fontSize,
    },
    ascents: {
      marginTop: spacing[1],
    },
    hint: {
      marginTop: spacing[1],
    },
    snapRow: {
      flexDirection: 'row',
      gap: spacing[3],
      marginTop: spacing[4],
    },
    snapButton: {
      minWidth: 88,
      height: 44,
      paddingHorizontal: spacing[4],
      borderRadius: 22,
      borderWidth: 2,
      alignItems: 'center',
      justifyContent: 'center',
    },
    snapButtonPressed: {
      opacity: 0.85,
    },
    sliderWrap: {
      width: '100%',
      marginTop: spacing[4],
    },
  });
