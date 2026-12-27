import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { cardOf, CARD_CHOICES_MS, showsFor, type Sticker, type VideoEdit } from '@boardsesh/video-edit';
import { spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';
import { CompareText } from '../video-compare/CompareText';
import { STRIP_HEIGHT } from '../video-compare/StripStills';
import { AdjustRow } from './AdjustRow';
import type { EditorTools } from './use-editor-tools';
import { useStickerNames } from './use-sticker-names';

type InstagramRowProps = {
  edit: VideoEdit;
  tools: EditorTools;
  /** This build can put the board before the video. */
  canOpen: boolean;
  onAdd: () => void;
  onTrimCrop: () => void;
};

/** The one row under the video. It is about the whole copy, or about the sticker that was tapped. */
export function InstagramRow({ edit, tools, canOpen, onAdd, onTrimCrop }: InstagramRowProps) {
  const { t } = useTranslation('video');
  const { chosen } = tools;
  if (!chosen) {
    return (
      <View style={styles.row}>
        <Words label={t('yours.add')} onPress={onAdd} />
        <Words label={t('yours.trimCrop')} onPress={onTrimCrop} />
      </View>
    );
  }
  if (tools.isAdjusting) {
    return <AdjustRow sticker={chosen} tools={tools} />;
  }
  return (
    <View style={styles.row}>
      <OptionsMenu edit={edit} chosen={chosen} tools={tools} canOpen={canOpen} />
      <Words label={t('lineUp.remove')} color={storyColors.error} onPress={tools.remove} />
    </View>
  );
}

type OptionsMenuProps = Pick<InstagramRowProps, 'edit' | 'tools' | 'canOpen'> & { chosen: Sticker };

/** Everything about one sticker that fingers on the video can't do, and moving it for people who can't drag. */
function OptionsMenu({ edit, chosen, tools, canOpen }: OptionsMenuProps) {
  const { t } = useTranslation('video');
  const { shows, nameOf, secondsOf } = useStickerNames();
  const menu: CompareMenuAction[] = [
    ...(chosen.kind === 'text' ? [{ label: t('editor.changeText'), onSelect: tools.write }] : []),
    ...(tools.isCard ? [] : [{ label: t('editor.adjust'), onSelect: () => tools.adjust(true) }]),
    ...(chosen.kind === 'attempts'
      ? [
          { label: t('editor.moreTries'), onSelect: () => tools.changeTries(1) },
          { label: t('editor.fewerTries'), onSelect: () => tools.changeTries(-1) },
        ]
      : []),
    ...showsFor(chosen.kind)
      .filter((show) => canOpen || show !== 'before')
      .map((show, index) => ({
        label: shows[show],
        selected: chosen.content.show === show,
        dividerBefore: index === 0,
        onSelect: () => tools.setShow(show),
      })),
    ...(tools.isCard
      ? CARD_CHOICES_MS.map((ms, index) => ({
          label: secondsOf(ms).spoken,
          selected: cardOf(edit)?.ms === ms,
          dividerBefore: index === 0,
          onSelect: () => tools.setCardLength(ms),
        }))
      : []),
  ];
  return (
    <AppMenu
      label={t('compare.options')}
      textAppearance="plainHeadline"
      labelColor={storyColors.label}
      showCaret={false}
      // The menu opens upwards from here, and what is in it goes from before the video to its end.
      keepsOrder
      accessibilityLabel={t('yours.options', { name: nameOf(chosen) })}
      actions={menu}
      menuKey={chosen.id}
      onSelectIndex={(index) => menu[index]?.onSelect()}
      style={styles.menu}
    />
  );
}

type WordsProps = { label: string; color?: string; onPress: () => void };

const Words = ({ label, color = storyColors.label, onPress }: WordsProps) => (
  <PressableSurface
    onPress={onPress}
    feedback="opacity"
    accessibilityRole="button"
    accessibilityLabel={label}
    style={styles.words}
  >
    <CompareText variant="headline" color={color} numberOfLines={1}>
      {label}
    </CompareText>
  </PressableSurface>
);

const styles = StyleSheet.create({
  row: {
    height: STRIP_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[6],
  },
  // The room that the words beside it have.
  menu: { marginHorizontal: spacing[2] },
  words: { minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: spacing[2] },
});
