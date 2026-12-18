import type { OgFamilyArtSpec } from '../board-render';
import type { ProfileRecapCardData } from '../og-family/profile-recap-model';
import type { ProfileYearRecapCardData } from '../og-family/profile-year-recap-model';

export type GradeBar = { grade: string; count: number; difficulty: number | null };

type Stats = {
  sends: number;
  flashes: number;
  hardest: string | null;
  bars: readonly GradeBar[];
};

export type ArtworkModel =
  | {
      kind: 'climb';
      name: string;
      board: string;
      angle: number;
      grade: string | null;
      setter: string | null;
      art: OgFamilyArtSpec;
    }
  | {
      kind: 'playlist';
      name: string;
      climbCount: number;
      gradeRange: string | null;
      art: OgFamilyArtSpec | null;
    }
  | (Stats & { kind: 'profile'; name: string; avatarUrl: string | null })
  | (Stats & {
      kind: 'session';
      durationMinutes: number | null;
      /** Null for personal shares. Hidden identities are null entries. */
      crew: { count: number; avatarUrls: readonly (string | null)[] } | null;
    })
  | { kind: 'month'; recap: ProfileRecapCardData; hardest: string | null }
  | { kind: 'year'; recap: ProfileYearRecapCardData; hardest: string | null };
