import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { Comment } from '@boardsesh/shared-schema';
import { AppMenu } from '../AppMenu';
import { useBlockWords } from '../user-blocks/use-block-words';
import { ACTION_ICONS, type CommentAction } from './comment-actions';

type CommentOptionsProps = {
  comment: Comment;
  actions: readonly CommentAction[];
  onAct: (action: CommentAction, comment: Comment) => void;
};

/** The ⋯ on a comment. */
export const CommentOptions = memo(function CommentOptions({ comment, actions, onAct }: CommentOptionsProps) {
  const { t } = useTranslation('common');
  const { block } = useBlockWords(comment.userDisplayName);
  const labels: Record<CommentAction, string> = {
    delete: t('comment.delete.confirm'),
    remove: t('comment.remove.action'),
    report: t('comment.report.title'),
    block,
  };
  return (
    <AppMenu
      iconName="more"
      iconAppearance="plain"
      accessibilityLabel={t('comment.options')}
      actions={actions.map((action) => ({
        label: labels[action],
        systemIcon: ACTION_ICONS[action],
        destructive: action !== 'report',
      }))}
      onSelectIndex={(index) => {
        const action = actions[index];
        if (action) {
          onAct(action, comment);
        }
      }}
    />
  );
});
