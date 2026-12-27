import { memo, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { ArtRow } from '../ArtRow';
import { ASCENT_STATUS_ICON } from '../ascent-status-icon';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { StatusPill } from '../StatusPill';
import { Text } from '../Text';
import { formatClock } from '../video-compare/format-clock';
import { ClimbGrade } from './ClimbGrade';
import type { SortedVideo, VideoMenuOf } from './your-video';

export type VideoRowProps = {
  video: SortedVideo;
  /** On a page about one climb the name is above the list, so the row starts with how it went. */
  hasClimb: boolean;
  still: ReactNode;
  /** Null while nothing is being selected. */
  isSelected: boolean | null;
  menuOf: VideoMenuOf;
  onOpen: (id: string) => void;
  /** Starts Select with this one, and puts it in or out after that. */
  onSelect: (id: string) => void;
  onLog: (id: string) => void;
};

/** One video that is sorted: what it is, at most one word about its state, and everything to do with it in ⋯. */
export const VideoRow = memo(function VideoRow({
  video,
  hasClimb,
  still,
  isSelected,
  menuOf,
  onOpen,
  onSelect,
  onLog,
}: VideoRowProps) {
  const { t } = useTranslation('video');
  const { systemColors, brandColors, selection } = useTheme();
  const { id, climb, outcome, when, seconds, state } = video;
  const isSend = outcome === 'send';
  const went = isSend ? t('bulk.ascent') : t('bulk.attempt');
  const angle = climb.angle === null ? null : t('compare.angle', { angle: climb.angle });
  const length = formatClock(seconds);
  const menu = useMemo(() => menuOf(video), [menuOf, video]);
  const words = (parts: readonly (string | null)[]) => parts.filter(Boolean).join(' · ');
  const line = hasClimb
    ? words([went, state === 'unlogged' ? t('yours.notLogged') : angle, state === 'unlogged' ? null : length])
    : words([when, state === 'unlogged' ? t('yours.notLogged') : length]);
  const title = hasClimb ? climb.name : words([went, angle]);
  const name = words([title, hasClimb ? null : when]);
  const isSelecting = isSelected !== null;

  const accessory = isSelecting ? (
    <PressableSurface
      onPress={() => onSelect(id)}
      feedback="opacity"
      accessibilityRole="checkbox"
      accessibilityLabel={t('attempts.select', { label: name })}
      accessibilityState={{ checked: isSelected }}
      style={styles.mark}
    >
      <Icon
        name={isSelected ? 'checkmark.circle.fill' : 'circle'}
        size={24}
        color={isSelected ? selection.checkmark : systemColors.tertiaryLabel}
      />
    </PressableSurface>
  ) : (
    <View style={styles.actions}>
      {state === 'unlogged' ? (
        <Button title={t('bulk.logSend')} variant="tonal" size="small" onPress={() => onLog(id)} />
      ) : null}
      <AppMenu
        iconName="more"
        iconAppearance="plain"
        accessibilityLabel={t('yours.options', { name })}
        actions={menu}
        menuKey={id}
        onSelectIndex={(index) => menu[index]?.onSelect()}
      />
    </View>
  );
  return (
    <ArtRow
      art={<View style={styles.still}>{still}</View>}
      artSize="regular"
      title={title}
      status={hasClimb ? <ClimbGrade climb={climb} /> : undefined}
      subtitle={
        <View style={styles.line}>
          <View style={styles.went}>
            <Icon
              name={isSend ? ASCENT_STATUS_ICON.send : ASCENT_STATUS_ICON.attempt}
              size={15}
              weight="semibold"
              color={isSend ? brandColors.success : systemColors.secondaryLabel}
            />
            <Text variant="subheadline" numeric color={systemColors.secondaryLabel} style={styles.words}>
              {line}
            </Text>
          </View>
          {state === 'posted' ? <StatusPill label={t('attempts.shared')} /> : null}
        </View>
      }
      accessory={accessory}
      selected={isSelected === true}
      onPress={() => (isSelecting ? onSelect(id) : onOpen(id))}
      onLongPress={isSelecting ? undefined : () => onSelect(id)}
      longPressAccessibilityLabel={t('attempts.select', { label: name })}
      testID="your-video"
    />
  );
});

const styles = StyleSheet.create({
  still: { width: 44, height: 56 },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, rowGap: 2 },
  went: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  words: { flexShrink: 1 },
  actions: { flexDirection: 'row', alignItems: 'center' },
  mark: { width: 44, height: 44, marginRight: spacing[2], alignItems: 'center', justifyContent: 'center' },
});
