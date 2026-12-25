import { boardSupportsMirroring, getBoardCapabilities, toBoardName } from '@boardsesh/board-config';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useBoardAngleOptions } from '../../hooks/use-board-angle-options';
import { useBoardAngleState } from '../../hooks/use-board-angle-state';
import type { AttemptProject } from '../../lib/attempts/types';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';

type Props = {
  project: AttemptProject;
  onChoose: (project: AttemptProject) => void;
  cancel: () => void;
  disabled: boolean;
};

// Search is for the climb, not necessarily the angle on the wall today.
export function ReviewAngle({ project, onChoose, cancel, disabled }: Props) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { t: session } = useTranslation('session');
  const [angle, setAngle] = useState(project.angle);
  const [mirrored, setMirrored] = useState(project.isMirror);
  const boardName = toBoardName(project.boardName) ?? undefined;
  const bundledAngles = useBoardAngleOptions(boardName);
  const fixed = getBoardCapabilities(boardName).angleBoundClimbs;
  const { angles } = useBoardAngleState(boardName, {
    layoutId: project.layoutId,
    enabled: !fixed,
    bundledAngles,
    currentAngle: angle,
  });
  const mirror = boardName && project.layoutId != null && boardSupportsMirroring(boardName, project.layoutId);
  const board = getLayoutDisplayName(project.boardName, project.layoutId);
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text accessibilityRole="header" variant="title2" color={colors.label}>
        {project.climbName || session('detail.unknownClimb')}
      </Text>
      <Text color={colors.secondaryLabel}>{t('share.board', { board, angle })}</Text>
      <View style={styles.row}>
        {!fixed && angles.length ? (
          <AppMenu
            label={t('compare.angle', { angle })}
            actions={angles.map((choice) => ({
              label: t('compare.angle', { angle: choice }),
              selected: angle === choice,
            }))}
            onSelectIndex={(index) => setAngle(angles[index])}
          />
        ) : null}
        {mirror ? (
          <PressableSurface
            style={styles.toggle}
            accessibilityRole="switch"
            accessibilityLabel={t('attempts.mirror')}
            accessibilityState={{ checked: mirrored }}
            disabled={disabled}
            onPress={() => setMirrored(!mirrored)}
          >
            <Icon name={mirrored ? 'tick.fill' : 'circle'} color={colors.accent} size={22} />
            <Text color={colors.label}>{t('attempts.mirror')}</Text>
          </PressableSurface>
        ) : null}
      </View>
      <Button
        size="large"
        title={common('actions.done')}
        disabled={disabled}
        onPress={() => onChoose({ ...project, angle, isMirror: mirrored })}
      />
      <Button variant="text" title={common('actions.back')} disabled={disabled} onPress={cancel} />
    </ScrollView>
  );
}
const styles = StyleSheet.create({
  content: { gap: spacing[3], padding: spacing[4] },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing[3] },
  toggle: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
