import type { Sql } from 'postgres';
import { describe, expect, it } from 'vite-plus/test';
import { catalogColumnsFor } from '../scripts/export-board-catalog';

// Simulate a table-wide grant after a migration. Even if the metadata result
// contains an extra column, the projection must come from the reviewed list.
const layoutColumns = [
  'id',
  'name',
  'board_type',
  'product_id',
  'instagram_caption',
  'is_mirrored',
  'is_listed',
  'password',
  'created_at',
  'private_contact_email',
];

function withVisibleColumns(names: string[]): Sql {
  const query = async () => names.map((name) => ({ column_name: name, data_type: name === 'id' ? 'integer' : 'text' }));
  return query as unknown as Sql;
}

describe('catalogue export projection', () => {
  it('ignores a new private column and keeps the approved types and redaction', async () => {
    const columns = await catalogColumnsFor(withVisibleColumns(layoutColumns), 'board_layouts');
    expect(columns.map(({ name }) => name)).not.toContain('private_contact_email');
    expect(columns).toContainEqual({ name: 'id', dataType: 'integer', redacted: false });
    expect(columns).toContainEqual({ name: 'password', dataType: 'text', redacted: true });
  });

  it.each(['board_type', 'name'])('stops on a missing grant for %s', async (missing) => {
    const restricted = withVisibleColumns(layoutColumns.filter((name) => name !== missing));
    await expect(catalogColumnsFor(restricted, 'board_layouts')).rejects.toThrow(`board_layouts.${missing}`);
  });

  it('refuses an unreviewed table', async () => {
    await expect(catalogColumnsFor(withVisibleColumns(layoutColumns), 'users')).rejects.toThrow('Unknown catalog');
  });
});
