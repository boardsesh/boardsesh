-- The public catalogue omits ownership. A seed image cannot distinguish
-- imported supplier links from personal beta, so it must contain neither.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.board_beta_links) THEN
    RAISE EXCEPTION 'seeded board_beta_links must be empty';
  END IF;
END $$;
