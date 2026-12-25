import { useTranslation } from 'react-i18next';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import type { IconName } from '../icon-map';
import type { Hurdle } from './share-video-step';

type HurdleWords = { icon: IconName; title: string; body?: string };

/** What a climber hears about each of them. */
export function useHurdleWords() {
  const { t } = useTranslation('video');
  return (hurdle: Hurdle): HurdleWords => {
    switch (hurdle) {
      case 'signed-out':
        return { icon: 'person', title: t('share.signInTitle') };
      case 'several':
        return { icon: 'video', title: t('share.severalTitle'), body: t('share.severalBody') };
      case 'too-large':
        return { icon: 'video', title: t('share.tooLargeTitle'), body: t('share.tooLargeBody') };
      case 'phone-full':
        return { icon: 'warning', title: t('share.phoneFullTitle'), body: t('share.phoneFullBody') };
      case 'unreadable':
        return { icon: 'warning', title: t('post.unreadable'), body: t('share.unreadableBody') };
      case 'interrupted':
        return { icon: 'warning', title: t('share.interruptedTitle'), body: t('share.interruptedBody') };
      case 'empty':
        return { icon: 'video', title: t('share.emptyTitle'), body: t('share.emptyBody') };
      case 'no-signal':
        return { icon: 'offline.unavailable', title: t('share.noSignalTitle'), body: t('share.noSignalBody') };
      case 'no-answer':
        return { icon: 'warning', title: t('share.noAnswerTitle'), body: t('share.noAnswerBody') };
    }
  };
}

type HurdleViewProps = { hurdle: Hurdle; onSignIn: () => void; onRetry: () => void };

/** Why there is no climb to choose, and what the climber can do about it. */
export function HurdleView({ hurdle, onSignIn, onRetry }: HurdleViewProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { icon, title, body } = useHurdleWords()(hurdle);
  const resolveAction = () => {
    switch (hurdle) {
      case 'signed-out':
        return <Button title={t('share.signIn')} onPress={onSignIn} />;
      case 'no-answer':
        return <Button title={common('actions.retry')} onPress={onRetry} />;
      default:
        return undefined;
    }
  };
  return <EmptyState size="screen" icon={icon} title={title} body={body} actions={resolveAction()} />;
}
