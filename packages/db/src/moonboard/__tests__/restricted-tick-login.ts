import { randomUUID } from 'node:crypto';
import postgres from 'postgres';

/**
 * A login shaped like the MoonBoard import worker's: every right the writer
 * needs on the tables in `schema`, except any right on tick comments. With
 * `execute` it also holds EXECUTE on moonboard_note_variant_tick, the one
 * right the variant line on a claimed tick needs.
 *
 * `admin` creates the role and must be connected to the database `url` names.
 * The role is cluster-wide, so `close` drops it again.
 */
export async function restrictedTickLogin(args: {
  admin: postgres.Sql;
  url: string;
  schema: string;
  execute: boolean;
}) {
  const { admin, url, schema, execute } = args;
  const role = `moonboard_variant_${randomUUID().replaceAll('-', '')}`;
  const columns = await admin<{ column_name: string }[]>`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = ${schema} AND table_name = 'boardsesh_ticks' AND column_name <> 'comment'`;
  const allowed = columns.map(({ column_name }) => `"${column_name}"`).join(',');
  await admin.unsafe(`
    CREATE ROLE ${role} NOLOGIN;
    GRANT USAGE ON SCHEMA "${schema}" TO ${role};
    GRANT ALL ON ALL TABLES IN SCHEMA "${schema}" TO ${role};
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA "${schema}" TO ${role};
    REVOKE ALL ON "${schema}".boardsesh_ticks FROM ${role};
    GRANT SELECT (${allowed}), INSERT, UPDATE (${allowed}) ON "${schema}".boardsesh_ticks TO ${role};`);
  const grantExecute = () =>
    admin.unsafe(`GRANT EXECUTE ON FUNCTION "${schema}".moonboard_note_variant_tick(text,text,text) TO ${role}`);
  if (execute) {
    await grantExecute();
  }
  const worker = postgres(url, { max: 1, connection: { search_path: schema }, onnotice: () => {} });
  await worker.unsafe(`SET ROLE ${role}`);
  return {
    worker,
    grantExecute,
    close: async () => {
      await worker.end();
      await admin.unsafe(`DROP OWNED BY ${role}; DROP ROLE ${role}`);
    },
  };
}
