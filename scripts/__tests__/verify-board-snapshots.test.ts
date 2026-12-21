import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CATALOG_SNAPSHOT_REDACTED_VALUE } from '../../packages/db/src/catalog-snapshot';
import type { SnapshotManifest } from '../../packages/shared/offline-sync/src/sync/snapshot-manifest';
import {
  assertCoverage,
  downloadDecoded,
  parseVerificationArgs,
  parseTrustedCoverageManifest,
  timestampMicros,
  verifySnapshots,
  verifySqlite,
} from '../verify-board-snapshots';
import { BASE, BUILD_TIME, buildSnapshotFixture } from './fixtures/board-snapshots';

let fixtureDirectory: string;
beforeEach(async () => {
  fixtureDirectory = await mkdtemp(join(tmpdir(), 'snapshot-verifier-test-'));
});
afterEach(async () => {
  await rm(fixtureDirectory, { recursive: true, force: true });
});

function fixture(artifactShape: 1 | 2 = 1) {
  return buildSnapshotFixture(fixtureDirectory, artifactShape);
}

describe('complete snapshot verification', () => {
  it('checks identity, gzip, grades and catalog through signed and both public request forms', async () => {
    const setup = await fixture();
    await verifySnapshots(setup.options, setup.dependencies);
    expect(setup.report).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'passed', artifacts: 4 }));
    for (const key of [setup.identity.key, setup.gzip.key, setup.gzip.grades!.key, setup.catalogArtifact.key]) {
      expect(setup.publicGet.mock.calls.filter(([url]) => url === `${BASE}/${key}`)).toHaveLength(2);
      expect(setup.publicGet).toHaveBeenCalledWith(`${BASE}/${key}`, undefined);
      expect(setup.publicGet).toHaveBeenCalledWith(`${BASE}/${key}`, 'https://app.boardsesh.com');
    }
  });

  it('passes shape-2 artifacts: WITHOUT ROWID tables, no secondary index, artifactShape in the manifest', async () => {
    const setup = await fixture(2);
    expect(setup.gzip).toMatchObject({ artifactShape: 2 });

    await verifySnapshots(setup.options, setup.dependencies);

    expect(setup.report).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'passed', artifacts: 4 }));
    // The fixture really is the other storage shape, not shape 1 relabelled.
    const mainPath = join(fixtureDirectory, 'main.db');
    const mainDatabase = new DatabaseSync(mainPath, { readOnly: true });
    try {
      expect(
        mainDatabase.prepare("SELECT name, wr FROM pragma_table_list WHERE name LIKE 'board_%' ORDER BY name").all(),
      ).toEqual([
        { name: 'board_climb_stats', wr: 1 },
        { name: 'board_climbs', wr: 1 },
      ]);
    } finally {
      mainDatabase.close();
    }
    // The grades check ATTACHes the layout artifact and joins on its primary key.
    expect(() =>
      verifySqlite(
        join(fixtureDirectory, 'grades.db'),
        { ...setup.gzip.grades!, boardType: 'kilter', layoutId: 1 },
        false,
        mainPath,
      ),
    ).not.toThrow();
  });

  it('accepts chunked signed bodies while rejecting an incorrect length header when present', async () => {
    const setup = await fixture();
    const readObject = setup.dependencies.readObject;
    setup.dependencies.readObject = async (key) => ({ ...(await readObject(key)), contentLength: undefined });
    await verifySnapshots(setup.options, setup.dependencies);
    expect(setup.report).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'passed', artifacts: 4 }));
    setup.dependencies.readObject = async (key) => ({
      ...(await readObject(key)),
      contentLength: setup.objects.get(key)!.contents.length + 1,
    });
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow('signed manifest length mismatch');
  });

  it('still requires exact streamed artifact bytes when the signed length header is absent', async () => {
    const setup = await fixture();
    const readObject = setup.dependencies.readObject;
    setup.dependencies.readObject = async (key) => {
      const object = await readObject(key);
      return {
        ...object,
        contentLength: undefined,
        body:
          key === setup.identity.key ? Readable.from([setup.objects.get(key)!.contents.subarray(0, -1)]) : object.body,
      };
    };
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow('stored bytes/encoding mismatch');
  });

  it('warms the same per-export query and Origin cache key after an initial MISS', async () => {
    const setup = await fixture();
    const publicGet = setup.dependencies.publicGet;
    const cacheKeys = new Set<string>();
    setup.dependencies.publicGet = vi.fn(async (url, origin) => {
      const response = await publicGet(url, origin);
      if (new URL(url).pathname.endsWith('/manifest.json')) {
        const cacheKey = `${url}:${origin ?? ''}`;
        response.headers.set('CF-Cache-Status', cacheKeys.has(cacheKey) ? 'HIT' : 'MISS');
        cacheKeys.add(cacheKey);
      }
      return response;
    });
    await verifySnapshots(setup.options, setup.dependencies);
    for (const prefix of ['v1', 'v1-gzip', 'v1-catalog']) {
      const manifestCalls = setup.publicGet.mock.calls.filter(
        ([url]) => new URL(url).pathname === `/board-snapshots/${prefix}/manifest.json`,
      );
      expect(manifestCalls).toHaveLength(3);
      expect(new Set(manifestCalls.map(([url]) => url))).toEqual(
        new Set([`${BASE}/board-snapshots/${prefix}/manifest.json?verify=${encodeURIComponent(BUILD_TIME)}`]),
      );
      expect(manifestCalls.map(([, origin]) => origin)).toEqual([
        undefined,
        'https://app.boardsesh.com',
        'https://app.boardsesh.com',
      ]);
    }
    expect(setup.dependencies.sleep).not.toHaveBeenCalled();
  });

  it('rejects empty and duplicate trusted coverage before downloading any object', async () => {
    const setup = await fixture();
    const readObject = vi.fn(setup.dependencies.readObject);
    setup.dependencies.readObject = readObject;
    const expectedManifest: SnapshotManifest = { ...setup.options.expectedManifest, entries: [] };
    await expect(verifySnapshots({ ...setup.options, expectedManifest }, setup.dependencies)).rejects.toThrow(
      'Manifest coverage is empty',
    );
    expectedManifest.entries = [setup.gzip, setup.gzip];
    await expect(verifySnapshots({ ...setup.options, expectedManifest }, setup.dependencies)).rejects.toThrow(
      'Manifest contains duplicate layouts',
    );
    expect(readObject).not.toHaveBeenCalled();
  });

  it.each([undefined, null, 0, 2, '1'])('rejects a layout privacy marker of %s', async (privacyVersion) => {
    const setup = await fixture();
    setup.setManifest('board-snapshots/v1', {
      ...setup.manifest(setup.identity),
      entries: [{ ...setup.identity, privacyVersion }],
    });
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow('privacy version');
  });

  it.each([undefined, null, 0, 2, '1'])('rejects a grades privacy marker of %s', async (privacyVersion) => {
    const setup = await fixture();
    setup.setManifest('board-snapshots/v1-gzip', {
      ...setup.manifest(setup.gzip),
      entries: [{ ...setup.gzip, grades: { ...setup.gzip.grades, privacyVersion } }],
    });
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow('privacy version');
  });

  it('uses the CLI parser for genuine format-1 coverage without trusting its artifact metadata', async () => {
    const setup = await fixture();
    const expectedManifest = parseTrustedCoverageManifest({
      formatVersion: 1,
      entries: [{ boardType: 'kilter', layoutId: 1, url: 'https://old.example.invalid/private', grades: {} }],
    });
    expect(expectedManifest).toEqual({ formatVersion: 1, entries: [{ boardType: 'kilter', layoutId: 1, grades: {} }] });
    await verifySnapshots({ ...setup.options, expectedManifest }, setup.dependencies);
    expect(setup.report).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'passed' }));
  });

  it.each([
    { formatVersion: 3, entries: [{ boardType: 'kilter', layoutId: 1 }] },
    { formatVersion: 1, entries: [{ boardType: 'kilter', layoutId: 1, grades: 'present' }] },
    { formatVersion: 1, entries: [{ boardType: 'spray', layoutId: 1 }] },
    { formatVersion: 1, entries: [{ boardType: 'kilter', layoutId: 1.5 }] },
    { formatVersion: 1, entries: Array.from({ length: 10_001 }, () => ({ boardType: 'kilter', layoutId: 1 })) },
  ])('rejects unsupported, malformed or excessive trusted coverage', (manifest) => {
    expect(() => parseTrustedCoverageManifest(manifest)).toThrow();
  });

  it('still rejects a current published format-1 manifest', async () => {
    const setup = await fixture();
    setup.setManifest('board-snapshots/v1', { ...setup.manifest(setup.identity), formatVersion: 1 });
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow('Unsupported layout manifest');
  });

  it.each([
    { column: 'user_id', contents: 'account-1' },
    { column: 'is_boardsesh_authored', contents: 1 },
    { column: 'is_boardsesh_authored', contents: null },
    { column: 'is_draft', contents: 1 },
    { column: 'is_draft', contents: 'true' },
  ])('rejects private climbs despite consistent row counts: $column=$contents', async ({ column, contents }) => {
    const setup = await fixture();
    const filePath = join(fixtureDirectory, 'main.db');
    const database = new DatabaseSync(filePath);
    database.prepare(`UPDATE board_climbs SET ${column} = ?`).run(contents);
    database.close();
    expect(() => verifySqlite(filePath, setup.identity, false)).toThrow('authored or draft climbs');
  });

  it.each([null, 0])(
    'preserves published imported climbs with is_draft=%s, including unlisted rows',
    async (isDraft) => {
      const setup = await fixture();
      const filePath = join(fixtureDirectory, 'main.db');
      const database = new DatabaseSync(filePath);
      database.prepare('UPDATE board_climbs SET is_draft = ?, is_listed = 0').run(isDraft);
      database.close();
      expect(() => verifySqlite(filePath, setup.identity, false)).not.toThrow();
    },
  );

  it.each(['board_holes', 'board_beta_links', 'board_climb_aliases'])(
    'rejects private spray rows in catalog %s despite consistent row counts',
    async (tableName) => {
      const setup = await fixture();
      const filePath = join(fixtureDirectory, 'catalog.db');
      const database = new DatabaseSync(filePath);
      database.exec(`UPDATE ${tableName} SET board_type = 'spray'`);
      database.close();
      expect(() => verifySqlite(filePath, setup.catalogArtifact, true)).toThrow('private board rows');
    },
  );

  it.each(['created_by_user_id', 'tick_uuid', 'board_id'])(
    'rejects the catalog beta association column %s even when its values are null',
    async (column) => {
      const setup = await fixture();
      const filePath = join(fixtureDirectory, 'catalog.db');
      const database = new DatabaseSync(filePath);
      database.exec(`ALTER TABLE board_beta_links ADD COLUMN ${column} TEXT`);
      database.close();
      expect(() => verifySqlite(filePath, setup.catalogArtifact, true)).toThrow('private association column');
    },
  );

  it('rejects unreviewed catalogue columns even when empty', async () => {
    const setup = await fixture();
    const filePath = join(fixtureDirectory, 'catalog.db');
    const database = new DatabaseSync(filePath);
    database.exec('ALTER TABLE board_products ADD COLUMN internal_notes TEXT');
    database.close();
    expect(() => verifySqlite(filePath, setup.catalogArtifact, true)).toThrow('unapproved or missing columns');
  });

  it.each(['board_products', 'board_layouts'])('rejects an unredacted credential in catalog %s', async (tableName) => {
    const setup = await fixture();
    const filePath = join(fixtureDirectory, 'catalog.db');
    const database = new DatabaseSync(filePath);
    database.prepare(`UPDATE ${tableName} SET password = ?`).run('fixture-credential');
    database.close();
    expect(() => verifySqlite(filePath, setup.catalogArtifact, true)).toThrow('unredacted credential');
  });

  it.each([null, CATALOG_SNAPSHOT_REDACTED_VALUE])('accepts catalog credential masks of %s', async (password) => {
    const setup = await fixture();
    const filePath = join(fixtureDirectory, 'catalog.db');
    const database = new DatabaseSync(filePath);
    for (const tableName of ['board_products', 'board_layouts']) {
      database.prepare(`UPDATE ${tableName} SET password = ?`).run(password);
    }
    database.close();
    expect(() => verifySqlite(filePath, setup.catalogArtifact, true)).not.toThrow();
  });

  it('rejects omitted layouts and omitted grades from the trusted coverage baseline', async () => {
    const setup = await fixture();
    expect(() =>
      assertCoverage(setup.manifest(setup.identity), setup.manifest({ ...setup.identity, boardType: 'tension' })),
    ).toThrow('Missing expected layout');
    const { grades: _grades, ...missingGrades } = setup.gzip;
    setup.setManifest('board-snapshots/v1-gzip', setup.manifest(missingGrades));
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow('missing expected grades');
  });

  it('rejects grades from another build before requesting either layout artifact for that prefix', async () => {
    const setup = await fixture();
    const grades = { ...setup.gzip.grades!, builtAt: '2026-10-01T23:59:59Z' };
    setup.setManifest('board-snapshots/v1-gzip', setup.manifest({ ...setup.gzip, grades }));
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow('Grades and layout builds differ');
    expect(setup.publicGet.mock.calls.map(([url]) => url)).not.toContain(setup.gzip.url);
  });

  it('rejects a valid object labeled as another layout', async () => {
    const setup = await fixture();
    setup.identity.key = setup.identity.key.replace('/kilter/1/', '/kilter/2/');
    setup.identity.url = `${BASE}/${setup.identity.key}`;
    setup.setManifest('board-snapshots/v1', setup.manifest(setup.identity));
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow(
      'key does not match the labeled layout',
    );
  });

  it('rejects old artifacts even when the manifest was rewritten freshly', async () => {
    const setup = await fixture();
    setup.identity.builtAt = '2026-10-01T00:00:00.000Z';
    setup.setManifest('board-snapshots/v1', setup.manifest(setup.identity));
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow(
      'predates the controlled full export',
    );
  });

  it('rejects a public body with different decoded bytes', async () => {
    const setup = await fixture();
    const original = setup.dependencies.publicGet;
    setup.dependencies.publicGet = async (url, origin) => {
      const response = await original(url, origin);
      if (url === setup.identity.url) {
        const contents = new Uint8Array(await response.arrayBuffer());
        contents[contents.length - 1] ^= 1;
        return new Response(contents, { headers: response.headers });
      }
      return response;
    };
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow('public decoded bytes differ');
  });

  it('rejects count and watermark disagreement with the actual rows', async () => {
    const setup = await fixture();
    setup.identity.tables.board_climbs.watermarkSyncSeq = '9007199254740992';
    setup.setManifest('board-snapshots/v1', setup.manifest(setup.identity));
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow(
      'manifest/meta watermark mismatch',
    );
    const artifact = {
      ...setup.identity,
      tables: { ...setup.identity.tables, board_climbs: { ...setup.identity.tables.board_climbs, rowCount: 2 } },
    };
    expect(() => verifySqlite(join(fixtureDirectory, 'main.db'), artifact, false)).toThrow('row count mismatch');
  });

  it('checks microsecond and bigint ordering against rows, including mixed precision', async () => {
    const setup = await fixture();
    const filePath = join(fixtureDirectory, 'main.db');
    const database = new DatabaseSync(filePath);
    database.prepare('UPDATE board_climbs SET updated_at = ?').run('2026-10-01T00:00:00.000002Z');
    database.close();
    expect(() => verifySqlite(filePath, setup.identity, false)).toThrow('watermark does not match actual');
    expect(timestampMicros('2026-10-01T00:00:00.5Z') > timestampMicros('2026-10-01T00:00:00.25Z')).toBe(true);
  });

  it('rejects unmatched stats at release even though the dev image can omit them', async () => {
    const setup = await fixture();
    const filePath = join(fixtureDirectory, 'main.db');
    const database = new DatabaseSync(filePath);
    database.exec("UPDATE board_climb_stats SET climb_uuid = 'missing'");
    database.close();
    expect(() => verifySqlite(filePath, setup.identity, false)).toThrow('stats reference climbs outside');
  });

  it('rejects rows from another layout and grades outside the main climb set', async () => {
    const setup = await fixture();
    const mainPath = join(fixtureDirectory, 'main.db');
    const mainDatabase = new DatabaseSync(mainPath);
    mainDatabase.exec('UPDATE board_climbs SET layout_id = 2');
    mainDatabase.close();
    expect(() => verifySqlite(mainPath, setup.identity, false)).toThrow('another layout');
    const gradePath = join(fixtureDirectory, 'grades.db');
    const gradesDatabase = new DatabaseSync(gradePath);
    gradesDatabase.exec("UPDATE board_climb_grades SET climb_uuid = 'outside'");
    gradesDatabase.close();
    expect(() =>
      verifySqlite(gradePath, { ...setup.gzip.grades!, boardType: 'kilter', layoutId: 1 }, false, mainPath),
    ).toThrow('grades reference climbs outside');
  });

  it('rejects missing deletion replay metadata and corrupt SQLite', async () => {
    const setup = await fixture();
    const filePath = join(fixtureDirectory, 'main.db');
    const database = new DatabaseSync(filePath);
    database.exec("DELETE FROM snapshot_meta WHERE table_name = 'sync_deletions'");
    database.close();
    expect(() => verifySqlite(filePath, setup.gzip, false)).toThrow('missing live deletion replay boundary');
    const file = await readFile(filePath);
    await expect(
      downloadDecoded(Readable.from([file.subarray(0, 100)]), join(fixtureDirectory, 'truncated.db'), {
        transferredBytes: file.length,
        decodedBytes: file.length,
      }),
    ).resolves.toBeDefined();
    expect(() => verifySqlite(join(fixtureDirectory, 'truncated.db'), setup.identity, false)).toThrow();
  });

  it('rejects missing CORS and limits cache probes instead of passing a cold edge', async () => {
    const setup = await fixture();
    const original = setup.dependencies.publicGet;
    setup.dependencies.publicGet = async (url, origin) => {
      const response = await original(url, origin);
      response.headers.set('CF-Cache-Status', 'MISS');
      return response;
    };
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow('60 seconds');
    expect(setup.dependencies.sleep).toHaveBeenCalledTimes(12);
    setup.dependencies.publicGet = async (url, origin) => {
      const response = await original(url, origin);
      response.headers.delete('Access-Control-Allow-Origin');
      return response;
    };
    await expect(verifySnapshots(setup.options, setup.dependencies)).rejects.toThrow('wildcard CORS');
  });
});

describe('bounded decoding and CLI', () => {
  it('sniffs split gzip headers, validates CRC, and rejects transferred/decoded excess', async () => {
    const decoded = Buffer.from('SQLite format 3\0'.repeat(500));
    const compressed = gzipSync(decoded);
    const destination = join(fixtureDirectory, 'decoded.db');
    const limits = { transferredBytes: compressed.length, decodedBytes: decoded.length };
    await downloadDecoded(Readable.from([compressed.subarray(0, 1), compressed.subarray(1)]), destination, limits);
    expect(await readFile(destination)).toEqual(decoded);
    await expect(downloadDecoded(Readable.from([compressed.subarray(0, -2)]), destination, limits)).rejects.toThrow();
    await expect(
      downloadDecoded(Readable.from([compressed]), destination, { ...limits, decodedBytes: 10 }),
    ).rejects.toThrow('decoded byte limit');
    const oversizedSource = Readable.from([compressed]);
    await expect(downloadDecoded(oversizedSource, destination, { ...limits, transferredBytes: 1 })).rejects.toThrow(
      'transferred byte limit',
    );
    expect(oversizedSource.destroyed).toBe(true);
  });

  it('destroys a stalled body after the independent streaming deadline', async () => {
    const body = new Readable({ read() {} });
    await expect(
      downloadDecoded(body, join(fixtureDirectory, 'stall.db'), {
        transferredBytes: 100,
        decodedBytes: 100,
        timeoutMs: 10,
      }),
    ).rejects.toThrow('timed out');
    expect(body.destroyed).toBe(true);
  });

  it('requires a pre-export coverage file and UTC freshness boundary', () => {
    expect(() => parseVerificationArgs([])).toThrow('Required:');
    expect(() => parseVerificationArgs(['--expected-manifest', 'baseline.json', '--built-after', 'yesterday'])).toThrow(
      'Invalid UTC timestamp',
    );
    expect(parseVerificationArgs(['--', '--expected-manifest', 'baseline.json', '--built-after', BUILD_TIME])).toEqual({
      expectedManifestPath: expect.stringMatching(/baseline\.json$/),
      builtAfter: BUILD_TIME,
    });
  });
});
