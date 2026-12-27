import { useTranslation } from 'react-i18next';
import type { PostProblem } from './use-posting';

/** Why a video is not on its way, for the climber. */
export function useProblemWords(problem: PostProblem | null): string | null {
  const { t } = useTranslation('video');
  if (problem === null || typeof problem === 'object') {
    return problem?.words ?? null;
  }
  return {
    'signed-out': t('post.signedOut'),
    'file-gone': t('sent.reason.fileGone'),
    'too-large': t('sent.reason.tooLarge'),
    'phone-full': t('sent.reason.phoneFull'),
    'not-smaller': t('post.notSmaller'),
    'not-cropped': t('post.notCropped'),
    'wrong-length': t('post.failed'),
    'not-copied': t('post.failed'),
    changed: t('post.changed'),
    unknown: t('post.failed'),
  }[problem];
}
