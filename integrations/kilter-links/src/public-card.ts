export const uuidPattern = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i;

export const validAngle = (s: string) => /^(?:0|5|[1-6][05]|70)$/.test(s);

// This workspace ships alone. The API independently parses the path and checks
// anonymous visibility again for both metadata and image requests.
export function publicPath(url: URL): string | undefined {
  const path = url.pathname
    .replace(/^\/(?:en|de|es|fr|it|zh-CN)\//, '/')
    .replace(/\/$/, '')
    .replace(/(\/-?\d{1,2})\/play\/(?=[\w-]+$)/, '$1/view/');
  const params = url.searchParams;
  const recap = /^\/profile\/[\w-]{1,100}\/recap\/\d{4}-\d\d$/.test(path);
  if (url.hash || path.length > 2048 || path.includes('//')) {
    return;
  }
  for (const key of params.keys()) {
    if (/^(utm_\w+|from|ref|source|share|fbclid|gclid)$/.test(key)) {
      continue;
    }
    if (!recap || !['tz', 'board'].includes(key) || params.getAll(key).length !== 1) {
      return;
    }
  }
  if (recap) {
    const zone = params.get('tz');
    const board = params.get('board');
    if ((zone !== null && !/^[\w/+.-]{1,80}$/.test(zone)) || (board !== null && !/^[a-z0-9_-]{1,30}$/.test(board))) {
      return;
    }
    const query = new URLSearchParams();
    if (zone) {
      query.set('tz', zone);
    }
    if (board) {
      query.set('board', board);
    }
    return path + (query.size ? '?' + query : '');
  }
  if (
    /^\/(playlists|join|session)\/[A-Za-z0-9-]{1,100}$/.test(path) ||
    /^\/profile\/[\w-]{1,100}$/.test(path) ||
    /^\/(gym|b)\/[a-z0-9-]{1,120}$/.test(path) ||
    /^\/b\/[a-z0-9-]{1,120}\/-?\d{1,2}\/list$/.test(path)
  ) {
    return path;
  }
  if (path.startsWith('/session/')) {
    const id = decodeURIComponent(path.slice(9));
    if (/^daily:(?:[\w-]{1,100}:\d{4}-\d\d-\d\d|board:[\w-]{1,100}:[\w-]{1,100})$/.test(id)) {
      return '/session/' + id;
    }
  }
  if (path.startsWith('/setter/')) {
    const name = decodeURIComponent(path.slice(8));
    if (name.trim() && name.length <= 100 && !/[\p{Cc}\\/?#]/u.test(name)) {
      return '/setter/' + encodeURIComponent(name);
    }
  }
  const climb =
    /^\/(?:b\/[a-z0-9-]{1,120}|[a-z0-9_-]+\/[\w-]+\/[\w-]+\/[\w,-]+)\/(-?\d{1,2})\/view\/(?:[\w-]+-)?([a-f0-9-]{36}|[a-f0-9]{32})$/i.exec(
      path,
    );
  if (!climb || !uuidPattern.test(climb[2])) {
    return;
  }
  if (!path.startsWith('/kilter/')) {
    return path;
  }
  if (!validAngle(climb[1])) {
    return;
  }
  // Kilter catalogue IDs are lowercase. Keep the exact setup and readable slug.
  return path.slice(0, -climb[2].length) + climb[2].toLowerCase();
}

export async function resolvePublicCard(path: string, request: typeof fetch) {
  const base = 'https://api.boardsesh.com/v1/previews/share';
  const expectedUrl = path.startsWith('/share-links/')
    ? 'https://bse.sh' + path.slice('/share-links'.length)
    : 'https://www.boardsesh.com' + path;
  const query = new URLSearchParams({ path });
  const response = await request(base + '?' + query, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (response.status === 404 || response.status === 400) {
    return;
  }
  if (response.status !== 200) {
    throw Error('Preview unavailable');
  }
  const row = (await response.json()) as Record<string, unknown> | null;
  if (
    !row ||
    row.image !== base + '.jpg?' + query ||
    row.url !== expectedUrl ||
    typeof row.title !== 'string' ||
    typeof row.description !== 'string'
  ) {
    return;
  }
  return { label: row.title, url: row.url, image: row.image as string };
}
