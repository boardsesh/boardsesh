/**
 * The tail of the backend test schema (schema-sql.ts): recent generated
 * migrations, applied in order after everything else, straight from their
 * `.sql` files so the fixture cannot drift from production.
 */
import { readFileSync } from 'node:fs';

function migration(name: string): string {
  return readFileSync(new URL(`../../../db/drizzle/${name}.sql`, import.meta.url), 'utf8');
}

/** Drops the statements the fixture cannot run: notification types are text here, not an enum. */
function withoutEnumChanges(sqlText: string): string {
  return sqlText
    .split('--> statement-breakpoint')
    .filter((statement) => !statement.trim().startsWith('ALTER TYPE'))
    .join('\n');
}

export const recentMigrationsSQL = `
  DROP TABLE IF EXISTS gym_directory_repair_audit;
  ${migration('0349_gym_directory_repair_audit')};
  ${migration('0350_gym_repair_actor_retention')};
  DROP TABLE IF EXISTS board_benchmark_marks;
  ${migration('0367_new_benchmark_marks')};
  DROP TABLE IF EXISTS user_logbook_imports, user_logbook_import_offers;
  ${withoutEnumChanges(migration('0369_logbook_import_onboarding'))};
  ${migration('0370_logbook_first_imported_at')};
  DROP TABLE IF EXISTS user_year_recap_pushes;
  ${withoutEnumChanges(migration('0372_year_recap_push'))};
  ${migration('0373_tick_edited_at')};
  ${migration('0374_tick_edited_at_trigger')};
  DROP TABLE IF EXISTS public_share_links;
  ${migration('0376_public_share_links')};
  DROP TABLE IF EXISTS user_deleted_upstream_ticks;
  DROP TYPE IF EXISTS upstream_tick_source;
  ${migration('0377_user_deleted_upstream_ticks')};
  ${migration('0383_opinion_tick_sources')};
  DROP TABLE IF EXISTS account_email_requests, account_email_proofs;
  ${migration('0384_account_email_ownership')};
  ${migration('0385_managed_tick_opinions')};
  DROP TABLE IF EXISTS gym_featured_playlists;
  ${migration('0386_gym_featured_playlists')};
  DROP TABLE IF EXISTS comp_logbook_ticks, comp_score_events, comp_staff, comp_entrants, comp_rungs, comp_divisions,
    comp_categories, comps;
  DROP TYPE IF EXISTS comp_category_format, comp_category_status, comp_entrant_status, comp_rung_state,
    comp_score_event_kind, comp_staff_role, comp_status;
  ${migration('0387_gym_comps')};
  ${withoutEnumChanges(migration('0388_comp_logbook_ticks'))};
  ${migration('0389_native_climb_grade_totals')};
  DROP TABLE IF EXISTS climb_video_watches, climb_video_watch_settings, climb_video_rules_acceptances, climb_video_notices, climb_video_posting_stops,
    climb_video_reports, hosted_beta_videos;
  ${migration('0390_hosted_beta_videos')};
  DROP TABLE IF EXISTS user_blocks;
  ${migration('0392_user_blocks')};
  ${migration('0393_climb_videos')};
  ${withoutEnumChanges(migration('0394_climb_video_reports'))};
  ${migration('0395_climb_video_rules')};
  DROP TABLE IF EXISTS climber_reports, beta_link_reports, beta_link_removals;
  ${withoutEnumChanges(migration('0396_climber_and_beta_link_reports'))};
  DROP TABLE IF EXISTS user_climb_later;
  ${migration('0397_user_climb_later')};
  ${migration('0398_climb_video_board')};
  DROP TABLE IF EXISTS referral_reviews, referral_bonuses, referral_alerts, referral_progress,
    referrals, referral_deals, referral_names, referral_accounts;
  ${withoutEnumChanges(migration('0399_referral_milestones'))};
  DROP TABLE IF EXISTS contribution_points, contribution_totals, contribution_tick_facts, contribution_dirty,
    contribution_send_blockers, contribution_state, contribution_overrides;
  ${migration('0400_contribution_points_ledger')};
  DROP TRIGGER IF EXISTS trg_board_climb_grades_contribution_insert ON board_climb_grades;
  DROP TRIGGER IF EXISTS trg_board_climb_grades_contribution_update ON board_climb_grades;
  DROP TRIGGER IF EXISTS trg_board_climb_grades_contribution_delete ON board_climb_grades;
  DROP TRIGGER IF EXISTS trg_board_climb_stats_contribution_insert ON board_climb_stats;
  DROP TRIGGER IF EXISTS trg_board_climb_stats_contribution_update ON board_climb_stats;
  DROP TRIGGER IF EXISTS trg_board_climb_stats_contribution_delete ON board_climb_stats;
  DROP TRIGGER IF EXISTS trg_board_climb_aliases_contribution_insert ON board_climb_aliases;
  DROP TRIGGER IF EXISTS trg_board_climb_aliases_contribution_update ON board_climb_aliases;
  DROP TRIGGER IF EXISTS trg_board_climb_aliases_contribution_delete ON board_climb_aliases;
  ${migration('0401_contribution_points_triggers')};
  DROP TABLE IF EXISTS contribution_override_events;
  ${migration('0402_contribution_referral_guards')};
  ${migration('0404_climb_video_watches')};
  DROP TABLE IF EXISTS comment_reports;
  ${migration('0406_comment_reports')};
  ${migration('0407_climb_video_feed_index')};
  DROP TABLE IF EXISTS climb_video_comment_pushes, climb_video_notification_settings;
  ${withoutEnumChanges(migration('0408_climb_video_comment_notices'))};
  ${migration('0409_consent_copy_version')};
  ${migration('0410_climb_video_log')};
  ${withoutEnumChanges(migration('0413_climb_video_for_friend'))};
  DROP TABLE IF EXISTS board_climb_trending, board_climb_ascent_days, board_climb_trending_runs;
  ${migration('0414_board_climb_trending')};
  DROP TABLE IF EXISTS gym_notice_reports, gym_notices;
  ${migration('0415_gym_notices')};
  DROP TABLE IF EXISTS gym_guest_wifi;
  ${migration('0418_gym_guest_wifi')};
  ${migration('0417_climb_video_wall_size')};
  -- Applying this again drops "users" but not "gyms", which costs "gyms" the key to its owner.
  -- NOT VALID: the gyms of an earlier file may still be there without one.
  ALTER TABLE gyms DROP CONSTRAINT IF EXISTS gyms_owner_id_fkey;
  ALTER TABLE gyms ADD CONSTRAINT gyms_owner_id_fkey
    FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE CASCADE NOT VALID;
  DROP TABLE IF EXISTS user_board_levels;
  ${migration('0416_user_board_levels')};
  DROP TABLE IF EXISTS gym_beacons;
  ${migration('0419_gym_beacons')};
`;
