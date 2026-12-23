import { matchShare, optedOut, type Share, type Submission } from './match.ts';
import type { Card } from './catalogue.ts';

type Source = {
  subredditName: string;
  createdAt: Date;
  authorId?: string;
  authorName: string;
  removed: boolean;
  locked: boolean;
  spam: boolean;
};
type Post = Source &
  Submission & {
    archived: boolean;
    removedByCategory?: string;
    nsfw: boolean;
    spoiler: boolean;
    crosspostParentId?: string;
    stickied: boolean;
    quarantined: boolean;
  };
type Comment = Source & { body: string; bannedAtUtc: number };
type Services = {
  read: () => Promise<Post>;
  readComment?: () => Promise<Comment>;
  appName?: string;
  subreddit?: string;
  resolve: (share: Share) => Promise<Card | undefined>;
  claim: () => Promise<boolean>;
  submit: (content: Content) => Promise<void>;
};
export type Content = Card | { image: string };
export function contentFor(share: Share, card: Card): Content | undefined {
  // Both resolvers verify the exact JPEG route and query before we select the Reddit artwork.
  const image = card.image && card.image + '&surface=reddit';
  if ('path' in share) {
    return image ? { image } : undefined;
  }
  return image ? { ...card, image } : card;
}

function blocked(source: Source, appName?: string) {
  return (
    !source.authorId ||
    source.authorName === '[deleted]' ||
    source.authorName.toLowerCase() === appName?.toLowerCase() ||
    source.removed ||
    source.locked ||
    source.spam
  );
}

export async function reply(enabled: unknown, services: Services) {
  if (enabled !== true) {
    return;
  }
  const comment = await services.readComment?.();
  if (comment && (blocked(comment, services.appName) || comment.bannedAtUtc)) {
    return;
  }
  const post = await services.read();
  const age = Date.now() - (comment ?? post).createdAt.getTime();
  if (
    post.subredditName.toLowerCase() !== (services.subreddit ?? 'kilterboard') ||
    (comment && comment.subredditName.toLowerCase() !== post.subredditName.toLowerCase()) ||
    blocked(post, services.appName) ||
    !Number.isFinite(age) ||
    age < 0 ||
    age > 15 * 60_000 ||
    post.archived ||
    post.removedByCategory ||
    post.nsfw ||
    post.spoiler ||
    post.crosspostParentId ||
    post.stickied ||
    post.quarantined ||
    optedOut([post.title, post.body].join('\n'))
  ) {
    return;
  }
  const share = matchShare(comment ? { title: '', body: comment.body } : post);
  // Existing Kilter portal replies remain limited to new posts.
  if (!share || (comment && !('path' in share))) {
    return;
  }
  const card = await services.resolve(share);
  const content = card && contentFor(share, card);
  // Keep the claim even on timeout. Reddit may already have accepted the reply.
  if (content && (await services.claim())) {
    await services.submit(content);
  }
}
