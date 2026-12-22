import {
  context,
  createServer,
  getServerPort,
  media,
  reddit,
  redis,
  RichTextBuilder,
  settings,
} from '@devvit/web/server';
import { isT3, isT1, type OnPostCreateRequest, type OnCommentCreateRequest } from '@devvit/web/shared';
import { resolveShare } from './catalogue.ts';
import { reply, type Content } from './reply.ts';

async function comment(card: Content, diagram: boolean) {
  const richtext = new RichTextBuilder();
  const withText = 'url' in card;
  if (withText) {
    richtext
      .paragraph((p) => p.text({ text: card.label }))
      .paragraph((p) =>
        p.link({ text: 'View the climb on Boardsesh', url: card.url }).text({ text: ' · Automated reply' }),
      );
  }
  if (diagram && card.image) {
    try {
      const community = await reddit.getCurrentSubreddit();
      if (community.settings.allowedMediaInComments.includes('static')) {
        const { mediaUrl } = await media.upload({ url: card.image, type: 'image' });
        if (mediaUrl) {
          return richtext.image({ mediaUrl });
        }
      }
    } catch {
      console.warn('Smartlink graphic unavailable');
    }
  }
  // A Boardsesh share already contains its link. Never send a fallback comment.
  return withText ? richtext : undefined;
}

async function handle(event: OnPostCreateRequest | OnCommentCreateRequest) {
  if (event.type !== 'PostCreate' && event.type !== 'CommentCreate') {
    return;
  }
  const subreddit = context.subredditName?.toLowerCase();
  if (subreddit !== 'kilterboard' && subreddit !== 'boardsesh_links_dev') {
    return;
  }
  const post = event.post;
  if (post?.deleted || post?.spam || post?.unlisted || post?.isPromoted || post?.isClubContent) {
    return;
  }
  const input = event.type === 'CommentCreate' ? event.comment : undefined;
  if (
    event.type === 'CommentCreate' &&
    (!input ||
      input.deleted ||
      input.spam ||
      input.collapsedBecauseCrowdControl ||
      !/(?:boardsesh\.com|bse\.sh)/i.test(input.body) ||
      event.author?.name?.toLowerCase() === context.appSlug?.toLowerCase())
  ) {
    return;
  }
  const postId = input?.postId ?? post?.id;
  const commentId = input?.id;
  if (!isT3(postId) || !/^t3_[a-z0-9]+$/.test(postId)) {
    return;
  }
  if (input && (!isT1(commentId) || !/^t1_[a-z0-9]+$/.test(commentId) || (post && postId !== post.id))) {
    return;
  }
  const id = isT1(commentId) ? commentId : postId;
  const options = await settings.getAll();
  if (input && options.diagram === false) {
    return;
  }
  await reply(options.reply, {
    appName: context.appSlug,
    subreddit,
    read: () => reddit.getPostById(postId),
    readComment: isT1(id)
      ? async () => {
          const current = await reddit.getCommentById(id);
          if (current.postId !== postId) {
            throw Error('Unexpected parent');
          }
          return current;
        }
      : undefined,
    resolve: (share) => resolveShare(share, fetch, { issueShortLink: true }),
    claim: async () =>
      (await redis.set('reply:' + id, '1', { nx: true, expiration: new Date(Date.now() + 86400000) })) === 'OK',
    submit: async (card) => {
      const richtext = await comment(card, options.diagram !== false);
      if (richtext) {
        await reddit.submitComment({ id, runAs: 'APP', richtext });
      }
    },
  });
}

createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/internal/kilter') {
    res.writeHead(404).end();
    return;
  }
  try {
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      body += chunk;
    }
    await handle(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': 2 }).end('{}');
  } catch {
    console.error('Kilter share processing failed');
    res.writeHead(500).end();
  }
}).listen(getServerPort());
