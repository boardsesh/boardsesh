import { useTranslation } from 'react-i18next';
import type { Trouble } from '../../lib/attempts/cant-play';
import { removalWords } from '../../components/attempts/removal-words';
import { useTroubleWords } from '../../components/attempts/use-trouble-words';
import { useAttemptMenu } from '../../components/video-player/use-attempt-menu';
import { selectionActions, type SelectionAction } from '../../components/your-videos/selection-actions';
import type { Attempt } from '../../lib/attempts/types';
import { useConfirm } from '../../providers/dialog-provider';

/**
 * A private video in a story. `trouble`: why it doesn't play, which goes with the moment `error`. `isLinked`: it stays
 * in their photos. `isAway`: it is only in their personal storage, which is not connected.
 */
export type SceneAttempt = { isSend?: boolean; trouble?: Trouble; isLinked?: boolean; isAway?: boolean };

const noop = () => {};

const CLIP: Attempt = {
  id: 'story',
  boardName: 'kilter',
  climbUuid: 'story-climb',
  climbName: 'Left Hand First',
  layoutId: 1,
  angle: 40,
  isMirror: false,
  sessionId: null,
  tickUuid: null,
  outcome: 'try',
  recordedAt: 0,
  attemptNumber: 1,
  durationMs: 24_000,
  startMs: 0,
  endMs: 24_000,
  coverMs: 0,
  bytes: 214_000_000,
  width: 720,
  height: 1280,
  postId: null,
  local: true,
  cloud: false,
};

const NO_WORK: Record<SelectionAction, () => void> = {
  compareTries: noop,
  compareBeta: noop,
  shareInstagram: noop,
  changeLog: noop,
  changeClimb: noop,
  markSend: noop,
  markAttempt: noop,
  keepCopy: noop,
  updateCopy: noop,
  removeCopy: noop,
  exportOriginal: noop,
  evict: noop,
  removeRemote: noop,
  remove: noop,
};

/** Its ⋯, with the question that Remove asks, and what the stage says when it doesn't play. */
export function useSceneAttempt({ isSend = false, trouble, isLinked = false, isAway = false }: SceneAttempt = {}) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const { message, action } = useTroubleWords(trouble ?? null);
  const isStuck = isAway || trouble !== undefined;
  // One in iCloud can still be had.
  const canOpen = !isStuck || trouble === 'cloud';
  const clip: Attempt = {
    ...CLIP,
    outcome: isSend ? 'send' : 'try',
    ...(isLinked ? { link: canOpen ? ('here' as const) : ('gone' as const) } : null),
    local: canOpen && !isLinked,
    cloud: isAway,
  };
  const askRemoval = () =>
    void confirm({
      ...removalWords([{ id: clip.id, bytes: clip.bytes, isElsewhere: isLinked, isLastCopy: false }], [clip], t),
      confirmLabel: t('storage.remove'),
      cancelLabel: common('actions.cancel'),
      destructive: true,
    });
  const menu = useAttemptMenu({
    edit: isStuck ? null : noop,
    compare: canOpen ? noop : null,
    seeAttempts: noop,
    offered: selectionActions([clip], {
      // The player has one Compare for both.
      canCompare: false,
      canWatch: true,
      canDraw: true,
      isSyncing: false,
      isPosted: () => false,
    }),
    work: { ...NO_WORK, remove: askRemoval },
    isTaken: false,
  });
  const stuck = isAway
    ? { words: t('attemptPage.away') }
    : { words: message, action: action ?? undefined, tryAgain: noop };
  return {
    menu,
    isStuck,
    canPost: isSend && canOpen,
    notice: isStuck ? { ...stuck, isReadOut: true as const } : null,
  };
}
