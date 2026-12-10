import { connect } from 'node:net';
import type { Page } from '@playwright/test';
import postgres from 'postgres';
import {
  CREATE_GYM,
  CREATE_GYM_KIOSK,
  GET_GYM_BY_SLUG,
  GET_GYM_KIOSKS,
  LINK_BOARD_TO_GYM,
  UPDATE_GYM,
  UPDATE_GYM_KIOSK,
} from '@boardsesh/graphql/operations';
import { KIOSK_LAYOUT_VERSION } from '@boardsesh/kiosk';

/**
 * The fictional gym every gym-admin help screenshot shows. Created once on the
 * local dev database and reused on later runs, so a re-capture after a UI change
 * shoots the same gym with the same boards and displays.
 *
 * The run needs the local dev stack (`vp run dev`). It never runs against
 * production: it writes a gym, a kiosk and board links as the test user, and
 * inserts one unclaimed gym and one lit climb per board straight into the dev database.
 */
export const FIXTURE_GYM = {
  name: 'Crimp Factory',
  slug: 'crimp-factory-help-shots',
  description: 'Bouldering gym with a Kilter Board and a MoonBoard in the back room.',
  hours: 'Mon–Fri 6am–10pm, Sat–Sun 8am–8pm',
  address: '12 Chalk Lane, Wellington 6011, New Zealand',
  website: 'https://crimpfactory.example',
  latitude: -41.2925,
  longitude: 174.7787,
  brandPrimaryColor: '#E85D3F',
  brandAccentColor: '#F6C445',
  brandBackgroundColor: '#14110F',
} as const;

export const FIXTURE_KIOSK = { name: 'Board room TV', slug: 'board-room-tv' } as const;

/** A gym still owned by the system account, so its page shows the claim prompt. */
export const UNCLAIMED_GYM = {
  uuid: '7e1f0c2a-4b9d-4c55-9f2e-0d1c2b3a4f50',
  name: 'Sendhaus Climbing',
  slug: 'sendhaus-climbing-help-shots',
  address: '40 Overhang Road, Christchurch 8011, New Zealand',
  latitude: -43.5321,
  longitude: 172.6362,
} as const;

const SYSTEM_BOARD_OWNER_ID = '00000000-0000-0000-0000-000000000000';

type GraphQLAnswer<T> = { data?: T; errors?: Array<{ message: string; extensions?: Record<string, unknown> }> };

function graphqlUrl(): string {
  if (process.env.HELP_SHOTS_GRAPHQL_URL) {
    return process.env.HELP_SHOTS_GRAPHQL_URL;
  }
  return `http://localhost:${process.env.BACKEND_PORT ?? '8080'}/graphql`;
}

/** Signed-in GraphQL calls as the browser's session, through the backend the dev stack runs. */
export async function graphqlClient(page: Page) {
  const tokenResponse = await page.request.get('/api/internal/ws-auth');
  const { token } = (await tokenResponse.json()) as { token: string | null };
  if (!token) {
    throw new Error('No backend token for the signed-in test user: is the dev stack running?');
  }

  return async function request<T>(query: string, variables: Record<string, unknown>): Promise<GraphQLAnswer<T>> {
    const response = await page.request.post(graphqlUrl(), {
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      data: { query, variables },
    });
    if (!response.ok()) {
      throw new Error(`GraphQL ${graphqlUrl()} answered ${response.status()}. Set BACKEND_PORT to the dev backend.`);
    }
    return (await response.json()) as GraphQLAnswer<T>;
  };
}

function required<T>(answer: GraphQLAnswer<T>, operation: string): T {
  if (answer.errors?.length || !answer.data) {
    throw new Error(`${operation} failed: ${JSON.stringify(answer.errors)}`);
  }
  return answer.data;
}

const MY_BOARDS = /* GraphQL */ `
  query HelpShotsMyBoards {
    profile {
      id
    }
    myBoards(input: { limit: 50 }) {
      boards {
        uuid
        name
        boardType
        ownerId
        gymUuid
      }
    }
  }
`;

type FixtureBoard = { uuid: string; name: string; boardType: string; ownerId: string | null; gymUuid: string | null };

export type GymFixture = { gymUuid: string; gymSlug: string; kioskSlug: string; boardUuids: string[] };

/**
 * Make sure the fixture gym exists, is run by the test user, carries its
 * branding, has up to two of the test user's boards on it and one configured
 * wall display. Safe to call on every run.
 */
export async function ensureGymFixture(page: Page): Promise<GymFixture> {
  const request = await graphqlClient(page);

  let gym = required(
    await request<{ gymBySlug: { uuid: string } | null }>(GET_GYM_BY_SLUG, { slug: FIXTURE_GYM.slug }),
    'gymBySlug',
  ).gymBySlug;

  if (!gym) {
    const input = {
      name: FIXTURE_GYM.name,
      description: FIXTURE_GYM.description,
      hours: FIXTURE_GYM.hours,
      address: FIXTURE_GYM.address,
      website: FIXTURE_GYM.website,
      latitude: FIXTURE_GYM.latitude,
      longitude: FIXTURE_GYM.longitude,
    };
    let created = await request<{ createGym: { uuid: string } }>(CREATE_GYM, { input });
    const similar = created.errors?.find((error) => error.extensions?.code === 'GYM_SIMILAR_EXISTS');
    if (similar) {
      const candidates = (similar.extensions?.candidates as Array<{ uuid: string }> | undefined) ?? [];
      created = await request<{ createGym: { uuid: string } }>(CREATE_GYM, {
        input: {
          ...input,
          duplicateCheck: {
            mode: 'CONFIRMED_SEPARATE',
            acknowledgedGymUuids: candidates.map((candidate) => candidate.uuid),
          },
        },
      });
    }
    gym = required(created, 'createGym').createGym;
  }

  required(
    await request(UPDATE_GYM, {
      input: {
        gymUuid: gym.uuid,
        slug: FIXTURE_GYM.slug,
        brandPrimaryColor: FIXTURE_GYM.brandPrimaryColor,
        brandAccentColor: FIXTURE_GYM.brandAccentColor,
        brandBackgroundColor: FIXTURE_GYM.brandBackgroundColor,
      },
    }),
    'updateGym',
  );

  // Two of the test user's own boards, preferring ones on no gym yet. Spray
  // walls are left out: their kiosk tile needs a published photo.
  // myBoards also lists followed boards, and its isOwned means "physically
  // owns one", so match the owner id: only a board's owner may link it.
  const { profile, myBoards } = required(
    await request<{ profile: { id: string }; myBoards: { boards: FixtureBoard[] } }>(MY_BOARDS, {}),
    'myBoards',
  );
  const candidates = myBoards.boards
    .filter((board) => board.ownerId === profile.id && board.boardType !== 'spray')
    .filter((board) => board.gymUuid === null || board.gymUuid === gym.uuid)
    .slice(0, 2);
  if (candidates.length === 0) {
    throw new Error('The test user owns no board without a gym. The dev DB seed should provide at least one.');
  }
  for (const board of candidates.filter((candidate) => candidate.gymUuid !== gym.uuid)) {
    required(await request(LINK_BOARD_TO_GYM, { input: { boardUuid: board.uuid, gymUuid: gym.uuid } }), 'linkBoard');
  }
  const boardUuids = candidates.map((board) => board.uuid);

  const kiosks = required(
    await request<{ gymKiosks: Array<{ uuid: string; slug: string }> }>(GET_GYM_KIOSKS, { gymUuid: gym.uuid }),
    'gymKiosks',
  ).gymKiosks;
  let kiosk = kiosks.find((existing) => existing.slug === FIXTURE_KIOSK.slug);
  if (!kiosk) {
    kiosk = required(
      await request<{ createGymKiosk: { uuid: string; slug: string } }>(CREATE_GYM_KIOSK, {
        input: { gymUuid: gym.uuid, name: FIXTURE_KIOSK.name, slug: FIXTURE_KIOSK.slug },
      }),
      'createGymKiosk',
    ).createGymKiosk;
  }
  required(
    await request(UPDATE_GYM_KIOSK, {
      input: {
        kioskUuid: kiosk.uuid,
        layout: {
          version: KIOSK_LAYOUT_VERSION,
          boards: boardUuids.map((boardUuid) => ({ boardUuid })),
          leaderboard: { boardUuid: null, period: 'week' },
          showInstallQr: true,
          theme: 'dark',
        },
      },
    }),
    'updateGymKiosk',
  );

  return { gymUuid: gym.uuid, gymSlug: FIXTURE_GYM.slug, kioskSlug: kiosk.slug, boardUuids };
}

/**
 * Put a real climb up on each fixture board, so the TV shot shows lit holds and
 * not an idle wall: the most-repeated single-frame climb that fits the board's
 * layout, size and angle. A phone lighting a board writes the climb to the
 * board's history table and to the Redis list the wall display reads; the
 * fixture writes both the same way.
 */
export async function lightFixtureClimbs(boardUuids: string[]): Promise<void> {
  const sql = devDatabase();
  try {
    for (const boardUuid of boardUuids) {
      // Reuse this week's climb when an earlier run already lit one.
      const [existing] = await sql<LitClimbRow[]>`
        SELECT event.board_id, event.climb_uuid, event.name, event.grade, event.frames, event.angle,
               event.setter, event.seq, event.confirmed_at
        FROM board_climb_events event JOIN user_boards board ON board.id = event.board_id
        WHERE board.uuid = ${boardUuid} AND event.source = 'boardsesh'
          AND event.confirmed_at > now() - interval '6 days'
        ORDER BY event.seq DESC LIMIT 1
      `;
      const [lit] = existing
        ? [existing]
        : await sql<LitClimbRow[]>`
            INSERT INTO board_climb_events (board_id, board_type, climb_uuid, angle, seq, frames, name, grade, setter, confirmed_at, source)
            SELECT board.id, board.board_type, climb.uuid, board.angle,
                   COALESCE((SELECT MAX(seq) FROM board_climb_events WHERE board_id = board.id), 0) + 1,
                   climb.frames, climb.name, grade.boulder_name, climb.setter_username, now(), 'boardsesh'
            FROM user_boards board
            JOIN LATERAL (
              SELECT candidate.uuid, candidate.frames, candidate.name, candidate.setter_username, stats.display_difficulty
              FROM board_climbs candidate
              JOIN board_climb_stats stats
                ON stats.board_type = candidate.board_type AND stats.climb_uuid = candidate.uuid AND stats.angle = board.angle
              WHERE candidate.board_type = board.board_type
                AND candidate.layout_id = board.layout_id
                AND candidate.is_listed AND NOT candidate.is_draft AND NOT candidate.is_hidden
                AND candidate.frames_count = 1
                AND (COALESCE(cardinality(candidate.compatible_size_ids), 0) = 0 OR board.size_id = ANY(candidate.compatible_size_ids))
              ORDER BY stats.ascensionist_count DESC
              LIMIT 1
            ) climb ON true
            LEFT JOIN board_difficulty_grades grade
              ON grade.board_type = board.board_type AND grade.difficulty = round(climb.display_difficulty)
            WHERE board.uuid = ${boardUuid}
            RETURNING board_id, climb_uuid, name, grade, frames, angle, setter, seq, confirmed_at
          `;
      if (!lit) {
        continue;
      } // No catalogue climb fits this board: its tile stays idle.
      const entry = {
        source: 'boardsesh',
        climbUuid: lit.climb_uuid,
        name: lit.name,
        grade: lit.grade,
        frames: lit.frames,
        angle: lit.angle,
        setter: lit.setter,
        sentAt: new Date(lit.confirmed_at).toISOString(),
        // A bigint column: postgres.js hands it back as a string.
        seq: Number(lit.seq),
      };
      // The reader sorts by seq, so a repeat push from a rerun is harmless.
      await redisCommand(['LPUSH', `board:${lit.board_id}:history`, JSON.stringify(entry)]);
    }
  } finally {
    await sql.end();
  }
}

type LitClimbRow = {
  board_id: number;
  climb_uuid: string;
  name: string | null;
  grade: string | null;
  frames: string | null;
  angle: number | null;
  setter: string | null;
  seq: string | number;
  confirmed_at: Date;
};

/** One command to the dev stack's Redis, in plain RESP, so the suite needs no Redis client. */
function redisCommand(parts: string[]): Promise<string> {
  const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  const payload = `*${parts.length}\r\n${parts.map((part) => `$${Buffer.byteLength(part)}\r\n${part}\r\n`).join('')}`;
  return new Promise((resolve, reject) => {
    const socket = connect(Number(redisUrl.port || 6379), redisUrl.hostname, () => socket.write(payload));
    socket.once('data', (reply) => {
      socket.end();
      const text = reply.toString();
      if (text.startsWith('-')) {
        reject(new Error(`Redis ${parts[0]}: ${text.trim()}`));
      } else {
        resolve(text);
      }
    });
    socket.once('error', reject);
  });
}

function devDatabase() {
  const databaseUrl = process.env.DATABASE_URL ?? 'postgresql://postgres:password@localhost:5432/main';
  return postgres(databaseUrl, { max: 1, onnotice: () => {} });
}

/**
 * The claim prompt only shows on a gym the system account still owns, and no
 * API makes one, so this one row goes straight into the dev database.
 */
export async function ensureUnclaimedGym(): Promise<void> {
  const sql = devDatabase();
  try {
    await sql`
      INSERT INTO gyms (uuid, name, slug, owner_id, address, latitude, longitude, is_public, is_listed)
      VALUES (${UNCLAIMED_GYM.uuid}, ${UNCLAIMED_GYM.name}, ${UNCLAIMED_GYM.slug}, ${SYSTEM_BOARD_OWNER_ID},
              ${UNCLAIMED_GYM.address}, ${UNCLAIMED_GYM.latitude}, ${UNCLAIMED_GYM.longitude}, true, true)
      ON CONFLICT (uuid) DO UPDATE SET owner_id = EXCLUDED.owner_id, deleted_at = NULL
    `;
  } finally {
    await sql.end();
  }
}
