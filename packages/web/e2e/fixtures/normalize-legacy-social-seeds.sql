-- For an owned disposable browser test database, before db:up runs migrations.
-- seed-social.ts used faker.seed(42) to make 40 loginless social users. Older
-- images stored mixed-case addresses for them. A fresh image already has the
-- lowercase addresses and needs no update.
DO $legacy_social_seed$
DECLARE
  fixture_ids text[];
  fixture_signature text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE email LIKE '%@fake.boardsesh.com' AND email <> lower(email)) THEN
    RETURN;
  END IF;

  -- Match the IDs and lowercase addresses shipped in the pinned dev image.
  SELECT array_agg(u.id),
    encode(sha256(convert_to(string_agg(u.id || ':' || lower(u.email), chr(10) ORDER BY u.id COLLATE "C"), 'UTF8')), 'hex')
  INTO fixture_ids, fixture_signature
  FROM public.users AS u
  WHERE u.email LIKE '%@fake.boardsesh.com'
    AND NOT EXISTS (SELECT 1 FROM public.accounts AS a WHERE a."userId" = u.id)
    AND NOT EXISTS (SELECT 1 FROM public.user_credentials AS c WHERE c.user_id = u.id);

  IF fixture_signature IS DISTINCT FROM 'ec5eaea8ae080c21a54458ccc74539006f86e4f8b9aab54413293b595772b86c' THEN
    RAISE EXCEPTION 'Unexpected historical social fixtures in the disposable browser test database';
  END IF;
  UPDATE public.users SET email = lower(email) WHERE id = ANY(fixture_ids) AND email <> lower(email);
END
$legacy_social_seed$;
