import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLeaveAfterDismiss } from '../play-drawer/climbers/use-leave-after-dismiss';
import { SheetTopBar } from '../SheetTopBar';
import { CommentSheet } from '../you/CommentSheet';
import { useCommentReviewWords } from './use-comment-review-words';
import type { OpenThread } from './use-open-place';

type ReportedThreadSheetProps = {
  /** Null while it is closed. */
  thread: OpenThread | null;
  /** Called once the sheet is away: a page pushed under it could not be seen. */
  onOpenProfile: (userId: string) => void;
  onClose: () => void;
};

/** The thread a reported comment is in, as every climber gets it. */
export function ReportedThreadSheet({ thread, onOpenProfile, onClose }: ReportedThreadSheetProps) {
  const { t } = useTranslation('you');
  const words = useCommentReviewWords();
  const { leave, onFullyDismissed } = useLeaveAfterDismiss(onClose);
  // It stays drawn while the sheet slides away.
  const [held, setHeld] = useState(thread);
  if (thread !== null && thread !== held) {
    setHeld(thread);
  }
  const shown = thread ?? held;
  return (
    <CommentSheet
      visible={thread !== null}
      entityId={shown?.entityId ?? null}
      entityType={shown?.entityType}
      header={
        <SheetTopBar
          title={t('mobile.comments.title')}
          subtitle={shown ? words.place(shown.entityType) : undefined}
          leading={{ kind: 'close', onPress: onClose }}
        />
      }
      onOpenProfile={(userId) => leave(() => onOpenProfile(userId))}
      onFullyDismissed={onFullyDismissed}
      onClose={onClose}
    />
  );
}
