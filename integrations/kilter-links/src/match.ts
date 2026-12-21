export type Submission = { title: string; body?: string; url?: string };
export type Share = { uuid: string; angle: number; boardseshLayout?: 1 | 8 };
export const uuidPattern = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i;

export const validAngle = (s: string) => /^(?:0|5|[1-6][05]|70)$/.test(s);

function parseShare(href: string): Share | undefined {
  const { hostname, pathname, searchParams } = new URL(href);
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
  const path = /^\/kilter\/(original|homewall)\/[a-z0-9-]+\/[a-z0-9_-]+\/(\d+)\/view\/([^/]+)\/?$/i.exec(pathname);
  if (!path || !validAngle(path[2])) {
    return;
  }
  const uuid = /^(?:[a-z0-9_-]+-)?([a-f0-9-]{36}|[a-f0-9]{32})$/i.exec(path[3])?.[1];
  if (!uuid || !uuidPattern.test(uuid)) {
    return;
  }
  return {
    uuid: uuid.toLowerCase(),
    angle: Number(path[2]),
    boardseshLayout: path[1].toLowerCase() === 'original' ? 1 : 8,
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
  const mentions = text.match(/climbUuid|boardsesh\.com/gi)?.length ?? 0;
  let share: Share | undefined;
  let count = 0;
  for (const [, href] of text.matchAll(
    /(?:^|[\s(<])(https:\/\/(?:portal\.kiltergrips\.com|(?:www\.)?boardsesh\.com)\/[^\s<>()[\]]+)/gi,
  )) {
    const next = parseShare(href.replace(/[.,!;]+$/, ''));
    if (
      !next ||
      (share &&
        (share.uuid !== next.uuid || share.angle !== next.angle || share.boardseshLayout !== next.boardseshLayout))
    ) {
      return;
    }
    share = next;
    count++;
  }
  if (count === mentions) {
    return share;
  }
}
