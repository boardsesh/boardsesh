import { jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// Only the backend writes these canonical public identifiers. JSONB equality
// ignores key order, so parallel shares converge on one code per destination.
export const publicShareLinks = pgTable('public_share_links', {
  code: text('code').primaryKey(),
  target: jsonb('target').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
