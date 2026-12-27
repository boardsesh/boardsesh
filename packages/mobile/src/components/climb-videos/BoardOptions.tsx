import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { boardTypeName, videoPlace, whatOthersSee } from '../../lib/climb-videos/video-place';
import type { ClimbVideoBoard } from '../../lib/video-post/climb-video-requests';
import { useTheme } from '../../providers/theme-provider';
import { ActivityIndicator } from '../ActivityIndicator';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { RadioGroup } from '../RadioGroup';
import type { RadioOption } from '../RadioGroup.types';
import { Text } from '../Text';

/** No board has an empty uuid. */
const NO_BOARD = '';

export type BoardOptionsProps = {
  /** The climb's type of board, which everybody sees. */
  boardName: string;
  /** Those the climber can pick. While the server has not answered, only what this phone knows of. */
  boards: readonly ClimbVideoBoard[];
  /** Null is "Don't show a board". Undefined when it is neither that nor one of these. */
  chosenUuid: string | null | undefined;
  /** `loading`: the server is still looking for theirs. */
  list: 'ready' | 'loading' | 'failed';
  isSaving?: boolean;
  onPick: (boardUuid: string | null) => void;
  onAskAgain: () => void;
};

/** The boards a video can name, and none of them. */
export function BoardOptions({
  boardName,
  boards,
  chosenUuid,
  list,
  isSaving = false,
  onPick,
  onAskAgain,
}: BoardOptionsProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const typeName = boardTypeName(boardName, t);
  const options = useMemo(
    () => [
      ...boards.map((board): RadioOption<string> => ({
        value: board.uuid,
        label: videoPlace(board, boardName, t),
        description: whatOthersSee(board, boardName, t) ?? undefined,
        disabled: isSaving,
      })),
      {
        value: NO_BOARD,
        label: t('place.none'),
        description: t('place.onlyType', { type: typeName }),
        disabled: isSaving,
      },
    ],
    [boards, boardName, typeName, isSaving, t],
  );
  return (
    <>
      <RadioGroup
        options={options}
        value={chosenUuid === null ? NO_BOARD : (chosenUuid ?? null)}
        onChange={(uuid) => onPick(uuid === NO_BOARD ? null : uuid)}
      />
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
      {list === 'ready' ? (
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {boards.length === 0 ? t('place.noneFit') : t('place.whatShows')}
        </Text>
      ) : null}
    </>
  );
}
