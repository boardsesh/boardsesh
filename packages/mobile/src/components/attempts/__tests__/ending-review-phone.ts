import { vi } from 'vitest';

const { reviewEnding, reviewTurns, matches } = vi.hoisted(() => ({
  reviewEnding: vi.fn(),
  reviewTurns: vi.fn(),
  matches: vi.fn(),
}));
vi.mock('../../../../modules/video-cut/src', () => ({ isVideoCutAvailable: () => true }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../../modules/attempt-storage/src', () => ({
  attemptStorage: {
    reserveEnding: () => 'token',
    cancelEnding: vi.fn(),
    reviewEnding,
    reviewOpenEnding: reviewEnding,
    reviewTurns,
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../open-intake', () => ({
  openIntake: vi.fn(),
  hadNoPicker: () => false,
  hadNoRoom: async () => false,
}));
vi.mock('../use-import-gate', () => ({ useImportGate: () => ({ step: null, pass: vi.fn() }) }));
vi.mock('../use-link-questions', () => ({ useLinkQuestions: () => vi.fn() }));
const phone = vi.hoisted(() => ({ revision: 0, resume: { mode: 'resume', surface: 'logbook' } as const }));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => phone.revision }));
vi.mock('../../../lib/attempts/import-job', () => ({ startImport: vi.fn(), stopImport: vi.fn() }));
vi.mock('../../../lib/attempts/import-job-state', () => ({
  importJob: () => null,
  useImportJob: () => null,
  isImporting: () => false,
  hasFailed: () => false,
}));
vi.mock('../../../lib/attempts/use-review-matches', () => ({ useReviewMatches: matches }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn(), hapticSuccess: vi.fn() }));

export { matches, phone, reviewEnding, reviewTurns };
