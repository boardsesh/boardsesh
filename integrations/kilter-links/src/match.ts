import { publicPath, validAngle, uuidPattern } from './public-card.ts';
export { validAngle, uuidPattern };
export type Submission = { title: string; body?: string; url?: string };
export type Share = { path: string } | { uuid: string; angle: number; boardseshLayout?: 1 | 8 };
function parseShare(href: string): Share | undefined {
  const { hostname, pathname, searchParams } = new URL(href);
  if (hostname === 'bse.sh' || hostname === 'www.bse.sh') {
    if (!/^https:\/\/(?:www\.)?bse\.sh\/[cputsgb]\/[A-Za-z0-9]{8}$/.test(href)) {
      return;
    }
    return { path: '/share-links' + pathname };
  }
  if (hostname === 'portal.kiltergrips.com') {
    const [uuid, ...rest] = searchParams.getAll('climbUuid');
    const [angle, ...more] = searchParams.getAll('angle');
    if (
      pathname !== '/search/climbs' ||
      rest.length ||
      more.length ||
      !uuidPattern.test(uuid) ||
      uuid.length !== 36 ||
      !validAngle(angle)
    ) {
      return;
    }
    return { uuid: uuid.toLowerCase(), angle: Number(angle) };
  }
  const clean = publicPath(new URL(href));
  if (!clean) {
    return;
  }
  const path =
    /^\/kilter\/(?:(original)\/12x14-commercial\/screw_bolt|(homewall)\/10x12-full-ride\/main-kicker_main_aux-kicker_aux)\/(\d+)\/view\/([^/]+)$/i.exec(
      clean,
    );
  if (!path) {
    return { path: clean };
  }
  const uuid = /^(?:[a-z0-9_-]+-)?([a-f0-9-]{36}|[a-f0-9]{32})$/i.exec(path[4])?.[1];
  if (!uuid || !uuidPattern.test(uuid)) {
    return;
  }
  return {
    uuid: uuid.toLowerCase(),
    angle: Number(path[3]),
    boardseshLayout: path[1] ? 1 : 8,
  };
}

export function optedOut(text: string) {
  return /\[no bot\]/i.test(text.replace(/\\([[\]])/g, '$1'));
}

// Only parse the destination. Never fetch a URL supplied by a redditor.
export function matchShare({ title, body = '', url = '' }: Submission): Share | undefined {
  const text = [title, body, url]
    .join('\n')
    .replaceAll('&amp;', '&')
    .replaceAll('&gt;', '>')
    .replace(/\\([&_[\]])/g, '$1')
    // Collapse only identical label and target. A conflicting label is ambiguous.
    .replace(/\[(https:\/\/[^\s[\]()]+)\]\(\1\)/g, '($1)');
  if (optedOut(text) || /^\s*>|>!|\x60/im.test(text)) {
    return;
  }
  const mentions = text.match(/climbUuid|boardsesh\.com|bse\.sh/gi)?.length ?? 0;
  let share: Share | undefined;
  let count = 0;
  for (const [, href] of text.matchAll(
    /(?:^|[\s(<])(https:\/\/(?:portal\.kiltergrips\.com|(?:www\.)?(?:boardsesh\.com|bse\.sh))\/[^\s<>()[\]]+)/gi,
  )) {
    let next: Share | undefined;
    try {
      if (/\\|\/(?:\.|%2e){1,2}(?:\/|$)/i.test(href)) {
        return;
      }
      next = parseShare(href.replace(/[.,!;]+$/, ''));
    } catch {
      return;
    }
    if (!next || (share && JSON.stringify(share) !== JSON.stringify(next))) {
      return;
    }
    share = next;
    count++;
  }
  if (count === mentions) {
    return share;
  }
}
