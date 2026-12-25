/**
 * The SECURITY DEFINER trigger functions on tables the web role may write,
 * each pinned by the sha256 of its body (`pg_proc.prosrc`). `verifyFence`
 * (auth-web-acl.ts) refuses any other such trigger, and any drift in body,
 * language, search_path or attachment: there is no names-only allowlist.
 * The board move trigger writes only the reporting alias audit and checks
 * fully qualified gyms. Its catalog-only path resolves built-ins.
 */
export type ReviewedWebTrigger = {
  relation: string | readonly string[];
  sha256: string;
  configuration?: readonly string[];
  attachment?: { name: string; type: number; deferred: boolean; columns: readonly string[] };
};

export const REVIEWED_WEB_TRIGGERS: Readonly<Record<string, ReviewedWebTrigger>> = Object.freeze({
  revoke_gym_reporting_aliases_on_board_move: {
    relation: 'user_boards',
    sha256: 'f645b67ae38be89b9af89bf000c68336c1d24e85e2335a32ecc79eebfddab243',
    configuration: ['search_path=pg_catalog'],
    // PostgreSQL's row (1) and UPDATE (16) flags, with no BEFORE flag.
    attachment: { name: 'trg_gym_reporting_aliases_board_move', type: 17, deferred: true, columns: ['gym_id'] },
  },
  log_partner_session_from_session: {
    relation: 'board_sessions',
    sha256: '53477df49c5493dcd817d6a9e39925d9921a4810ef907fd7170e6d89fb5cc2ea',
  },
  log_partner_session_from_participant: {
    relation: 'board_session_participants',
    sha256: '7d54e376ddd7eb3fdd73a0338549eaad2b3c3063b1994eff0c91e3982f90fd6e',
  },
  log_partner_session_from_workout: {
    relation: ['session_workouts', 'app_workouts'],
    sha256: 'e5a2558e755b2f57b671098c963aaac41e8e269c6d09fc296e8660612f9f2e0a',
  },
  log_partner_session_from_tick: {
    relation: 'boardsesh_ticks',
    sha256: '4b549a86f70e61307fb20f238ca2f4bc936c71cc75937f1d4b0c93bb948f098f',
  },
  log_partner_session_from_alias: {
    relation: 'board_climb_aliases',
    sha256: '50fdf38e8303f988e50d49fd208ee2ce7996f956e30f878171b81ee2d13476e2',
  },
  log_logbook_change_from_tick: {
    relation: 'boardsesh_ticks',
    sha256: '361b86ed76200a34a4950e9b882ba700f43396dfbb2a246d778ec146805ef068',
  },
  log_logbook_change_from_alias: {
    relation: 'board_climb_aliases',
    sha256: '6a594cadf5b21735e2cacb4c51860503c4ad2b54911354184725a87f67230c1b',
  },
  // The contribution points triggers migration (#8409, `*_contribution_points_triggers.sql`):
  // each writes only `grade:` / `canon:` keys into the backend-only contribution_dirty
  // outbox, and reads only catalogue tables.
  log_contribution_grade_change: {
    relation: ['board_climb_grades', 'board_climb_stats'],
    sha256: 'fd7b08922d8a52476d579636bc1565fa1c97eb01e78a5e1691e571be2fca63bb',
  },
  log_contribution_alias_change: {
    relation: 'board_climb_aliases',
    sha256: '0587b4bc119e509e3457b6c5760aa16bae0b1c78119c46b15e38aa87719591b8',
  },
});
