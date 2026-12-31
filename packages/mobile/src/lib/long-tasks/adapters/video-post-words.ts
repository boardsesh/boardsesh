import type { Words } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';
import type { PostStatus } from '../../video-post/post-queue';
import type { PostFailure } from '../../video-post/video-post';

// The words of the task for posting videos: which key says what, and the key as a sentence. The keys are the ones that
// Your videos uses, so both say the same.

type WordParams = Words['params'];
export const videoWords = (key: string, params?: WordParams): Words => ({
  namespace: 'video',
  key,
  ...(params && { params }),
});

const REASON_KEYS: Readonly<Record<PostFailure, string>> = {
  'too-long': 'sent.reason.tooLong',
  'too-large': 'sent.reason.tooLarge',
  unreadable: 'sent.reason.unreadable',
  'no-video': 'sent.reason.noVideo',
  timeout: 'sent.reason.timeout',
  expired: 'sent.reason.expired',
  internal: 'sent.reason.internal',
  removed: 'sent.reason.removed',
  unavailable: 'sent.reason.unavailable',
  'public-confirmation': 'sent.reason.publicConfirmation',
  'slot-taken': 'archivePublish.occupied',
  limit: 'sent.reason.limit',
  rules: 'sent.reason.rules',
  stopped: 'sent.reason.stopped',
  'kept-dropping': 'sent.reason.keptDropping',
  'file-gone': 'sent.reason.fileGone',
  'phone-full': 'sent.reason.phoneFull',
};

type Failed = Extract<PostStatus, { kind: 'failed' }>;

/** A video that never got into the queue brings a sentence of its own, but a task keeps keys only. */
function reasonKey(status: Failed): string {
  if (status.reason === 'not-queued') {
    return status.canTryAgain ? 'post.failed' : 'postingNow.again';
  }
  return REASON_KEYS[status.reason];
}

/** Why, when they all failed for one reason. How many, when they didn't. */
export function failedWords(failed: readonly Failed[]): Words {
  const [key, ...others] = new Set(failed.map(reasonKey));
  return key !== undefined && others.length === 0
    ? videoWords(key)
    : videoWords('postingNow.failed', { count: failed.length });
}

/** Null for words of another kind of task, or of an older version of the app. */
export function videoPostWords(t: TFunction<'video'>, { key, params }: Words): string | null {
  const count = Number(params?.count ?? 0);
  switch (key) {
    case 'postingNow.title':
      return t('postingNow.title', { count });
    case 'postingNow.toast':
      return t('postingNow.toast', { count });
    case 'storage.removeTitle':
      return t('storage.removeTitle', { count });
    case 'postingNow.failed':
      return t('postingNow.failed', { count });
    case 'postingNow.again':
      return t('postingNow.again');
    case 'post.failed':
      return t('post.failed');
    case 'sent.preparingAway':
      return t('sent.preparingAway');
    case 'archivePublish.occupied':
      return t('archivePublish.occupied');
    case 'sent.reason.tooLong':
      return t('sent.reason.tooLong');
    case 'sent.reason.tooLarge':
      return t('sent.reason.tooLarge');
    case 'sent.reason.unreadable':
      return t('sent.reason.unreadable');
    case 'sent.reason.noVideo':
      return t('sent.reason.noVideo');
    case 'sent.reason.timeout':
      return t('sent.reason.timeout');
    case 'sent.reason.expired':
      return t('sent.reason.expired');
    case 'sent.reason.internal':
      return t('sent.reason.internal');
    case 'sent.reason.removed':
      return t('sent.reason.removed');
    case 'sent.reason.unavailable':
      return t('sent.reason.unavailable');
    case 'sent.reason.publicConfirmation':
      return t('sent.reason.publicConfirmation');
    case 'sent.reason.limit':
      return t('sent.reason.limit');
    case 'sent.reason.rules':
      return t('sent.reason.rules');
    case 'sent.reason.stopped':
      return t('sent.reason.stopped');
    case 'sent.reason.keptDropping':
      return t('sent.reason.keptDropping');
    case 'sent.reason.fileGone':
      return t('sent.reason.fileGone');
    case 'sent.reason.phoneFull':
      return t('sent.reason.phoneFull');
    default:
      return null;
  }
}
