import type postgres from 'postgres';

export const WEB_ROLE = 'boardsesh_web';

export interface FenceRelation {
  schema: string;
  name: string;
  kind: string;
  columns: string[];
  owner?: string;
  /** For a sequence: the table whose serial or identity column owns it. */
  sequenceOwner?: string | null;
}
export interface FenceCatalog {
  webRoleExists?: boolean;
  relations: FenceRelation[];
  routines: string[];
  routineOwners?: Readonly<Record<string, string>>;
  owners: string[];
  schemas: string[];
  schemaOwners?: Readonly<Record<string, string>>;
}

/** Catalog only: no account, token or email rows are ever read. */
export async function readFenceCatalog(client: postgres.Sql | postgres.TransactionSql): Promise<FenceCatalog> {
  const [webRole] = await client<
    { present: boolean }[]
  >`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${WEB_ROLE}) AS present`;
  const relations = await client<FenceRelation[]>`
    SELECT namespace.nspname AS schema, relation.relname AS name, relation.relkind AS kind, pg_get_userbyid(relation.relowner) AS owner,
      to_json(ARRAY(SELECT attname FROM pg_attribute WHERE attrelid = relation.oid AND attnum > 0 AND NOT attisdropped ORDER BY attnum)) AS columns,
      (SELECT owning.relname FROM pg_depend dependency JOIN pg_class owning ON owning.oid = dependency.refobjid
        WHERE relation.relkind = 'S' AND dependency.classid = 'pg_class'::regclass AND dependency.objid = relation.oid
          AND dependency.refclassid = 'pg_class'::regclass AND dependency.deptype IN ('a','i') LIMIT 1) AS "sequenceOwner"
    FROM pg_class relation JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname !~ '^pg_' AND namespace.nspname <> 'information_schema'
      AND relation.relkind IN ('r','p','v','m','f','S') ORDER BY 1,2`;
  const routines = await client<{ signature: string; owner: string }[]>`
    SELECT procedure.oid::regprocedure::text AS signature, pg_get_userbyid(procedure.proowner) AS owner FROM pg_proc procedure
    JOIN pg_namespace namespace ON namespace.oid = procedure.pronamespace
    WHERE namespace.nspname !~ '^pg_' AND namespace.nspname <> 'information_schema' AND procedure.prosecdef
      AND EXISTS (SELECT 1 FROM aclexplode(coalesce(procedure.proacl, acldefault('f',procedure.proowner))) acl
        WHERE acl.grantee = 0 OR acl.grantee = (SELECT oid FROM pg_roles WHERE rolname = ${WEB_ROLE})) ORDER BY 1`;
  const owners = await client<{ name: string }[]>`
    SELECT DISTINCT role.rolname AS name FROM pg_roles role WHERE role.oid IN (
      SELECT relowner FROM pg_class relation JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname !~ '^pg_' AND namespace.nspname <> 'information_schema'
      UNION SELECT proowner FROM pg_proc routine JOIN pg_namespace namespace ON namespace.oid = routine.pronamespace WHERE namespace.nspname !~ '^pg_' AND namespace.nspname <> 'information_schema'
      UNION SELECT defaclrole FROM pg_default_acl) ORDER BY 1`;
  const schemas = await client<{ name: string; owner: string }[]>`
    SELECT nspname AS name, pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' ORDER BY 1`;
  return {
    webRoleExists: webRole?.present === true,
    relations: [...relations],
    routines: routines.map(({ signature }) => signature),
    routineOwners: Object.fromEntries(routines.map(({ signature, owner }) => [signature, owner])),
    owners: owners.map(({ name }) => name),
    schemas: schemas.map(({ name }) => name),
    schemaOwners: Object.fromEntries(schemas.map(({ name, owner }) => [name, owner])),
  };
}
