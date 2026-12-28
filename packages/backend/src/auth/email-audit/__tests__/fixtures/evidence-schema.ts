/**
 * Every table the evidence report names, plus the kinds it has to find by
 * itself: partitioned, unindexed, outside `public`. For a throwaway database.
 */
export const EVIDENCE_SCHEMA = `
CREATE TABLE users (id text PRIMARY KEY, name text, email text NOT NULL, "emailVerified" timestamp, image text,
  created_at timestamp NOT NULL DEFAULT now(), updated_at timestamp NOT NULL DEFAULT now());
CREATE TABLE accounts ("userId" text NOT NULL REFERENCES users(id), type text NOT NULL, provider text NOT NULL,
  "providerAccountId" text NOT NULL, access_token text, refresh_token text, id_token text,
  PRIMARY KEY (provider, "providerAccountId"));
CREATE TABLE user_credentials (user_id text PRIMARY KEY REFERENCES users(id), password_hash text NOT NULL);
CREATE TABLE user_profiles (user_id text PRIMARY KEY REFERENCES users(id), display_name text);
CREATE TABLE sessions ("sessionToken" text PRIMARY KEY, "userId" text NOT NULL REFERENCES users(id), expires timestamp NOT NULL);
CREATE TABLE mobile_refresh_tokens (id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id),
  token_hash text NOT NULL, expires_at timestamp NOT NULL, created_at timestamp NOT NULL DEFAULT now(), revoked_at timestamp);
CREATE TABLE "verificationTokens" (identifier text NOT NULL, token text NOT NULL, expires timestamp NOT NULL,
  PRIMARY KEY (identifier, token));
CREATE TABLE auth_email_verification_tokens (token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL, consumed_at timestamptz, superseded_at timestamptz);
CREATE TABLE auth_password_recovery_tokens (token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL, consumed_at timestamptz, superseded_at timestamptz);
CREATE TABLE user_climb_percentiles (user_id text PRIMARY KEY REFERENCES users(id), percentile integer NOT NULL DEFAULT 50);
CREATE TABLE community_roles (id bigserial PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), role text NOT NULL,
  board_type text, granted_by text REFERENCES users(id));
CREATE TABLE gyms (id bigserial PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id), deleted_at timestamp);
CREATE TABLE gym_members (id bigserial PRIMARY KEY, gym_id bigint NOT NULL REFERENCES gyms(id),
  user_id text NOT NULL REFERENCES users(id), role text NOT NULL);
CREATE TABLE user_activity_days (user_id text NOT NULL REFERENCES users(id), day date NOT NULL,
  platform text NOT NULL DEFAULT 'ios', PRIMARY KEY (user_id, day, platform));
CREATE TABLE boardsesh_ticks (id bigserial PRIMARY KEY, user_id text NOT NULL REFERENCES users(id),
  climbed_at timestamp NOT NULL DEFAULT now());
CREATE INDEX boardsesh_ticks_user_idx ON boardsesh_ticks (user_id);
CREATE TABLE playlists (id bigserial PRIMARY KEY, owner_id text REFERENCES users(id));
CREATE TABLE user_follows (id bigserial PRIMARY KEY, follower_id text NOT NULL REFERENCES users(id),
  following_id text NOT NULL REFERENCES users(id));
CREATE TABLE feed_items (id bigserial PRIMARY KEY, recipient_id text NOT NULL REFERENCES users(id), actor_id text REFERENCES users(id));
CREATE TABLE notifications (id bigserial PRIMARY KEY, recipient_id text NOT NULL REFERENCES users(id), actor_id text REFERENCES users(id));
-- Partitioned and unindexed: counted once, through the parent.
CREATE TABLE board_climb_events (user_id text REFERENCES users(id), created_at timestamp NOT NULL) PARTITION BY RANGE (created_at);
CREATE TABLE board_climb_events_2025 PARTITION OF board_climb_events FOR VALUES FROM ('2025-01-01') TO ('2026-01-01');
CREATE TABLE board_climb_events_2026 PARTITION OF board_climb_events FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
-- Outside the public schema.
CREATE SCHEMA archive;
CREATE TABLE archive.legacy_notes (id bigserial PRIMARY KEY, author_id text NOT NULL REFERENCES public.users(id));
CREATE TABLE user_follow_requests (requester_id text NOT NULL REFERENCES users(id), recipient_id text NOT NULL REFERENCES users(id),
  created_at timestamp NOT NULL DEFAULT now(), PRIMARY KEY (requester_id, recipient_id));
CREATE TABLE user_blocks (blocker_id text NOT NULL REFERENCES users(id), blocked_id text NOT NULL REFERENCES users(id),
  created_at timestamp NOT NULL DEFAULT now(), PRIMARY KEY (blocker_id, blocked_id));
CREATE TABLE climber_reports (id bigserial PRIMARY KEY, climber_id text NOT NULL REFERENCES users(id),
  reporter_id text REFERENCES users(id), resolved_by text REFERENCES users(id));
CREATE TABLE comment_reports (id bigserial PRIMARY KEY, author_id text NOT NULL REFERENCES users(id),
  reporter_id text REFERENCES users(id), resolved_by text REFERENCES users(id));
CREATE TABLE hosted_beta_videos (id bigserial PRIMARY KEY, for_user_id text REFERENCES users(id),
  filmed_by_id text REFERENCES users(id));
CREATE TABLE resource_grants (kind text NOT NULL, resource_id text NOT NULL, user_id text NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'pending', invited_by text REFERENCES users(id), PRIMARY KEY (kind, resource_id, user_id));
`;
