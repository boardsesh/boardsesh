-- Custom SQL migration file, put your code below! --
-- Every partner app that exists when this runs gets its registration row, so
-- the rolling 20-in-30-days limit (registration-rules.ts) counts apps
-- registered before 0354 as well as after it. Registration writes a policy row
-- for every app it creates, so oauth_app_policy names each one, its developer
-- and when it was registered. Apps deleted before this deploy left no row
-- anywhere and cannot be counted. Idempotent: a client already in the table
-- (registered after 0354 deployed) keeps its own row.
INSERT INTO "partner_app_registrations" ("client_id", "developer_user_id", "registered_at")
SELECT "client_id", "owner_user_id", "created_at"
FROM "oauth_app_policy"
ON CONFLICT ("client_id") DO NOTHING;
