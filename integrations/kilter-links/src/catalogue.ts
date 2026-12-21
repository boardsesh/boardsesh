import { type Share, uuidPattern, validAngle } from './match.ts';

const boards = {
  original: {
    layoutId: 1,
    sizeId: 7,
    sets: '1,20',
    path: 'original/12x14-commercial/screw_bolt',
    label: 'Kilter Original',
  },
  home: {
    layoutId: 8,
    sizeId: 25,
    sets: '26,27,28,29',
    path: 'homewall/10x12-full-ride/main-kicker_main_aux-kicker_aux',
    label: 'Kilter Homewall',
  },
} as const;

type Board = (typeof boards)[keyof typeof boards];
type Row = Share & {
  name: string;
  setter_username: string;
  difficulty: string;
  statsAngle: number | null;
  layoutId: number;
  is_draft: boolean;
  is_hidden: boolean;
  frames: string;
  compatibleSizeIds: number[] | null;
};
export type Card = { label: string; url: string; image?: string };

const fields =
  'uuid name setter_username layoutId angle difficulty statsAngle is_draft is_hidden frames compatibleSizeIds';
const query = `query KilterLink($id: ID!, $angle: Int!) {
  ${Object.entries(boards)
    .map(
      ([key, b]) =>
        `${key}: climb(boardName:"kilter", layoutId:${b.layoutId}, sizeId:${b.sizeId}, setIds:"${b.sets}", angle:$angle, climbUuid:$id) { ${fields} }`,
    )
    .join('\n')}
}`;

export async function resolveShare(share: Share, request = fetch): Promise<Card | undefined> {
  if (!uuidPattern.test(share.uuid) || !validAngle(String(share.angle))) {
    return;
  }
  const response = await request('https://ws.boardsesh.com/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(4500),
    body: JSON.stringify({
      query,
      variables: { id: share.uuid, angle: share.angle },
    }),
  });
  if (!response.ok) {
    throw new Error('Catalogue unavailable');
  }
  const { data, errors } = (await response.json()) as {
    data?: Record<keyof typeof boards, Row | null>;
    errors?: unknown;
  };
  if (errors || !data || data.original === undefined || data.home === undefined) {
    throw new Error('Incomplete catalogue response');
  }
  if (!!data.original === !!data.home) {
    return;
  }
  const row = data.original ?? data.home;
  const board = data.original ? boards.original : boards.home;
  if (
    !row ||
    row.uuid !== share.uuid ||
    row.angle !== share.angle ||
    row.layoutId !== board.layoutId ||
    (share.boardseshLayout !== undefined && share.boardseshLayout !== row.layoutId) ||
    row.is_hidden !== false ||
    row.is_draft !== false ||
    (row.compatibleSizeIds && !row.compatibleSizeIds.includes(board.sizeId))
  ) {
    return;
  }
  return card(row, board);
}

function card(row: Row, b: Board): Card | undefined {
  // Render catalogue strings as literal text. Reject control characters, links and mentions.
  const safe = (s: string) =>
    typeof s === 'string' && s.trim().length > 0 && s.length <= 100 && !/[\p{C}@/]|www\.|\w\.\w{2,}/iu.test(s);
  if (!safe(row.name) || !safe(row.setter_username)) {
    return;
  }
  const slug = row.name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s-]+/g, '-')
    .replace(/^-|-$/g, '');
  const url = `https://www.boardsesh.com/kilter/${b.path}/${row.angle}/view/${slug ? slug + '-' : ''}${row.uuid}`;
  const label = `${row.name} by ${row.setter_username} · ${b.label} · ${row.angle}°`;
  // Use the shared angle directly. The page's og:image can use a different canonical angle.
  if (!/^(?:p\d+r\d+){1,100}$/.test(row.frames)) {
    return { label, url };
  }
  // Match the web smartlink renderer's grade validation. Never borrow a grade
  // from a different angle or from the author's Reddit text.
  const grade = row.difficulty?.trim();
  const params = new URLSearchParams({
    board_name: 'kilter',
    layout_id: String(b.layoutId),
    size_id: String(b.sizeId),
    set_ids: b.sets,
    frames: row.frames,
    format: 'jpeg',
    render_mode: 'aura',
    field_color: '#181225',
    n: row.name,
    ...(row.statsAngle === row.angle && grade && /^[A-Za-z0-9+/. -]{1,16}$/.test(grade) ? { g: grade } : {}),
    s: row.setter_username,
    angle: String(row.angle),
  });
  return { label, url, image: 'https://ws.boardsesh.com/og/climb?' + params };
}
