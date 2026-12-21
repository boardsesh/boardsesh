import type postgres from 'postgres';

type CatalogClient = postgres.Sql | postgres.TransactionSql;
type SourceType = { name: string; labels: string[]; safe: boolean };

/**
 * The enum types tick rows carry into the logbook sink, with their reviewed
 * labels (verifyFence in auth-web-acl.ts). A label nobody reviewed fails the
 * fence with UNREVIEWED_SOURCE_TYPES until it is added here.
 */
const REVIEWED_SOURCE_TYPES: readonly SourceType[] = [
  { name: 'aurora_table_type', labels: ['ascents', 'bids'], safe: true },
  { name: 'kilter_table_type', labels: ['logs', 'attempts'], safe: true },
  {
    name: 'tick_origin',
    labels: ['native', 'aurora_pull', 'kilter_pull', 'json_import', 'moonboard_import', 'comp'],
    safe: true,
  },
  { name: 'tick_status', labels: ['flash', 'send', 'attempt'], safe: true },
];

/**
 * The same types before the gym comp origin (the `comp_logbook_ticks`
 * migration). The historical credential proof fixtures predate it, so both
 * reviewed shapes pass and nothing else does.
 */
const HISTORICAL_SOURCE_TYPES: readonly SourceType[] = REVIEWED_SOURCE_TYPES.map((type) =>
  type.name === 'tick_origin' ? { ...type, labels: type.labels.filter((label) => label !== 'comp') } : type,
);

export async function verifySourceTypes(client: CatalogClient): Promise<void> {
  const enumTypes = await client<SourceType[]>`
    SELECT type.typname AS name, to_json(ARRAY(SELECT enumlabel FROM pg_enum WHERE enumtypid=type.oid ORDER BY enumsortorder)) AS labels,
      type.typtype='e' AND type.typinput='pg_catalog.enum_in'::regproc AND type.typoutput='pg_catalog.enum_out'::regproc
      AND type.typreceive='pg_catalog.enum_recv'::regproc AND type.typsend='pg_catalog.enum_send'::regproc AS safe
    FROM pg_type type JOIN pg_namespace namespace ON namespace.oid=type.typnamespace
    WHERE namespace.nspname='public' AND type.typname IN ('tick_status','aurora_table_type','kilter_table_type','tick_origin') ORDER BY type.typname`;
  const shape = JSON.stringify([...enumTypes]);
  if (shape !== JSON.stringify(REVIEWED_SOURCE_TYPES) && shape !== JSON.stringify(HISTORICAL_SOURCE_TYPES)) {
    throw new Error('UNREVIEWED_SOURCE_TYPES');
  }
}
