import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spokenSize, videoPlace, whoSeesIt, type FilmedOn } from '../../lib/climb-videos/video-place';
import type { ClimbVideoBoard, ClimbVideoWallSize } from '../../lib/video-post/climb-video-requests';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { RadioGroup } from '../RadioGroup';
import type { RadioOption } from '../RadioGroup.types';
import { SectionHeader } from '../SectionHeader';
import { Text } from '../Text';

/** No board has an empty uuid. */
const NO_BOARD = '';
const NO_SIZES: readonly ClimbVideoWallSize[] = [];

export type BoardOptionsProps = {
  /** The climb's type of board, which everybody sees. */
  boardName: string;
  /** Those the climber can pick. While the server has not answered, only what this phone knows of. */
  boards: readonly ClimbVideoBoard[];
  /** How big the wall was, for who names no board. Null when there is nothing to choose. */
  sizes?: readonly ClimbVideoWallSize[] | null;
  /** Null is "Don't show a board", unless there is a size. Undefined when it is neither that nor one of these. */
  chosenUuid: string | null | undefined;
  chosenSizeId?: number | null;
  /** What the video says already. When it can't be picked it has a row of its own, until they leave it. */
  now?: FilmedOn;
  /** `loading`: the server is still looking for theirs. */
  list: 'ready' | 'loading' | 'failed';
  isSaving?: boolean;
  /** "Don't show a board" comes before everything else, where the end of the list can be off the screen. */
  isNoneFirst?: boolean;
  onPick: (boardUuid: string | null) => void;
  onPickSize: (wallSizeId: number) => void;
  onAskAgain: () => void;
};

type SectionProps = {
  title?: string;
  options: readonly RadioOption<string>[];
  /** The one that counts, or null when that is in another section. */
  value: string | null;
  onChange: (value: string) => void;
};

function Section({ title, ...group }: SectionProps) {
  return group.options.length > 0 ? (
    <View style={styles.section}>
      {title ? <SectionHeader title={title} /> : null}
      <RadioGroup {...group} />
    </View>
  ) : null;
}

/** The boards a video can name, how big the wall was for who has none of those, and neither. */
export function BoardOptions({
  boardName,
  boards,
  sizes: listed,
  chosenUuid,
  chosenSizeId = null,
  now,
  list,
  isSaving = false,
  isNoneFirst = false,
  onPick,
  onPickSize,
  onAskAgain,
}: BoardOptionsProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const sizes = listed ?? NO_SIZES;
  const board = chosenSizeId === null ? chosenUuid : undefined;
  const size = chosenSizeId === null ? null : String(chosenSizeId);
  const options = useMemo(() => {
    const boardRow = (each: ClimbVideoBoard): RadioOption<string> => ({
      value: each.uuid,
      label: videoPlace(each, boardName, t),
      // Before the tap, because a tap on a live video saves it.
      description: whoSeesIt(each, t),
      disabled: isSaving,
    });
    const sizeRow = (each: ClimbVideoWallSize): RadioOption<string> => ({
      value: String(each.id),
      label: each.label,
      spokenLabel: spokenSize(each.label, t),
      disabled: isSaving,
    });
    const lostBoard = now?.board && boards.every(({ uuid }) => uuid !== now.board?.uuid) ? [now.board] : [];
    const lostSize = now?.wallSize && sizes.every(({ id }) => id !== now.wallSize?.id) ? [now.wallSize] : [];
    return {
      lostBoard: lostBoard.map(boardRow),
      lostSize: lostSize.map(sizeRow),
      boards: boards.map(boardRow),
      sizes: sizes.map(sizeRow),
      none: [{ value: NO_BOARD, label: t('place.none'), disabled: isSaving }],
    };
  }, [boards, sizes, now, boardName, isSaving, t]);
  const pickSize = (value: string) => onPickSize(Number(value));
  const none = (
    <Section options={options.none} value={board === null ? NO_BOARD : null} onChange={() => onPick(null)} />
  );
  return (
    <>
      {isNoneFirst ? none : null}
      <Section options={options.lostBoard} value={board ?? null} onChange={onPick} />
      <Section options={options.lostSize} value={size} onChange={pickSize} />
      <Section title={t('place.yours')} options={options.boards} value={board ?? null} onChange={onPick} />
      <Section title={t('place.sizes')} options={options.sizes} value={size} onChange={pickSize} />
      {isNoneFirst ? null : none}
      {list === 'loading' || isSaving ? (
        <ActivityIndicator accessibilityLabel={isSaving ? t('place.saving') : t('place.loading')} />
      ) : null}
      {list === 'failed' ? (
        <>
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {t('place.failed')}
          </Text>
          <InsetGroupedList>
            <InsetGroupedActionRow icon="refresh" label={t('sent.tryAgain')} onPress={onAskAgain} />
          </InsetGroupedList>
        </>
      ) : null}
      {list === 'ready' && boards.length === 0 && sizes.length === 0 ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {t('place.noneFit')}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ section: { gap: spacing[2] } });
