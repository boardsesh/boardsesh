import { useTranslation } from 'react-i18next';
import { BoardOptions } from '../climb-videos/BoardOptions';
import VideoLogSheet from '../climb-videos/VideoLogSheet';
import { SectionHeader } from '../SectionHeader';
import { AudienceChoice } from './AudienceChoice';
import type { BoardToPost } from './use-board-to-post';
import type { LogToPost } from './use-log-to-post';

type PlaceSheetProps = {
  log: Pick<LogToPost, 'choices'>;
  /** Who can see that log, and so who can watch. Null where they can't change it. */
  picker: LogToPost['picker'];
  board: Pick<BoardToPost, 'boardName' | 'choices'>;
  visible: boolean;
  onClose: () => void;
  onFullyDismissed: () => void;
  onPresented?: () => void;
};

/** Where a video goes: its log, who can watch because of that, and the board. A tap counts at once. */
export default function PlaceSheet({
  log,
  picker,
  board,
  visible,
  onClose,
  onFullyDismissed,
  onPresented,
}: PlaceSheetProps) {
  const { t } = useTranslation('video');
  const { boardName, choices } = board;
  return (
    <VideoLogSheet
      {...log.choices}
      title={t('yours.logAndBoard')}
      visible={visible}
      onClose={onClose}
      onFullyDismissed={onFullyDismissed}
      onPresented={onPresented}
    >
      {picker ? (
        <>
          <SectionHeader title={t('yours.whoWatches')} />
          <AudienceChoice picker={picker} disabled={false} />
        </>
      ) : null}
      {choices ? (
        <>
          <SectionHeader title={t('place.which')} />
          <BoardOptions boardName={boardName} {...choices} />
        </>
      ) : null}
    </VideoLogSheet>
  );
}
