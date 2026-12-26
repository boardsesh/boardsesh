import { useMemo, useSyncExternalStore } from 'react';
import { isSameVideo } from '../attempts/link-version';
import type { Attempt } from '../attempts/types';
import { sendSlot } from './posted-sends';
import { eligibleSend, isPostOf, isStillApproved, type ApprovedSend, type QueuedSend } from './send-batch';
import { postViews, videoPosts } from './video-posts';

/** The list shows queue membership, never progress. Follow a replacement ID by
 * the independent file it kept, and reuse the snapshot while those IDs agree. */
function receiptReader(receipts: readonly QueuedSend[]) {
  const byId = new Map(receipts.map((item) => [item.postId, item]));
  const byFile = new Map<string, QueuedSend>();
  for (const item of receipts) {
    if (item.queueUri) {
      byFile.set(item.queueUri, item);
    }
  }
  let previous = new Map<string, QueuedSend>();
  return () => {
    if (!receipts.length) {
      return previous;
    }
    const next = new Map<string, QueuedSend>();
    let changed = false;
    for (const post of postViews.all()) {
      const receipt = byId.get(post.id) ?? byFile.get(post.uri);
      if (!receipt || next.has(receipt.attempt.id)) {
        continue;
      }
      const key = receipt.attempt.id;
      const prior = previous.get(key);
      if (prior?.postId === post.id) {
        next.set(key, prior);
      } else {
        next.set(key, post.id === receipt.postId ? receipt : { ...receipt, postId: post.id });
        changed = true;
      }
    }
    if (changed || previous.size !== next.size) {
      previous = next;
    }
    return previous;
  };
}

export function useSendBatch(
  clips: readonly Attempt[],
  approved: readonly ApprovedSend[],
  receipts: readonly QueuedSend[],
) {
  const read = useMemo(() => receiptReader(receipts), [receipts]);
  const live = useSyncExternalStore(videoPosts.subscribe, read, read);
  const { rows, eligible, posted } = useMemo(() => {
    const byAttempt = new Map(receipts.map((entry) => [entry.attempt.id, entry]));
    const eligible = new Map<string, Attempt>();
    const posted = new Map<string, QueuedSend>();
    // One that left their photos keeps its card, because what became of its post is told there.
    const linked = new Set(approved.flatMap(({ attempt: { id, link } }) => (link ? [id] : [])));
    const rows = clips.filter((clip) => {
      const receipt = byAttempt.get(clip.id);
      // Posting it can have filed it under another log, and then it is up at the angle of that one.
      if (receipt && isPostOf(receipt.attempt, clip)) {
        posted.set(clip.id, receipt);
      }
      if (eligibleSend(clip)) {
        eligible.set(clip.id, clip);
      }
      return posted.has(clip.id) || eligible.has(clip.id) || linked.has(clip.id);
    });
    return { rows, eligible, posted };
  }, [approved, clips, receipts]);
  const selected = useMemo(
    () =>
      approved.filter((item) => {
        const row = eligible.get(item.attempt.id);
        return row && isStillApproved(item, row);
      }),
    [approved, eligible],
  );
  /** Approved before the climber changed the video in their photos, so it left the selection without a tap. */
  const changed = useMemo(() => {
    const now = new Map(clips.map((clip) => [clip.id, clip]));
    return new Set(
      approved.flatMap(({ attempt: { id, link, version } }) =>
        link && now.has(id) && !isSameVideo(version, now.get(id)?.version) ? [id] : [],
      ),
    );
  }, [approved, clips]);
  const chosen = useMemo(() => new Map(selected.map((entry) => [entry.attempt.id, entry])), [selected]);
  const occupied = useMemo(() => {
    const slots = new Map<string, Set<string>>();
    for (const { attempt } of [...selected, ...live.values()]) {
      const key = sendSlot(attempt);
      const ids = slots.get(key) ?? new Set<string>();
      ids.add(attempt.id);
      slots.set(key, ids);
    }
    return (clip: Attempt) => {
      const ids = slots.get(sendSlot(clip));
      return !!ids && (ids.size > 1 || !ids.has(clip.id));
    };
  }, [selected, live]);
  return { rows, selected, changed, chosen, posted, live, occupied };
}
