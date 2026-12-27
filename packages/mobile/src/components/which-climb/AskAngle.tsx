import { boardSupportsMirroring, getBoardCapabilities, toBoardName } from '@boardsesh/board-config';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBoardAngleOptions } from '../../hooks/use-board-angle-options';
import { useBoardAngleState } from '../../hooks/use-board-angle-state';
import type { AttemptProject } from '../../lib/attempts/types';
import { borderRadius, cardCorners, spacing } from '../../theme/tokens';
import { PressableSurface } from '../PressableSurface';
import { SwitchRow } from '../SwitchRow';
import { Text } from '../Text';
import { AngleSlider } from '../play-drawer/AngleSlider';
import { withCurrentAngle } from '../play-drawer/AngleSlider.logic';
import { storyColors as colors } from '../story-player/story-palette';

type Props = {
  /** The video, big enough to see how steep the wall is. */
  picture: ReactNode;
  /** When it was filmed. */
  when: string;
  project: AttemptProject;
  onChange: (project: AttemptProject) => void;
  disabled: boolean;
};

/** Whether there is anything to ask: on a fixed board that can't be mirrored every climb is up in one way. */
export function canBeUpInOtherWays({ boardName, layoutId }: AttemptProject): boolean {
  const board = toBoardName(boardName);
  if (!board) {
    return false;
  }
  return (
    !getBoardCapabilities(board).angleBoundClimbs || (layoutId !== null && boardSupportsMirroring(board, layoutId))
  );
}

type ViewProps = Props & {
  /** What the board can be set to. */
  angles: number[];
  snapAngles: readonly number[];
  /** Those are known, and there is more than one to choose from. */
  canAdjust: boolean;
};

/** An old recording can be at a different angle from the board today. */
export function AskAngle(props: Props) {
  const { boardName: name, layoutId, angle } = props.project;
  const boardName = toBoardName(name) ?? undefined;
  const bundledAngles = useBoardAngleOptions(boardName);
  const fixed = getBoardCapabilities(boardName).angleBoundClimbs;
  const { angles, snapAngles, ready } = useBoardAngleState(boardName, {
    layoutId,
    enabled: !fixed,
    bundledAngles,
    currentAngle: angle,
  });
  return <AskAngleView {...props} angles={angles} snapAngles={snapAngles} canAdjust={!fixed && ready} />;
}

/** These controls edit only the local video and never change the connected wall. Done is in the top bar. */
export function AskAngleView({ picture, when, project, onChange, disabled, angles, snapAngles, canAdjust }: ViewProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { t: session } = useTranslation('session');
  const { bottom } = useSafeAreaInsets();
  const inset = useMemo(() => [styles.content, { paddingBottom: bottom + spacing[5] }], [bottom]);
  const [first] = useState(project.angle);
  const { angle, isMirror } = project;
  const setAngle = (next: number) => onChange({ ...project, angle: next });
  const boardName = toBoardName(project.boardName) ?? undefined;
  const mirror = boardName && project.layoutId != null && boardSupportsMirroring(boardName, project.layoutId);
  const board = getLayoutDisplayName(project.boardName, project.layoutId);
  // Keep legacy tick angles between the current presets selectable even after a drag.
  const stops = withCurrentAngle(angles, first);
  const adjustable = canAdjust && stops.length > 1;
  return (
    <ScrollView contentContainerStyle={inset}>
      <View style={styles.hero}>
        <View style={styles.poster}>{picture}</View>
        <Text variant="footnote" color={colors.secondaryLabel}>
          {when}
        </Text>
      </View>
      <View style={styles.project}>
        <Text accessibilityRole="header" variant="title1" emphasized color={colors.label}>
          {project.climbName || session('detail.unknownClimb')}
        </Text>
        <Text color={colors.secondaryLabel}>{adjustable ? board : t('share.board', { board, angle })}</Text>
      </View>
      {adjustable ? (
        <View style={styles.controls}>
          <View style={styles.row}>
            <Text variant="headline" color={colors.label} style={styles.heading}>
              {common('proposal.fields.angle')}
            </Text>
            <Text variant="title1" numeric emphasized color={colors.label}>
              {t('compare.angle', { angle })}
            </Text>
          </View>
          <AngleSlider
            angles={stops}
            value={angle}
            onChange={(next) => {
              if (!disabled) {
                setAngle(next);
              }
            }}
            accessibilityLabel={common('proposal.fields.angle')}
            showValue={false}
          />
          {snapAngles.length ? (
            <View style={styles.stops}>
              {snapAngles.map((stop) => (
                <PressableSurface
                  key={stop}
                  onPress={() => setAngle(stop)}
                  disabled={disabled}
                  accessibilityRole="button"
                  accessibilityState={{ selected: stop === angle }}
                  accessibilityLabel={session('mobile.angleSelector.snapToAngle', { angle: stop })}
                  style={[styles.stop, stop === angle && styles.selected]}
                >
                  <Text variant="headline" color={colors.label}>
                    {t('compare.angle', { angle: stop })}
                  </Text>
                </PressableSurface>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
      {mirror ? (
        <View style={styles.mirror}>
          <SwitchRow
            label={t('attempts.mirror')}
            value={isMirror}
            onValueChange={(next) => onChange({ ...project, isMirror: next })}
            disabled={disabled}
          />
        </View>
      ) : null}
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  content: { gap: spacing[6], padding: spacing[5] },
  hero: { alignItems: 'center', gap: spacing[3] },
  poster: { ...cardCorners, width: 152, height: 196, overflow: 'hidden', backgroundColor: colors.quiet },
  project: { gap: spacing[1] },
  controls: { gap: spacing[2] },
  heading: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2] },
  stops: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  stop: {
    minHeight: 48,
    minWidth: 52,
    borderRadius: borderRadius.full,
    backgroundColor: colors.chromeFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
  selected: { backgroundColor: colors.wash, borderWidth: 1, borderColor: colors.accent },
  mirror: { marginHorizontal: -spacing[4] },
});
